import crypto from "crypto";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { NextRequest } from "next/server";

// Ephemeral per-boot secret fallback if SCENE_SIGNING_SECRET env is not set
const CONFIGURED_SECRET = process.env.SCENE_SIGNING_SECRET || "";
const SERVER_SECRET =
  CONFIGURED_SECRET.length >= 32
    ? CONFIGURED_SECRET
    : crypto.randomBytes(32).toString("hex");

if (
  process.env.NODE_ENV === "production" &&
  CONFIGURED_SECRET.length < 32
) {
  console.warn(
    JSON.stringify({
      event: "security_config_warning",
      detail:
        "SCENE_SIGNING_SECRET missing or <32 chars; using ephemeral per-process secret (configure in multi-worker production).",
    })
  );
}

const TOKEN_TTL_MS = 5 * 60 * 1000; // 5-minute rolling session token
const TOKEN_FUTURE_SKEW_MS = 30 * 1000;
const TRUSTED_PROXY_HOPS = Math.max(
  1,
  Number.parseInt(process.env.TRUSTED_PROXY_HOPS || "1", 10) || 1
);
const IP_PATTERN = /^[0-9a-fA-F:.]{2,45}$/;
const BASE36_PATTERN = /^[0-9a-z]+$/;
const HEX16_PATTERN = /^[0-9a-f]{16}$/;
const HEX32_PATTERN = /^[0-9a-f]{32}$/;

export function logSecurityEvent(
  route: string,
  status: number,
  ip: string,
  reason: string
): void {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    route,
    status,
    ip,
    reason,
  });
  if (status >= 500) {
    console.error(payload);
  } else {
    console.warn(payload);
  }
}

export interface BoundedRateLimiter {
  allow: (ip: string) => boolean;
  size: () => number;
  clear: () => void;
}

/**
 * Bounded sliding-window per-IP rate limiter with expired-key sweep and max-key LRU cap.
 * Prevents unbounded heap growth under rotating client IPs or spoofed headers.
 */
export function createRateLimiter(
  maxReq: number,
  windowMs: number,
  maxKeys = 10_000
): BoundedRateLimiter {
  const buckets = new Map<string, number[]>();

  const pruneExpired = (now: number) => {
    for (const [k, stamps] of buckets) {
      const fresh = stamps.filter((t) => now - t < windowMs);
      if (fresh.length === 0) {
        buckets.delete(k);
      } else if (fresh.length !== stamps.length) {
        buckets.set(k, fresh);
      }
    }
  };

  return {
    allow(ip: string): boolean {
      const now = Date.now();
      const existing = buckets.get(ip);
      const fresh = existing
        ? existing.filter((t) => now - t < windowMs)
        : [];

      if (fresh.length >= maxReq) {
        buckets.delete(ip);
        buckets.set(ip, fresh);
        return false;
      }

      if (!existing && buckets.size >= maxKeys) {
        pruneExpired(now);
        while (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next().value;
          if (!oldest) break;
          buckets.delete(oldest);
        }
      }

      fresh.push(now);
      buckets.delete(ip);
      buckets.set(ip, fresh);
      return true;
    },
    size: () => buckets.size,
    clear: () => buckets.clear(),
  };
}

export interface LruCache<T> {
  get: (key: string) => T | undefined;
  set: (key: string, value: T) => void;
  getOrFetch: (key: string, fetcher: () => Promise<T>) => Promise<{ value: T; hit: boolean }>;
  size: () => number;
}

/**
 * True LRU cache with TTL expiry and in-flight promise deduplication (prevents upstream thundering herd).
 */
export function createLruCache<T>(maxEntries: number, ttlMs: number): LruCache<T> {
  const store = new Map<string, { value: T; ts: number }>();
  const inflight = new Map<string, Promise<T>>();

  const get = (key: string): T | undefined => {
    const hit = store.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.ts >= ttlMs) {
      store.delete(key);
      return undefined;
    }
    // Refresh MRU position
    store.delete(key);
    store.set(key, hit);
    return hit.value;
  };

  const set = (key: string, value: T): void => {
    if (store.has(key)) {
      store.delete(key);
    } else if (store.size >= maxEntries) {
      const oldest = store.keys().next().value;
      if (oldest !== undefined) store.delete(oldest);
    }
    store.set(key, { value, ts: Date.now() });
  };

  const getOrFetch = async (
    key: string,
    fetcher: () => Promise<T>
  ): Promise<{ value: T; hit: boolean }> => {
    const cached = get(key);
    if (cached !== undefined) return { value: cached, hit: true };

    let pending = inflight.get(key);
    if (!pending) {
      pending = fetcher()
        .then((val) => {
          set(key, val);
          return val;
        })
        .finally(() => {
          inflight.delete(key);
        });
      inflight.set(key, pending);
    }
    const value = await pending;
    return { value, hit: false };
  };

  return {
    get,
    set,
    getOrFetch,
    size: () => store.size,
  };
}

// Shared bounded rate limiter for scene-token & scene-pack
const sceneLimiter = createRateLimiter(60, 60_000, 10_000);

function sanitizeIpCandidate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 45);
  return IP_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * Derives a sanitized client IP from proxy-overwritten headers (`x-real-ip`, `cf-connecting-ip`,
 * or the rightmost untrusted hop in `x-forwarded-for`), never blindly trusting the leftmost spoofed entry.
 */
export function getClientIp(req: NextRequest): string {
  const cfIp = sanitizeIpCandidate(req.headers.get("cf-connecting-ip"));
  if (cfIp) return cfIp;

  const realIp = sanitizeIpCandidate(req.headers.get("x-real-ip"));
  if (realIp) return realIp;

  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      const idx = Math.max(0, parts.length - TRUSTED_PROXY_HOPS);
      const picked = sanitizeIpCandidate(parts[idx]);
      if (picked) return picked;
    }
  }
  return "local";
}

export function checkRateLimit(ip: string): boolean {
  return sceneLimiter.allow(ip);
}

/**
 * Strict same-origin check: validates exact URL host equality (`new URL(...).host === host`)
 * and rejects `cross-site` and `same-site` Fetch Metadata signals.
 */
export function verifySameOriginRequest(req: NextRequest): boolean {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") {
    return false;
  }

  const host = (req.headers.get("host") || "").trim().toLowerCase();
  if (!host || /\s/.test(host)) {
    return false;
  }

  const allowedOriginEnv = (process.env.ALLOWED_ORIGIN || "").trim().toLowerCase();
  let allowedHost = host;
  if (allowedOriginEnv) {
    try {
      allowedHost = new URL(allowedOriginEnv).host.toLowerCase();
    } catch {
      allowedHost = host;
    }
  }

  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.host.toLowerCase() !== allowedHost && parsed.host.toLowerCase() !== host) {
        return false;
      }
    } catch {
      return false;
    }
  }

  const referer = req.headers.get("referer");
  if (referer) {
    try {
      const parsed = new URL(referer);
      if (parsed.host.toLowerCase() !== allowedHost && parsed.host.toLowerCase() !== host) {
        return false;
      }
    } catch {
      return false;
    }
  }

  // Require at least one browser navigation/fetch signal (blocks naked curl/wget)
  if (!fetchSite && !referer && !origin) return false;
  return true;
}

export function mintSceneToken(ip: string): string {
  const ts = Date.now().toString(36);
  const nonce = crypto.randomBytes(8).toString("hex");
  const payload = `${ts}.${nonce}.${ip}`;
  const sig = crypto
    .createHmac("sha256", SERVER_SECRET)
    .update(payload)
    .digest("hex")
    .slice(0, 32);
  return `${ts}.${nonce}.${sig}`;
}

export function verifySceneToken(token: string | null, ip: string): boolean {
  if (!token || token.length > 128) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [ts, nonce, sig] = parts;
  if (!BASE36_PATTERN.test(ts) || !HEX16_PATTERN.test(nonce) || !HEX32_PATTERN.test(sig)) {
    return false;
  }

  const issuedMs = Number.parseInt(ts, 36);
  const now = Date.now();
  if (
    !Number.isFinite(issuedMs) ||
    now - issuedMs > TOKEN_TTL_MS ||
    issuedMs > now + TOKEN_FUTURE_SKEW_MS
  ) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", SERVER_SECRET)
    .update(`${ts}.${nonce}.${ip}`)
    .digest("hex")
    .slice(0, 32);

  const sigBuf = Buffer.from(sig, "utf-8");
  const expBuf = Buffer.from(expected, "utf-8");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Strictly parses an integer query parameter (rejects null, empty strings, whitespace, floats, NaN).
 */
export function parseStrictIntParam(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!/^-?\d{1,10}$/.test(trimmed)) return null;
  const val = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(val) ? val : null;
}

/**
 * Reads an upstream Response body with a hard maximum byte ceiling to prevent memory exhaustion.
 */
export async function readCappedBuffer(
  res: Response,
  maxBytes: number
): Promise<Buffer> {
  const clHeader = res.headers.get("content-length");
  if (clHeader) {
    const cl = Number.parseInt(clHeader, 10);
    if (Number.isFinite(cl) && cl > maxBytes) {
      throw new Error(`Upstream body exceeds ${maxBytes} bytes`);
    }
  }
  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`Upstream body exceeds ${maxBytes} bytes`);
    }
    return Buffer.from(ab);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Upstream body exceeds ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
}

export function isPngBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  );
}

export const ALLOWED_SCENE_LAYERS: Readonly<Record<string, string>> = Object.freeze({
  zoning2556: "zoning-2556.geojson",
  zoningDraft4: "zoning-draft4.geojson",
  parcels: "bma-parcels-taopoon.geojson",
  buildings: "bma-buildings-2569.geojson",
  roads: "bma-roads.geojson",
  roadCurbs: "bma-road-curbs-2568.geojson",
  mobility: "tao-poon-mobility.geojson",
  elevated: "osm-elevated-infra.geojson",
  underground: "tao-poon-underground.geojson",
  busStops: "osm-bus-stops.geojson",
  transit: "transit-stations.geojson",
  metroZoning: "bangkok-zoning-2556-metro.geojson",
  metroTransit: "bangkok-transit-metro.geojson",
  cbdBuildings: "bangkok-cbd-buildings.geojson",
});

const gzipCache = new Map<string, Buffer>();

function wrapGzipAsBk3dFrame(gz: Buffer): Uint8Array {
  const mask = crypto.randomBytes(32);
  const out = new Uint8Array(4 + 32 + gz.length);
  // Magic header "BK3D" (casual-inspection deterrence; access control enforced by origin + rate limit)
  out[0] = 0x42;
  out[1] = 0x4b;
  out[2] = 0x33;
  out[3] = 0x44;
  out.set(mask, 4);
  for (let i = 0; i < gz.length; i++) {
    out[36 + i] = gz[i] ^ mask[i & 31];
  }
  return out;
}

export function packJsonAsProtectedFrame(obj: unknown): Uint8Array {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(obj), "utf-8"), { level: 5 });
  return wrapGzipAsBk3dFrame(gz);
}

export function buildProtectedBinaryFrame(layerKey: string): Uint8Array | null {
  if (!Object.hasOwn(ALLOWED_SCENE_LAYERS, layerKey)) return null;
  const filename = ALLOWED_SCENE_LAYERS[layerKey];
  if (typeof filename !== "string" || filename.length === 0) return null;

  let gz = gzipCache.get(layerKey);
  if (!gz) {
    try {
      const fullPath = path.join(process.cwd(), "server-data", filename);
      if (!fs.existsSync(fullPath)) return null;
      const raw = fs.readFileSync(fullPath);
      gz = zlib.gzipSync(raw, { level: 6 });
      gzipCache.set(layerKey, gz);
    } catch (err) {
      logSecurityEvent(
        "/api/scene-pack",
        500,
        "server",
        `layer_read_error:${layerKey}:${err instanceof Error ? err.name : "unknown"}`
      );
      return null;
    }
  }

  return wrapGzipAsBk3dFrame(gz);
}

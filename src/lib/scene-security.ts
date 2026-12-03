import crypto from "crypto";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { NextRequest } from "next/server";

// Ephemeral per-boot secret fallback if SCENE_SIGNING_SECRET env is not set
const SERVER_SECRET =
  process.env.SCENE_SIGNING_SECRET || crypto.randomBytes(32).toString("hex");

const TOKEN_TTL_MS = 5 * 60 * 1000; // 5-minute rolling session token

// Sliding-window per-IP rate limiter (prevents bulk GIS scraping)
const rateBuckets = new Map<string, number[]>();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQ = 60;

export function getClientIp(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "local";
}

export function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const prev = (rateBuckets.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX_REQ) {
    rateBuckets.set(ip, prev);
    return false;
  }
  prev.push(now);
  rateBuckets.set(ip, prev);
  return true;
}

/**
 * Blocks cross-origin scrapers & raw curl requests lacking browser same-origin headers.
 */
export function verifySameOriginRequest(req: NextRequest): boolean {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "same-site") {
    return false;
  }
  const host = req.headers.get("host") || "";
  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");
  if (origin && host && !origin.includes(host)) return false;
  if (referer && host && !referer.includes(host)) return false;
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
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [ts, nonce, sig] = parts;
  const issuedMs = parseInt(ts, 36);
  if (!Number.isFinite(issuedMs) || Date.now() - issuedMs > TOKEN_TTL_MS) {
    return false;
  }
  const expected = crypto
    .createHmac("sha256", SERVER_SECRET)
    .update(`${ts}.${nonce}.${ip}`)
    .digest("hex")
    .slice(0, 32);
  try {
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  } catch {
    return false;
  }
}

export const ALLOWED_SCENE_LAYERS: Record<string, string> = {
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
};

const gzipCache = new Map<string, Buffer>();

/**
 * Loads a private server-only GIS layer, compresses with gzip, and wraps it in a
 * per-request XOR-masked binary frame: [4-byte magic 'BK3D'][32-byte pad][XOR'd gzip bytes].
 * Prevents direct file downloads, raw JSON DevTools dumps, and trivial scraping.
 */
export function packJsonAsProtectedFrame(obj: unknown): Uint8Array {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(obj), "utf-8"), { level: 5 });
  const mask = crypto.randomBytes(32);
  const out = new Uint8Array(4 + 32 + gz.length);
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

export function buildProtectedBinaryFrame(layerKey: string): Uint8Array | null {
  const filename = ALLOWED_SCENE_LAYERS[layerKey];
  if (!filename) return null;

  let gz = gzipCache.get(layerKey);
  if (!gz) {
    const fullPath = path.join(process.cwd(), "server-data", filename);
    if (!fs.existsSync(fullPath)) return null;
    const raw = fs.readFileSync(fullPath);
    gz = zlib.gzipSync(raw, { level: 6 });
    gzipCache.set(layerKey, gz);
  }

  const mask = crypto.randomBytes(32);
  const out = new Uint8Array(4 + 32 + gz.length);
  // Magic header "BK3D"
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

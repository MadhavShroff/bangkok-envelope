import { NextRequest, NextResponse } from "next/server";
import {
  createLruCache,
  createRateLimiter,
  getClientIp,
  logSecurityEvent,
  packJsonAsProtectedFrame,
  parseStrictIntParam,
  readCappedBuffer,
  verifySameOriginRequest,
  verifySceneToken,
} from "@/lib/scene-security";

export const runtime = "nodejs";

const BMA_BLDG_URL =
  "https://cpudgiapp.bangkok.go.th/arcgis/rest/services/HID/BUILDING_2569/FeatureServer/0/query";

// 0.005 deg (~550 m) spatial grid over ALL 50 Bangkok districts + immediate ring
const GRID_STEP_DEG = 0.005;
const MIN_GX = Math.floor(100.32 / GRID_STEP_DEG);
const MAX_GX = Math.ceil(100.96 / GRID_STEP_DEG);
const MIN_GY = Math.floor(13.48 / GRID_STEP_DEG);
const MAX_GY = Math.ceil(13.97 / GRID_STEP_DEG);

const MAX_UPSTREAM_BYTES = 5 * 1024 * 1024; // 5 MB hard cap
const streamLimiter = createRateLimiter(120, 60_000, 10_000);
const tileCache = createLruCache<GeoJSON.FeatureCollection>(160, 30 * 60 * 1000);

function classifyArch(h: number, area: number): string {
  if (h >= 65) return area >= 900 ? "glass_tower" : "condo_tower";
  if (h >= 32) return "condo_tower";
  if (h >= 16) return "lowrise_condo";
  if (area >= 1200) return "mall_podium";
  return "shophouse";
}

function approxRingAreaM2(ring: [number, number][]): number {
  let sum = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    sum += a[0] * 108080 * (b[1] * 110638) - b[0] * 108080 * (a[1] * 110638);
  }
  return Math.abs(sum * 0.5);
}

function sanitizeRing(rawRing: unknown): [number, number][] | null {
  if (!Array.isArray(rawRing) || rawRing.length < 4) return null;
  const clean: [number, number][] = [];
  for (const pt of rawRing) {
    if (!Array.isArray(pt) || pt.length < 2) return null;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    clean.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  }
  return clean;
}

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  if (!verifySameOriginRequest(req)) {
    logSecurityEvent("/api/bangkok-stream", 403, ip, "forbidden_origin");
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const token = req.headers.get("x-scene-token");
  if (!verifySceneToken(token, ip)) {
    logSecurityEvent("/api/bangkok-stream", 403, ip, "invalid_scene_token");
    return NextResponse.json({ error: "Invalid or expired scene token" }, { status: 403 });
  }
  if (!streamLimiter.allow(ip)) {
    logSecurityEvent("/api/bangkok-stream", 429, ip, "rate_limited");
    return NextResponse.json({ error: "Stream rate limit exceeded" }, { status: 429 });
  }

  const gx = parseStrictIntParam(req.nextUrl.searchParams.get("gx"));
  const gy = parseStrictIntParam(req.nextUrl.searchParams.get("gy"));
  if (gx === null || gy === null) {
    logSecurityEvent("/api/bangkok-stream", 400, ip, "invalid_grid_cell");
    return NextResponse.json({ error: "Invalid grid cell" }, { status: 400 });
  }

  // Outside BMA 50-district envelope: return empty valid feature collection cleanly
  if (gx < MIN_GX || gx > MAX_GX || gy < MIN_GY || gy > MAX_GY) {
    const emptyFrame = packJsonAsProtectedFrame({ type: "FeatureCollection", features: [] });
    return new NextResponse(new Uint8Array(emptyFrame), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store",
      },
    });
  }

  const key = `${gx},${gy}`;
  const minLon = gx * GRID_STEP_DEG;
  const maxLon = (gx + 1) * GRID_STEP_DEG;
  const minLat = gy * GRID_STEP_DEG;
  const maxLat = (gy + 1) * GRID_STEP_DEG;

  const qs = new URLSearchParams({
    geometry: `${minLon.toFixed(5)},${minLat.toFixed(5)},${maxLon.toFixed(5)},${maxLat.toFixed(5)}`,
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "OBJECTID,BL_HEIGHT,BL_NSTOREY,BL_NAME_T",
    outSR: "4326",
    f: "geojson",
    resultRecordCount: "900",
  });

  try {
    const { value: fc, hit } = await tileCache.getOrFetch(key, async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        const upstream = await fetch(`${BMA_BLDG_URL}?${qs.toString()}`, {
          signal: controller.signal,
          redirect: "error",
          headers: { "User-Agent": "bangkok-envelope-stream/0.5" },
        });
        if (!upstream.ok) {
          throw new Error(`BMA upstream HTTP ${upstream.status}`);
        }
        const buf = await readCappedBuffer(upstream, MAX_UPSTREAM_BYTES);
        const raw = JSON.parse(buf.toString("utf-8")) as {
          features?: Array<{
            geometry?: { type?: string; coordinates?: unknown };
            properties?: Record<string, unknown>;
          }>;
        };

        const features: GeoJSON.Feature[] = [];
        for (const f of raw.features ?? []) {
          const g = f.geometry;
          if (!g || (g.type !== "Polygon" && g.type !== "MultiPolygon") || !Array.isArray(g.coordinates)) {
            continue;
          }
          const rawRing =
            g.type === "Polygon"
              ? (g.coordinates as unknown[])[0]
              : Array.isArray((g.coordinates as unknown[])[0])
                ? ((g.coordinates as unknown[][])[0] as unknown[])[0]
                : null;
          const rounded = sanitizeRing(rawRing);
          if (!rounded) continue;

          const p = f.properties ?? {};
          const id = Number(p.OBJECTID ?? 0);
          if (!Number.isFinite(id) || id <= 0) continue;

          let st = Math.max(1, Math.round(Number(p.BL_NSTOREY ?? 0) || 1));
          const hRaw = Number(p.BL_HEIGHT ?? 0);
          const h = Number(
            (Number.isFinite(hRaw) && hRaw >= 3.0 ? hRaw : Math.max(3.5, st * 3.3)).toFixed(1)
          );
          if (st <= 1 && h > 5.0) st = Math.max(1, Math.round(h / 3.4));
          const area = approxRingAreaM2(rounded);
          if (area < 12) continue;

          features.push({
            type: "Feature",
            id,
            geometry: { type: "Polygon", coordinates: [rounded] },
            properties: {
              id,
              h,
              st,
              a: Math.round(area),
              arch: classifyArch(h, area),
              rc: h >= 55 ? "#7c848c" : "#9e988d",
              n: String(p.BL_NAME_T ?? "").trim(),
            },
          });
        }
        return { type: "FeatureCollection", features };
      } finally {
        clearTimeout(timer);
      }
    });

    const frame = packJsonAsProtectedFrame(fc);
    return new NextResponse(new Uint8Array(frame), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Bangkok-Stream": hit ? "HIT" : "MISS",
      },
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const status = isAbort ? 504 : 502;
    logSecurityEvent(
      "/api/bangkok-stream",
      status,
      ip,
      `upstream_failed:${key}:${err instanceof Error ? err.name : "unknown"}`
    );
    return NextResponse.json(
      { error: isAbort ? "BMA upstream timeout" : "BMA building stream unavailable" },
      { status, headers: { "Cache-Control": "no-store" } }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import {
  getClientIp,
  packJsonAsProtectedFrame,
  verifySameOriginRequest,
  verifySceneToken,
} from "@/lib/scene-security";

const BMA_BLDG_URL =
  "https://cpudgiapp.bangkok.go.th/arcgis/rest/services/HID/BUILDING_2569/FeatureServer/0/query";

// 0.005 deg (~550 m) spatial grid over ALL 50 Bangkok districts + immediate ring
const GRID_STEP_DEG = 0.005;
const MIN_GX = Math.floor(100.32 / GRID_STEP_DEG);
const MAX_GX = Math.ceil(100.96 / GRID_STEP_DEG);
const MIN_GY = Math.floor(13.48 / GRID_STEP_DEG);
const MAX_GY = Math.ceil(13.97 / GRID_STEP_DEG);

// Per-IP rate bucket for dynamic Bangkok tile streaming
const streamBuckets = new Map<string, number[]>();
const STREAM_WINDOW_MS = 60_000;
const STREAM_MAX_REQ = 120;

// In-memory LRU tile cache (max 160 tiles ~ 48 km² of live cached BMA buildings!)
const tileCache = new Map<string, { fc: GeoJSON.FeatureCollection; ts: number }>();
const MAX_CACHE = 160;
const CACHE_TTL_MS = 30 * 60 * 1000;

function allowStream(ip: string): boolean {
  const now = Date.now();
  const prev = (streamBuckets.get(ip) || []).filter((t) => now - t < STREAM_WINDOW_MS);
  if (prev.length >= STREAM_MAX_REQ) {
    streamBuckets.set(ip, prev);
    return false;
  }
  prev.push(now);
  streamBuckets.set(ip, prev);
  return true;
}

function classifyArch(h: number, area: number): string {
  if (h >= 65) return area >= 900 ? "glass_tower" : "condo_tower";
  if (h >= 32) return "condo_tower";
  if (h >= 16) return "lowrise_condo";
  if (area >= 1200) return "mall_podium";
  return "shophouse";
}

function approxRingAreaM2(ring: number[][]): number {
  let sum = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    sum += a[0] * 108080 * (b[1] * 110638) - b[0] * 108080 * (a[1] * 110638);
  }
  return Math.abs(sum * 0.5);
}

export async function GET(req: NextRequest) {
  if (!verifySameOriginRequest(req)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const ip = getClientIp(req);
  const token = req.headers.get("x-scene-token");
  if (!verifySceneToken(token, ip)) {
    return NextResponse.json({ error: "Invalid or expired scene token" }, { status: 403 });
  }
  if (!allowStream(ip)) {
    return NextResponse.json({ error: "Stream rate limit exceeded" }, { status: 429 });
  }

  const gx = Number(req.nextUrl.searchParams.get("gx"));
  const gy = Number(req.nextUrl.searchParams.get("gy"));
  if (!Number.isInteger(gx) || !Number.isInteger(gy)) {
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
  const cached = tileCache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    const frame = packJsonAsProtectedFrame(cached.fc);
    return new NextResponse(new Uint8Array(frame), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Bangkok-Stream": "HIT",
      },
    });
  }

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
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const upstream = await fetch(`${BMA_BLDG_URL}?${qs.toString()}`, {
      signal: controller.signal,
      headers: { "User-Agent": "bangkok-envelope-stream/0.5" },
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      const emptyFrame = packJsonAsProtectedFrame({ type: "FeatureCollection", features: [] });
      return new NextResponse(new Uint8Array(emptyFrame), {
        status: 200,
        headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" },
      });
    }

    const raw = (await upstream.json()) as {
      features?: Array<{
        geometry?: { type?: string; coordinates?: number[][][] | number[][][][] };
        properties?: Record<string, unknown>;
      }>;
    };

    const features: GeoJSON.Feature[] = [];
    for (const f of raw.features ?? []) {
      const g = f.geometry;
      if (!g || (g.type !== "Polygon" && g.type !== "MultiPolygon") || !g.coordinates) continue;
      const ring =
        g.type === "Polygon"
          ? (g.coordinates as number[][][])[0]
          : (g.coordinates as number[][][][])[0]?.[0];
      if (!ring || ring.length < 4) continue;
      const p = f.properties ?? {};
      const id = Number(p.OBJECTID ?? 0);
      if (!id) continue;
      let st = Math.max(1, Math.round(Number(p.BL_NSTOREY ?? 0) || 1));
      const hRaw = Number(p.BL_HEIGHT ?? 0);
      const h = Number((hRaw >= 3.0 ? hRaw : Math.max(3.5, st * 3.3)).toFixed(1));
      if (st <= 1 && h > 5.0) st = Math.max(1, Math.round(h / 3.4));
      const area = approxRingAreaM2(ring);
      if (area < 12) continue;

      const rounded = ring.map((c) => [Number(c[0].toFixed(6)), Number(c[1].toFixed(6))]);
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

    const fc: GeoJSON.FeatureCollection = { type: "FeatureCollection", features };
    if (tileCache.size >= MAX_CACHE) {
      const oldest = tileCache.keys().next().value;
      if (oldest) tileCache.delete(oldest);
    }
    tileCache.set(key, { fc, ts: Date.now() });

    const frame = packJsonAsProtectedFrame(fc);
    return new NextResponse(new Uint8Array(frame), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Bangkok-Stream": "MISS",
      },
    });
  } catch {
    const emptyFrame = packJsonAsProtectedFrame({ type: "FeatureCollection", features: [] });
    return new NextResponse(new Uint8Array(emptyFrame), {
      status: 200,
      headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" },
    });
  }
}

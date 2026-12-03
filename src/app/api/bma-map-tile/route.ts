import { NextRequest, NextResponse } from "next/server";
import { getClientIp, verifySameOriginRequest } from "@/lib/scene-security";

const BMA_BASEMAP_EXPORT =
  "https://cpudgiapp.bangkok.go.th/arcgis/rest/services/Basemap_Service/CPUD_Basemap_2568/MapServer/export";

// Dedicated per-IP rate bucket for tile grid panning (higher burst than GeoJSON pack API)
const tileBuckets = new Map<string, number[]>();
const TILE_WINDOW_MS = 60_000;
const TILE_MAX_REQ = 240;

// In-memory LRU PNG tile cache (keeps repeated pans sub-millisecond & shields BMA upstream)
const tileCache = new Map<string, { buf: Buffer; ts: number }>();
const MAX_CACHE_TILES = 180;
const CACHE_TTL_MS = 60 * 60 * 1000;

function allowTileRequest(ip: string): boolean {
  const now = Date.now();
  const prev = (tileBuckets.get(ip) || []).filter((t) => now - t < TILE_WINDOW_MS);
  if (prev.length >= TILE_MAX_REQ) {
    tileBuckets.set(ip, prev);
    return false;
  }
  prev.push(now);
  tileBuckets.set(ip, prev);
  return true;
}

// Strict Bangkok Metropolitan Region EPSG:3857 envelope bounds
const BKK_MIN_X = 11_100_000;
const BKK_MAX_X = 11_300_000;
const BKK_MIN_Y = 1_500_000;
const BKK_MAX_Y = 1_620_000;

// 1x1 transparent PNG fallback for tiles outside Bangkok bounds
const TRANSPARENT_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

export async function GET(req: NextRequest) {
  if (!verifySameOriginRequest(req)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const ip = getClientIp(req);
  if (!allowTileRequest(ip)) {
    return NextResponse.json({ error: "Tile rate limit exceeded" }, { status: 429 });
  }

  const rawBbox = req.nextUrl.searchParams.get("bbox") || "";
  const parts = rawBbox.split(",").map((s) => Number(s.trim()));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isFinite(n)) ||
    parts[0] >= parts[2] ||
    parts[1] >= parts[3]
  ) {
    return NextResponse.json({ error: "Invalid EPSG:3857 bbox" }, { status: 400 });
  }

  const [minX, minY, maxX, maxY] = parts;
  // Outside Greater Bangkok: return transparent 1x1 PNG without hitting upstream BMA server
  if (maxX < BKK_MIN_X || minX > BKK_MAX_X || maxY < BKK_MIN_Y || minY > BKK_MAX_Y) {
    return new NextResponse(TRANSPARENT_PNG, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=86400",
      },
    });
  }

  const cacheKey = parts.map((n) => n.toFixed(1)).join(",");
  const hit = tileCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return new NextResponse(new Uint8Array(hit.buf), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=3600",
        "X-BMA-Cache": "HIT",
      },
    });
  }

  const qs = new URLSearchParams({
    bbox: `${minX},${minY},${maxX},${maxY}`,
    bboxSR: "3857",
    imageSR: "3857",
    size: "256,256",
    dpi: "96",
    format: "png32",
    transparent: "true",
    f: "image",
  });

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const upstream = await fetch(`${BMA_BASEMAP_EXPORT}?${qs.toString()}`, {
      signal: controller.signal,
      headers: { "User-Agent": "bangkok-envelope/0.4" },
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return new NextResponse(TRANSPARENT_PNG, {
        status: 200,
        headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
      });
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    // Verify PNG magic signature before caching/serving
    if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
      return new NextResponse(TRANSPARENT_PNG, {
        status: 200,
        headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
      });
    }

    if (tileCache.size >= MAX_CACHE_TILES) {
      const oldestKey = tileCache.keys().next().value;
      if (oldestKey) tileCache.delete(oldestKey);
    }
    tileCache.set(cacheKey, { buf, ts: Date.now() });

    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=3600",
        "X-BMA-Cache": "MISS",
      },
    });
  } catch {
    return new NextResponse(TRANSPARENT_PNG, {
      status: 200,
      headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
    });
  }
}

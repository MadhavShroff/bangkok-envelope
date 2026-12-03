import { NextRequest, NextResponse } from "next/server";
import {
  createLruCache,
  createRateLimiter,
  getClientIp,
  isPngBuffer,
  logSecurityEvent,
  readCappedBuffer,
  verifySameOriginRequest,
} from "@/lib/scene-security";

export const runtime = "nodejs";

const BMA_BASEMAP_EXPORT =
  "https://cpudgiapp.bangkok.go.th/arcgis/rest/services/Basemap_Service/CPUD_Basemap_2568/MapServer/export";

const MAX_TILE_BYTES = 2 * 1024 * 1024; // 2 MB PNG cap
const tileLimiter = createRateLimiter(240, 60_000, 10_000);
const tileCache = createLruCache<Buffer>(180, 60 * 60 * 1000);

// Strict Bangkok Metropolitan Region EPSG:3857 envelope bounds
const BKK_MIN_X = 11_100_000;
const BKK_MAX_X = 11_300_000;
const BKK_MIN_Y = 1_500_000;
const BKK_MAX_Y = 1_620_000;
const MAX_BBOX_SPAN_M = 120_000; // Reject world-scale abuse bboxes while permitting metro zoom levels

// 1x1 transparent PNG fallback for tiles outside Bangkok bounds
const TRANSPARENT_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  if (!verifySameOriginRequest(req)) {
    logSecurityEvent("/api/bma-map-tile", 403, ip, "forbidden_origin");
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  if (!tileLimiter.allow(ip)) {
    logSecurityEvent("/api/bma-map-tile", 429, ip, "rate_limited");
    return NextResponse.json({ error: "Tile rate limit exceeded" }, { status: 429 });
  }

  const rawBbox = req.nextUrl.searchParams.get("bbox") || "";
  const segs = rawBbox.split(",");
  const parts = segs.map((s) => (s.trim() === "" ? NaN : Number(s.trim())));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isFinite(n)) ||
    parts[0] >= parts[2] ||
    parts[1] >= parts[3]
  ) {
    logSecurityEvent("/api/bma-map-tile", 400, ip, "invalid_bbox");
    return NextResponse.json({ error: "Invalid EPSG:3857 bbox" }, { status: 400 });
  }

  const [minX, minY, maxX, maxY] = parts;
  // Reject oversized global abuse bounding boxes
  if (maxX - minX > MAX_BBOX_SPAN_M || maxY - minY > MAX_BBOX_SPAN_M) {
    logSecurityEvent("/api/bma-map-tile", 400, ip, "bbox_span_exceeded");
    return NextResponse.json({ error: "Bounding box span exceeds Bangkok limit" }, { status: 400 });
  }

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

  // Quantize to 1m grid to prevent sub-meter cache-busting probes
  const qMinX = Math.round(minX);
  const qMinY = Math.round(minY);
  const qMaxX = Math.round(maxX);
  const qMaxY = Math.round(maxY);
  const cacheKey = `${qMinX},${qMinY},${qMaxX},${qMaxY}`;

  const qs = new URLSearchParams({
    bbox: `${qMinX},${qMinY},${qMaxX},${qMaxY}`,
    bboxSR: "3857",
    imageSR: "3857",
    size: "256,256",
    dpi: "96",
    format: "png32",
    transparent: "true",
    f: "image",
  });

  try {
    const { value: buf, hit } = await tileCache.getOrFetch(cacheKey, async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        const upstream = await fetch(`${BMA_BASEMAP_EXPORT}?${qs.toString()}`, {
          signal: controller.signal,
          redirect: "error",
          headers: { "User-Agent": "bangkok-envelope/0.5" },
        });
        if (!upstream.ok) {
          throw new Error(`BMA basemap HTTP ${upstream.status}`);
        }
        const bytes = await readCappedBuffer(upstream, MAX_TILE_BYTES);
        if (!isPngBuffer(bytes)) {
          throw new Error("Upstream returned non-PNG payload");
        }
        return bytes;
      } finally {
        clearTimeout(timer);
      }
    });

    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=3600",
        "X-BMA-Cache": hit ? "HIT" : "MISS",
      },
    });
  } catch (err) {
    logSecurityEvent(
      "/api/bma-map-tile",
      502,
      ip,
      `upstream_failed:${err instanceof Error ? err.name : "unknown"}`
    );
    return new NextResponse(TRANSPARENT_PNG, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "no-store",
        "X-BMA-Cache": "DEGRADED",
      },
    });
  }
}

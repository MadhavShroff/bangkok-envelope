import { NextRequest, NextResponse } from "next/server";
import {
  createLruCache,
  createRateLimiter,
  getClientIp,
  isPngBuffer,
  logSecurityEvent,
  parseStrictIntParam,
  readCappedBuffer,
  verifySameOriginRequest,
} from "@/lib/scene-security";

export const runtime = "nodejs";

const TERRARIUM_BASE = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
const MAX_DEM_BYTES = 2 * 1024 * 1024; // 2 MB PNG cap
const demLimiter = createRateLimiter(300, 60_000, 10_000);
const demCache = createLruCache<Buffer>(240, 24 * 60 * 60 * 1000);

// Greater Bangkok & Lower Chao Phraya Basin geographic bounds for DEM tile guard
const DEM_MIN_LON = 99.0;
const DEM_MAX_LON = 102.0;
const DEM_MIN_LAT = 12.6;
const DEM_MAX_LAT = 15.0;

function lonToTileX(lon: number, z: number): number {
  return Math.floor(((lon + 180) / 360) * (1 << z));
}

function latToTileY(lat: number, z: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * (1 << z)
  );
}

function isWithinBangkokDemRegion(z: number, x: number, y: number): boolean {
  const minX = Math.max(0, lonToTileX(DEM_MIN_LON, z) - 1);
  const maxX = Math.min((1 << z) - 1, lonToTileX(DEM_MAX_LON, z) + 1);
  const minY = Math.max(0, latToTileY(DEM_MAX_LAT, z) - 1);
  const maxY = Math.min((1 << z) - 1, latToTileY(DEM_MIN_LAT, z) + 1);
  return x >= minX && x <= maxX && y >= minY && y <= maxY;
}

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  if (!verifySameOriginRequest(req)) {
    logSecurityEvent("/api/terrain-tile", 403, ip, "forbidden_origin");
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  if (!demLimiter.allow(ip)) {
    logSecurityEvent("/api/terrain-tile", 429, ip, "rate_limited");
    return NextResponse.json({ error: "Terrain tile rate limit exceeded" }, { status: 429 });
  }

  const z = parseStrictIntParam(req.nextUrl.searchParams.get("z"));
  const x = parseStrictIntParam(req.nextUrl.searchParams.get("x"));
  const y = parseStrictIntParam(req.nextUrl.searchParams.get("y"));
  if (
    z === null ||
    x === null ||
    y === null ||
    z < 5 ||
    z > 14 ||
    x < 0 ||
    y < 0 ||
    x >= 1 << z ||
    y >= 1 << z ||
    !isWithinBangkokDemRegion(z, x, y)
  ) {
    logSecurityEvent("/api/terrain-tile", 400, ip, "invalid_tile_coords");
    return NextResponse.json({ error: "Invalid Bangkok terrain tile coordinates" }, { status: 400 });
  }

  const key = `${z}/${x}/${y}`;

  try {
    const { value: buf, hit } = await demCache.getOrFetch(key, async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const upstream = await fetch(`${TERRARIUM_BASE}/${z}/${x}/${y}.png`, {
          signal: controller.signal,
          redirect: "error",
          headers: { "User-Agent": "bangkok-envelope-dem/0.5" },
        });
        if (!upstream.ok) {
          throw new Error(`DEM upstream HTTP ${upstream.status}`);
        }
        const bytes = await readCappedBuffer(upstream, MAX_DEM_BYTES);
        if (!isPngBuffer(bytes)) {
          throw new Error("DEM upstream returned non-PNG payload");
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
        "Cache-Control": "public, max-age=86400",
        "X-DEM-Cache": hit ? "HIT" : "MISS",
      },
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const status = isAbort ? 504 : 502;
    logSecurityEvent(
      "/api/terrain-tile",
      status,
      ip,
      `upstream_failed:${key}:${err instanceof Error ? err.name : "unknown"}`
    );
    return NextResponse.json(
      { error: isAbort ? "DEM upstream timeout" : "DEM tile unavailable" },
      { status }
    );
  }
}

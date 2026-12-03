import { NextRequest, NextResponse } from "next/server";
import { getClientIp, verifySameOriginRequest } from "@/lib/scene-security";

const TERRARIUM_BASE = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";

const demBuckets = new Map<string, number[]>();
const DEM_WINDOW_MS = 60_000;
const DEM_MAX_REQ = 300;

const demCache = new Map<string, { buf: Buffer; ts: number }>();
const MAX_DEM_CACHE = 240;
const DEM_TTL_MS = 24 * 60 * 60 * 1000;

function allowDem(ip: string): boolean {
  const now = Date.now();
  const prev = (demBuckets.get(ip) || []).filter((t) => now - t < DEM_WINDOW_MS);
  if (prev.length >= DEM_MAX_REQ) {
    demBuckets.set(ip, prev);
    return false;
  }
  prev.push(now);
  demBuckets.set(ip, prev);
  return true;
}

export async function GET(req: NextRequest) {
  if (!verifySameOriginRequest(req)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const ip = getClientIp(req);
  if (!allowDem(ip)) {
    return NextResponse.json({ error: "Terrain tile rate limit exceeded" }, { status: 429 });
  }

  const z = Number(req.nextUrl.searchParams.get("z"));
  const x = Number(req.nextUrl.searchParams.get("x"));
  const y = Number(req.nextUrl.searchParams.get("y"));
  if (
    !Number.isInteger(z) ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    z < 0 ||
    z > 14 ||
    x < 0 ||
    y < 0 ||
    x >= 1 << z ||
    y >= 1 << z
  ) {
    return NextResponse.json({ error: "Invalid tile coordinates" }, { status: 400 });
  }

  const key = `${z}/${x}/${y}`;
  const hit = demCache.get(key);
  if (hit && Date.now() - hit.ts < DEM_TTL_MS) {
    return new NextResponse(new Uint8Array(hit.buf), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=86400",
        "X-DEM-Cache": "HIT",
      },
    });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const upstream = await fetch(`${TERRARIUM_BASE}/${z}/${x}/${y}.png`, {
      signal: controller.signal,
      headers: { "User-Agent": "bangkok-envelope-dem/0.5" },
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return NextResponse.json({ error: "DEM tile unavailable" }, { status: 502 });
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (demCache.size >= MAX_DEM_CACHE) {
      const oldest = demCache.keys().next().value;
      if (oldest) demCache.delete(oldest);
    }
    demCache.set(key, { buf, ts: Date.now() });

    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=86400",
        "X-DEM-Cache": "MISS",
      },
    });
  } catch {
    return NextResponse.json({ error: "DEM upstream timeout" }, { status: 504 });
  }
}

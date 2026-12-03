import { NextRequest, NextResponse } from "next/server";
import {
  createLruCache,
  createRateLimiter,
  getClientIp,
  logSecurityEvent,
  readCappedBuffer,
  verifySameOriginRequest,
} from "@/lib/scene-security";

export const runtime = "nodejs";

export interface KartaViewPhoto {
  id: string;
  lat: number;
  lng: number;
  heading: number;
  shotDate: string;
  imageUrl: string;
  thumbUrl: string;
  projection: string;
}

const BKK_MIN_LAT = 13.4;
const BKK_MAX_LAT = 14.05;
const BKK_MIN_LNG = 100.25;
const BKK_MAX_LNG = 101.05;
const MAX_KARTAVIEW_BYTES = 2 * 1024 * 1024;
const ALLOWED_IMAGE_HOST_SUFFIXES = [".kartaview.org", ".openstreetcam.org"];

const kartaLimiter = createRateLimiter(60, 60_000, 10_000);
const kartaCache = createLruCache<{
  photos: KartaViewPhoto[];
  source: string;
  totalFound: number;
}>(120, 60 * 60 * 1000);

function sanitizeKartaViewUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    const ok =
      host === "kartaview.org" ||
      host === "openstreetcam.org" ||
      ALLOWED_IMAGE_HOST_SUFFIXES.some((s) => host.endsWith(s));
    return ok ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  if (!verifySameOriginRequest(req)) {
    logSecurityEvent("/api/kartaview", 403, ip, "forbidden_origin");
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  if (!kartaLimiter.allow(ip)) {
    logSecurityEvent("/api/kartaview", 429, ip, "rate_limited");
    return NextResponse.json({ error: "KartaView rate limit exceeded" }, { status: 429 });
  }

  const rawLat = req.nextUrl.searchParams.get("lat");
  const rawLng = req.nextUrl.searchParams.get("lng");
  const lat = rawLat === null ? 13.8068 : rawLat.trim() === "" ? NaN : Number(rawLat);
  const lng = rawLng === null ? 100.5326 : rawLng.trim() === "" ? NaN : Number(rawLng);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < BKK_MIN_LAT ||
    lat > BKK_MAX_LAT ||
    lng < BKK_MIN_LNG ||
    lng > BKK_MAX_LNG
  ) {
    logSecurityEvent("/api/kartaview", 400, ip, "invalid_coordinates");
    return NextResponse.json(
      { photos: [], error: "Coordinates outside Greater Bangkok bounds" },
      { status: 400 }
    );
  }

  // Round to 3 decimals (~110m) to bound cache cardinality cleanly
  const rLat = Number(lat.toFixed(3));
  const rLng = Number(lng.toFixed(3));
  const cacheKey = `${rLat},${rLng}`;

  const radiusDeg = 0.0045; // ~500m radius
  const nwLat = (rLat + radiusDeg).toFixed(5);
  const nwLng = (rLng - radiusDeg).toFixed(5);
  const seLat = (rLat - radiusDeg).toFixed(5);
  const seLng = (rLng + radiusDeg).toFixed(5);
  const apiUrl = `https://api.kartaview.org/2.0/photo/?nwLat=${nwLat}&nwLng=${nwLng}&seLat=${seLat}&seLng=${seLng}&itemsPerPage=12&orderBy=id&orderDirection=desc`;

  try {
    const { value: payload } = await kartaCache.getOrFetch(cacheKey, async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const resp = await fetch(apiUrl, {
          signal: controller.signal,
          redirect: "error",
          headers: {
            Accept: "application/json",
            "User-Agent": "bangkok-envelope-studio/0.5",
          },
        });
        if (!resp.ok) {
          throw new Error(`KartaView HTTP ${resp.status}`);
        }
        const buf = await readCappedBuffer(resp, MAX_KARTAVIEW_BYTES);
        const json = JSON.parse(buf.toString("utf-8")) as {
          result?: { data?: Array<Record<string, unknown>> };
        };
        const rawList = Array.isArray(json?.result?.data) ? json.result.data : [];
        const photos: KartaViewPhoto[] = [];

        for (const item of rawList) {
          const img =
            sanitizeKartaViewUrl(item.imageProcUrl) ||
            sanitizeKartaViewUrl(item.imageLthUrl);
          if (!img) continue;
          const thumb =
            sanitizeKartaViewUrl(item.imageLthUrl) ||
            sanitizeKartaViewUrl(item.imageThUrl) ||
            img;
          photos.push({
            id: String(item.id ?? ""),
            lat: Number(item.lat ?? rLat),
            lng: Number(item.lng ?? rLng),
            heading: Number(item.heading ?? 0),
            shotDate: String(item.shotDate ?? "").slice(0, 10),
            imageUrl: img,
            thumbUrl: thumb,
            projection: String(item.projection ?? "PLANE"),
          });
          if (photos.length >= 6) break;
        }

        return {
          photos,
          source: "KartaView API 2.0 (CC BY-SA 4.0, zero-auth)",
          totalFound: rawList.length,
        };
      } finally {
        clearTimeout(timer);
      }
    });

    return NextResponse.json(payload, {
      status: 200,
      headers: { "Cache-Control": "private, max-age=3600" },
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const status = isAbort ? 504 : 502;
    logSecurityEvent(
      "/api/kartaview",
      status,
      ip,
      `upstream_failed:${err instanceof Error ? err.name : "unknown"}`
    );
    return NextResponse.json(
      {
        photos: [],
        error: isAbort
          ? "Street imagery service timed out"
          : "Street imagery temporarily unavailable",
      },
      { status }
    );
  }
}

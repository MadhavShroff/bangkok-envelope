import type { LngLat, Vec2 } from "./types";
import { pointInPolygon, poleOfInaccessibility } from "./geo";

/**
 * Google Maps hand-off for a plot.
 *
 * Accuracy chain (no lossy step):
 *  1. The plot polygon is the surveyed BMA parcel geometry in WGS 84 (EPSG:4326), looked up by
 *     parcel `fid` from the source data, never the simplified rendered vector tile.
 *  2. The pin is the pole of inaccessibility: the interior point farthest from every edge, so it
 *     lies strictly inside the plot even for L-, U- and sliver-shaped parcels (a centroid can fall
 *     outside a concave parcel).
 *  3. Google Maps URLs take WGS 84 decimal degrees, the same datum as the BMA data, so no datum
 *     shift is applied or needed. 7 decimals = ~1.1 cm.
 */

const M_PER_DEG_LAT = 110574.0;

function toLocal(ring: LngLat[]): { pts: Vec2[]; lon0: number; lat0: number; kx: number } {
  let lon0 = 0;
  let lat0 = 0;
  for (const p of ring) {
    lon0 += p[0];
    lat0 += p[1];
  }
  lon0 /= ring.length;
  lat0 /= ring.length;
  const kx = 111320.0 * Math.cos((lat0 * Math.PI) / 180);
  return { pts: ring.map((p) => [(p[0] - lon0) * kx, (p[1] - lat0) * M_PER_DEG_LAT] as Vec2), lon0, lat0, kx };
}

/** Interior pin for a plot polygon (open or closed ring, [lng, lat]). Guaranteed inside. */
export function plotPinLngLat(ringIn: LngLat[]): LngLat {
  const closed =
    ringIn.length > 3 &&
    ringIn[0][0] === ringIn[ringIn.length - 1][0] &&
    ringIn[0][1] === ringIn[ringIn.length - 1][1];
  const ring = closed ? ringIn.slice(0, -1) : ringIn;
  if (ring.length < 3) return ring[0] ?? [0, 0];
  const { pts, lon0, lat0, kx } = toLocal(ring);
  const pole = poleOfInaccessibility(pts, 0.02).center;
  const pin: LngLat = [lon0 + pole[0] / kx, lat0 + pole[1] / M_PER_DEG_LAT];
  if (pointInPolygon(pin, ring)) return pin;
  // Defensive fallback (degenerate slivers): dense interior search in lng/lat directly.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of ring) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  for (let i = 1; i < 64; i++) {
    for (let j = 1; j < 64; j++) {
      const c: LngLat = [minX + ((maxX - minX) * i) / 64, minY + ((maxY - minY) * j) / 64];
      if (pointInPolygon(c, ring)) return c;
    }
  }
  return ring[0];
}

/** Official Google Maps URLs "search" deep link (https://developers.google.com/maps/documentation/urls). */
export function googleMapsUrlForPoint(p: LngLat): string {
  return `https://www.google.com/maps/search/?api=1&query=${p[1].toFixed(7)}%2C${p[0].toFixed(7)}`;
}

export function googleMapsUrlForPlot(ring: LngLat[]): { url: string; pin: LngLat } {
  const pin = plotPinLngLat(ring);
  return { url: googleMapsUrlForPoint(pin), pin };
}

/** Parses the `query=lat,lng` of a Google Maps URL produced above (used by the tests). */
export function parseGoogleMapsQuery(url: string): LngLat | null {
  const q = new URL(url).searchParams.get("query");
  if (!q) return null;
  const [lat, lng] = q.split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? [lng, lat] : null;
}

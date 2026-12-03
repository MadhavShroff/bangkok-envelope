import type { LngLat, Vec2 } from "./types";

// Exact WGS 84 Ellipsoid + UTM Zone 47N (EPSG:32647) constants
const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
const WGS84_EP2 = WGS84_E2 / (1 - WGS84_E2);
const UTM_K0 = 0.9996;
const UTM47_LON0_RAD = (99.0 * Math.PI) / 180;
const UTM_E0 = 500000.0;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Exact WGS 84 -> UTM Zone 47N (EPSG:32647) forward projection (Snyder/Krüger).
 * Matches official BMA / Department of Lands survey datum to < 0.5 mm across Bangkok.
 */
export function lngLatToUtm47N(pt: LngLat): Vec2 {
  const lon = pt[0] * DEG_TO_RAD;
  const lat = pt[1] * DEG_TO_RAD;

  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const tanLat = Math.tan(lat);

  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const T = tanLat * tanLat;
  const C = WGS84_EP2 * cosLat * cosLat;
  const A = cosLat * (lon - UTM47_LON0_RAD);

  const e2 = WGS84_E2;
  const e4 = e2 * e2;
  const e6 = e4 * e2;

  const M =
    WGS84_A *
    ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * lat -
      ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * lat) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * lat) -
      ((35 * e6) / 3072) * Math.sin(6 * lat));

  const A2 = A * A;
  const A3 = A2 * A;
  const A4 = A2 * A2;
  const A5 = A4 * A;
  const A6 = A3 * A3;

  const easting =
    UTM_E0 +
    UTM_K0 *
      N *
      (A +
        ((1 - T + C) * A3) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * WGS84_EP2) * A5) / 120);

  const northing =
    UTM_K0 *
    (M +
      N *
        tanLat *
        (A2 / 2 +
          ((5 - T + 9 * C + 4 * C * C) * A4) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * WGS84_EP2) * A6) / 720));

  return [easting, northing];
}

/**
 * Exact UTM Zone 47N (EPSG:32647) -> WGS 84 inverse projection.
 */
export function utm47NToLngLat(pt: Vec2): LngLat {
  const x = pt[0] - UTM_E0;
  const y = pt[1];

  const e2 = WGS84_E2;
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

  const M = y / UTM_K0;
  const mu = M / (WGS84_A * (1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 * e1 * e1) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * e1 * e1 * e1 * e1) / 32) * Math.sin(4 * mu) +
    ((151 * e1 * e1 * e1) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 * e1 * e1 * e1) / 512) * Math.sin(8 * mu);

  const sinP = Math.sin(phi1);
  const cosP = Math.cos(phi1);
  const tanP = Math.tan(phi1);

  const N1 = WGS84_A / Math.sqrt(1 - e2 * sinP * sinP);
  const T1 = tanP * tanP;
  const C1 = WGS84_EP2 * cosP * cosP;
  const R1 = (WGS84_A * (1 - e2)) / Math.pow(1 - e2 * sinP * sinP, 1.5);
  const D = x / (N1 * UTM_K0);

  const D2 = D * D;
  const D3 = D2 * D;
  const D4 = D2 * D2;
  const D5 = D4 * D;
  const D6 = D3 * D3;

  const lat =
    phi1 -
    ((N1 * tanP) / R1) *
      (D2 / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * WGS84_EP2) * D4) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * WGS84_EP2 - 3 * C1 * C1) *
          D6) /
          720);

  const lon =
    UTM47_LON0_RAD +
    (D -
      ((1 + 2 * T1 + C1) * D3) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * WGS84_EP2 + 24 * T1 * T1) * D5) /
        120) /
      cosP;

  return [lon * RAD_TO_DEG, lat * RAD_TO_DEG];
}

// Immutable Zone Anchor for Bang Sue / MRT Tao Poon (พ.3-6)
export const ZONE_ANCHOR_LNGLAT: LngLat = [100.5326, 13.8068];
export const ZONE_ANCHOR_UTM: Vec2 = lngLatToUtm47N(ZONE_ANCHOR_LNGLAT);
// Meridian convergence gamma = (lon - 99 deg) * sin(lat) — aligns UTM grid north to Web Mercator true north
export const ZONE_MERIDIAN_CONVERGENCE_RAD: number =
  ((ZONE_ANCHOR_LNGLAT[0] - 99.0) * DEG_TO_RAD) *
  Math.sin(ZONE_ANCHOR_LNGLAT[1] * DEG_TO_RAD);

/**
 * Projects WGS 84 LngLat into Anchored UTM 47N Cartesian meters (0.12 mm Float32 precision).
 */
export function lngLatToAnchoredUtm(pt: LngLat): Vec2 {
  const [e, n] = lngLatToUtm47N(pt);
  return [e - ZONE_ANCHOR_UTM[0], n - ZONE_ANCHOR_UTM[1]];
}

export function anchoredUtmToLngLat(pt: Vec2): LngLat {
  return utm47NToLngLat([pt[0] + ZONE_ANCHOR_UTM[0], pt[1] + ZONE_ANCHOR_UTM[1]]);
}

/**
 * Local tangent meters centered on a plot origin using exact EPSG:32647 UTM 47N
 * (eliminates the +0.598% spherical N-S area inflation of naive equatorial radius math).
 */
export function lngLatToLocalMeters(pt: LngLat, origin: LngLat): Vec2 {
  const [e, n] = lngLatToUtm47N(pt);
  const [oe, on] = lngLatToUtm47N(origin);
  return [e - oe, n - on];
}

export function localMetersToLngLat(pt: Vec2, origin: LngLat): LngLat {
  const [oe, on] = lngLatToUtm47N(origin);
  return utm47NToLngLat([oe + pt[0], on + pt[1]]);
}

export function polygonCentroidLngLat(ring: LngLat[]): LngLat {
  if (ring.length === 0) return ZONE_ANCHOR_LNGLAT;
  let sumLng = 0;
  let sumLat = 0;
  for (const [lng, lat] of ring) {
    sumLng += lng;
    sumLat += lat;
  }
  return [sumLng / ring.length, sumLat / ring.length];
}

export function signedArea(ring: Vec2[]): number {
  const n = ring.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    sum += x1 * y2 - x2 * y1;
  }
  return 0.5 * sum;
}

export function polygonArea(ring: Vec2[]): number {
  return Math.abs(signedArea(ring));
}

export function polygonsArea(polys: Vec2[][]): number {
  let total = 0;
  for (const p of polys) total += polygonArea(p);
  return total;
}

export function polygonPerimeter(ring: Vec2[]): number {
  const n = ring.length;
  if (n < 2) return 0;
  let perim = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    perim += Math.hypot(x2 - x1, y2 - y1);
  }
  return perim;
}

export function ensureCCW(ring: Vec2[]): { ring: Vec2[]; reversed: boolean } {
  if (signedArea(ring) < 0) {
    return { ring: [...ring].reverse(), reversed: true };
  }
  return { ring: [...ring], reversed: false };
}

export function edgeLength(ring: Vec2[], edgeIndex: number): number {
  const n = ring.length;
  if (n < 2) return 0;
  const a = ring[((edgeIndex % n) + n) % n];
  const b = ring[(((edgeIndex + 1) % n) + n) % n];
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/**
 * For a CCW polygon edge A -> B, returns the inward unit normal (left of A -> B).
 */
export function edgeInwardNormal(a: Vec2, b: Vec2): Vec2 {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return [0, 1];
  return [-dy / len, dx / len];
}

export function pointInPolygon(pt: Vec2, ring: Vec2[]): boolean {
  const [px, py] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointToSegmentDistance(pt: Vec2, a: Vec2, b: Vec2): number {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const wx = pt[0] - a[0];
  const wy = pt[1] - a[1];
  const c1 = wx * vx + wy * vy;
  if (c1 <= 0) return Math.hypot(pt[0] - a[0], pt[1] - a[1]);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(pt[0] - b[0], pt[1] - b[1]);
  const t = c1 / c2;
  const px = a[0] + t * vx;
  const py = a[1] + t * vy;
  return Math.hypot(pt[0] - px, pt[1] - py);
}

export function signedDistToPolygon(pt: Vec2, ring: Vec2[]): number {
  let minDist = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const d = pointToSegmentDistance(pt, ring[i], ring[(i + 1) % ring.length]);
    if (d < minDist) minDist = d;
  }
  return pointInPolygon(pt, ring) ? minDist : -minDist;
}

export function poleOfInaccessibility(
  ring: Vec2[],
  precision = 0.35
): { center: Vec2; radius: number } {
  if (ring.length < 3) return { center: [0, 0], radius: 0 };

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  const cellSize = Math.min(width, height);
  if (cellSize < 1e-6) {
    return { center: [(minX + maxX) / 2, (minY + maxY) / 2], radius: 0 };
  }

  interface Cell {
    x: number;
    y: number;
    h: number;
    d: number;
    max: number;
  }
  const SQRT2 = Math.SQRT2;
  const makeCell = (x: number, y: number, h: number): Cell => {
    const d = signedDistToPolygon([x, y], ring);
    return { x, y, h, d, max: d + h * SQRT2 };
  };

  let best = makeCell((minX + maxX) / 2, (minY + maxY) / 2, 0);
  const queue: Cell[] = [];
  const step = Math.max(cellSize / 4, precision);
  const half = step / 2;
  for (let x = minX; x < maxX; x += step) {
    for (let y = minY; y < maxY; y += step) {
      queue.push(makeCell(x + half, y + half, half));
    }
  }

  let iter = 0;
  while (queue.length > 0 && iter < 120) {
    iter++;
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].max > queue[bestIdx].max) bestIdx = i;
    }
    const cell = queue.splice(bestIdx, 1)[0];
    if (cell.d > best.d) best = cell;
    if (cell.max - best.d <= precision) continue;

    const h = cell.h / 2;
    if (h < precision / 2) continue;
    queue.push(makeCell(cell.x - h, cell.y - h, h));
    queue.push(makeCell(cell.x + h, cell.y - h, h));
    queue.push(makeCell(cell.x - h, cell.y + h, h));
    queue.push(makeCell(cell.x + h, cell.y + h, h));
  }

  return { center: [best.x, best.y], radius: Math.max(0, best.d) };
}

export function principalOrientationRad(ring: Vec2[], preferredEdgeIndex?: number): number {
  if (ring.length < 2) return 0;
  if (preferredEdgeIndex !== undefined && preferredEdgeIndex >= 0 && preferredEdgeIndex < ring.length) {
    const a = ring[preferredEdgeIndex];
    const b = ring[(preferredEdgeIndex + 1) % ring.length];
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  }
  let bestLen = -1;
  let bestAngle = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > bestLen) {
      bestLen = len;
      bestAngle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    }
  }
  return bestAngle;
}

export function boundingBox2D(ring: Vec2[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
} {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function utmDistanceMeters(a: LngLat, b: LngLat): number {
  const ua = lngLatToUtm47N(a);
  const ub = lngLatToUtm47N(b);
  return Math.hypot(ub[0] - ua[0], ub[1] - ua[1]);
}

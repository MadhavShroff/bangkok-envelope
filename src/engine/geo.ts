import type { LngLat, Vec2 } from "./types";

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;

export function polygonCentroidLngLat(ring: LngLat[]): LngLat {
  if (ring.length === 0) return [100.5646, 13.7528];
  let sumLng = 0;
  let sumLat = 0;
  for (const [lng, lat] of ring) {
    sumLng += lng;
    sumLat += lat;
  }
  return [sumLng / ring.length, sumLat / ring.length];
}

export function lngLatToLocalMeters(pt: LngLat, origin: LngLat): Vec2 {
  const cosLat = Math.cos(origin[1] * DEG_TO_RAD);
  const x = (pt[0] - origin[0]) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const y = (pt[1] - origin[1]) * DEG_TO_RAD * EARTH_RADIUS_M;
  return [x, y];
}

export function localMetersToLngLat(pt: Vec2, origin: LngLat): LngLat {
  const cosLat = Math.cos(origin[1] * DEG_TO_RAD);
  const lng = origin[0] + pt[0] / (DEG_TO_RAD * EARTH_RADIUS_M * cosLat);
  const lat = origin[1] + pt[1] / (DEG_TO_RAD * EARTH_RADIUS_M);
  return [lng, lat];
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

/**
 * Polylabel-style Pole of Inaccessibility:
 * Finds the deepest interior point of an arbitrary (even deeply concave L/U) polygon
 * and its inscribed radius (half the maximum clear building width).
 */
export function poleOfInaccessibility(
  ring: Vec2[],
  precision = 0.25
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
  if (cellSize < 1e-6) return { center: [(minX + maxX) / 2, (minY + maxY) / 2], radius: 0 };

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

  // Start with centroid + bbox center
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
    // Pop cell with highest max potential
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

/**
 * Dominant edge orientation (weighted by edge length) for aligning facade bays & cores.
 */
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
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function haversineMeters(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * DEG_TO_RAD;
  const dLng = (b[0] - a[0]) * DEG_TO_RAD;
  const lat1 = a[1] * DEG_TO_RAD;
  const lat2 = b[1] * DEG_TO_RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

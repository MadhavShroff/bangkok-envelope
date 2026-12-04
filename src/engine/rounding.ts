import type { Vec2 } from "./types";

/**
 * Softens the vertical edges of a footprint for presentation.
 *
 * Every corner is replaced by `segs + 1` points on a quadratic Bézier arc whose control point is
 * the original corner. The tangent length is capped at 40% of each adjacent edge, so short edges
 * never self-intersect.
 *
 * - `convexOnly: true` (concept buildings): reflex corners are left sharp, so the rounded ring is
 *   always a SUBSET of the input ring and can never cross a legal setback or envelope line.
 * - Every corner always emits exactly `segs + 1` points (duplicates where nothing is rounded), so
 *   two rings with the same vertex count stay index-aligned for tapered extrusions.
 */
export function roundRingCorners(
  ring: Vec2[],
  radiusM: number,
  opts: { segs?: number; convexOnly?: boolean } = {}
): Vec2[] {
  const n = ring.length;
  const segs = Math.max(1, opts.segs ?? 3);
  if (n < 3 || !(radiusM > 0.01)) return ring;
  // Orientation (CCW positive) decides which corners are convex.
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  const ccw = area2 > 0;
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p = ring[(i - 1 + n) % n];
    const v = ring[i];
    const q = ring[(i + 1) % n];
    const ax = p[0] - v[0];
    const ay = p[1] - v[1];
    const bx = q[0] - v[0];
    const by = q[1] - v[1];
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    const cross = (v[0] - p[0]) * (q[1] - v[1]) - (v[1] - p[1]) * (q[0] - v[0]);
    const convex = ccw ? cross > 0 : cross < 0;
    const cosT = la > 1e-9 && lb > 1e-9 ? (ax * bx + ay * by) / (la * lb) : -1;
    const theta = Math.acos(Math.max(-1, Math.min(1, cosT))); // interior angle at v
    const nearlyStraight = theta > Math.PI - 0.12;
    if (la < 1e-6 || lb < 1e-6 || nearlyStraight || (opts.convexOnly && !convex)) {
      for (let k = 0; k <= segs; k++) out.push([v[0], v[1]]);
      continue;
    }
    const tangent = Math.min(radiusM / Math.tan(theta / 2), la * 0.4, lb * 0.4);
    const A: Vec2 = [v[0] + (ax / la) * tangent, v[1] + (ay / la) * tangent];
    const B: Vec2 = [v[0] + (bx / lb) * tangent, v[1] + (by / lb) * tangent];
    for (let k = 0; k <= segs; k++) {
      const s = k / segs;
      const w0 = (1 - s) * (1 - s);
      const w1 = 2 * (1 - s) * s;
      const w2 = s * s;
      out.push([w0 * A[0] + w1 * v[0] + w2 * B[0], w0 * A[1] + w1 * v[1] + w2 * B[1]]);
    }
  }
  return out;
}

/**
 * Per-vertex wall normals for an extruded ring: edges that meet at a shallow turn (an arc made by
 * `roundRingCorners`) share an averaged normal, so the rounded edge shades smoothly; sharp corners
 * keep crisp per-edge normals. Returns [startNormal, endNormal] for every edge i -> i+1.
 */
export function smoothEdgeNormals(ring: Vec2[], maxSmoothTurnRad = 0.75): Array<[Vec2, Vec2]> {
  const n = ring.length;
  const edgeN: Array<Vec2 | null> = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy);
    edgeN.push(l < 1e-6 ? null : [dy / l, -dx / l]);
  }
  // Fill degenerate (zero-length) edges with their nearest valid neighbour.
  const valid = (i: number): Vec2 | null => {
    for (let k = 0; k < n; k++) {
      const e = edgeN[(i - k + n) % n];
      if (e) return e;
    }
    return null;
  };
  const nextValid = (i: number): Vec2 | null => {
    for (let k = 1; k <= n; k++) {
      const e = edgeN[(i + k) % n];
      if (e) return e;
    }
    return null;
  };
  const out: Array<[Vec2, Vec2]> = [];
  for (let i = 0; i < n; i++) {
    const e = edgeN[i] ?? valid(i) ?? [1, 0];
    const prev = valid((i - 1 + n) % n) ?? e;
    const next = nextValid(i) ?? e;
    const blend = (x: Vec2, y: Vec2): Vec2 => {
      const turn = Math.acos(Math.max(-1, Math.min(1, x[0] * y[0] + x[1] * y[1])));
      if (turn > maxSmoothTurnRad) return x;
      const sx = x[0] + y[0];
      const sy = x[1] + y[1];
      const l = Math.hypot(sx, sy) || 1;
      return [sx / l, sy / l];
    };
    out.push([blend(e, prev), blend(e, next)]);
  }
  return out;
}

/**
 * Display copy of a BMA building feature with softened corners for MapLibre fill-extrusion.
 * Works in a local equirectangular metre frame around the first vertex (error < 1 mm over a
 * building footprint). Features below `minHeightM` and non-polygons are returned unchanged.
 */
export function roundBuildingFeatureForDisplay(
  f: GeoJSON.Feature,
  minHeightM = 23
): GeoJSON.Feature {
  const g = f.geometry;
  if (!g || g.type !== "Polygon" || !g.coordinates[0] || g.coordinates[0].length < 4) return f;
  const h = Number((f.properties as Record<string, unknown> | null)?.h ?? 0);
  if (!(h >= minHeightM)) return f;
  const raw = g.coordinates[0];
  const closed = raw[0][0] === raw[raw.length - 1][0] && raw[0][1] === raw[raw.length - 1][1];
  const pts = closed ? raw.slice(0, -1) : raw;
  const lon0 = pts[0][0];
  const lat0 = pts[0][1];
  const mPerDegLat = 110574.0;
  const mPerDegLon = 111320.0 * Math.cos((lat0 * Math.PI) / 180);
  const local: Vec2[] = pts.map((p) => [(p[0] - lon0) * mPerDegLon, (p[1] - lat0) * mPerDegLat]);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of local) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const r = presentationCornerRadius(h, Math.min(maxX - minX, maxY - minY), minHeightM);
  if (r <= 0) return f;
  const rounded = roundRingCorners(local, r);
  const ring = rounded.map(([x, y]) => [lon0 + x / mPerDegLon, lat0 + y / mPerDegLat]);
  ring.push(ring[0]);
  return { ...f, geometry: { type: "Polygon", coordinates: [ring, ...g.coordinates.slice(1)] } };
}

/**
 * Presentation corner radius: tiny, scaled by height and capped by footprint size.
 * `minHeightM` decides which buildings are softened (23 m = high-rise threshold by default).
 */
export function presentationCornerRadius(heightM: number, minSpanM: number, minHeightM = 23): number {
  if (heightM < minHeightM) return 0;
  const r = heightM >= 60 ? 1.6 : heightM >= 23 ? 1.0 : 0.6;
  return Math.min(r, Math.max(0, minSpanM * 0.12));
}

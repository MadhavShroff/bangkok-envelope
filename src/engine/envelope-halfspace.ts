import earcut from "earcut";
import type {
  EnvelopeMeshData,
  HalfSpacePlane3D,
  PlotInput,
  RuleEvaluation,
  Vec2,
  Vec3,
} from "./types";
import { edgeInwardNormal, polygonsArea } from "./geo";
import { applyPerEdgeSetbacks, convexHullCCW } from "./polygon-ops";

const EPS = 1e-5;

interface PolyhedronFace {
  verts: Vec3[];
  normal: Vec3;
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-12) return [0, 0, 1];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function faceNormal(verts: Vec3[]): Vec3 {
  if (verts.length < 3) return [0, 0, 1];
  // Newell's method for numerical stability
  let nx = 0,
    ny = 0,
    nz = 0;
  for (let i = 0; i < verts.length; i++) {
    const cur = verts[i];
    const nxt = verts[(i + 1) % verts.length];
    nx += (cur[1] - nxt[1]) * (cur[2] + nxt[2]);
    ny += (cur[2] - nxt[2]) * (cur[0] + nxt[0]);
    nz += (cur[0] - nxt[0]) * (cur[1] + nxt[1]);
  }
  return normalize3([nx, ny, nz]);
}

function samePoint3(a: Vec3, b: Vec3, tol = 1e-4): boolean {
  return (
    Math.abs(a[0] - b[0]) < tol &&
    Math.abs(a[1] - b[1]) < tol &&
    Math.abs(a[2] - b[2]) < tol
  );
}

/**
 * Hertel-Mehlhorn greedy convex merging on earcut triangles.
 * Reduces 2D convex piece count by 2x-3x while guaranteeing every piece is strictly convex.
 */
export function decomposeToConvex2D(
  ringCCW: Vec2[],
  mergeConvex = true
): Vec2[][] {
  if (ringCCW.length < 3) return [];
  const flat: number[] = [];
  for (const [x, y] of ringCCW) {
    flat.push(x, y);
  }
  const indices = earcut(flat, undefined, 2);
  if (indices.length < 3) return [];

  const polys: number[][] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    // Ensure CCW
    const a = ringCCW[tri[0]],
      b = ringCCW[tri[1]],
      c = ringCCW[tri[2]];
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(cross) < 1e-6) continue;
    polys.push(cross > 0 ? tri : [tri[0], tri[2], tri[1]]);
  }

  if (!mergeConvex || polys.length <= 1) {
    return polys.map((idxs) => idxs.map((idx) => ringCCW[idx]));
  }

  const isConvexIdx = (poly: number[]): boolean => {
    const m = poly.length;
    for (let i = 0; i < m; i++) {
      const p0 = ringCCW[poly[i]];
      const p1 = ringCCW[poly[(i + 1) % m]];
      const p2 = ringCCW[poly[(i + 2) % m]];
      const cr =
        (p1[0] - p0[0]) * (p2[1] - p1[1]) - (p1[1] - p0[1]) * (p2[0] - p1[0]);
      if (cr < -1e-6) return false;
    }
    return true;
  };

  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < polys.length; i++) {
      const pi = polys[i];
      for (let j = i + 1; j < polys.length; j++) {
        const pj = polys[j];
        // Find shared directed edge (u -> v in pi and v -> u in pj)
        for (let ei = 0; ei < pi.length; ei++) {
          const u = pi[ei];
          const v = pi[(ei + 1) % pi.length];
          for (let ej = 0; ej < pj.length; ej++) {
            if (pj[ej] === v && pj[(ej + 1) % pj.length] === u) {
              // Merge pi and pj across edge (u, v)
              const combined: number[] = [];
              for (let k = 1; k <= pi.length; k++) {
                combined.push(pi[(ei + k) % pi.length]);
              }
              // combined currently ends with u, starts with v; splice pj excluding v and u
              // Actually walk pi from (ei+1) around to ei, then pj from (ej+2) around to (ej-1)
              const ring: number[] = [];
              for (let k = 0; k < pi.length; k++) {
                ring.push(pi[(ei + 1 + k) % pi.length]);
              }
              // ring[0] = v, ring[last] = u
              for (let k = 2; k < pj.length; k++) {
                ring.push(pj[(ej + k) % pj.length]);
              }
              if (isConvexIdx(ring)) {
                polys[i] = ring;
                polys.splice(j, 1);
                merged = true;
                break outer;
              }
            }
          }
        }
      }
    }
  }

  return polys.map((idxs) => idxs.map((idx) => ringCCW[idx]));
}

/**
 * Builds an exact closed convex 3D prism from a CCW 2D convex polygon between zMin and zMax.
 */
function buildConvexPrism(poly2D: Vec2[], zMin: number, zMax: number): PolyhedronFace[] {
  const n = poly2D.length;
  const faces: PolyhedronFace[] = [];

  // Bottom face (CW when viewed from +Z so outward normal is -Z)
  const bottom: Vec3[] = [];
  for (let i = n - 1; i >= 0; i--) {
    bottom.push([poly2D[i][0], poly2D[i][1], zMin]);
  }
  faces.push({ verts: bottom, normal: [0, 0, -1] });

  // Top face (CCW viewed from +Z so outward normal is +Z)
  const top: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    top.push([poly2D[i][0], poly2D[i][1], zMax]);
  }
  faces.push({ verts: top, normal: [0, 0, 1] });

  // Side walls (outward normals)
  for (let i = 0; i < n; i++) {
    const a = poly2D[i];
    const b = poly2D[(i + 1) % n];
    const wall: Vec3[] = [
      [a[0], a[1], zMin],
      [b[0], b[1], zMin],
      [b[0], b[1], zMax],
      [a[0], a[1], zMax],
    ];
    faces.push({ verts: wall, normal: faceNormal(wall) });
  }

  return faces;
}

/**
 * Exact 3D Sutherland-Hodgman clipping of a closed convex polyhedron against
 * a single half-space: nx*x + ny*y + nz*z <= d.
 */
function clipConvexPolyhedronByPlane(
  faces: PolyhedronFace[],
  plane: HalfSpacePlane3D
): PolyhedronFace[] {
  if (faces.length === 0) return [];
  const { nx, ny, nz, d } = plane;
  const evalPt = (v: Vec3) => nx * v[0] + ny * v[1] + nz * v[2] - d;

  const newFaces: PolyhedronFace[] = [];
  const capPoints: Vec3[] = [];
  const planeNormal = normalize3([nx, ny, nz]);
  let hasCoplanarFace = false;

  for (const face of faces) {
    const verts = face.verts;
    const m = verts.length;
    if (m < 3) continue;

    const dists = verts.map(evalPt);
    let allOut = true;
    let allIn = true;
    let allOnPlane = true;
    for (const s of dists) {
      if (s <= EPS) allOut = false;
      if (s > EPS) allIn = false;
      if (Math.abs(s) > EPS) allOnPlane = false;
    }

    if (allOut) continue;
    if (allIn) {
      newFaces.push(face);
      if (allOnPlane && dot3(face.normal, planeNormal) > 0.999) {
        hasCoplanarFace = true;
      } else {
        for (let i = 0; i < m; i++) {
          if (Math.abs(dists[i]) <= EPS) capPoints.push(verts[i]);
        }
      }
      continue;
    }

    // Clip polygon against plane
    const clipped: Vec3[] = [];
    for (let i = 0; i < m; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % m];
      const da = dists[i];
      const db = dists[(i + 1) % m];
      const aIn = da <= EPS;
      const bIn = db <= EPS;

      if (aIn) clipped.push(a);
      if (aIn !== bIn) {
        const t = da / (da - db);
        const inter: Vec3 = [
          a[0] + t * (b[0] - a[0]),
          a[1] + t * (b[1] - a[1]),
          a[2] + t * (b[2] - a[2]),
        ];
        clipped.push(inter);
        capPoints.push(inter);
      } else if (Math.abs(da) <= EPS) {
        capPoints.push(a);
      }
    }

    // Deduplicate consecutive clipped vertices
    const dedup: Vec3[] = [];
    for (const v of clipped) {
      if (dedup.length === 0 || !samePoint3(dedup[dedup.length - 1], v)) {
        dedup.push(v);
      }
    }
    if (dedup.length >= 2 && samePoint3(dedup[0], dedup[dedup.length - 1])) {
      dedup.pop();
    }
    if (dedup.length >= 3) {
      newFaces.push({ verts: dedup, normal: face.normal });
    }
  }

  // Construct cap face on the cutting plane (outward normal = [nx, ny, nz])
  if (!hasCoplanarFace && capPoints.length >= 3) {
    const uniqueCap: Vec3[] = [];
    for (const p of capPoints) {
      if (!uniqueCap.some((q) => samePoint3(p, q, 1e-3))) {
        uniqueCap.push(p);
      }
    }
    if (uniqueCap.length >= 3) {
      // Compute centroid and sort radially around plane normal
      const c: Vec3 = [0, 0, 0];
      for (const p of uniqueCap) {
        c[0] += p[0];
        c[1] += p[1];
        c[2] += p[2];
      }
      c[0] /= uniqueCap.length;
      c[1] /= uniqueCap.length;
      c[2] /= uniqueCap.length;

      const n = planeNormal;
      const up: Vec3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const u = normalize3(cross3(up, n));
      const v = cross3(n, u);

      uniqueCap.sort((a, b) => {
        const da = sub3(a, c);
        const db = sub3(b, c);
        const angA = Math.atan2(dot3(da, v), dot3(da, u));
        const angB = Math.atan2(dot3(db, v), dot3(db, u));
        return angA - angB;
      });

      // Compute exact cap polygon area; skip degenerate grazing slices
      let capArea = 0;
      for (let k = 1; k < uniqueCap.length - 1; k++) {
        const cr = cross3(
          sub3(uniqueCap[k], uniqueCap[0]),
          sub3(uniqueCap[k + 1], uniqueCap[0])
        );
        capArea += 0.5 * Math.hypot(cr[0], cr[1], cr[2]);
      }
      if (capArea > 1e-4) {
        newFaces.push({ verts: uniqueCap, normal: n });
      }
    }
  }

  return newFaces;
}

/**
 * Builds the exact statutory 3D half-space planes for Bangkok MR 55 Cl. 44–46 (2:1 sky-exposure)
 * and flat height caps.
 */
export function buildBangkokSkyPlanes(
  input: PlotInput,
  plotLocalCCW: Vec2[],
  rules: RuleEvaluation,
  maxZ: number
): HalfSpacePlane3D[] {
  const planes: HalfSpacePlane3D[] = [
    { nx: 0, ny: 0, nz: 1, d: maxZ, label: `Height Ceiling (${maxZ.toFixed(1)}m)` },
  ];

  if (!input.ruleToggles.skyExposure2to1 || input.roadEdges.length === 0) {
    return planes;
  }

  // MR 55 Clause 46 (Corner lot at two unequal public roads):
  // If two roads have unequal width, the wider road's opposite edge governs.
  const n = plotLocalCCW.length;
  let maxW = 0;
  for (const re of input.roadEdges) {
    if (re.roadWidthM > maxW) maxW = re.roadWidthM;
  }
  const governingRoads = input.roadEdges.filter(
    (re) => re.roadWidthM >= maxW - 0.1
  );

  for (const re of governingRoads) {
    const idx = ((re.edgeIndex % n) + n) % n;
    const a = plotLocalCCW[idx];
    const b = plotLocalCCW[(idx + 1) % n];
    const [inX, inY] = edgeInwardNormal(a, b);
    // Constraint: z <= 2 * ((p - a)·n_in + W_road)
    // => (-inX)*x + (-inY)*y + 0.5*z <= W_road - (a·n_in)
    // Normalize plane vector so distances are Euclidean meters
    const rawLen = Math.hypot(-inX, -inY, 0.5);
    const nx = -inX / rawLen;
    const ny = -inY / rawLen;
    const nz = 0.5 / rawLen;
    const d = (re.roadWidthM - (a[0] * inX + a[1] * inY)) / rawLen;
    planes.push({
      nx,
      ny,
      nz,
      d,
      label: `2:1 Sky Plane (${re.roadName}, W=${re.roadWidthM.toFixed(1)}m)`,
    });
  }

  return planes;
}

/**
 * Generates visual translucent 2:1 cutting plane quads rising from the opposite edge of the road
 * across the plot, so the user sees the exact 63.43° geometric plane slicing the 3D envelope.
 */
function buildSkyPlaneVisualQuads(
  input: PlotInput,
  plotLocalCCW: Vec2[],
  maxH: number
): Float32Array {
  if (!input.ruleToggles.skyExposure2to1 || input.roadEdges.length === 0) {
    return new Float32Array(0);
  }
  const n = plotLocalCCW.length;
  let maxW = 0;
  for (const re of input.roadEdges) {
    if (re.roadWidthM > maxW) maxW = re.roadWidthM;
  }
  const governing = input.roadEdges.filter((re) => re.roadWidthM >= maxW - 0.1);
  const verts: number[] = [];

  const visualH = Math.min(Math.max(maxH + 8, 45), 210);
  for (const re of governing) {
    const idx = ((re.edgeIndex % n) + n) % n;
    const a = plotLocalCCW[idx];
    const b = plotLocalCCW[(idx + 1) % n];
    const [inX, inY] = edgeInwardNormal(a, b);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) continue;
    const tx = dx / len;
    const ty = dy / len;

    // Extend slightly beyond road edge on both ends for clear architectural diagram
    const pad = 6;
    const aExt: Vec2 = [a[0] - tx * pad, a[1] - ty * pad];
    const bExt: Vec2 = [b[0] + tx * pad, b[1] + ty * pad];

    // Opposite road edge at z = 0: offset OUTWARD by roadWidthM (-in)
    const p0: Vec3 = [
      aExt[0] - inX * re.roadWidthM,
      aExt[1] - inY * re.roadWidthM,
      0,
    ];
    const p1: Vec3 = [
      bExt[0] - inX * re.roadWidthM,
      bExt[1] - inY * re.roadWidthM,
      0,
    ];
    // Top edge at z = visualH: horizontal distance from opposite edge = visualH / 2
    const topShift = visualH / 2 - re.roadWidthM;
    const p2: Vec3 = [
      bExt[0] + inX * topShift,
      bExt[1] + inY * topShift,
      visualH,
    ];
    const p3: Vec3 = [
      aExt[0] + inX * topShift,
      aExt[1] + inY * topShift,
      visualH,
    ];

    verts.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
  }
  return new Float32Array(verts);
}

/**
 * Computes the complete analytical 3D allowable building envelope for Bangkok zoning.
 * Unifies the setback-valid envelope footprint(s) into a single strictly convex CCW hull
 * (`convexHullCCW`) and clips ONE convex 3D prism by the exact statutory half-space planes
 * (flat height ceiling + MR 55 Cl. 44–46 2:1 sky-exposure planes).
 *
 * Because a convex polyhedron clipped by half-spaces remains strictly convex, every rendered
 * face is exterior and every ridge edge (>= 15° dihedral) is a true exterior silhouette:
 * ZERO internal diagonal seams, ZERO overlapping sub-cells, and ZERO double-opacity walls.
 */
export function computeAnalyticalEnvelope(
  input: PlotInput,
  plotLocalCCW: Vec2[],
  rules: RuleEvaluation,
  options: { mergeConvex?: boolean } = {}
): EnvelopeMeshData {
  void options.mergeConvex;
  const n = plotLocalCCW.length;

  // Build per-edge ground setbacks for low/mid-rise (<23m)
  const roadEdgeSet = new Set(
    input.roadEdges.map((r) => ((r.edgeIndex % n) + n) % n)
  );
  const lowRiseEdgeSetbacks: number[] = [];
  for (let i = 0; i < n; i++) {
    lowRiseEdgeSetbacks.push(
      roadEdgeSet.has(i) ? rules.setbacks.frontM : rules.setbacks.sideRearMidM
    );
  }

  // Ground buildable footprint for low-rise (<23m)
  const groundBuildablePolygons = applyPerEdgeSetbacks(
    plotLocalCCW,
    lowRiseEdgeSetbacks
  );
  const groundBuildableAreaSqm = polygonsArea(groundBuildablePolygons);

  // High-rise buildable footprint (6m all-around fire perimeter + underground setback)
  const highRiseEdgeSetbacks = new Array<number>(n).fill(
    rules.setbacks.highRisePerimeterM
  );
  const highRiseBuildablePolygons = rules.highRiseAllowed
    ? applyPerEdgeSetbacks(plotLocalCCW, highRiseEdgeSetbacks)
    : [];
  const highRiseBuildableAreaSqm = polygonsArea(highRiseBuildablePolygons);

  // Align high-rise envelope viability with concept-generator.ts classifyBreakpoint:
  // If high-rise is allowed AND 6m fire perimeter retains >= 180 sqm and >= 20% of plot area,
  // build the high-rise legal envelope (0 .. maxHeightByLawM clipped by 2:1 plane).
  // Otherwise, build the <23m low-rise legal envelope on groundBuildablePolygons (0 .. 22.9m).
  const useHighRiseEnvelope =
    rules.highRiseAllowed &&
    highRiseBuildableAreaSqm >= 180 &&
    highRiseBuildableAreaSqm >= rules.plotAreaSqm * 0.2;

  const activePolys = useHighRiseEnvelope
    ? highRiseBuildablePolygons
    : groundBuildablePolygons;

  // True statutory vertical ceiling (MR 33 Cl. 2 / MR 55 Cl. 44-46) without artificial heuristic truncation:
  // - High-rise plots are bounded by `rules.maxHeightByLawM` and cleanly sliced by the 63.43° 2:1 plane.
  // - Low-rise plots are strictly capped at 22.9m (sub-23m threshold) and sliced by the 2:1 plane.
  const envelopeZMax = useHighRiseEnvelope
    ? rules.maxHeightByLawM
    : Math.min(rules.maxHeightByLawM, 22.9);

  const planes = buildBangkokSkyPlanes(input, plotLocalCCW, rules, envelopeZMax);

  // Merge all setback-valid footprint vertices into STRICTLY ONE convex CCW outer boundary
  // so there are ZERO internal diagonal partition lines and ZERO overlapping sub-prisms.
  const allActivePts: Vec2[] = [];
  for (const ring of activePolys) {
    for (const pt of ring) allActivePts.push(pt);
  }
  const unifiedHull = convexHullCCW(allActivePts);

  const posList: number[] = [];
  const normList: number[] = [];
  let volumeM3 = 0;
  let maxEnvelopeHeightM = 0;

  // Edge map collects boundary edges of the single clipped convex polyhedron
  const quant = (v: number) => Math.round(v * 200); // 5 mm tolerance
  const ptKey = (v: Vec3) => `${quant(v[0])},${quant(v[1])},${quant(v[2])}`;
  const edgeMap = new Map<
    string,
    { a: Vec3; b: Vec3; normals: Vec3[] }
  >();

  if (unifiedHull.length >= 3) {
    let faces = buildConvexPrism(unifiedHull, 0, envelopeZMax);
    for (const plane of planes) {
      faces = clipConvexPolyhedronByPlane(faces, plane);
      if (faces.length === 0) break;
    }

    for (const f of faces) {
      const verts = f.verts;
      const nrm = f.normal;
      // Fan triangulation of strictly convex 3D face (CCW outward winding)
      for (let k = 1; k < verts.length - 1; k++) {
        const v0 = verts[0];
        const v1 = verts[k];
        const v2 = verts[k + 1];
        posList.push(...v0, ...v1, ...v2);
        normList.push(...nrm, ...nrm, ...nrm);
        // Signed tetrahedron volume
        volumeM3 += dot3(v0, cross3(v1, v2)) / 6;
      }
      for (let k = 0; k < verts.length; k++) {
        const a = verts[k];
        const b = verts[(k + 1) % verts.length];
        if (a[2] > maxEnvelopeHeightM) maxEnvelopeHeightM = a[2];
        if (b[2] > maxEnvelopeHeightM) maxEnvelopeHeightM = b[2];

        const ka = ptKey(a);
        const kb = ptKey(b);
        if (ka === kb) continue;
        const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        const existing = edgeMap.get(ek);
        if (existing) {
          existing.normals.push(nrm);
        } else {
          edgeMap.set(ek, { a, b, normals: [nrm] });
        }
      }
    }
  }

  // Extract strictly exterior architectural crease edges (dihedral >= 15 deg)
  const edgeList: number[] = [];
  const cosThresh = Math.cos((15 * Math.PI) / 180);
  for (const entry of edgeMap.values()) {
    const ns = entry.normals;
    if (ns.length === 1) {
      edgeList.push(...entry.a, ...entry.b);
    } else if (ns.length === 2) {
      const d = dot3(ns[0], ns[1]);
      if (d <= cosThresh && d > -0.98) {
        edgeList.push(...entry.a, ...entry.b);
      }
    } else {
      let sharp = false;
      for (let i = 0; i < ns.length && !sharp; i++) {
        for (let j = i + 1; j < ns.length; j++) {
          const d = dot3(ns[i], ns[j]);
          if (d <= cosThresh && d > -0.98) {
            sharp = true;
            break;
          }
        }
      }
      if (sharp) edgeList.push(...entry.a, ...entry.b);
    }
  }

  const skyPlanePositions = buildSkyPlaneVisualQuads(
    input,
    plotLocalCCW,
    maxEnvelopeHeightM
  );

  return {
    positions: new Float32Array(posList),
    normals: new Float32Array(normList),
    edgePositions: new Float32Array(edgeList),
    skyPlanePositions,
    maxEnvelopeHeightM,
    envelopeVolumeM3: Math.abs(volumeM3),
    groundBuildablePolygons,
    groundBuildableAreaSqm,
    highRiseBuildablePolygons,
    highRiseBuildableAreaSqm,
    planes,
  };
}

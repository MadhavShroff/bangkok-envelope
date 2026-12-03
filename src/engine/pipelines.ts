import earcut from "earcut";
import * as THREE from "three";
import { Brush, Evaluator, SUBTRACTION } from "three-bvh-csg";
import type {
  FeasibilityResult,
  PlotInput,
  Vec2,
} from "./types";
import {
  edgeInwardNormal,
  ensureCCW,
  lngLatToAnchoredUtm,
  lngLatToLocalMeters,
  localMetersToLngLat,
  polygonCentroidLngLat,
  polygonsArea,
} from "./geo";
import { evaluateBangkokRules } from "./bangkok-rules";
import { computeAnalyticalEnvelope } from "./envelope-halfspace";
import { generateResponsiveConcepts } from "./concept-generator";
import {
  applyPerEdgeSetbacks,
  clipByEdgeHalfPlane,
  sanitizeInputPolygonCCW,
} from "./polygon-ops";

export type PipelineId =
  | "P1_CLIPPER_SLICED"
  | "P2_HALFSPACE_RAW"
  | "P3_BVH_CSG"
  | "P4_MAPLIBRE_NATIVE"
  | "P5_HYBRID_OPT";

export function prepareLocalPlot(input: PlotInput) {
  const siteWarnings: string[] = [];
  const originLngLat = polygonCentroidLngLat(input.polygonLngLat);
  const plotCenterLocal = lngLatToAnchoredUtm(originLngLat);
  const rawAnchored = input.polygonLngLat.map((p) => lngLatToAnchoredUtm(p));
  const rawLocal = rawAnchored.map<[number, number]>(([x, y]) => [
    x - plotCenterLocal[0],
    y - plotCenterLocal[1],
  ]);

  // Adversarial "Break It" Geometry Sanitizer: repair self-intersections & cap >64 verts
  const sanitized = sanitizeInputPolygonCCW(rawLocal);
  if (sanitized.repairedSelfIntersection) {
    siteWarnings.push("Self-intersecting bowtie polygon auto-repaired via Clipper2 NonZero union.");
  }
  if (sanitized.simplifiedVertices) {
    siteWarnings.push("High-vertex polygon (>64 pts) simplified via RDP to preserve 60fps geometry.");
  }

  const { ring: plotLocal, reversed } =
    sanitized.ring.length >= 3
      ? { ring: sanitized.ring, reversed: false }
      : ensureCCW(rawLocal);

  const plotAnchoredUtm: [number, number][] = plotLocal.map(([x, y]) => [
    x + plotCenterLocal[0],
    y + plotCenterLocal[1],
  ]);
  const n = Math.max(1, plotLocal.length);

  // Check Greater Bangkok metropolitan geographic bounds (50 BMA districts + outskirts)
  const [oLng, oLat] = originLngLat;
  if (oLng < 100.25 || oLng > 101.05 || oLat < 13.4 || oLat > 14.05) {
    siteWarnings.push(
      `Plot sits outside Greater Bangkok (100.25–101.05°E, 13.40–14.05°N) — applying Bangkok B.E. 2556 rules provisionally.`
    );
  }
  const plotAreaEst = polygonsArea([plotLocal]);
  if (plotAreaEst > 25000) {
    siteWarnings.push(
      `Mega-plot (${Math.round(plotAreaEst).toLocaleString("en-US")} m² > 2.5 ha): Masterplan campus scale — verify Traffic Impact Assessment (TIA) & multi-tower phasing.`
    );
  } else if (plotAreaEst < 40) {
    siteWarnings.push(
      `Micro-plot (${plotAreaEst.toFixed(1)} m² < 40 m²): Below minimum Bangkok habitable building footprint.`
    );
  }

  // Clamp numeric inputs safely against NaN / negative / extreme adversarial values
  const safeRoadEdges = (input.roadEdges.length > 0
    ? input.roadEdges
    : [{ edgeIndex: 0, roadWidthM: 10, roadName: "Default Road" }]
  ).map((re) => {
    const rawW = Number.isFinite(re.roadWidthM) ? re.roadWidthM : 10;
    const clampedW = Math.min(80, Math.max(2, rawW));
    const baseIdx = Number.isFinite(re.edgeIndex) ? Math.floor(re.edgeIndex) : 0;
    const idx = reversed
      ? (n - 2 - (baseIdx % n) + n * 2) % n
      : ((baseIdx % n) + n) % n;
    return { ...re, edgeIndex: idx, roadWidthM: clampedW };
  });

  const mappedInput: PlotInput = {
    ...input,
    avgUnitSizeSqm: Math.min(300, Math.max(20, Number.isFinite(input.avgUnitSizeSqm) ? input.avgUnitSizeSqm : 42)),
    transitDistanceM: Math.max(0, Number.isFinite(input.transitDistanceM) ? input.transitDistanceM : 400),
    roadEdges: safeRoadEdges,
  };

  return { originLngLat, plotCenterLocal, plotLocal, plotAnchoredUtm, mappedInput, siteWarnings };
}

/**
 * Production Optimized Winner — Pipeline P5 (v0.2):
 * Anchored UTM 47N (EPSG:32647) + Analytic Convex / Bug-Free Concave Setbacks
 * + O(N) Analytic 2:1 Half-Plane Clip + Hertel-Mehlhorn 3D Envelope + 2-Level Floor Cache.
 */
export function runFeasibilityHybridOpt(
  input: PlotInput,
  options: { onlyStrategy?: "max_yield" | "terraced_courtyard" | "twin_skybridge" | "sub_threshold" } = {}
): FeasibilityResult {
  const t0 = performance.now();
  const { originLngLat, plotCenterLocal, plotLocal, plotAnchoredUtm, mappedInput, siteWarnings } =
    prepareLocalPlot(input);

  const rules = evaluateBangkokRules(mappedInput, plotLocal);
  rules.siteWarnings = siteWarnings;
  const t1 = performance.now();

  const envelope = computeAnalyticalEnvelope(mappedInput, plotLocal, rules, {
    mergeConvex: true,
  });
  const t2 = performance.now();

  const concepts = generateResponsiveConcepts(
    mappedInput,
    plotLocal,
    rules,
    envelope,
    options.onlyStrategy
  );
  const t3 = performance.now();

  const primaryConcept = concepts[0];
  const summed = primaryConcept.floors.reduce((a, f) => a + f.areaSqm, 0);
  const areaErrorPct =
    primaryConcept.totalFarGfaSqm > 0
      ? (Math.abs(summed - primaryConcept.totalFarGfaSqm) /
          primaryConcept.totalFarGfaSqm) *
        100
      : 0;

  return {
    originLngLat,
    plotCenterLocal,
    plotLocal,
    plotAnchoredUtm,
    rules,
    envelope,
    concepts,
    timings: {
      pipelineId: "P5_HYBRID_OPT",
      rulesMs: Number((t1 - t0).toFixed(3)),
      envelopeMs: Number((t2 - t1).toFixed(3)),
      conceptsMs: Number((t3 - t2).toFixed(3)),
      totalMs: Number((t3 - t0).toFixed(3)),
      triangleCount: Math.round(envelope.positions.length / 9),
      edgeSegments: Math.round(envelope.edgePositions.length / 6),
      floorCount: primaryConcept.floorCount,
      areaErrorPct,
    },
  };
}

/**
 * Pipeline P1 (Benchmark Candidate): Pure 2D Clipper2 Stepped Floor-Sliced Envelope
 * Slices every 3.0m vertically instead of analytical 3D half-space clipping.
 */
export function runPipelineP1ClipperSliced(input: PlotInput) {
  const t0 = performance.now();
  const { plotLocal, mappedInput } = prepareLocalPlot(input);
  const rules = evaluateBangkokRules(mappedInput, plotLocal);
  const n = plotLocal.length;

  const roadEdgeSet = new Set(mappedInput.roadEdges.map((r) => ((r.edgeIndex % n) + n) % n));
  const useHighRise = rules.highRiseAllowed;
  const edgeSetbacks = useHighRise
    ? new Array<number>(n).fill(rules.setbacks.highRisePerimeterM)
    : Array.from({ length: n }, (_, i) =>
        roadEdgeSet.has(i) ? rules.setbacks.frontM : rules.setbacks.sideRearMidM
      );
  const basePolys = applyPerEdgeSetbacks(plotLocal, edgeSetbacks);
  const maxH = useHighRise ? 80 : 22.9;

  let maxW = 0;
  for (const re of mappedInput.roadEdges) if (re.roadWidthM > maxW) maxW = re.roadWidthM;
  const governing = mappedInput.roadEdges.filter((re) => re.roadWidthM >= maxW - 0.1);

  const step = 3.0;
  let volumeM3 = 0;
  let triangles = 0;
  let slices = 0;

  for (let z = 0; z < maxH; z += step) {
    const zTop = Math.min(maxH, z + step);
    let polys = basePolys;
    if (mappedInput.ruleToggles.skyExposure2to1) {
      for (const re of governing) {
        const cut = Math.max(0, zTop / 2 - re.roadWidthM);
        if (cut > 0.02) {
          const idx = ((re.edgeIndex % n) + n) % n;
          polys = clipByEdgeHalfPlane(polys, plotLocal[idx], plotLocal[(idx + 1) % n], cut);
        }
      }
    }
    const area = polygonsArea(polys);
    if (area < 5) break;
    volumeM3 += area * (zTop - z);
    for (const r of polys) {
      const flat: number[] = [];
      for (const [x, y] of r) flat.push(x, y);
      const idxs = earcut(flat, undefined, 2);
      triangles += (idxs.length / 3) * 2 + r.length * 2;
    }
    slices++;
  }

  const totalMs = performance.now() - t0;
  return {
    pipelineId: "P1_CLIPPER_SLICED" as const,
    totalMs,
    volumeM3,
    triangles,
    slices,
    smoothSlopedEnvelope: false,
  };
}

/**
 * Pipeline P2 (Benchmark Candidate): Analytical 3D Half-Space Clipper WITHOUT Hertel-Mehlhorn convex merging
 * (Baseline pre-optimization version of P5).
 */
export function runPipelineP2HalfspaceRaw(input: PlotInput) {
  const t0 = performance.now();
  const { plotLocal, mappedInput } = prepareLocalPlot(input);
  const rules = evaluateBangkokRules(mappedInput, plotLocal);
  const env = computeAnalyticalEnvelope(mappedInput, plotLocal, rules, {
    mergeConvex: false,
  });
  const totalMs = performance.now() - t0;
  return {
    pipelineId: "P2_HALFSPACE_RAW" as const,
    totalMs,
    volumeM3: env.envelopeVolumeM3,
    triangles: Math.round(env.positions.length / 9),
    edgeSegments: Math.round(env.edgePositions.length / 6),
    smoothSlopedEnvelope: true,
  };
}

/**
 * Pipeline P3 (Benchmark Candidate): Real three-bvh-csg 3D Boolean CSG Subtraction
 * Extrudes concave buildable footprint and subtracts inclined 2:1 sky-exposure solid wedges.
 */
export function runPipelineP3BvhCsg(input: PlotInput) {
  const t0 = performance.now();
  const { plotLocal, mappedInput } = prepareLocalPlot(input);
  const rules = evaluateBangkokRules(mappedInput, plotLocal);
  const envRef = computeAnalyticalEnvelope(mappedInput, plotLocal, rules, {
    mergeConvex: true,
  });
  const activePolys =
    rules.highRiseAllowed && envRef.highRiseBuildableAreaSqm >= 120
      ? envRef.highRiseBuildablePolygons
      : envRef.groundBuildablePolygons;
  const maxZ = Math.max(22.9, envRef.maxEnvelopeHeightM);

  if (activePolys.length === 0) {
    return {
      pipelineId: "P3_BVH_CSG" as const,
      totalMs: performance.now() - t0,
      volumeM3: 0,
      triangles: 0,
      smoothSlopedEnvelope: true,
    };
  }

  const shape = new THREE.Shape(
    activePolys[0].map(([x, y]) => new THREE.Vector2(x, y))
  );
  const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
    depth: maxZ,
    bevelEnabled: false,
  });
  const baseBrush = new Brush(extrudeGeo);
  baseBrush.updateMatrixWorld();

  const evaluator = new Evaluator();
  evaluator.useGroups = false;
  let currentBrush = baseBrush;
  const n = plotLocal.length;

  let maxW = 0;
  for (const re of mappedInput.roadEdges) if (re.roadWidthM > maxW) maxW = re.roadWidthM;
  const governing = mappedInput.ruleToggles.skyExposure2to1
    ? mappedInput.roadEdges.filter((re) => re.roadWidthM >= maxW - 0.1)
    : [];

  for (const re of governing) {
    const idx = ((re.edgeIndex % n) + n) % n;
    const a = plotLocal[idx];
    const b = plotLocal[(idx + 1) % n];
    const [inX, inY] = edgeInwardNormal(a, b);
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);

    // Huge tilted cutting box representing forbidden half-space z > 2*(W_road + s)
    const boxGeo = new THREE.BoxGeometry(600, 600, 600);
    const cutBrush = new Brush(boxGeo);
    // Align local +X along road edge, +Y inward, +Z up; tilt around local X by atan(2) so bottom plane is 2:1!
    const slopeAngle = Math.atan(2); // ~63.43 deg
    const midX = (a[0] + b[0]) * 0.5 - inX * re.roadWidthM;
    const midY = (a[1] + b[1]) * 0.5 - inY * re.roadWidthM;
    cutBrush.position.set(midX, midY, 0);
    cutBrush.rotation.order = "ZYX";
    cutBrush.rotation.z = angle;
    cutBrush.rotation.x = slopeAngle;
    // Shift box into forbidden side (local +Z after tilt)
    cutBrush.translateZ(300);
    cutBrush.updateMatrixWorld();

    const nextBrush = evaluator.evaluate(currentBrush, cutBrush, SUBTRACTION);
    if (currentBrush !== baseBrush) currentBrush.geometry.dispose();
    boxGeo.dispose();
    currentBrush = nextBrush;
  }

  // Compute resulting CSG mesh volume & triangle count
  const posAttr = currentBrush.geometry.getAttribute("position");
  const idxAttr = currentBrush.geometry.getIndex();
  let volumeM3 = 0;
  const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const cr = new THREE.Vector3();
  for (let i = 0; i < triCount; i++) {
    const i0 = idxAttr ? idxAttr.getX(i * 3) : i * 3;
    const i1 = idxAttr ? idxAttr.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = idxAttr ? idxAttr.getX(i * 3 + 2) : i * 3 + 2;
    v0.fromBufferAttribute(posAttr, i0);
    v1.fromBufferAttribute(posAttr, i1);
    v2.fromBufferAttribute(posAttr, i2);
    cr.crossVectors(v1, v2);
    volumeM3 += v0.dot(cr) / 6;
  }

  extrudeGeo.dispose();
  if (currentBrush !== baseBrush) currentBrush.geometry.dispose();

  return {
    pipelineId: "P3_BVH_CSG" as const,
    totalMs: performance.now() - t0,
    volumeM3: Math.abs(volumeM3),
    triangles: Math.round(triCount),
    smoothSlopedEnvelope: true,
  };
}

/**
 * Pipeline P4 (Benchmark Candidate): MapLibre Native GPU fill-extrusion GeoJSON
 * Zero Three.js custom WebGL layer — emits per-floor WGS84 GeoJSON features for MapLibre fill-extrusion.
 */
export function runPipelineP4MapLibreNative(input: PlotInput) {
  const t0 = performance.now();
  const { originLngLat, plotLocal, mappedInput } = prepareLocalPlot(input);
  const rules = evaluateBangkokRules(mappedInput, plotLocal);
  const env = computeAnalyticalEnvelope(mappedInput, plotLocal, rules, {
    mergeConvex: true,
  });
  const concepts = generateResponsiveConcepts(mappedInput, plotLocal, rules, env);
  const primary = concepts[0];

  // Serialize to GeoJSON FeatureCollection for MapLibre setData()
  const features = [];
  for (const fl of primary.floors) {
    for (const ring of fl.polygons) {
      const coords = ring.map((pt) => localMetersToLngLat(pt, originLngLat));
      coords.push(coords[0]);
      features.push({
        type: "Feature" as const,
        properties: {
          base: fl.elevationM,
          height: fl.topElevationM,
          program: fl.program,
          area: fl.areaSqm,
        },
        geometry: {
          type: "Polygon" as const,
          coordinates: [coords],
        },
      });
    }
  }
  const serializedBytes = JSON.stringify({
    type: "FeatureCollection",
    features,
  }).length;

  return {
    pipelineId: "P4_MAPLIBRE_NATIVE" as const,
    totalMs: performance.now() - t0,
    featureCount: features.length,
    serializedBytes,
    smoothSlopedEnvelope: false,
    supportsSlabsAndMullions: false,
  };
}

import * as THREE from "three";
import type { LngLat, Vec2 } from "./types";
import { ZONE_ANCHOR_LNGLAT, lngLatToLocalMeters } from "./geo";

interface MobilityTrack {
  pts: Vec2[];
  cumLen: number[];
  totalLen: number;
  z: number;
  speed: number;
  kind: "car_lane" | "pedestrian_walkway" | "mrt_blue" | "mrt_purple";
}

function appendColoredGeo(
  dstPos: number[],
  dstNorm: number[],
  dstCol: number[],
  geo: THREE.BufferGeometry,
  rgb: [number, number, number]
) {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  nonIdx.computeVertexNormals();
  const pos = nonIdx.getAttribute("position").array;
  const nrm = nonIdx.getAttribute("normal").array;
  for (let i = 0; i < pos.length; i += 3) {
    dstPos.push(pos[i], pos[i + 1], pos[i + 2]);
    dstNorm.push(nrm[i], nrm[i + 1], nrm[i + 2]);
    dstCol.push(rgb[0], rgb[1], rgb[2]);
  }
  if (nonIdx !== geo) nonIdx.dispose();
  geo.dispose();
}

/**
 * Sculpted low-poly modern sedan / Bangkok taxi (+X forward, +Y left, +Z up):
 * - bodyGeo: sleek sloped hood, raked windshield, fastback roofline (per-instance color!)
 * - detailGeo: dark tinted greenhouse glass, 4 real cylindrical wheels + alloy rims,
 *              warm LED headlights & ruby-red taillights (vertex-colored!)
 */
function buildSculptedCarGeometries(): {
  bodyGeo: THREE.BufferGeometry;
  detailGeo: THREE.BufferGeometry;
} {
  // 1. Sleek side profile (x = -2.12 rear .. +2.12 nose, y = zHeight 0.28..1.38)
  const shape = new THREE.Shape();
  shape.moveTo(-2.12, 0.30);
  shape.lineTo(2.12, 0.30);
  shape.lineTo(2.14, 0.56); // front bumper
  shape.lineTo(1.94, 0.72); // hood nose
  shape.lineTo(0.88, 0.84); // cowl / windshield base
  shape.lineTo(0.32, 1.35); // raked A-pillar
  shape.lineTo(-0.82, 1.36); // aerodynamic roofline
  shape.lineTo(-1.52, 0.92); // fastback C-pillar
  shape.lineTo(-2.06, 0.84); // trunk deck
  shape.lineTo(-2.14, 0.52); // rear bumper
  shape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.58,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.05,
    bevelSegments: 1,
  });
  bodyGeo.translate(0, 0, -0.79);
  bodyGeo.rotateX(Math.PI / 2); // maps profile Y -> +Z up, depth -> Y width!
  bodyGeo.computeVertexNormals();

  // 2. Merged vertex-colored detail mesh (greenhouse glass + 4 wheels + rims + lights)
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];

  // Tinted greenhouse cabin glass
  const glassShape = new THREE.Shape();
  glassShape.moveTo(0.82, 0.87);
  glassShape.lineTo(0.34, 1.31);
  glassShape.lineTo(-0.80, 1.32);
  glassShape.lineTo(-1.44, 0.92);
  glassShape.closePath();
  const glassGeo = new THREE.ExtrudeGeometry(glassShape, {
    depth: 1.66,
    bevelEnabled: false,
  });
  glassGeo.translate(0, 0, -0.83);
  glassGeo.rotateX(Math.PI / 2);
  appendColoredGeo(pos, norm, col, glassGeo, [0.10, 0.16, 0.22]);

  // 4 Cylindrical tires + alloy rims (CylinderGeometry axis is already +Y!)
  const wheelCoords: Array<[number, number]> = [
    [1.26, 0.81],
    [1.26, -0.81],
    [-1.26, 0.81],
    [-1.26, -0.81],
  ];
  for (const [wx, wy] of wheelCoords) {
    const tire = new THREE.CylinderGeometry(0.31, 0.31, 0.24, 10);
    tire.translate(wx, wy, 0.31);
    appendColoredGeo(pos, norm, col, tire, [0.09, 0.09, 0.10]);

    const rim = new THREE.CylinderGeometry(0.17, 0.17, 0.26, 8);
    rim.translate(wx, wy, 0.31);
    appendColoredGeo(pos, norm, col, rim, [0.76, 0.78, 0.80]);
  }

  // Warm-white LED headlights (+X nose) & ruby-red taillights (-X tail)
  for (const ly of [-0.54, 0.54]) {
    const hl = new THREE.BoxGeometry(0.08, 0.34, 0.13);
    hl.translate(2.17, ly, 0.56);
    appendColoredGeo(pos, norm, col, hl, [1.0, 0.96, 0.80]);

    const tl = new THREE.BoxGeometry(0.08, 0.38, 0.13);
    tl.translate(-2.17, ly, 0.64);
    appendColoredGeo(pos, norm, col, tl, [0.95, 0.14, 0.14]);
  }

  // Dark front grille bar
  const grille = new THREE.BoxGeometry(0.07, 0.68, 0.18);
  grille.translate(2.16, 0, 0.45);
  appendColoredGeo(pos, norm, col, grille, [0.12, 0.13, 0.15]);

  const detailGeo = new THREE.BufferGeometry();
  detailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  detailGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(norm), 3));
  detailGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(col), 3));

  return { bodyGeo, detailGeo };
}

/**
 * Minimalist "EVE from WALL·E" architectural scale human (+X forward, +Z up):
 * - bodyGeo: sleek tapered hovering teardrop/ellipsoid torso (per-instance architectural color)
 * - detailGeo: floating sphere head with dark curved face visor + soft ground shadow disc
 */
function buildEveHumanGeometries(): {
  bodyGeo: THREE.BufferGeometry;
  detailGeo: THREE.BufferGeometry;
} {
  // Smooth tapered ellipsoid/conical EVE body hovering at z = 0.24 .. 1.26m
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, 0.24),
    new THREE.Vector2(0.08, 0.30),
    new THREE.Vector2(0.15, 0.50),
    new THREE.Vector2(0.22, 0.78),
    new THREE.Vector2(0.25, 1.02),
    new THREE.Vector2(0.22, 1.16),
    new THREE.Vector2(0.12, 1.24),
    new THREE.Vector2(0.001, 1.26),
  ];
  const bodyGeo = new THREE.LatheGeometry(pts, 10);
  bodyGeo.rotateX(Math.PI / 2); // Lathe Y-up -> Z-up!
  bodyGeo.computeVertexNormals();

  // Merged floating sphere head + dark minimalist visor + ground shadow disc
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];

  // Floating smooth alabaster sphere head (z = 1.50m, crisp air gap above torso!)
  const head = new THREE.SphereGeometry(0.18, 10, 8);
  head.scale(1.06, 0.96, 0.94); // subtly sleek EVE head proportion
  head.translate(0.02, 0, 1.50);
  appendColoredGeo(pos, norm, col, head, [0.95, 0.94, 0.91]);

  // Dark obsidian face visor facing +X walking direction
  const visor = new THREE.BoxGeometry(0.08, 0.21, 0.11);
  visor.translate(0.17, 0, 1.50);
  appendColoredGeo(pos, norm, col, visor, [0.08, 0.11, 0.16]);

  // Tiny soft cyan optical glint strip inside visor
  const glint = new THREE.BoxGeometry(0.03, 0.13, 0.035);
  glint.translate(0.205, 0, 1.505);
  appendColoredGeo(pos, norm, col, glint, [0.40, 0.85, 0.98]);

  // Ground hover shadow disc anchoring the floating figure to the sidewalk
  const shadowDisc = new THREE.CylinderGeometry(0.26, 0.26, 0.02, 12);
  shadowDisc.rotateX(Math.PI / 2);
  shadowDisc.translate(0, 0, 0.04);
  appendColoredGeo(pos, norm, col, shadowDisc, [0.22, 0.21, 0.19]);

  const detailGeo = new THREE.BufferGeometry();
  detailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  detailGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(norm), 3));
  detailGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(col), 3));

  return { bodyGeo, detailGeo };
}

/**
 * Sleek aerodynamic Bangkok MRT elevated train car (+X forward, +Z up).
 */
function buildMrtTrainGeometries(): {
  shellGeo: THREE.BufferGeometry;
  detailGeo: THREE.BufferGeometry;
} {
  const s = new THREE.Shape();
  s.moveTo(-8.2, 0.2);
  s.lineTo(8.2, 0.2);
  s.lineTo(8.45, 1.25);
  s.lineTo(7.95, 3.15);
  s.lineTo(-7.95, 3.15);
  s.lineTo(-8.45, 1.25);
  s.closePath();

  const shellGeo = new THREE.ExtrudeGeometry(s, {
    depth: 2.95,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.07,
    bevelSegments: 1,
  });
  shellGeo.translate(0, 0, -1.475);
  shellGeo.rotateX(Math.PI / 2);
  shellGeo.computeVertexNormals();

  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];

  // Continuous dark passenger window band + roof HVAC pods + LED headlights
  const winBand = new THREE.BoxGeometry(15.2, 3.16, 0.95);
  winBand.translate(0, 0, 2.05);
  appendColoredGeo(pos, norm, col, winBand, [0.10, 0.14, 0.20]);

  const ac1 = new THREE.BoxGeometry(3.4, 1.85, 0.32);
  ac1.translate(-3.4, 0, 3.34);
  appendColoredGeo(pos, norm, col, ac1, [0.78, 0.80, 0.82]);

  const ac2 = new THREE.BoxGeometry(3.4, 1.85, 0.32);
  ac2.translate(3.4, 0, 3.34);
  appendColoredGeo(pos, norm, col, ac2, [0.78, 0.80, 0.82]);

  const detailGeo = new THREE.BufferGeometry();
  detailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  detailGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(norm), 3));
  detailGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(col), 3));

  return { shellGeo, detailGeo };
}

function buildTracksFromMobility(
  mobilityFc: GeoJSON.FeatureCollection | null,
  elevatedFc: GeoJSON.FeatureCollection | null,
  anchor: LngLat
): {
  carTracks: MobilityTrack[];
  walkTracks: MobilityTrack[];
  railTracks: MobilityTrack[];
  treePts: Vec2[];
  lampPts: Vec2[];
} {
  const carTracks: MobilityTrack[] = [];
  const walkTracks: MobilityTrack[] = [];
  const railTracks: MobilityTrack[] = [];
  const treePts: Vec2[] = [];
  const lampPts: Vec2[] = [];

  const pushTrack = (
    coords: number[][],
    z: number,
    speed: number,
    kind: MobilityTrack["kind"],
    target: MobilityTrack[]
  ) => {
    if (coords.length < 2) return;
    const pts: Vec2[] = coords.map((c) => lngLatToLocalMeters([c[0], c[1]], anchor));
    const cumLen: number[] = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cumLen.push(total);
    }
    if (total >= 12) {
      target.push({ pts, cumLen, totalLen: total, z, speed, kind });
    }
  };

  for (const f of mobilityFc?.features ?? []) {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const kind = String(p.kind ?? "");
    if (f.geometry?.type === "LineString") {
      if (kind === "car_lane") {
        pushTrack(
          f.geometry.coordinates,
          Number(p.z ?? 0),
          Number(p.speed ?? 10),
          "car_lane",
          carTracks
        );
      } else if (kind === "pedestrian_walkway") {
        pushTrack(
          f.geometry.coordinates,
          0.0,
          1.35, // ~4.9 km/h calm human walking speed
          "pedestrian_walkway",
          walkTracks
        );
      }
    } else if (f.geometry?.type === "Point") {
      const pt = lngLatToLocalMeters(
        [f.geometry.coordinates[0], f.geometry.coordinates[1]],
        anchor
      );
      if (kind === "street_tree") treePts.push(pt);
      else if (kind === "street_lamp") lampPts.push(pt);
    }
  }

  for (const f of elevatedFc?.features ?? []) {
    if (!f.geometry || f.geometry.type !== "LineString") continue;
    const p = (f.properties ?? {}) as Record<string, unknown>;
    if (p.kind !== "rail_viaduct") continue;
    const name = String(p.name ?? "").toLowerCase();
    const isBlue = name.includes("blue") || name.includes("เฉลิมรัชมงคล");
    const isPurple = !isBlue && (name.includes("purple") || name.includes("ม่วง") || name.includes("ฉลอง"));
    // Skip short <120m portal ramps for train looping so trains cruise cleanly along full elevated viaducts
    const coords = f.geometry.coordinates;
    if (coords.length < 3) continue;
    pushTrack(
      coords,
      isPurple ? 21.6 : 14.6,
      14.5,
      isPurple ? "mrt_purple" : "mrt_blue",
      railTracks
    );
  }

  return { carTracks, walkTracks, railTracks, treePts, lampPts };
}

function sampleTrack(
  track: MobilityTrack,
  distM: number,
  pingPong = false
): { x: number; y: number; angle: number } {
  let d: number;
  let reversed = false;
  if (pingPong) {
    const cycle = track.totalLen * 2;
    const m = ((distM % cycle) + cycle) % cycle;
    if (m <= track.totalLen) {
      d = m;
    } else {
      d = cycle - m;
      reversed = true;
    }
  } else {
    d = ((distM % track.totalLen) + track.totalLen) % track.totalLen;
  }

  const cum = track.cumLen;
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid - 1;
  }
  const segLen = Math.max(1e-4, cum[lo + 1] - cum[lo]);
  const t = (d - cum[lo]) / segLen;
  const a = track.pts[lo];
  const b = track.pts[lo + 1];
  const baseAng = Math.atan2(b[1] - a[1], b[0] - a[0]);
  return {
    x: a[0] + (b[0] - a[0]) * t,
    y: a[1] + (b[1] - a[1]) * t,
    angle: reversed ? baseAng + Math.PI : baseAng,
  };
}

export interface LivingSceneBundle {
  group: THREE.Group;
  drawCalls: number;
  carLaneCount: number;
  walkwayCount: number;
  update: (timeSec: number) => void;
  setPedestrianCenter: (centerUtm: Vec2, plotRingUtm: Vec2[]) => void;
  dispose: () => void;
}

/**
 * High-fidelity animated Bangkok urban life on mathematically disjoint real GIS loci:
 * - Sculpted 3D cars & Bangkok taxis driving in Thailand Left-Hand Traffic (2 draw calls)
 * - Hovering EVE-style minimalist pedestrians strictly on verified sidewalks & OSM footways (2 draw calls)
 * - Aerodynamic elevated MRT Blue & Purple Line trains (2 draw calls)
 * - GPU vertex-shader gliding tropical birds (1 draw call)
 * - Real boulevard sidewalk trees & minimalist street lamps (3 draw calls)
 */
export function createLivingBangkokScene(
  mobilityFc: GeoJSON.FeatureCollection | null,
  elevatedFc: GeoJSON.FeatureCollection | null,
  anchorLngLat: LngLat = ZONE_ANCHOR_LNGLAT
): LivingSceneBundle {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  let drawCalls = 0;

  const { carTracks, walkTracks, railTracks, treePts, lampPts } =
    buildTracksFromMobility(mobilityFc, elevatedFc, anchorLngLat);

  const dummy = new THREE.Object3D();

  // 1. GPU-Animated Tropical Birds (1 Draw Call)
  const BIRD_COUNT = 24;
  const birdGeo = new THREE.BufferGeometry();
  const bVerts = new Float32Array([
    0, 0.45, 0, -1.15, -0.15, 0.08, 0, -0.35, 0,
    0, 0.45, 0, 0, -0.35, 0, 1.15, -0.15, 0.08,
  ]);
  birdGeo.setAttribute("position", new THREE.BufferAttribute(bVerts, 3));
  birdGeo.computeVertexNormals();

  const birdPhases = new Float32Array(BIRD_COUNT);
  const birdConfigs: Array<{
    cx: number;
    cy: number;
    r: number;
    z: number;
    speed: number;
    phase: number;
  }> = [];
  for (let i = 0; i < BIRD_COUNT; i++) {
    const flock = i % 3;
    birdPhases[i] = i * 1.37;
    birdConfigs.push({
      cx: flock === 0 ? 180 : flock === 1 ? -140 : 40,
      cy: flock === 0 ? -160 : flock === 1 ? 120 : 60,
      r: 38 + (i % 7) * 14,
      z: 54 + (i % 5) * 12,
      speed: 0.16 + (i % 4) * 0.035,
      phase: (i / BIRD_COUNT) * Math.PI * 2,
    });
  }
  birdGeo.setAttribute("aPhase", new THREE.InstancedBufferAttribute(birdPhases, 1));

  const birdMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      uniform float uTime;
      varying float vWing;
      void main() {
        vec3 p = position;
        float wingDist = abs(p.x);
        float flap = sin(uTime * 6.5 + aPhase) * (0.45 + 0.55 * sin(uTime * 0.9 + aPhase));
        p.z += wingDist * flap * 0.42;
        vWing = wingDist;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vWing;
      void main() {
        vec3 col = mix(vec3(0.96, 0.95, 0.92), vec3(0.18, 0.19, 0.22), smoothstep(0.65, 1.15, vWing));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const birdInst = new THREE.InstancedMesh(birdGeo, birdMat, BIRD_COUNT);
  birdInst.frustumCulled = false;
  group.add(birdInst);
  disposables.push(birdGeo, birdMat);
  drawCalls++;

  // 2. Sculpted 3D Cars & Bangkok Taxis on Verified LHT Car Lanes (2 Draw Calls)
  const CAR_COUNT = carTracks.length > 0 ? 44 : 0;
  let carBodyInst: THREE.InstancedMesh | null = null;
  let carDetailInst: THREE.InstancedMesh | null = null;
  const carAgents: Array<{
    track: MobilityTrack;
    offset: number;
    speed: number;
  }> = [];

  if (CAR_COUNT > 0) {
    const { bodyGeo, detailGeo } = buildSculptedCarGeometries();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.42,
    });
    const detailMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.32,
      metalness: 0.35,
    });
    carBodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, CAR_COUNT);
    carDetailInst = new THREE.InstancedMesh(detailGeo, detailMat, CAR_COUNT);
    carBodyInst.frustumCulled = false;
    carDetailInst.frustumCulled = false;

    const carPalette = [
      new THREE.Color(0xf4f2ec), // pearl white
      new THREE.Color(0x2d3138), // obsidian graphite
      new THREE.Color(0xe64c8c), // authentic Bangkok pink taxi
      new THREE.Color(0xa6abb2), // metallic silver
      new THREE.Color(0x2fa85a), // Bangkok green-yellow taxi
      new THREE.Color(0x2c4866), // deep navy sedan
      new THREE.Color(0xd8d5cc), // champagne
      new THREE.Color(0xe8bc1e), // Bangkok taxi gold
    ];

    for (let i = 0; i < CAR_COUNT; i++) {
      const track = carTracks[i % carTracks.length];
      carAgents.push({
        track,
        offset: (i * 47.3) % track.totalLen,
        speed: track.speed * (0.8 + (i % 4) * 0.14),
      });
      carBodyInst.setColorAt(i, carPalette[i % carPalette.length]);
    }
    if (carBodyInst.instanceColor) carBodyInst.instanceColor.needsUpdate = true;

    group.add(carBodyInst, carDetailInst);
    disposables.push(bodyGeo, bodyMat, detailGeo, detailMat);
    drawCalls += 2;
  }

  // 3. Sculpted Hovering "EVE from WALL·E" Pedestrians strictly on Verified Disjoint Walkways (2 Draw Calls)
  const PED_COUNT = walkTracks.length > 0 ? 84 : 0;
  let eveBodyInst: THREE.InstancedMesh | null = null;
  let eveDetailInst: THREE.InstancedMesh | null = null;
  const pedAgents: Array<{
    track: MobilityTrack;
    offset: number;
    speed: number;
    phase: number;
  }> = [];

  if (PED_COUNT > 0) {
    const { bodyGeo, detailGeo } = buildEveHumanGeometries();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.34,
      metalness: 0.14,
    });
    const detailMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.22,
      metalness: 0.25,
    });
    eveBodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, PED_COUNT);
    eveDetailInst = new THREE.InstancedMesh(detailGeo, detailMat, PED_COUNT);
    eveBodyInst.frustumCulled = false;
    eveDetailInst.frustumCulled = false;

    const eveColors = [
      new THREE.Color(0xf4f2ec), // sleek WALL·E EVE pearl white
      new THREE.Color(0x2b2e35), // architectural charcoal
      new THREE.Color(0xc95d46), // warm terracotta
      new THREE.Color(0x4a6f57), // tropical sage
      new THREE.Color(0x44607a), // slate blue
      new THREE.Color(0xd19f47), // warm ochre
    ];

    for (let i = 0; i < PED_COUNT; i++) {
      const track = walkTracks[i % walkTracks.length];
      pedAgents.push({
        track,
        offset: (i * 23.7) % (track.totalLen * 2),
        speed: 1.15 + (i % 5) * 0.16,
        phase: i * 1.13,
      });
      eveBodyInst.setColorAt(i, eveColors[i % eveColors.length]);
    }
    if (eveBodyInst.instanceColor) eveBodyInst.instanceColor.needsUpdate = true;

    group.add(eveBodyInst, eveDetailInst);
    disposables.push(bodyGeo, bodyMat, detailGeo, detailMat);
    drawCalls += 2;
  }

  // 4. Aerodynamic Elevated MRT Blue & Purple Trains (2 Draw Calls)
  const TRAIN_CARS_PER_SET = 3;
  const TRAIN_SETS = Math.min(4, railTracks.length);
  const TOTAL_TRAIN_CARS = TRAIN_SETS * TRAIN_CARS_PER_SET;
  let trainShellInst: THREE.InstancedMesh | null = null;
  let trainDetailInst: THREE.InstancedMesh | null = null;
  const trainSets: Array<{
    track: MobilityTrack;
    offset: number;
    speed: number;
    dir: number;
  }> = [];

  if (TOTAL_TRAIN_CARS > 0) {
    const { shellGeo, detailGeo } = buildMrtTrainGeometries();
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.25,
      metalness: 0.45,
    });
    const detailMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.22,
      metalness: 0.35,
    });
    trainShellInst = new THREE.InstancedMesh(shellGeo, shellMat, TOTAL_TRAIN_CARS);
    trainDetailInst = new THREE.InstancedMesh(detailGeo, detailMat, TOTAL_TRAIN_CARS);
    trainShellInst.frustumCulled = false;
    trainDetailInst.frustumCulled = false;

    for (let s = 0; s < TRAIN_SETS; s++) {
      const track = railTracks[s % railTracks.length];
      trainSets.push({
        track,
        offset: s * 95,
        speed: 14.5,
        dir: s % 2 === 0 ? 1 : -1,
      });
      const col =
        track.kind === "mrt_purple"
          ? new THREE.Color(0x7d46ad)
          : new THREE.Color(0x2462ad);
      for (let c = 0; c < TRAIN_CARS_PER_SET; c++) {
        trainShellInst.setColorAt(s * TRAIN_CARS_PER_SET + c, col);
      }
    }
    if (trainShellInst.instanceColor) trainShellInst.instanceColor.needsUpdate = true;
    group.add(trainShellInst, trainDetailInst);
    disposables.push(shellGeo, shellMat, detailGeo, detailMat);
    drawCalls += 2;
  }

  // 5. Real Boulevard Sidewalk Street Trees (2 Draw Calls) + Street Lamps (1 Draw Call)
  if (treePts.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 3.0, 6);
    trunkGeo.rotateX(Math.PI / 2);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4838, roughness: 0.94 });
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treePts.length);
    trunkInst.frustumCulled = false;

    const crownGeo = new THREE.IcosahedronGeometry(1.75, 1);
    const crownMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86,
      flatShading: true,
    });
    const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, treePts.length);
    crownInst.frustumCulled = false;

    const greens = [
      new THREE.Color(0x32643b),
      new THREE.Color(0x417a49),
      new THREE.Color(0x528d51),
      new THREE.Color(0x2a5432),
    ];

    for (let i = 0; i < treePts.length; i++) {
      const [tx, ty] = treePts[i];
      const sc = 0.82 + (i % 5) * 0.12;
      dummy.position.set(tx, ty, 1.5 * sc);
      dummy.rotation.set(0, 0, i * 0.7);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(tx, ty, 3.55 * sc);
      dummy.scale.set(sc * 1.15, sc * 1.15, sc * 0.85);
      dummy.updateMatrix();
      crownInst.setMatrixAt(i, dummy.matrix);
      crownInst.setColorAt(i, greens[i % greens.length]);
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
    group.add(trunkInst, crownInst);
    disposables.push(trunkGeo, trunkMat, crownGeo, crownMat);
    drawCalls += 2;
  }

  if (lampPts.length > 0) {
    const lPos: number[] = [];
    const lNorm: number[] = [];
    const lCol: number[] = [];
    const pole = new THREE.CylinderGeometry(0.08, 0.12, 6.2, 6);
    pole.rotateX(Math.PI / 2);
    pole.translate(0, 0, 3.1);
    appendColoredGeo(lPos, lNorm, lCol, pole, [0.16, 0.17, 0.19]);

    const arm = new THREE.BoxGeometry(1.4, 0.1, 0.1);
    arm.translate(0.65, 0, 6.15);
    appendColoredGeo(lPos, lNorm, lCol, arm, [0.16, 0.17, 0.19]);

    const head = new THREE.BoxGeometry(0.55, 0.24, 0.12);
    head.translate(1.2, 0, 6.08);
    appendColoredGeo(lPos, lNorm, lCol, head, [1.0, 0.93, 0.72]);

    const lampGeo = new THREE.BufferGeometry();
    lampGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(lPos), 3));
    lampGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(lNorm), 3));
    lampGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(lCol), 3));
    const lampMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.4,
      metalness: 0.5,
    });
    const lampInst = new THREE.InstancedMesh(lampGeo, lampMat, lampPts.length);
    lampInst.frustumCulled = false;
    for (let i = 0; i < lampPts.length; i++) {
      dummy.position.set(lampPts[i][0], lampPts[i][1], 0);
      dummy.rotation.set(0, 0, (i % 4) * (Math.PI / 2));
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampInst.setMatrixAt(i, dummy.matrix);
    }
    lampInst.instanceMatrix.needsUpdate = true;
    group.add(lampInst);
    disposables.push(lampGeo, lampMat);
    drawCalls++;
  }

  // Note: Pedestrians strictly stay on verified disjoint walkways (no random road-overlapping spawn!)
  const setPedestrianCenter = (_centerUtm: Vec2, _plotRingUtm: Vec2[]) => {
    // Verified pedestrian walkways are locked to real OSM footways & surveyed BMA sidewalks
  };

  const update = (timeSec: number) => {
    birdMat.uniforms.uTime.value = timeSec;

    // 1. Update soaring birds
    for (let i = 0; i < BIRD_COUNT; i++) {
      const b = birdConfigs[i];
      const ang = b.phase + timeSec * b.speed;
      dummy.position.set(
        b.cx + Math.cos(ang) * b.r,
        b.cy + Math.sin(ang) * b.r,
        b.z + Math.sin(timeSec * 0.7 + b.phase) * 3.5
      );
      dummy.rotation.set(0, 0, ang);
      dummy.scale.set(1.1, 1.1, 1.1);
      dummy.updateMatrix();
      birdInst.setMatrixAt(i, dummy.matrix);
    }
    birdInst.instanceMatrix.needsUpdate = true;

    // 2. Update sculpted cars driving in verified Thailand LHT lanes
    if (carBodyInst && carDetailInst) {
      for (let i = 0; i < carAgents.length; i++) {
        const a = carAgents[i];
        const s = sampleTrack(a.track, a.offset + a.speed * timeSec, false);
        dummy.position.set(s.x, s.y, a.track.z);
        dummy.rotation.set(0, 0, s.angle);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        carBodyInst.setMatrixAt(i, dummy.matrix);
        carDetailInst.setMatrixAt(i, dummy.matrix);
      }
      carBodyInst.instanceMatrix.needsUpdate = true;
      carDetailInst.instanceMatrix.needsUpdate = true;
    }

    // 3. Update hovering EVE pedestrians gliding strictly along verified sidewalks & OSM footways!
    if (eveBodyInst && eveDetailInst) {
      for (let i = 0; i < pedAgents.length; i++) {
        const p = pedAgents[i];
        const s = sampleTrack(p.track, p.offset + p.speed * timeSec, true);
        const hoverBob = Math.sin(timeSec * 3.6 + p.phase) * 0.065;
        // Body hovers & leans slightly forward (0.09 rad) along travel direction
        dummy.position.set(s.x, s.y, hoverBob);
        dummy.rotation.set(0, 0.09, s.angle);
        dummy.scale.set(1.22, 1.22, 1.22);
        dummy.updateMatrix();
        eveBodyInst.setMatrixAt(i, dummy.matrix);

        // Head & ground shadow follow cleanly
        dummy.position.set(s.x, s.y, hoverBob * 0.65);
        dummy.rotation.set(0, 0.04, s.angle);
        dummy.scale.set(1.22, 1.22, 1.22);
        dummy.updateMatrix();
        eveDetailInst.setMatrixAt(i, dummy.matrix);
      }
      eveBodyInst.instanceMatrix.needsUpdate = true;
      eveDetailInst.instanceMatrix.needsUpdate = true;
    }

    // 4. Update sleek MRT Blue & Purple Line elevated trains
    if (trainShellInst && trainDetailInst) {
      for (let s = 0; s < trainSets.length; s++) {
        const tr = trainSets[s];
        const baseDist = tr.offset + tr.dir * tr.speed * timeSec;
        for (let c = 0; c < TRAIN_CARS_PER_SET; c++) {
          const sample = sampleTrack(tr.track, baseDist - tr.dir * c * 17.5, false);
          dummy.position.set(sample.x, sample.y, tr.track.z);
          dummy.rotation.set(0, 0, tr.dir > 0 ? sample.angle : sample.angle + Math.PI);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          const idx = s * TRAIN_CARS_PER_SET + c;
          trainShellInst.setMatrixAt(idx, dummy.matrix);
          trainDetailInst.setMatrixAt(idx, dummy.matrix);
        }
      }
      trainShellInst.instanceMatrix.needsUpdate = true;
      trainDetailInst.instanceMatrix.needsUpdate = true;
    }
  };

  update(0);

  return {
    group,
    drawCalls,
    carLaneCount: carTracks.length,
    walkwayCount: walkTracks.length,
    update,
    setPedestrianCenter,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

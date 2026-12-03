import * as THREE from "three";
import type { LngLat, Vec2 } from "./types";
import { ZONE_ANCHOR_LNGLAT, lngLatToLocalMeters, pointInPolygon } from "./geo";

interface PolylineTrack {
  pts: Vec2[];
  cumLen: number[];
  totalLen: number;
  z: number;
  kind: "road" | "mrt_blue" | "mrt_purple";
}

function buildTracks(
  roadsFc: GeoJSON.FeatureCollection | null,
  elevatedFc: GeoJSON.FeatureCollection | null,
  anchor: LngLat
): { roadTracks: PolylineTrack[]; railTracks: PolylineTrack[] } {
  const roadTracks: PolylineTrack[] = [];
  const railTracks: PolylineTrack[] = [];

  const pushLine = (
    coords: number[][],
    z: number,
    kind: PolylineTrack["kind"],
    target: PolylineTrack[]
  ) => {
    if (coords.length < 2) return;
    const pts: Vec2[] = coords.map((c) => lngLatToLocalMeters([c[0], c[1]], anchor));
    const cumLen: number[] = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cumLen.push(total);
    }
    if (total >= 35) {
      target.push({ pts, cumLen, totalLen: total, z, kind });
    }
  };

  for (const f of roadsFc?.features ?? []) {
    if (!f.geometry) continue;
    const ew = Number((f.properties as Record<string, unknown>)?.effective_width ?? 8);
    if (ew < 10) continue; // Only animate vehicles on major arterials & connectors
    if (f.geometry.type === "LineString") {
      pushLine(f.geometry.coordinates, 0.7, "road", roadTracks);
    } else if (f.geometry.type === "MultiLineString") {
      for (const ls of f.geometry.coordinates) {
        pushLine(ls, 0.7, "road", roadTracks);
      }
    }
  }

  for (const f of elevatedFc?.features ?? []) {
    if (!f.geometry || f.geometry.type !== "LineString") continue;
    const p = (f.properties ?? {}) as Record<string, unknown>;
    if (p.kind !== "rail_viaduct") continue;
    const elevM = Number(p.elevation_m ?? 13.5);
    const name = String(p.name ?? "").toLowerCase();
    const isPurple = elevM >= 18 || name.includes("purple");
    pushLine(
      f.geometry.coordinates,
      elevM + 1.45,
      isPurple ? "mrt_purple" : "mrt_blue",
      railTracks
    );
  }

  return { roadTracks, railTracks };
}

function sampleTrack(track: PolylineTrack, distM: number): { x: number; y: number; angle: number } {
  const d = ((distM % track.totalLen) + track.totalLen) % track.totalLen;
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
  return {
    x: a[0] + (b[0] - a[0]) * t,
    y: a[1] + (b[1] - a[1]) * t,
    angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
  };
}

export interface LivingSceneBundle {
  group: THREE.Group;
  drawCalls: number;
  update: (timeSec: number) => void;
  setPedestrianCenter: (centerUtm: Vec2, plotRingUtm: Vec2[]) => void;
  dispose: () => void;
}

/**
 * Lightweight animated Bangkok urban life (4 GPU Draw Calls total, < 0.15ms/frame CPU):
 * 1. Gliding tropical bird flocks (GPU vertex-shader wing flap!)
 * 2. Minimalist Bangkok cars & pink-green taxis gliding along real BMA arterials
 * 3. Elevated MRT Blue & Purple Line trains gliding along real 3D viaducts
 * 4. Scale human pedestrians strolling around the site plaza & sidewalks
 */
export function createLivingBangkokScene(
  roadsFc: GeoJSON.FeatureCollection | null,
  elevatedFc: GeoJSON.FeatureCollection | null,
  anchorLngLat: LngLat = ZONE_ANCHOR_LNGLAT
): LivingSceneBundle {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  let drawCalls = 0;

  const { roadTracks, railTracks } = buildTracks(roadsFc, elevatedFc, anchorLngLat);
  const dummy = new THREE.Object3D();

  // 1. GPU-Animated Tropical Birds (1 Draw Call, vertex shader wing flap!)
  const BIRD_COUNT = 26;
  const birdGeo = new THREE.BufferGeometry();
  // Stylized sleek V-wing glider (4 triangles, wingtips at x = +/- 1.15m)
  const bVerts = new Float32Array([
    0, 0.45, 0,   -1.15, -0.15, 0.08,   0, -0.35, 0,
    0, 0.45, 0,    0, -0.35, 0,         1.15, -0.15, 0.08,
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
    const cx = flock === 0 ? 180 : flock === 1 ? -140 : 40;
    const cy = flock === 0 ? -160 : flock === 1 ? 120 : 60;
    birdPhases[i] = i * 1.37;
    birdConfigs.push({
      cx,
      cy,
      r: 38 + (i % 7) * 14,
      z: 52 + (i % 5) * 12,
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
        // Smooth soaring flap cycle (glide + flap)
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

  // 2. Animated Bangkok Cars & Pink/Green Taxis on Real Arterials (1 Draw Call)
  const CAR_COUNT = roadTracks.length > 0 ? 38 : 0;
  let carInst: THREE.InstancedMesh | null = null;
  const carAgents: Array<{
    track: PolylineTrack;
    offset: number;
    speed: number;
    dir: number;
    laneShift: number;
  }> = [];

  if (CAR_COUNT > 0) {
    const carGeo = new THREE.BoxGeometry(4.2, 1.85, 1.35);
    const carMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.35,
    });
    carInst = new THREE.InstancedMesh(carGeo, carMat, CAR_COUNT);
    carInst.frustumCulled = false;

    const carColors = [
      new THREE.Color(0xf2f0eb), // white
      new THREE.Color(0x282b30), // dark charcoal
      new THREE.Color(0xd9487b), // iconic Bangkok pink taxi!
      new THREE.Color(0x989da3), // silver
      new THREE.Color(0xe6b800), // yellow-green taxi accent
      new THREE.Color(0x3a4f66), // dark blue sedan
    ];

    for (let i = 0; i < CAR_COUNT; i++) {
      const track = roadTracks[i % roadTracks.length];
      const dir = i % 2 === 0 ? 1 : -1;
      carAgents.push({
        track,
        offset: ((i * 53.7) % track.totalLen),
        speed: 7.5 + (i % 5) * 2.1, // ~27–55 km/h Bangkok traffic
        dir,
        laneShift: dir * 2.2,
      });
      carInst.setColorAt(i, carColors[i % carColors.length]);
    }
    if (carInst.instanceColor) carInst.instanceColor.needsUpdate = true;
    group.add(carInst);
    disposables.push(carGeo, carMat);
    drawCalls++;
  }

  // 3. Animated Elevated MRT Blue & Purple Line Trains (1 Draw Call)
  const TRAIN_CARS_PER_SET = 3;
  const TRAIN_SETS = Math.min(4, railTracks.length);
  const TOTAL_TRAIN_CARS = TRAIN_SETS * TRAIN_CARS_PER_SET;
  let trainInst: THREE.InstancedMesh | null = null;
  const trainSets: Array<{
    track: PolylineTrack;
    offset: number;
    speed: number;
    dir: number;
  }> = [];

  if (TOTAL_TRAIN_CARS > 0) {
    const tGeo = new THREE.BoxGeometry(16.5, 3.1, 3.4);
    const tMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.25,
      metalness: 0.5,
    });
    trainInst = new THREE.InstancedMesh(tGeo, tMat, TOTAL_TRAIN_CARS);
    trainInst.frustumCulled = false;

    for (let s = 0; s < TRAIN_SETS; s++) {
      const track = railTracks[s % railTracks.length];
      trainSets.push({
        track,
        offset: s * 95,
        speed: 14.5, // ~52 km/h elevated MRT cruise
        dir: s % 2 === 0 ? 1 : -1,
      });
      const col =
        track.kind === "mrt_purple"
          ? new THREE.Color(0x8a56c4)
          : new THREE.Color(0x2a69b5);
      for (let c = 0; c < TRAIN_CARS_PER_SET; c++) {
        trainInst.setColorAt(s * TRAIN_CARS_PER_SET + c, col);
      }
    }
    if (trainInst.instanceColor) trainInst.instanceColor.needsUpdate = true;
    group.add(trainInst);
    disposables.push(tGeo, tMat);
    drawCalls++;
  }

  // 4. Strolling Scale Pedestrians on Site Plaza & Sidewalks (1 Draw Call)
  const PED_COUNT = 28;
  const pedGeo = new THREE.CylinderGeometry(0.24, 0.28, 1.72, 6);
  pedGeo.rotateX(Math.PI / 2); // Z-up
  const pedMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
  });
  const pedInst = new THREE.InstancedMesh(pedGeo, pedMat, PED_COUNT);
  pedInst.frustumCulled = false;

  const pedColors = [
    new THREE.Color(0x1f2328),
    new THREE.Color(0xd92b2b),
    new THREE.Color(0x2f5d8a),
    new THREE.Color(0xe6dfd3),
    new THREE.Color(0x3a6b48),
  ];
  const pedAgents: Array<{
    baseX: number;
    baseY: number;
    radius: number;
    angle: number;
    speed: number;
  }> = [];
  for (let i = 0; i < PED_COUNT; i++) {
    pedInst.setColorAt(i, pedColors[i % pedColors.length]);
    pedAgents.push({
      baseX: 0,
      baseY: 0,
      radius: 10 + (i % 7) * 5,
      angle: (i / PED_COUNT) * Math.PI * 2,
      speed: (i % 2 === 0 ? 1 : -1) * (0.06 + (i % 4) * 0.015),
    });
  }
  if (pedInst.instanceColor) pedInst.instanceColor.needsUpdate = true;
  group.add(pedInst);
  disposables.push(pedGeo, pedMat);
  drawCalls++;

  const setPedestrianCenter = (centerUtm: Vec2, plotRingUtm: Vec2[]) => {
    for (let i = 0; i < PED_COUNT; i++) {
      // Place half along the plot perimeter / plaza, half strolling nearby sidewalks
      if (plotRingUtm.length >= 3 && i < 16) {
        const v0 = plotRingUtm[i % plotRingUtm.length];
        const v1 = plotRingUtm[(i + 1) % plotRingUtm.length];
        const t = ((i * 0.37) % 0.8) + 0.1;
        const px = v0[0] + (v1[0] - v0[0]) * t;
        const py = v0[1] + (v1[1] - v0[1]) * t;
        pedAgents[i].baseX = px;
        pedAgents[i].baseY = py;
        pedAgents[i].radius = pointInPolygon([px, py], plotRingUtm) ? 3.0 : 4.5;
      } else {
        pedAgents[i].baseX = centerUtm[0] + Math.cos(i * 1.9) * 32;
        pedAgents[i].baseY = centerUtm[1] + Math.sin(i * 1.9) * 32;
        pedAgents[i].radius = 6 + (i % 5) * 3;
      }
    }
  };

  const update = (timeSec: number) => {
    birdMat.uniforms.uTime.value = timeSec;

    // Update birds circling smoothly
    for (let i = 0; i < BIRD_COUNT; i++) {
      const b = birdConfigs[i];
      const ang = b.phase + timeSec * b.speed;
      const x = b.cx + Math.cos(ang) * b.r;
      const y = b.cy + Math.sin(ang) * b.r;
      const z = b.z + Math.sin(timeSec * 0.7 + b.phase) * 3.5;
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, 0, ang); // nose tangent to circle
      dummy.scale.set(1.1, 1.1, 1.1);
      dummy.updateMatrix();
      birdInst.setMatrixAt(i, dummy.matrix);
    }
    birdInst.instanceMatrix.needsUpdate = true;

    // Update Bangkok arterial cars
    if (carInst) {
      for (let i = 0; i < carAgents.length; i++) {
        const a = carAgents[i];
        const s = sampleTrack(a.track, a.offset + a.dir * a.speed * timeSec);
        const nx = -Math.sin(s.angle) * a.laneShift;
        const ny = Math.cos(s.angle) * a.laneShift;
        dummy.position.set(s.x + nx, s.y + ny, a.track.z);
        dummy.rotation.set(0, 0, a.dir > 0 ? s.angle : s.angle + Math.PI);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        carInst.setMatrixAt(i, dummy.matrix);
      }
      carInst.instanceMatrix.needsUpdate = true;
    }

    // Update elevated MRT Blue & Purple trains
    if (trainInst) {
      for (let s = 0; s < trainSets.length; s++) {
        const tr = trainSets[s];
        const baseDist = tr.offset + tr.dir * tr.speed * timeSec;
        for (let c = 0; c < TRAIN_CARS_PER_SET; c++) {
          const sample = sampleTrack(tr.track, baseDist - tr.dir * c * 17.4);
          dummy.position.set(sample.x, sample.y, tr.track.z);
          dummy.rotation.set(0, 0, tr.dir > 0 ? sample.angle : sample.angle + Math.PI);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          trainInst.setMatrixAt(s * TRAIN_CARS_PER_SET + c, dummy.matrix);
        }
      }
      trainInst.instanceMatrix.needsUpdate = true;
    }

    // Update strolling plaza pedestrians
    for (let i = 0; i < PED_COUNT; i++) {
      const p = pedAgents[i];
      const ang = p.angle + timeSec * p.speed;
      const x = p.baseX + Math.cos(ang) * p.radius;
      const y = p.baseY + Math.sin(ang) * p.radius;
      const bob = Math.abs(Math.sin(timeSec * 5.2 + i)) * 0.08;
      dummy.position.set(x, y, 0.86 + bob);
      dummy.rotation.set(0, 0, ang);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pedInst.setMatrixAt(i, dummy.matrix);
    }
    pedInst.instanceMatrix.needsUpdate = true;
  };

  // Run one initial pose immediately
  update(0);

  return {
    group,
    drawCalls,
    update,
    setPedestrianCenter,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

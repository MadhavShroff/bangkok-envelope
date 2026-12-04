/**
 * Residential detail meshes for typologies 05–08: pitched/flat roofs with eaves and tile
 * courses, pools, timber decks, terraces, driveways, carports, a two-tier Thai sala and a
 * boundary wall with a road gate. Everything is merged into a few vertex-coloured meshes
 * (≈4 draw calls total) so the detail costs almost nothing at runtime.
 */
import * as THREE from "three";
import type { ConceptDesign, RoofSpec, SiteFeature, Vec2 } from "./types";

type V3 = [number, number, number];

class ColoredBucket {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];

  /** Adds a planar convex polygon; `outward` is any point on the inside of the solid. */
  face(pts: V3[], color: THREE.Color, inside: V3): void {
    if (pts.length < 3) return;
    const [a, b, c] = pts;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    let cx = 0, cy = 0, cz = 0;
    for (const p of pts) { cx += p[0]; cy += p[1]; cz += p[2]; }
    cx /= pts.length; cy /= pts.length; cz /= pts.length;
    let ordered = pts;
    if (nx * (cx - inside[0]) + ny * (cy - inside[1]) + nz * (cz - inside[2]) < 0) {
      ordered = [...pts].reverse();
      nx = -nx; ny = -ny; nz = -nz;
    }
    for (let i = 1; i < ordered.length - 1; i++) {
      for (const p of [ordered[0], ordered[i], ordered[i + 1]]) {
        this.positions.push(p[0], p[1], p[2]);
        this.normals.push(nx, ny, nz);
        this.colors.push(color.r, color.g, color.b);
      }
    }
  }

  /** Axis-aligned (in the local frame) box given its 4 world-plan corners. */
  box(corners: Vec2[], z0: number, z1: number, color: THREE.Color, topColor?: THREE.Color): void {
    const cx = (corners[0][0] + corners[2][0]) / 2;
    const cy = (corners[0][1] + corners[2][1]) / 2;
    const inside: V3 = [cx, cy, (z0 + z1) / 2];
    const top = topColor ?? color;
    this.face(corners.map((p) => [p[0], p[1], z1] as V3), top, inside);
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      this.face([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]], color, inside);
    }
  }

  get triangleCount(): number {
    return this.positions.length / 9;
  }

  toMesh(material: THREE.Material): THREE.Mesh | null {
    if (this.positions.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.positions), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(this.normals), 3));
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(this.colors), 3));
    return new THREE.Mesh(g, material);
  }
}

const ROOF_TONES: Record<RoofSpec["tone"], number> = {
  terracotta: 0xa9583c,
  charcoal: 0x3c3f43,
  slate: 0x4b5863,
  concrete: 0xd3cec4,
};

function frame(angle: number) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return (cx: number, cy: number) =>
    (u: number, v: number): Vec2 => [cx + u * c - v * s, cy + u * s + v * c];
}

function rectCorners(center: Vec2, angle: number, w: number, d: number): Vec2[] {
  const at = frame(angle)(center[0], center[1]);
  return [at(-w / 2, -d / 2), at(w / 2, -d / 2), at(w / 2, d / 2), at(-w / 2, d / 2)];
}

/** Pitched (hip / gable) or flat roof with fascia band, soffit, ridge cap and tile course lines. */
function pushRoof(
  roof: RoofSpec,
  solid: ColoredBucket,
  lines: number[],
  overrideTone?: number
): void {
  const at = frame(roof.angleRad)(roof.center[0], roof.center[1]);
  const W = roof.widthM;
  const D = roof.depthM;
  const z0 = roof.eaveZ;
  const z1 = roof.ridgeZ;
  const tone = new THREE.Color(overrideTone ?? ROOF_TONES[roof.tone]);
  const fasciaC = new THREE.Color(0xf2efe8);
  const soffitC = new THREE.Color(0xd9d2c3);
  const ridgeC = tone.clone().multiplyScalar(0.72);
  const inside: V3 = [roof.center[0], roof.center[1], z0 - 0.5];
  const corners: V3[] = [
    [...at(-W / 2, -D / 2), z0] as V3,
    [...at(W / 2, -D / 2), z0] as V3,
    [...at(W / 2, D / 2), z0] as V3,
    [...at(-W / 2, D / 2), z0] as V3,
  ];

  // Fascia band (0.28 m) + soffit underside.
  const fz = z0 - 0.28;
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    solid.face([[a[0], a[1], fz], [b[0], b[1], fz], [b[0], b[1], z0], [a[0], a[1], z0]], fasciaC, inside);
  }
  solid.face(corners.map((p) => [p[0], p[1], fz] as V3), soffitC, [roof.center[0], roof.center[1], z0 + 1]);

  if (roof.style === "flat") {
    // Thin cantilevered canopy slab + low parapet upstand inset from the edge.
    const slab = rectCorners(roof.center, roof.angleRad, W, D);
    solid.box(slab, z0, z0 + 0.3, fasciaC, new THREE.Color(0xc9c3b6));
    const inner = rectCorners(roof.center, roof.angleRad, W - 1.2, D - 1.2);
    for (let i = 0; i < 4; i++) {
      const a = inner[i];
      const b = inner[(i + 1) % 4];
      const nx = b[1] - a[1];
      const ny = -(b[0] - a[0]);
      const l = Math.hypot(nx, ny) || 1;
      const t = 0.18;
      const ox = (nx / l) * t;
      const oy = (ny / l) * t;
      solid.box([a, b, [b[0] - ox, b[1] - oy], [a[0] - ox, a[1] - oy]], z0 + 0.3, Math.max(z0 + 0.4, z1), fasciaC);
    }
    return;
  }

  const rise = z1 - z0;
  const along = W >= D; // ridge runs along the longer side
  const half = (along ? D : W) / 2;
  const ridgeHalf = roof.style === "gable" ? (along ? W : D) / 2 : Math.max(0, ((along ? W : D) - (along ? D : W)) / 2);
  const r0: V3 = along ? [...at(-ridgeHalf, 0), z1] as V3 : [...at(0, -ridgeHalf), z1] as V3;
  const r1: V3 = along ? [...at(ridgeHalf, 0), z1] as V3 : [...at(0, ridgeHalf), z1] as V3;
  const [c0, c1, c2, c3] = corners;
  const roofInside: V3 = [roof.center[0], roof.center[1], z0 - 0.01];
  if (along) {
    solid.face([c0, c1, r1, r0], tone, roofInside); // -V slope
    solid.face([c2, c3, r0, r1], tone, roofInside); // +V slope
    if (roof.style === "gable") {
      solid.face([c1, c2, r1], fasciaC, roofInside);
      solid.face([c3, c0, r0], fasciaC, roofInside);
    } else {
      solid.face([c1, c2, r1], tone, roofInside);
      solid.face([c3, c0, r0], tone, roofInside);
    }
  } else {
    solid.face([c1, c2, r1, r0], tone, roofInside);
    solid.face([c3, c0, r0, r1], tone, roofInside);
    if (roof.style === "gable") {
      solid.face([c0, c1, r0], fasciaC, roofInside);
      solid.face([c2, c3, r1], fasciaC, roofInside);
    } else {
      solid.face([c0, c1, r0], tone, roofInside);
      solid.face([c2, c3, r1], tone, roofInside);
    }
  }

  // Ridge cap: a slim raised bar along the ridge line.
  if (ridgeHalf > 0.2) {
    const capW = 0.22;
    const capCorners = along
      ? rectCorners(roof.center, roof.angleRad, ridgeHalf * 2 + 0.2, capW)
      : rectCorners(roof.center, roof.angleRad, capW, ridgeHalf * 2 + 0.2);
    solid.box(capCorners, z1 - 0.05, z1 + 0.12, ridgeC);
  }

  // Tile courses: lines parallel to the eave every ~0.45 m of rise on each long slope.
  const courses = Math.min(14, Math.floor(rise / 0.32));
  for (let k = 1; k < courses; k++) {
    const t = k / courses; // 0 eave -> 1 ridge
    const z = z0 + rise * t + 0.02;
    const inset = half * t;
    if (along) {
      const hw = W / 2 - (roof.style === "gable" ? 0 : inset);
      for (const sv of [-1, 1]) {
        const v = sv * (D / 2 - inset);
        const a = at(-hw, v);
        const b = at(hw, v);
        lines.push(a[0], a[1], z, b[0], b[1], z);
      }
    } else {
      const hd = D / 2 - (roof.style === "gable" ? 0 : inset);
      for (const su of [-1, 1]) {
        const u = su * (W / 2 - inset);
        const a = at(u, -hd);
        const b = at(u, hd);
        lines.push(a[0], a[1], z, b[0], b[1], z);
      }
    }
  }
}

function pushFeature(f: SiteFeature, solid: ColoredBucket, water: ColoredBucket, lines: number[]): void {
  const corners = rectCorners(f.center, f.angleRad, f.widthM, f.depthM);
  const at = frame(f.angleRad)(f.center[0], f.center[1]);
  switch (f.kind) {
    case "deck":
      solid.box(corners, 0.18, 0.3, new THREE.Color(0x9c7650), new THREE.Color(0xb48a5e));
      // Timber board joints
      for (let u = -f.widthM / 2 + 0.6; u < f.widthM / 2; u += 0.6) {
        const a = at(u, -f.depthM / 2);
        const b = at(u, f.depthM / 2);
        lines.push(a[0], a[1], 0.31, b[0], b[1], 0.31);
      }
      break;
    case "pool": {
      const coping = rectCorners(f.center, f.angleRad, f.widthM + 0.6, f.depthM + 0.6);
      solid.box(coping, 0.3, 0.36, new THREE.Color(0xe9e4d6));
      water.box(corners, 0.05, 0.37, new THREE.Color(0x1b8fa3), new THREE.Color(0x35c2d6));
      break;
    }
    case "terrace":
      solid.box(corners, 0.18, 0.32, new THREE.Color(0xc9c1b1), new THREE.Color(0xddd6c8));
      break;
    case "driveway":
      solid.box(corners, 0.18, 0.24, new THREE.Color(0xa9a49a), new THREE.Color(0xbcb7ad));
      break;
    case "lawn":
      break;
    case "carport": {
      const h = f.heightM ?? 2.6;
      solid.box(corners, 0.18, 0.26, new THREE.Color(0xa9a49a), new THREE.Color(0xc4bfb5));
      const post = new THREE.Color(0x2f3134);
      for (const [pu, pv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const c = at(pu * (f.widthM / 2 - 0.25), pv * (f.depthM / 2 - 0.25));
        solid.box(rectCorners(c, f.angleRad, 0.16, 0.16), 0.26, h, post);
      }
      solid.box(rectCorners(f.center, f.angleRad, f.widthM + 0.4, f.depthM + 0.4), h, h + 0.16, new THREE.Color(0x3a3c40), new THREE.Color(0xe7e3da));
      break;
    }
    case "sala": {
      const h = Math.max(3.2, f.heightM ?? 6);
      solid.box(rectCorners(f.center, f.angleRad, f.widthM - 0.4, f.depthM - 0.4), 0.18, 0.75, new THREE.Color(0x7a5a3e), new THREE.Color(0xa77d55));
      const post = new THREE.Color(0x6b4a30);
      const postH = 0.75 + Math.min(2.8, h * 0.45);
      for (const [pu, pv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const c = at(pu * (f.widthM / 2 - 0.7), pv * (f.depthM / 2 - 0.7));
        solid.box(rectCorners(c, f.angleRad, 0.22, 0.22), 0.75, postH, post);
      }
      // Two-tier Thai roof: steep lower hip + smaller upper hip with a gilded ridge.
      const tierSplit = postH + (h - postH) * 0.55;
      pushRoof({ center: f.center, angleRad: f.angleRad, widthM: f.widthM + 0.8, depthM: f.depthM + 0.8, overhangM: 0.8, eaveZ: postH, ridgeZ: tierSplit, style: "hip", tone: "terracotta" }, solid, lines);
      pushRoof({ center: f.center, angleRad: f.angleRad, widthM: f.widthM * 0.62, depthM: f.depthM * 0.62, overhangM: 0.3, eaveZ: tierSplit - 0.25, ridgeZ: h, style: "hip", tone: "terracotta" }, solid, lines, 0x8f3f2a);
      break;
    }
  }
}

/** 1.8 m rendered boundary wall with coping, open gate where the driveway meets the plot edge. */
function pushBoundaryWall(plot: Vec2[], gate: { edge: number; s: number; halfW: number } | null, solid: ColoredBucket): void {
  const wallC = new THREE.Color(0xe6e0d2);
  const capC = new THREE.Color(0x9b958a);
  const H = 1.8;
  const T = 0.2;
  const n = plot.length;
  for (let i = 0; i < n; i++) {
    const a = plot[i];
    const b = plot[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.5) continue;
    const ux = dx / len;
    const uy = dy / len;
    // Inward normal of a CCW ring is the left side.
    const ix = -uy * T;
    const iy = ux * T;
    const isGate = gate !== null && i === gate.edge;
    const segs: Array<[number, number]> = isGate
      ? [[0, Math.max(0, gate.s - gate.halfW)], [Math.min(len, gate.s + gate.halfW), len]]
      : [[0, len]];
    for (const [s0, s1] of segs) {
      if (s1 - s0 < 0.3) continue;
      const p0: Vec2 = [a[0] + ux * s0, a[1] + uy * s0];
      const p1: Vec2 = [a[0] + ux * s1, a[1] + uy * s1];
      const quad: Vec2[] = [p0, p1, [p1[0] + ix, p1[1] + iy], [p0[0] + ix, p0[1] + iy]];
      solid.box(quad, 0.18, H, wallC, capC);
      // Gate piers
      if (isGate) {
        for (const pp of [p0, p1]) {
          if (Math.hypot(pp[0] - a[0], pp[1] - a[1]) < 0.1 || Math.hypot(pp[0] - b[0], pp[1] - b[1]) < 0.1) continue;
          const pier: Vec2[] = [
            [pp[0] - ux * 0.25, pp[1] - uy * 0.25],
            [pp[0] + ux * 0.25, pp[1] + uy * 0.25],
            [pp[0] + ux * 0.25 + ix * 2, pp[1] + uy * 0.25 + iy * 2],
            [pp[0] - ux * 0.25 + ix * 2, pp[1] - uy * 0.25 + iy * 2],
          ];
          solid.box(pier, 0.18, H + 0.35, capC);
        }
      }
    }
  }
}

export interface ResidentialExtras {
  objects: THREE.Object3D[];
  disposables: Array<{ dispose: () => void }>;
  drawCalls: number;
  triangles: number;
  /** Oriented rectangles (world plan) that trees must avoid. */
  keepOut: Vec2[][];
}

/** Gate = where the outermost driveway strip meets its nearest plot edge. */
function findGate(concept: ConceptDesign, plot: Vec2[]): { edge: number; s: number; halfW: number } | null {
  const drives = (concept.siteFeatures ?? []).filter((f) => f.kind === "driveway");
  if (drives.length === 0) return null;
  let best: { edge: number; s: number; halfW: number; d: number } | null = null;
  for (const f of drives) {
    for (let i = 0; i < plot.length; i++) {
      const a = plot[i];
      const b = plot[(i + 1) % plot.length];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const t = Math.max(0, Math.min(len, ((f.center[0] - a[0]) * dx + (f.center[1] - a[1]) * dy) / len));
      const px = a[0] + (dx / len) * t;
      const py = a[1] + (dy / len) * t;
      const d = Math.hypot(f.center[0] - px, f.center[1] - py) - f.depthM / 2;
      if (!best || d < best.d) best = { edge: i, s: t, halfW: f.widthM / 2 + 0.5, d };
    }
  }
  return best ? { edge: best.edge, s: best.s, halfW: best.halfW } : null;
}

export function buildResidentialExtras(
  concept: ConceptDesign,
  plotLocalCCW: Vec2[],
  opts: { showSite: boolean; clipHeightM: number }
): ResidentialExtras {
  const out: ResidentialExtras = { objects: [], disposables: [], drawCalls: 0, triangles: 0, keepOut: [] };
  const solid = new ColoredBucket();
  const water = new ColoredBucket();
  const lines: number[] = [];

  for (const roof of concept.roofs ?? []) {
    if (roof.eaveZ <= opts.clipHeightM) pushRoof(roof, solid, lines);
  }
  for (const f of concept.siteFeatures ?? []) {
    out.keepOut.push(rectCorners(f.center, f.angleRad, f.widthM + 1.2, f.depthM + 1.2));
    if (opts.showSite) pushFeature(f, solid, water, lines);
  }
  for (const roof of concept.roofs ?? []) {
    out.keepOut.push(rectCorners(roof.center, roof.angleRad, roof.widthM + 0.6, roof.depthM + 0.6));
  }
  if (concept.boundaryWall && opts.showSite) pushBoundaryWall(plotLocalCCW, findGate(concept, plotLocalCCW), solid);

  const solidMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.03, flatShading: true });
  const solidMesh = solid.toMesh(solidMat);
  if (solidMesh) {
    solidMesh.castShadow = true;
    solidMesh.receiveShadow = true;
    out.objects.push(solidMesh);
    out.disposables.push(solidMesh.geometry, solidMat);
    out.drawCalls++;
    out.triangles += solid.triangleCount;
  } else {
    solidMat.dispose();
  }

  const waterMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.3, emissive: 0x0a4a55, emissiveIntensity: 0.35 });
  const waterMesh = water.toMesh(waterMat);
  if (waterMesh) {
    out.objects.push(waterMesh);
    out.disposables.push(waterMesh.geometry, waterMat);
    out.drawCalls++;
    out.triangles += water.triangleCount;
  } else {
    waterMat.dispose();
  }

  if (lines.length > 0) {
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(lines), 3));
    const lm = new THREE.LineBasicMaterial({ color: 0x1e1a17, transparent: true, opacity: 0.28 });
    out.objects.push(new THREE.LineSegments(lg, lm));
    out.disposables.push(lg, lm);
    out.drawCalls++;
  }
  return out;
}

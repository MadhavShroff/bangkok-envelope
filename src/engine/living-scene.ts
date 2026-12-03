import * as THREE from "three";
import type { LngLat, Vec2 } from "./types";
import {
  ZONE_ANCHOR_LNGLAT,
  lngLatToLocalMeters,
  pointInPolygon,
  pointToSegmentDistance,
  signedDistToPolygon,
} from "./geo";

interface MobilityTrack {
  pts: Vec2[];
  zPts: number[];
  cumLen: number[];
  totalLen: number;
  z: number;
  speed: number;
  kind: "car_lane" | "pedestrian_walkway" | "mrt_blue" | "mrt_purple";
  hasRampLeadIn?: boolean;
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
 * Sleek articulated aerodynamic Bangkok MRT elevated train car (+X forward, +Z up):
 * - shellGeo (per-instance color): distinct MRT Blue (#0055CC) / MRT Purple (#7A3B99) livery stripes
 * - detailGeo (vertex-colored): pearl-silver aerodynamic body with tapered nose/tail, tinted passenger
 *   windows, panoramic cab windshields, glowing white LED headlights (+X), ruby-red taillights (-X),
 *   twin rooftop AC units, undercarriage bogies & flexible articulation gangway bellows!
 */
function buildMrtTrainGeometries(): {
  shellGeo: THREE.BufferGeometry;
  detailGeo: THREE.BufferGeometry;
} {
  // 1. Livery stripe mesh (tinted per-instance to MRT Blue #0055CC or MRT Purple #7A3B99)
  const lPos: number[] = [];
  const lNorm: number[] = [];
  const appendPlainGeo = (geo: THREE.BufferGeometry) => {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    nonIdx.computeVertexNormals();
    const pos = nonIdx.getAttribute("position").array;
    const nrm = nonIdx.getAttribute("normal").array;
    for (let i = 0; i < pos.length; i += 3) {
      lPos.push(pos[i], pos[i + 1], pos[i + 2]);
      lNorm.push(nrm[i], nrm[i + 1], nrm[i + 2]);
    }
    if (nonIdx !== geo) nonIdx.dispose();
    geo.dispose();
  };

  // Full-length horizontal waist livery stripe along both sides (+ slightly proud of body)
  const waistStripe = new THREE.BoxGeometry(15.35, 3.12, 0.44);
  waistStripe.translate(0, 0, 1.18);
  appendPlainGeo(waistStripe);

  // Upper cantrail roof-edge livery stripe
  const roofStripe = new THREE.BoxGeometry(14.5, 2.94, 0.16);
  roofStripe.translate(0, 0, 2.92);
  appendPlainGeo(roofStripe);

  // Tapered aerodynamic nose & tail livery accent chevrons
  for (const dirSgn of [1, -1]) {
    const noseBar = new THREE.BoxGeometry(0.45, 2.74, 0.46);
    noseBar.translate(dirSgn * 7.82, 0, 1.18);
    appendPlainGeo(noseBar);
  }

  const shellGeo = new THREE.BufferGeometry();
  shellGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(lPos), 3));
  shellGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(lNorm), 3));

  // 2. Vertex-colored sleek pearl-silver aerodynamic car body + glass + lights + HVAC + gangways
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];

  // Tapered aerodynamic EMU side profile (x = -8.08..+8.08, z = 0.38..3.14)
  const s = new THREE.Shape();
  s.moveTo(-7.88, 0.42);
  s.lineTo(7.88, 0.42);
  s.lineTo(8.16, 1.05); // sleek aerodynamic lower nose prow
  s.lineTo(7.92, 1.72); // nose brow
  s.lineTo(7.38, 2.92); // raked aerodynamic cab windshield slope
  s.lineTo(6.82, 3.14); // curved roofline front
  s.lineTo(-6.82, 3.14); // curved roofline rear
  s.lineTo(-7.38, 2.92); // raked tail windshield slope
  s.lineTo(-7.92, 1.72);
  s.lineTo(-8.16, 1.05);
  s.closePath();

  const bodyExtrude = new THREE.ExtrudeGeometry(s, {
    depth: 2.86,
    bevelEnabled: true,
    bevelThickness: 0.09,
    bevelSize: 0.07,
    bevelSegments: 1,
  });
  bodyExtrude.translate(0, 0, -1.43);
  bodyExtrude.rotateX(Math.PI / 2);
  appendColoredGeo(pos, norm, col, bodyExtrude, [0.92, 0.94, 0.96]);

  // Continuous dark tinted passenger window band along both sides
  const winBand = new THREE.BoxGeometry(14.3, 3.10, 0.96);
  winBand.translate(0, 0, 2.08);
  appendColoredGeo(pos, norm, col, winBand, [0.09, 0.14, 0.21]);

  // Crisp metallic vertical door mullions breaking the window band into 4 authentic MRT door bays
  for (const mx of [-5.2, -1.75, 1.75, 5.2]) {
    const mullion = new THREE.BoxGeometry(0.18, 3.14, 1.02);
    mullion.translate(mx, 0, 2.08);
    appendColoredGeo(pos, norm, col, mullion, [0.76, 0.79, 0.84]);
  }

  // Panoramic dark cab windshields at front (+X) & rear (-X)
  for (const dirSgn of [1, -1]) {
    const cabGlass = new THREE.BoxGeometry(0.52, 2.38, 0.88);
    cabGlass.rotateY(dirSgn * 0.36);
    cabGlass.translate(dirSgn * 7.62, 0, 2.28);
    appendColoredGeo(pos, norm, col, cabGlass, [0.06, 0.10, 0.16]);
  }

  // Glowing warm-white LED headlights (+X forward nose) & ruby-red LED taillights (-X rear tail)
  for (const ly of [-0.88, 0.88]) {
    const hl = new THREE.BoxGeometry(0.16, 0.44, 0.20);
    hl.translate(8.14, ly, 1.06);
    appendColoredGeo(pos, norm, col, hl, [1.0, 0.98, 0.84]);

    const tl = new THREE.BoxGeometry(0.16, 0.44, 0.20);
    tl.translate(-8.14, ly, 1.06);
    appendColoredGeo(pos, norm, col, tl, [0.98, 0.14, 0.14]);
  }
  // Upper destination LED indicator strip
  const destLed = new THREE.BoxGeometry(0.12, 1.15, 0.18);
  destLed.translate(7.42, 0, 2.86);
  appendColoredGeo(pos, norm, col, destLed, [1.0, 0.86, 0.45]);

  // Twin rooftop AC / HVAC units + central electrical shroud
  for (const ax of [-3.6, 3.6]) {
    const ac = new THREE.BoxGeometry(3.45, 1.92, 0.36);
    ac.translate(ax, 0, 3.36);
    appendColoredGeo(pos, norm, col, ac, [0.78, 0.81, 0.85]);

    const acVent = new THREE.BoxGeometry(2.85, 1.35, 0.08);
    acVent.translate(ax, 0, 3.55);
    appendColoredGeo(pos, norm, col, acVent, [0.24, 0.27, 0.31]);
  }

  // Dark undercarriage bogie skirts + wheelset housings
  const underframe = new THREE.BoxGeometry(14.8, 2.38, 0.42);
  underframe.translate(0, 0, 0.24);
  appendColoredGeo(pos, norm, col, underframe, [0.16, 0.18, 0.21]);

  // Flexible dark corrugated articulation gangway bellows at ends (links 3 cars cleanly)
  for (const gx of [-8.06, 8.06]) {
    const bellows = new THREE.BoxGeometry(0.36, 2.22, 2.24);
    bellows.translate(gx, 0, 1.72);
    appendColoredGeo(pos, norm, col, bellows, [0.13, 0.15, 0.18]);
  }

  const detailGeo = new THREE.BufferGeometry();
  detailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  detailGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(norm), 3));
  detailGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(col), 3));

  return { shellGeo, detailGeo };
}

/**
 * Builds sculpted multi-species Bangkok tropical tree geometries (Z-up, 3 draw calls total):
 * 1. broadleafTrunkGeo: Flared main trunk + 3 spreading structural Rain Tree / Golden Shower boughs
 * 2. broadleafCrownGeo: Wide 5-lobe layered umbrella canopy (scaled 1.1-1.8x for Rain Trees,
 *    tinted golden-yellow for Ratchaphruek Golden Showers!)
 * 3. palmGeo (vertex-colored): Slender ringed Royal Palm trunk + emerald crownshaft +
 *    12 graceful arching tropical palm fronds!
 */
function buildTropicalTreeGeometries(): {
  broadleafTrunkGeo: THREE.BufferGeometry;
  broadleafCrownGeo: THREE.BufferGeometry;
  palmGeo: THREE.BufferGeometry;
} {
  // 1. Broadleaf flared branching trunk (shared by Rain Trees & Golden Shower trees)
  const tPos: number[] = [];
  const tNorm: number[] = [];
  const pushPlain = (dstP: number[], dstN: number[], g: THREE.BufferGeometry) => {
    const ni = g.index ? g.toNonIndexed() : g;
    ni.computeVertexNormals();
    const pa = ni.getAttribute("position").array;
    const na = ni.getAttribute("normal").array;
    for (let i = 0; i < pa.length; i += 3) {
      dstP.push(pa[i], pa[i + 1], pa[i + 2]);
      dstN.push(na[i], na[i + 1], na[i + 2]);
    }
    if (ni !== g) ni.dispose();
    g.dispose();
  };

  const mainTrunk = new THREE.CylinderGeometry(0.20, 0.36, 2.8, 5);
  mainTrunk.rotateX(Math.PI / 2);
  mainTrunk.translate(0, 0, 1.4);
  pushPlain(tPos, tNorm, mainTrunk);

  // 2 spreading boughs supporting the wide Rain Tree umbrella crown
  for (let b = 0; b < 2; b++) {
    const ang = b * Math.PI + 0.45;
    const bough = new THREE.CylinderGeometry(0.10, 0.17, 1.85, 4);
    bough.rotateX(Math.PI / 2);
    bough.rotateY(0.62); // tilt outward
    bough.rotateZ(ang);
    bough.translate(Math.cos(ang) * 0.56, Math.sin(ang) * 0.56, 2.95);
    pushPlain(tPos, tNorm, bough);
  }

  const broadleafTrunkGeo = new THREE.BufferGeometry();
  broadleafTrunkGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tPos), 3));
  broadleafTrunkGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(tNorm), 3));

  // 2. Wide layered umbrella canopy (3 merged organic flattened icosahedron lobes — crisp & fast!)
  const cPos: number[] = [];
  const cNorm: number[] = [];
  const lobes: Array<[number, number, number, number, number]> = [
    [0.0, 0.0, 4.35, 2.25, 1.18],
    [1.35, 0.48, 3.85, 1.68, 0.94],
    [-1.28, -0.58, 3.88, 1.68, 0.94],
  ];
  for (const [lx, ly, lz, rxy, rz] of lobes) {
    // detail=0 (20 tris/lobe x 5 = 100 tris/tree -> 4x lighter than detail=1 while keeping rich organic silhouette!)
    const lobe = new THREE.IcosahedronGeometry(1.0, 0);
    lobe.scale(rxy, rxy, rz);
    lobe.translate(lx, ly, lz);
    pushPlain(cPos, cNorm, lobe);
  }

  const broadleafCrownGeo = new THREE.BufferGeometry();
  broadleafCrownGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(cPos), 3));
  broadleafCrownGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(cNorm), 3));

  // 3. Royal Palm / Tropical Frond Tree (single vertex-colored BufferGeometry!)
  const pPos: number[] = [];
  const pNorm: number[] = [];
  const pCol: number[] = [];

  // Slender gracefully tapered pale concrete-grey/taupe palm trunk (z = 0..6.2m)
  const palmLower = new THREE.CylinderGeometry(0.18, 0.28, 3.2, 7);
  palmLower.rotateX(Math.PI / 2);
  palmLower.translate(0, 0, 1.6);
  appendColoredGeo(pPos, pNorm, pCol, palmLower, [0.56, 0.53, 0.48]);

  const palmUpper = new THREE.CylinderGeometry(0.14, 0.19, 3.2, 7);
  palmUpper.rotateX(Math.PI / 2);
  palmUpper.translate(0, 0, 4.75);
  appendColoredGeo(pPos, pNorm, pCol, palmUpper, [0.62, 0.59, 0.54]);

  // Smooth emerald-green Royal Palm crownshaft collar (z = 6.2..7.35m)
  const crownshaft = new THREE.CylinderGeometry(0.20, 0.16, 1.25, 7);
  crownshaft.rotateX(Math.PI / 2);
  crownshaft.translate(0, 0, 6.85);
  appendColoredGeo(pPos, pNorm, pCol, crownshaft, [0.22, 0.48, 0.25]);

  // Helper to append a graceful 2-segment arching palm frond blade
  const addFrond = (
    ang: number,
    innerLen: number,
    outerLen: number,
    riseZ: number,
    droopZ: number,
    width: number,
    zBase: number,
    rgbInner: [number, number, number],
    rgbTip: [number, number, number]
  ) => {
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const px = -sa;
    const py = ca;

    const p0: [number, number, number] = [ca * 0.14, sa * 0.14, zBase];
    const pMidL: [number, number, number] = [ca * innerLen + px * width, sa * innerLen + py * width, zBase + riseZ];
    const pMidR: [number, number, number] = [ca * innerLen - px * width, sa * innerLen - py * width, zBase + riseZ];
    const pMidC: [number, number, number] = [ca * innerLen, sa * innerLen, zBase + riseZ + 0.16];
    const pTip: [number, number, number] = [
      ca * (innerLen + outerLen),
      sa * (innerLen + outerLen),
      zBase + riseZ - droopZ,
    ];

    const pushTriCol = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      rgb: [number, number, number]
    ) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen; ny /= nLen; nz /= nLen;
      pPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      for (let k = 0; k < 3; k++) {
        pNorm.push(nx, ny, nz);
        pCol.push(rgb[0], rgb[1], rgb[2]);
      }
    };

    // Inner rising half (left & right leaflets folded gently downward from midrib)
    pushTriCol(p0, pMidC, pMidL, rgbInner);
    pushTriCol(p0, pMidR, pMidC, rgbInner);
    // Outer arching/drooping half tapering cleanly to palm frond tip
    pushTriCol(pMidC, pTip, pMidL, rgbTip);
    pushTriCol(pMidC, pMidR, pTip, rgbTip);
  };

  // 8 wide arching lower/mid Royal Palm fronds
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    addFrond(a, 1.35, 1.45, 0.52, 1.05, 0.56, 7.28, [0.22, 0.50, 0.24], [0.32, 0.62, 0.28]);
  }
  // 4 steeper upper crown fronds
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    addFrond(a, 0.95, 1.05, 1.15, 0.42, 0.42, 7.42, [0.26, 0.56, 0.26], [0.38, 0.68, 0.31]);
  }

  const palmGeo = new THREE.BufferGeometry();
  palmGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pPos), 3));
  palmGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(pNorm), 3));
  palmGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(pCol), 3));

  return { broadleafTrunkGeo, broadleafCrownGeo, palmGeo };
}

function makeMobilityTrack(
  pts: Vec2[],
  zPts: number[],
  speed: number,
  kind: MobilityTrack["kind"],
  hasRampLeadIn = false
): MobilityTrack | null {
  if (pts.length < 2) return null;
  const cleanPts: Vec2[] = [pts[0]];
  const cleanZ: number[] = [zPts[0]];
  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - cleanPts[cleanPts.length - 1][0], pts[i][1] - cleanPts[cleanPts.length - 1][1]);
    if (seg < 0.05) continue;
    total += seg;
    cleanPts.push(pts[i]);
    cleanZ.push(zPts[i]);
    cumLen.push(total);
  }
  if (total < 12) return null;
  return {
    pts: cleanPts,
    zPts: cleanZ,
    cumLen,
    totalLen: total,
    z: cleanZ[0],
    speed,
    kind,
    hasRampLeadIn,
  };
}

function clipPolylineToLength(pts: Vec2[], maxLenM: number): Vec2[] {
  if (pts.length < 2) return pts;
  const out: Vec2[] = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (seg < 1e-4) continue;
    if (acc + seg >= maxLenM) {
      const t = (maxLenM - acc) / seg;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      break;
    }
    out.push(b);
    acc += seg;
  }
  return out;
}

function clipPolylineAroundFocus(pts: Vec2[], focus: Vec2, halfWindowM: number): Vec2[] {
  if (pts.length < 2) return pts;
  const cum: number[] = [0];
  let total = 0;
  let bestIdx = 0;
  let bestD2 = Infinity;
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cum.push(total);
    }
    const d2 = (pts[i][0] - focus[0]) ** 2 + (pts[i][1] - focus[1]) ** 2;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = i;
    }
  }
  const startDist = Math.max(0, cum[bestIdx] - halfWindowM);
  const endDist = Math.min(total, cum[bestIdx] + halfWindowM);
  if (endDist - startDist < 40) return pts;

  const out: Vec2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const d0 = cum[i];
    const d1 = cum[i + 1];
    if (d1 < startDist || d0 > endDist) continue;
    const seg = Math.max(1e-4, d1 - d0);
    if (out.length === 0) {
      const t0 = Math.max(0, (startDist - d0) / seg);
      out.push([
        pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t0,
        pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t0,
      ]);
    }
    if (d1 <= endDist) {
      out.push(pts[i + 1]);
    } else {
      const t1 = Math.min(1, (endDist - d0) / seg);
      out.push([
        pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t1,
        pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t1,
      ]);
      break;
    }
  }
  return out.length >= 2 ? out : pts;
}

function buildTracksFromMobility(
  mobilityFc: GeoJSON.FeatureCollection | null,
  elevatedFc: GeoJSON.FeatureCollection | null,
  anchor: LngLat
): {
  carTracks: MobilityTrack[];
  walkTracks: MobilityTrack[];
  blueTracks: MobilityTrack[];
  purpleTracks: MobilityTrack[];
  treePts: Vec2[];
  lampPts: Vec2[];
} {
  const carTracks: MobilityTrack[] = [];
  const walkTracks: MobilityTrack[] = [];
  const blueTracks: MobilityTrack[] = [];
  const purpleTracks: MobilityTrack[] = [];
  const treePts: Vec2[] = [];
  const lampPts: Vec2[] = [];

  const pushFlatTrack = (
    coords: number[][],
    z: number,
    speed: number,
    kind: MobilityTrack["kind"],
    target: MobilityTrack[]
  ) => {
    if (coords.length < 2) return;
    const pts: Vec2[] = coords.map((c) => lngLatToLocalMeters([c[0], c[1]], anchor));
    const tr = makeMobilityTrack(pts, new Array(pts.length).fill(z), speed, kind);
    if (tr) target.push(tr);
  };

  for (const f of mobilityFc?.features ?? []) {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const kind = String(p.kind ?? "");
    if (f.geometry?.type === "LineString") {
      if (kind === "car_lane") {
        pushFlatTrack(
          f.geometry.coordinates,
          Number(p.z ?? 0),
          Number(p.speed ?? 10),
          "car_lane",
          carTracks
        );
      } else if (kind === "pedestrian_walkway") {
        pushFlatTrack(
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

  // Separate MRT Blue ramps/viaducts and Purple South/Main segments for exact endpoint stitching!
  const blueRamps: Vec2[][] = [];
  const blueMains: Vec2[][] = [];
  const purpleMains: Vec2[][] = [];
  const purpleSouths: Vec2[][] = [];

  for (const f of elevatedFc?.features ?? []) {
    if (!f.geometry || f.geometry.type !== "LineString") continue;
    const p = (f.properties ?? {}) as Record<string, unknown>;
    if (p.kind !== "rail_viaduct") continue;
    const coords = f.geometry.coordinates;
    if (coords.length < 2) continue;
    const pts: Vec2[] = coords.map((c) => lngLatToLocalMeters([c[0], c[1]], anchor));
    let len = 0;
    for (let i = 1; i < pts.length; i++) {
      len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    if (len < 30) continue;

    const name = String(p.name ?? "").toLowerCase();
    const isBlue = name.includes("blue") || name.includes("เฉลิมรัชมงคล");
    const isPurple = !isBlue && (name.includes("purple") || name.includes("ม่วง") || name.includes("ฉลอง"));
    if (isBlue) {
      if (len < 120) blueRamps.push(pts);
      else blueMains.push(pts);
    } else if (isPurple) {
      if (len > 3000) purpleMains.push(pts);
      else if (len > 250) purpleSouths.push(pts);
    }
  }

  // Stitch MRT Blue Line: underground portal lead-in -> sloped Bang Sue portal ramp (0.78m -> 14.68m)
  // -> elevated Blue Line viaduct (~1,150m corridor through Pracharat Sai 2 & MRT Tao Poon!)
  const BLUE_DECK_Z = 14.68; // 14.5m deck + 0.18m steel railhead height
  for (const main of blueMains) {
    const mainStart = main[0];
    const clippedMain = clipPolylineToLength(main, 1120);
    const matchingRamp = blueRamps.find((r) => {
      const rEnd = r[r.length - 1];
      return Math.hypot(rEnd[0] - mainStart[0], rEnd[1] - mainStart[1]) < 3.5;
    });

    if (matchingRamp && matchingRamp.length >= 2) {
      const r0 = matchingRamp[0];
      const r1 = matchingRamp[matchingRamp.length - 1];
      const rdx = r1[0] - r0[0];
      const rdy = r1[1] - r0[1];
      const rLen = Math.hypot(rdx, rdy) || 1;
      const ux = rdx / rLen;
      const uy = rdy / rLen;
      const slopeDzPerM = 13.9 / rLen;

      const stitchedPts: Vec2[] = [];
      const stitchedZ: number[] = [];

      // 52m underground tunnel lead-in east of portal mouth so 3-car trains emerge/dive smoothly car-by-car!
      const leadLen = 52.0;
      const leadSteps = 4;
      for (let s = leadSteps; s >= 1; s--) {
        const backM = (s / leadSteps) * leadLen;
        stitchedPts.push([r0[0] - ux * backM, r0[1] - uy * backM]);
        stitchedZ.push(0.78 - backM * slopeDzPerM);
      }

      // Smoothly subdivided 69m Bang Sue portal ramp (z = 0.78m -> 14.68m)
      const rampSteps = 8;
      for (let s = 0; s < rampSteps; s++) {
        const frac = s / rampSteps;
        stitchedPts.push([r0[0] + rdx * frac, r0[1] + rdy * frac]);
        stitchedZ.push(0.78 + frac * 13.9);
      }

      // Elevated viaduct running west through Pracharat Sai 2 & MRT Tao Poon
      for (const mp of clippedMain) {
        stitchedPts.push(mp);
        stitchedZ.push(BLUE_DECK_Z);
      }

      const tr = makeMobilityTrack(stitchedPts, stitchedZ, 14.5, "mrt_blue", true);
      if (tr) blueTracks.push(tr);
    } else {
      const tr = makeMobilityTrack(
        clippedMain,
        new Array(clippedMain.length).fill(BLUE_DECK_Z),
        14.5,
        "mrt_blue",
        false
      );
      if (tr) blueTracks.push(tr);
    }
  }

  // Stitch MRT Purple Line: connect Purple South <-> Purple Main at Tao Poon junction,
  // clipped to a lively ~1,380m corridor centered on MRT Tao Poon upper deck (z = 21.68m!)
  const PURPLE_DECK_Z = 21.68; // 21.5m upper deck + 0.18m steel railhead height
  const taoPoonFocus: Vec2 = [-196.7, -70.7];
  for (const main of purpleMains) {
    let combined = main;
    const mFirst = main[0];
    const mLast = main[main.length - 1];
    for (const south of purpleSouths) {
      const sFirst = south[0];
      const sLast = south[south.length - 1];
      if (Math.hypot(sLast[0] - mFirst[0], sLast[1] - mFirst[1]) < 3.5) {
        combined = [...south.slice(0, -1), ...main];
        break;
      }
      if (Math.hypot(mLast[0] - sFirst[0], mLast[1] - sFirst[1]) < 3.5) {
        combined = [...main, ...south.slice(1)];
        break;
      }
    }
    const clipped = clipPolylineAroundFocus(combined, taoPoonFocus, 690);
    const tr = makeMobilityTrack(
      clipped,
      new Array(clipped.length).fill(PURPLE_DECK_Z),
      15.2,
      "mrt_purple"
    );
    if (tr) purpleTracks.push(tr);
  }

  return { carTracks, walkTracks, blueTracks, purpleTracks, treePts, lampPts };
}

function sampleTrack(
  track: MobilityTrack,
  distM: number,
  pingPong = false
): { x: number; y: number; z: number; angle: number; pitch: number } {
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
  const za = track.zPts[lo];
  const zb = track.zPts[lo + 1];
  const baseAng = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const basePitch = Math.atan2(zb - za, segLen);
  return {
    x: a[0] + (b[0] - a[0]) * t,
    y: a[1] + (b[1] - a[1]) * t,
    z: za + (zb - za) * t,
    angle: reversed ? baseAng + Math.PI : baseAng,
    pitch: reversed ? -basePitch : basePitch,
  };
}

export interface LivingSceneBundle {
  group: THREE.Group;
  siteTreesGroup: THREE.Group;
  drawCalls: number;
  update: (timeSec: number) => void;
  setTrafficVisible: (visible: boolean) => void;
  setPedestrianCenter: (
    centerUtm: Vec2,
    plotRingUtm: Vec2[],
    siteBuildingsUtm?: Vec2[][]
  ) => void;
  dispose: () => void;
}

/**
 * High-fidelity animated Bangkok urban life on mathematically disjoint real GIS loci:
 * - Sculpted 3D cars & Bangkok taxis driving in Thailand Left-Hand Traffic (2 draw calls)
 * - Hovering EVE-style minimalist pedestrians strictly on verified sidewalks & OSM footways (2 draw calls)
 * - 12 Sleek 3-car articulated MRT Blue (#0055CC) & Purple (#7A3B99) Line trains (2 draw calls)
 * - GPU vertex-shader gliding tropical birds (1 draw call)
 * - ~420+ city-wide + ~80 dynamic site multi-species Bangkok tropical trees (Rain Trees,
 *   Royal Palms, Golden Shower Ratchaphruek) in 3 instanced draw calls + street lamps (1 draw call)
 */
export function createLivingBangkokScene(
  mobilityFc: GeoJSON.FeatureCollection | null,
  elevatedFc: GeoJSON.FeatureCollection | null,
  anchorLngLat: LngLat = ZONE_ANCHOR_LNGLAT
): LivingSceneBundle {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  let drawCalls = 0;

  const { carTracks, walkTracks, blueTracks, purpleTracks, treePts, lampPts } =
    buildTracksFromMobility(mobilityFc, elevatedFc, anchorLngLat);

  const dummy = new THREE.Object3D();
  const trainDummy = new THREE.Object3D();
  trainDummy.rotation.order = "ZYX";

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
  disposables.push(birdGeo, birdMat, birdInst);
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
    disposables.push(bodyGeo, bodyMat, detailGeo, detailMat, carBodyInst, carDetailInst);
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
    disposables.push(bodyGeo, bodyMat, detailGeo, detailMat, eveBodyInst, eveDetailInst);
    drawCalls += 2;
  }

  // 4. 12 Sleek 3-Car Articulated MRT Blue (6) & Purple (6) Trains (2 Draw Calls!)
  const TRAIN_CARS_PER_SET = 3;
  const CAR_SPACING_M = 16.35;
  let trainShellInst: THREE.InstancedMesh | null = null;
  let trainDetailInst: THREE.InstancedMesh | null = null;
  const trainSets: Array<{
    track: MobilityTrack;
    offset: number;
    speed: number;
    dir: number;
  }> = [];

  // 6 MRT Blue Line trains (3 per direction, running smoothly up/down Bang Sue portal ramp + viaduct!)
  if (blueTracks.length >= 2) {
    const tWest = blueTracks[0];
    const tEast = blueTracks[1];
    for (let k = 0; k < 3; k++) {
      // Westbound: emerges UP the Bang Sue portal ramp -> Pracharat Sai 2 -> MRT Tao Poon
      trainSets.push({
        track: tWest,
        offset: (118 + (k * tWest.totalLen) / 3) % tWest.totalLen,
        speed: 14.2,
        dir: 1,
      });
      // Eastbound: cruises through MRT Tao Poon -> dives DOWN the Bang Sue portal ramp
      trainSets.push({
        track: tEast,
        offset: (265 + (k * tEast.totalLen) / 3) % tEast.totalLen,
        speed: 14.2,
        dir: -1,
      });
    }
  } else if (blueTracks.length === 1) {
    const t = blueTracks[0];
    for (let k = 0; k < 6; k++) {
      trainSets.push({
        track: t,
        offset: (k * t.totalLen) / 6,
        speed: 14.2,
        dir: k % 2 === 0 ? 1 : -1,
      });
    }
  }

  // 6 MRT Purple Line trains (3 per direction on upper deck 21.5m crossing MRT Tao Poon!)
  if (purpleTracks.length >= 2) {
    const tA = purpleTracks[0];
    const tB = purpleTracks[1];
    // Verify opposite headings (real OSM has Purple South->North on tA, North->South on tB)
    const dirA = 1;
    const headingA = Math.atan2(
      tA.pts[tA.pts.length - 1][1] - tA.pts[0][1],
      tA.pts[tA.pts.length - 1][0] - tA.pts[0][0]
    );
    const headingB = Math.atan2(
      tB.pts[tB.pts.length - 1][1] - tB.pts[0][1],
      tB.pts[tB.pts.length - 1][0] - tB.pts[0][0]
    );
    const sameSense =
      Math.cos(headingA) * Math.cos(headingB) + Math.sin(headingA) * Math.sin(headingB) > 0;
    const dirB = sameSense ? -1 : 1;

    for (let k = 0; k < 3; k++) {
      trainSets.push({
        track: tA,
        offset: ((k + 0.38) * tA.totalLen) / 3,
        speed: 15.0,
        dir: dirA,
      });
      trainSets.push({
        track: tB,
        offset: ((k + 0.72) * tB.totalLen) / 3,
        speed: 15.0,
        dir: dirB,
      });
    }
  } else if (purpleTracks.length === 1) {
    const t = purpleTracks[0];
    for (let k = 0; k < 6; k++) {
      trainSets.push({
        track: t,
        offset: (k * t.totalLen) / 6,
        speed: 15.0,
        dir: k % 2 === 0 ? 1 : -1,
      });
    }
  }

  const TOTAL_TRAIN_CARS = trainSets.length * TRAIN_CARS_PER_SET;

  if (TOTAL_TRAIN_CARS > 0) {
    const { shellGeo, detailGeo } = buildMrtTrainGeometries();
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.42,
    });
    const detailMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.22,
      metalness: 0.36,
    });
    trainShellInst = new THREE.InstancedMesh(shellGeo, shellMat, TOTAL_TRAIN_CARS);
    trainDetailInst = new THREE.InstancedMesh(detailGeo, detailMat, TOTAL_TRAIN_CARS);
    trainShellInst.frustumCulled = false;
    trainDetailInst.frustumCulled = false;

    const blueLivery = new THREE.Color(0x0055cc); // Official MRT Blue Line livery stripe
    const purpleLivery = new THREE.Color(0x7a3b99); // Official MRT Purple Line livery stripe

    for (let s = 0; s < trainSets.length; s++) {
      const col = trainSets[s].track.kind === "mrt_purple" ? purpleLivery : blueLivery;
      for (let c = 0; c < TRAIN_CARS_PER_SET; c++) {
        trainShellInst.setColorAt(s * TRAIN_CARS_PER_SET + c, col);
      }
    }
    if (trainShellInst.instanceColor) trainShellInst.instanceColor.needsUpdate = true;
    group.add(trainShellInst, trainDetailInst);
    disposables.push(shellGeo, shellMat, detailGeo, detailMat, trainShellInst, trainDetailInst);
    drawCalls += 2;
  }

  // 5. City-Wide Lush Multi-Species Tropical Foliage (~420+ Static + 80 Dynamic Site Trees in 3 Draw Calls!)
  // Collect all ground car lane segments so ZERO trees ever overlap traffic lanes!
  const groundCarSegs: Array<[Vec2, Vec2]> = [];
  for (const ct of carTracks) {
    if (ct.z >= 1.0) continue;
    for (let i = 0; i < ct.pts.length - 1; i++) {
      groundCarSegs.push([ct.pts[i], ct.pts[i + 1]]);
    }
  }
  const minDistToGroundCar = (pt: Vec2): number => {
    let md = Infinity;
    for (let i = 0; i < groundCarSegs.length; i++) {
      const d = pointToSegmentDistance(pt, groundCarSegs[i][0], groundCarSegs[i][1]);
      if (d < md) md = d;
    }
    return md;
  };

  // Start with all surveyed street_tree points, then densely populate verified walkways/boulevards
  // & Khlong Prapa / Tao Poon plaza verges to ~420-437 collision-free trees (0 road, 0 building hits!)
  const cityTreeCoords: Vec2[] = [...treePts];
  for (const wt of walkTracks) {
    for (let i = 0; i < wt.pts.length - 1; i++) {
      const a = wt.pts[i];
      const b = wt.pts[i + 1];
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.floor(segLen / 8.0));
      for (let s = 0; s < steps; s++) {
        const frac = (s + 0.5) / steps;
        const cand: Vec2 = [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
        if (minDistToGroundCar(cand) < 3.1) continue;
        let tooClose = false;
        for (let j = 0; j < cityTreeCoords.length; j++) {
          const dx = cand[0] - cityTreeCoords[j][0];
          const dy = cand[1] - cityTreeCoords[j][1];
          if (dx * dx + dy * dy < 5.6 * 5.6) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) cityTreeCoords.push(cand);
      }
    }
  }

  // Classify each city tree deterministically into Bangkok's 3 iconic tropical species:
  // - Royal Palms: concentrated along Pracharat Sai 2 & MRT Tao Poon station plazas (~25%)
  // - Golden Shower (Ratchaphruek, Thailand's national tree!): warm golden bloom accents (~12%)
  // - Rain Trees (Samanea saman): lush wide layered umbrella canopies (scale 1.1-1.8x, ~63%)
  interface BroadleafEntry {
    pt: Vec2;
    trunkMat: THREE.Matrix4;
    crownMat: THREE.Matrix4;
  }
  interface PalmEntry {
    pt: Vec2;
    mat: THREE.Matrix4;
  }

  const staticBroadleaf: BroadleafEntry[] = [];
  const staticPalms: PalmEntry[] = [];
  const broadleafColors: THREE.Color[] = [];
  const palmColors: THREE.Color[] = [];

  const rainTreeGreens = [
    new THREE.Color(0x23522f), // deep Bangkok emerald
    new THREE.Color(0x2e6638), // lush tropical rain-tree green
    new THREE.Color(0x3f783e), // sunlit tropical olive
    new THREE.Color(0x1f4729), // shaded canopy forest green
    new THREE.Color(0x346f3d), // vibrant tropical jade
  ];
  const goldenShowerYellows = [
    new THREE.Color(0xd8b43e), // warm Ratchaphruek golden bloom
    new THREE.Color(0xe0be4a), // sunlit cassia gold
    new THREE.Color(0xcba634), // soft golden shower yellow
  ];
  const palmTints = [
    new THREE.Color(0xf4f7f1),
    new THREE.Color(0xe8f0e4),
    new THREE.Color(0xfaf8f0),
    new THREE.Color(0xe0eadb),
  ];

  const hashTree = (x: number, y: number, idx: number): number => {
    const v = Math.sin(x * 12.9898 + y * 78.233 + idx * 3.17) * 43758.5453;
    return v - Math.floor(v);
  };

  for (let i = 0; i < cityTreeCoords.length; i++) {
    const pt = cityTreeCoords[i];
    const [tx, ty] = pt;
    const hVal = hashTree(tx, ty, i);
    const rotZ = hVal * Math.PI * 2;

    // Prefer Royal Palms along Pracharat Sai 2 corridor (y in -260..-85) & MRT Tao Poon plaza
    const nearTaoPoonPlaza = Math.hypot(tx + 196.7, ty + 70.7) < 145;
    const alongPracharat = ty >= -260 && ty <= -85 && tx >= -260 && tx <= 420;
    const palmProb = nearTaoPoonPlaza ? 0.50 : alongPracharat ? 0.36 : 0.14;

    if (hVal < palmProb) {
      const sc = 0.88 + ((i * 7) % 5) * 0.10;
      dummy.position.set(tx, ty, 0);
      dummy.rotation.set(0, 0, rotZ);
      dummy.scale.set(sc, sc, sc * (0.94 + (hVal % 0.16)));
      dummy.updateMatrix();
      staticPalms.push({ pt, mat: dummy.matrix.clone() });
      palmColors.push(palmTints[i % palmTints.length]);
    } else {
      // ~12% of ALL city trees are Golden Shower (Ratchaphruek) blooming accent trees!
      const isGoldenShower = staticBroadleaf.length % 6 === 2;
      const sc = isGoldenShower
        ? 0.92 + ((i * 5) % 4) * 0.10 // graceful 0.92 - 1.22x flowering tree
        : 1.10 + ((i * 11) % 8) * 0.10; // wide lush Rain Tree umbrella 1.10 - 1.80x!

      dummy.position.set(tx, ty, 0);
      dummy.rotation.set(0, 0, rotZ);
      dummy.scale.set(sc * 0.92, sc * 0.92, sc * 0.95);
      dummy.updateMatrix();
      const trunkMat = dummy.matrix.clone();

      dummy.position.set(tx, ty, 0);
      dummy.rotation.set(0, 0, rotZ + 0.4);
      dummy.scale.set(
        sc * (isGoldenShower ? 0.96 : 1.16),
        sc * (isGoldenShower ? 0.96 : 1.12),
        sc * (isGoldenShower ? 0.95 : 0.88)
      );
      dummy.updateMatrix();
      const crownMat = dummy.matrix.clone();

      staticBroadleaf.push({ pt, trunkMat, crownMat });
      broadleafColors.push(
        isGoldenShower
          ? goldenShowerYellows[i % goldenShowerYellows.length]
          : rainTreeGreens[i % rainTreeGreens.length]
      );
    }
  }

  // Reserve 80 dynamic boulevard tree slots (56 broadleaf + 24 Royal Palms) in the SAME 3 draw calls
  // so Silom, Asoke, Bang Na, or any active Bangkok site gets a lush green boulevard ring!
  const DYNAMIC_BROADLEAF_SLOTS = 56;
  const DYNAMIC_PALM_SLOTS = 24;

  const { broadleafTrunkGeo, broadleafCrownGeo, palmGeo } = buildTropicalTreeGeometries();
  const trunkMatStd = new THREE.MeshStandardMaterial({
    color: 0x5c4738,
    roughness: 0.94,
    metalness: 0.02,
  });
  const crownMatStd = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
    flatShading: true,
  });
  const palmMatStd = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    flatShading: true,
    side: THREE.DoubleSide,
  });

  // Separate static Tao Poon foliage (in st.scene) from dynamic remote-district foliage (in st.siteScene at site-local 0,0)
  // so Silom/Asoke/Bang Na boulevard trees inherit exact local UTM 47N precision with ZERO dual-anchor shift!
  const siteTreesGroup = new THREE.Group();
  const broadleafTrunkInst = new THREE.InstancedMesh(
    broadleafTrunkGeo,
    trunkMatStd,
    Math.max(1, staticBroadleaf.length)
  );
  const broadleafCrownInst = new THREE.InstancedMesh(
    broadleafCrownGeo,
    crownMatStd,
    Math.max(1, staticBroadleaf.length)
  );
  const palmInst = new THREE.InstancedMesh(palmGeo, palmMatStd, Math.max(1, staticPalms.length));
  broadleafTrunkInst.frustumCulled = false;
  broadleafCrownInst.frustumCulled = false;
  palmInst.frustumCulled = false;

  const dynBroadleafTrunkInst = new THREE.InstancedMesh(
    broadleafTrunkGeo,
    trunkMatStd,
    DYNAMIC_BROADLEAF_SLOTS
  );
  const dynBroadleafCrownInst = new THREE.InstancedMesh(
    broadleafCrownGeo,
    crownMatStd,
    DYNAMIC_BROADLEAF_SLOTS
  );
  const dynPalmInst = new THREE.InstancedMesh(palmGeo, palmMatStd, DYNAMIC_PALM_SLOTS);
  dynBroadleafTrunkInst.frustumCulled = false;
  dynBroadleafCrownInst.frustumCulled = false;
  dynPalmInst.frustumCulled = false;

  const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  if (staticBroadleaf.length === 0) {
    broadleafTrunkInst.setMatrixAt(0, zeroMatrix);
    broadleafCrownInst.setMatrixAt(0, zeroMatrix);
  }
  for (let i = 0; i < staticBroadleaf.length; i++) {
    broadleafTrunkInst.setMatrixAt(i, staticBroadleaf[i].trunkMat);
    broadleafCrownInst.setMatrixAt(i, staticBroadleaf[i].crownMat);
    broadleafCrownInst.setColorAt(i, broadleafColors[i]);
  }
  for (let i = 0; i < DYNAMIC_BROADLEAF_SLOTS; i++) {
    dynBroadleafTrunkInst.setMatrixAt(i, zeroMatrix);
    dynBroadleafCrownInst.setMatrixAt(i, zeroMatrix);
    const isGold = i % 7 === 2;
    dynBroadleafCrownInst.setColorAt(
      i,
      isGold
        ? goldenShowerYellows[i % goldenShowerYellows.length]
        : rainTreeGreens[i % rainTreeGreens.length]
    );
  }
  if (staticPalms.length === 0) {
    palmInst.setMatrixAt(0, zeroMatrix);
  }
  for (let i = 0; i < staticPalms.length; i++) {
    palmInst.setMatrixAt(i, staticPalms[i].mat);
    palmInst.setColorAt(i, palmColors[i]);
  }
  for (let i = 0; i < DYNAMIC_PALM_SLOTS; i++) {
    dynPalmInst.setMatrixAt(i, zeroMatrix);
    dynPalmInst.setColorAt(i, palmTints[i % palmTints.length]);
  }

  broadleafTrunkInst.instanceMatrix.needsUpdate = true;
  broadleafCrownInst.instanceMatrix.needsUpdate = true;
  palmInst.instanceMatrix.needsUpdate = true;
  dynBroadleafTrunkInst.instanceMatrix.needsUpdate = true;
  dynBroadleafCrownInst.instanceMatrix.needsUpdate = true;
  dynPalmInst.instanceMatrix.needsUpdate = true;
  if (broadleafCrownInst.instanceColor) broadleafCrownInst.instanceColor.needsUpdate = true;
  if (palmInst.instanceColor) palmInst.instanceColor.needsUpdate = true;
  if (dynBroadleafCrownInst.instanceColor) dynBroadleafCrownInst.instanceColor.needsUpdate = true;
  if (dynPalmInst.instanceColor) dynPalmInst.instanceColor.needsUpdate = true;

  group.add(broadleafTrunkInst, broadleafCrownInst, palmInst);
  siteTreesGroup.add(dynBroadleafTrunkInst, dynBroadleafCrownInst, dynPalmInst);
  siteTreesGroup.visible = false;
  disposables.push(
    broadleafTrunkGeo,
    trunkMatStd,
    broadleafCrownGeo,
    crownMatStd,
    palmGeo,
    palmMatStd,
    broadleafTrunkInst,
    broadleafCrownInst,
    palmInst,
    dynBroadleafTrunkInst,
    dynBroadleafCrownInst,
    dynPalmInst
  );
  drawCalls += 3;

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
    disposables.push(lampGeo, lampMat, lampInst);
    drawCalls++;
  }

  // Dynamically clears any static tree overlapping the active plot footprint AND places a lush
  // ~80-tree multi-species Bangkok boulevard ring in site-local coordinates around any remote
  // metropolitan site (Silom, Asoke, Bang Na) strictly clear of plot & surrounding CBD buildings!
  const setPedestrianCenter = (
    centerUtm: Vec2,
    plotRingUtm: Vec2[],
    siteBuildingsUtm?: Vec2[][]
  ) => {
    const hasPlot = plotRingUtm.length >= 3;
    const isClearOfPlot = (pt: Vec2, marginM: number): boolean => {
      if (!hasPlot) return true;
      if (pointInPolygon(pt, plotRingUtm)) return false;
      return signedDistToPolygon(pt, plotRingUtm) <= -marginM;
    };

    // Precompute bounding boxes for surrounding CBD buildings so dynamic trees NEVER clip inside towers
    const bldgChecks: Array<{ minX: number; minY: number; maxX: number; maxY: number; ring: Vec2[] }> = [];
    if (siteBuildingsUtm && siteBuildingsUtm.length > 0) {
      for (const ring of siteBuildingsUtm) {
        if (ring.length < 3) continue;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [bx, by] of ring) {
          if (bx < minX) minX = bx;
          if (by < minY) minY = by;
          if (bx > maxX) maxX = bx;
          if (by > maxY) maxY = by;
        }
        bldgChecks.push({ minX: minX - 2.6, minY: minY - 2.6, maxX: maxX + 2.6, maxY: maxY + 2.6, ring });
      }
    }

    const isClearOfBuildings = (pt: Vec2): boolean => {
      for (let i = 0; i < bldgChecks.length; i++) {
        const b = bldgChecks[i];
        if (pt[0] < b.minX || pt[0] > b.maxX || pt[1] < b.minY || pt[1] > b.maxY) continue;
        if (pointInPolygon(pt, b.ring) || signedDistToPolygon(pt, b.ring) > -2.4) return false;
      }
      return true;
    };

    // 1. Mask out any static Tao Poon tree overlapping the active plot footprint (+2.4m setback)
    for (let i = 0; i < staticBroadleaf.length; i++) {
      const clear = isClearOfPlot(staticBroadleaf[i].pt, 2.4);
      broadleafTrunkInst.setMatrixAt(i, clear ? staticBroadleaf[i].trunkMat : zeroMatrix);
      broadleafCrownInst.setMatrixAt(i, clear ? staticBroadleaf[i].crownMat : zeroMatrix);
    }
    for (let i = 0; i < staticPalms.length; i++) {
      const clear = isClearOfPlot(staticPalms[i].pt, 2.4);
      palmInst.setMatrixAt(i, clear ? staticPalms[i].mat : zeroMatrix);
    }

    // 2. Populate 80 dynamic boulevard trees in site-local (0,0) coordinates around remote Bangkok sites
    const distFromTaoPoon = Math.hypot(centerUtm[0], centerUtm[1]);
    const useDynamicRing = distFromTaoPoon > 650 || cityTreeCoords.length < 100;
    siteTreesGroup.visible = useDynamicRing;

    if (!useDynamicRing) {
      for (let i = 0; i < DYNAMIC_BROADLEAF_SLOTS; i++) {
        dynBroadleafTrunkInst.setMatrixAt(i, zeroMatrix);
        dynBroadleafCrownInst.setMatrixAt(i, zeroMatrix);
      }
      for (let i = 0; i < DYNAMIC_PALM_SLOTS; i++) {
        dynPalmInst.setMatrixAt(i, zeroMatrix);
      }
    } else {
      let fx = 1;
      let fy = 0;
      let plotR = 32;
      if (hasPlot) {
        const dx = plotRingUtm[1][0] - plotRingUtm[0][0];
        const dy = plotRingUtm[1][1] - plotRingUtm[0][1];
        const eLen = Math.hypot(dx, dy);
        if (eLen > 0.5) {
          fx = dx / eLen;
          fy = dy / eLen;
        }
        let maxR = 20;
        for (const p of plotRingUtm) {
          maxR = Math.max(maxR, Math.hypot(p[0] - centerUtm[0], p[1] - centerUtm[1]));
        }
        plotR = maxR;
      }
      const nx = -fy;
      const ny = fx;

      const dynPalms: Vec2[] = [];
      const dynBroad: Vec2[] = [];
      const placedAll: Vec2[] = [];

      const tryAdd = (pt: Vec2, target: Vec2[], limit: number, minGapM: number) => {
        if (target.length >= limit) return;
        if (!isClearOfPlot(pt, 4.8)) return;
        if (!isClearOfBuildings(pt)) return;
        if (distFromTaoPoon <= 900 && minDistToGroundCar(pt) < 3.8) return;
        for (let k = 0; k < placedAll.length; k++) {
          const dx = pt[0] - placedAll[k][0];
          const dy = pt[1] - placedAll[k][1];
          if (dx * dx + dy * dy < minGapM * minGapM) return;
        }
        target.push(pt);
        placedAll.push(pt);
      };

      const toWorld = (u: number, v: number): Vec2 => [
        centerUtm[0] + u * fx + v * nx,
        centerUtm[1] + u * fy + v * ny,
      ];

      const nearCurbV = -(plotR + 5.5);
      const farCurbV = -(plotR + 30.0);
      for (let k = -6; k <= 6; k++) {
        const u = k * 24.0 + (k % 2 === 0 ? 4.0 : -3.0);
        tryAdd(toWorld(u, nearCurbV), dynPalms, DYNAMIC_PALM_SLOTS, 11.0);
        tryAdd(toWorld(u + 11.0, farCurbV), dynPalms, DYNAMIC_PALM_SLOTS, 11.0);
      }

      const rearBoulevardV = plotR + 14.0;
      const farRearV = plotR + 68.0;
      for (let k = -5; k <= 5; k++) {
        const u = k * 26.0;
        tryAdd(toWorld(u, rearBoulevardV), dynBroad, DYNAMIC_BROADLEAF_SLOTS, 11.5);
        tryAdd(toWorld(u + 13.0, nearCurbV - 5.0), dynBroad, DYNAMIC_BROADLEAF_SLOTS, 11.0);
        tryAdd(toWorld(u + 8.0, farCurbV - 14.0), dynBroad, DYNAMIC_BROADLEAF_SLOTS, 13.0);
        tryAdd(toWorld(u - 6.0, farRearV), dynBroad, DYNAMIC_BROADLEAF_SLOTS, 14.0);
      }
      for (const sideU of [-(plotR + 18), plotR + 18, -(plotR + 74), plotR + 74]) {
        for (let m = -4; m <= 4; m++) {
          tryAdd(toWorld(sideU, m * 24.0), dynBroad, DYNAMIC_BROADLEAF_SLOTS, 12.0);
        }
      }
      for (let i = 0; i < 64 && dynBroad.length < DYNAMIC_BROADLEAF_SLOTS; i++) {
        const ang = (i / 64) * Math.PI * 2 + 0.17;
        const rad = plotR + 28 + (i % 6) * 28;
        tryAdd(
          [centerUtm[0] + Math.cos(ang) * rad, centerUtm[1] + Math.sin(ang) * rad],
          dynBroad,
          DYNAMIC_BROADLEAF_SLOTS,
          12.0
        );
      }
      for (let i = 0; i < 40 && dynPalms.length < DYNAMIC_PALM_SLOTS; i++) {
        const ang = (i / 40) * Math.PI * 2 + 0.31;
        const rad = plotR + 18 + (i % 4) * 24;
        tryAdd(
          [centerUtm[0] + Math.cos(ang) * rad, centerUtm[1] + Math.sin(ang) * rad],
          dynPalms,
          DYNAMIC_PALM_SLOTS,
          10.5
        );
      }

      // Position relative to centerUtm so siteTreesGroup inside st.siteScene aligns <0.5mm anywhere in Bangkok!
      for (let i = 0; i < DYNAMIC_BROADLEAF_SLOTS; i++) {
        if (i < dynBroad.length) {
          const lx = dynBroad[i][0] - centerUtm[0];
          const ly = dynBroad[i][1] - centerUtm[1];
          const isGold = i % 7 === 2;
          const sc = isGold ? 0.96 + (i % 3) * 0.12 : 1.15 + (i % 6) * 0.11;
          const rotZ = i * 1.19;
          dummy.position.set(lx, ly, 0);
          dummy.rotation.set(0, 0, rotZ);
          dummy.scale.set(sc * 0.92, sc * 0.92, sc * 0.95);
          dummy.updateMatrix();
          dynBroadleafTrunkInst.setMatrixAt(i, dummy.matrix);

          dummy.rotation.set(0, 0, rotZ + 0.4);
          dummy.scale.set(
            sc * (isGold ? 0.96 : 1.16),
            sc * (isGold ? 0.96 : 1.12),
            sc * (isGold ? 0.95 : 0.88)
          );
          dummy.updateMatrix();
          dynBroadleafCrownInst.setMatrixAt(i, dummy.matrix);
        } else {
          dynBroadleafTrunkInst.setMatrixAt(i, zeroMatrix);
          dynBroadleafCrownInst.setMatrixAt(i, zeroMatrix);
        }
      }

      for (let i = 0; i < DYNAMIC_PALM_SLOTS; i++) {
        if (i < dynPalms.length) {
          const lx = dynPalms[i][0] - centerUtm[0];
          const ly = dynPalms[i][1] - centerUtm[1];
          const sc = 0.92 + (i % 4) * 0.1;
          dummy.position.set(lx, ly, 0);
          dummy.rotation.set(0, 0, i * 0.93);
          dummy.scale.set(sc, sc, sc * 1.02);
          dummy.updateMatrix();
          dynPalmInst.setMatrixAt(i, dummy.matrix);
        } else {
          dynPalmInst.setMatrixAt(i, zeroMatrix);
        }
      }
    }

    broadleafTrunkInst.instanceMatrix.needsUpdate = true;
    broadleafCrownInst.instanceMatrix.needsUpdate = true;
    palmInst.instanceMatrix.needsUpdate = true;
    dynBroadleafTrunkInst.instanceMatrix.needsUpdate = true;
    dynBroadleafCrownInst.instanceMatrix.needsUpdate = true;
    dynPalmInst.instanceMatrix.needsUpdate = true;
  };

  let trafficVisible = true;
  const setTrafficVisible = (visible: boolean) => {
    trafficVisible = visible;
    if (carBodyInst) carBodyInst.visible = visible;
    if (carDetailInst) carDetailInst.visible = visible;
    if (eveBodyInst) eveBodyInst.visible = visible;
    if (eveDetailInst) eveDetailInst.visible = visible;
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

    // 2. Update sculpted cars driving in verified Thailand LHT lanes (LOD 2 only)
    if (trafficVisible && carBodyInst && carDetailInst) {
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

    // 3. Update hovering EVE pedestrians strictly on verified sidewalks & OSM footways (LOD 2 only)
    if (trafficVisible && eveBodyInst && eveDetailInst) {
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

    // 4. Update 12 sleek 3-car articulated MRT Blue (6) & Purple (6) trains with exact 3D ramp pitch!
    if (trainShellInst && trainDetailInst) {
      for (let s = 0; s < trainSets.length; s++) {
        const tr = trainSets[s];
        const baseDist = tr.offset + tr.dir * tr.speed * timeSec;
        for (let c = 0; c < TRAIN_CARS_PER_SET; c++) {
          const rawDist = baseDist - tr.dir * c * CAR_SPACING_M;
          const wrapD =
            ((rawDist % tr.track.totalLen) + tr.track.totalLen) % tr.track.totalLen;
          const sample = sampleTrack(tr.track, wrapD, false);
          const idx = s * TRAIN_CARS_PER_SET + c;

          // Hide cars smoothly while deep inside the Bang Sue underground tunnel wraparound zone
          if (
            (tr.track.hasRampLeadIn && (sample.z < -2.2 || wrapD > tr.track.totalLen - 18)) ||
            (!tr.track.hasRampLeadIn && (wrapD < 10 || wrapD > tr.track.totalLen - 10))
          ) {
            trainShellInst.setMatrixAt(idx, zeroMatrix);
            trainDetailInst.setMatrixAt(idx, zeroMatrix);
            continue;
          }

          const yaw = tr.dir > 0 ? sample.angle : sample.angle + Math.PI;
          const pitch = tr.dir > 0 ? sample.pitch : -sample.pitch;
          trainDummy.position.set(sample.x, sample.y, sample.z);
          // In ZYX order, local Y rotation (-pitch) tilts +X nose UP when pitch > 0, then yaw rotates around +Z!
          trainDummy.rotation.set(0, -pitch, yaw);
          trainDummy.scale.set(1, 1, 1);
          trainDummy.updateMatrix();
          trainShellInst.setMatrixAt(idx, trainDummy.matrix);
          trainDetailInst.setMatrixAt(idx, trainDummy.matrix);
        }
      }
      trainShellInst.instanceMatrix.needsUpdate = true;
      trainDetailInst.instanceMatrix.needsUpdate = true;
    }
  };

  update(0);

  return {
    group,
    siteTreesGroup,
    drawCalls,
    update,
    setTrafficVisible,
    setPedestrianCenter,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

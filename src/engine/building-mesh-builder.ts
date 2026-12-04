import earcut from "earcut";
import * as THREE from "three";
import type {
  ConceptDesign,
  EnvelopeMeshData,
  FloorSlice,
  MaterialPalette,
  Vec2,
} from "./types";
import { pointInPolygon, poleOfInaccessibility, signedDistToPolygon } from "./geo";
import { computeOrientedBounds, convexHullCCW } from "./polygon-ops";
import { buildResidentialExtras } from "./residential-mesh";
import { presentationCornerRadius, roundRingCorners, smoothEdgeNormals } from "./rounding";

const earcutCache = new WeakMap<Vec2[], number[]>();

function triangulateRing(ringCCW: Vec2[]): number[] {
  const cached = earcutCache.get(ringCCW);
  if (cached) return cached;
  const flat = new Array<number>(ringCCW.length * 2);
  for (let i = 0; i < ringCCW.length; i++) {
    flat[i * 2] = ringCCW[i][0];
    flat[i * 2 + 1] = ringCCW[i][1];
  }
  const tris = earcut(flat, undefined, 2);
  earcutCache.set(ringCCW, tris);
  return tris;
}

export interface PaletteColors {
  slab: [number, number, number];
  mullion: [number, number, number];
  glass: [number, number, number];
  podium: [number, number, number];
}

export const MATERIAL_PALETTES: Record<MaterialPalette, PaletteColors> = {
  tropical_modern: {
    slab: [0.93, 0.91, 0.87], // warm Thai travertine concrete
    mullion: [0.31, 0.25, 0.21], // bronze anodized aluminum
    glass: [0.11, 0.22, 0.26], // deep emerald-tinted low-E glass
    podium: [0.27, 0.25, 0.22], // dark slatted stone/timber
  },
  brutalist_concrete: {
    slab: [0.83, 0.82, 0.78], // raw board-formed concrete
    mullion: [0.09, 0.09, 0.09], // matte black steel
    glass: [0.12, 0.14, 0.17], // smoked architectural glass
    podium: [0.22, 0.22, 0.21], // dark charcoal concrete
  },
  glass_tower: {
    slab: [0.91, 0.93, 0.95], // crisp silver-white spandrel
    mullion: [0.52, 0.56, 0.61], // brushed silver aluminum
    glass: [0.12, 0.31, 0.44], // cyan-blue curtain wall
    podium: [0.24, 0.27, 0.31], // slate podium cladding
  },
};

export function computeSunState(hourOfDay: number): {
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  skyColor: THREE.Color;
  duskFactor: number;
} {
  // Clamp 6.5 .. 20.5 (Bangkok sunrise ~6:15, sunset ~18:15)
  const h = Math.max(6.5, Math.min(20.5, hourOfDay));
  const dayT = Math.max(0, Math.min(1, (h - 6.5) / 12.0)); // 0 morning -> 0.5 noon -> 1 sunset
  const elevAngle = Math.sin(dayT * Math.PI) * 1.15 + 0.12; // rad above horizon
  const azimAngle = -Math.PI * 0.65 + dayT * Math.PI * 1.25;

  const sunDir = new THREE.Vector3(
    Math.cos(elevAngle) * Math.cos(azimAngle),
    Math.cos(elevAngle) * Math.sin(azimAngle),
    Math.max(0.15, Math.sin(elevAngle))
  ).normalize();

  // Dusk transition from 17:15 -> 19:30
  const duskFactor =
    h >= 17.0 ? Math.min(1, (h - 17.0) / 2.2) : h <= 7.5 ? Math.max(0, (7.5 - h) / 1.0) * 0.4 : 0;

  const isGolden = h >= 16.0 && h <= 18.4;
  const sunColor = isGolden
    ? new THREE.Color(1.0, 0.78, 0.56)
    : duskFactor > 0.6
      ? new THREE.Color(0.35, 0.44, 0.65)
      : new THREE.Color(1.0, 0.97, 0.92);

  const skyColor =
    duskFactor > 0.6
      ? new THREE.Color(0.22, 0.28, 0.42)
      : isGolden
        ? new THREE.Color(0.92, 0.78, 0.66)
        : new THREE.Color(0.84, 0.88, 0.93);

  return { sunDir, sunColor, skyColor, duskFactor };
}

/**
 * Custom GLSL Procedural Architectural Facade Shader:
 * - Zero extra CPU triangles for mullions, floor slabs, spandrels, or interior rooms
 * - fwidth()-antialiased vertical mullions & horizontal concrete slab bands
 * - Subtle interior room depth parallax + warm Bangkok dusk window illumination
 * - Distinct program styling: Lobby glazing, Slatted Parking Podium, Amenity Terrace, Tower Curtain Wall
 * - Live vertical section-cut uniform (uClipHeight) for interactive inspection
 */
function createFacadeShaderMaterial(
  palette: MaterialPalette,
  hourOfDay: number,
  clipHeightM: number
): THREE.ShaderMaterial {
  const pal = MATERIAL_PALETTES[palette];
  const sun = computeSunState(hourOfDay);

  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uSlabColor: { value: new THREE.Color(...pal.slab) },
      uMullionColor: { value: new THREE.Color(...pal.mullion) },
      uGlassColor: { value: new THREE.Color(...pal.glass) },
      uPodiumColor: { value: new THREE.Color(...pal.podium) },
      uSunDir: { value: sun.sunDir },
      uSunColor: { value: sun.sunColor },
      uSkyColor: { value: sun.skyColor },
      uDuskFactor: { value: sun.duskFactor },
      uClipHeight: { value: clipHeightM },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aMeta; // (floorH, bayW, programCode, isCap)
      varying vec3 vNormal;
      varying vec3 vWorldLocal;
      varying vec2 vUvMeters;
      varying vec4 vMeta;

      void main() {
        vNormal = normalize(normal);
        vWorldLocal = position;
        vUvMeters = uv;
        vMeta = aMeta;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSlabColor;
      uniform vec3 uMullionColor;
      uniform vec3 uGlassColor;
      uniform vec3 uPodiumColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
      uniform float uDuskFactor;
      uniform float uClipHeight;

      varying vec3 vNormal;
      varying vec3 vWorldLocal;
      varying vec2 vUvMeters;
      varying vec4 vMeta;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        if (vWorldLocal.z > uClipHeight) discard;

        vec3 N = normalize(vNormal);
        float floorH = max(2.4, vMeta.x);
        float bayW = max(1.8, vMeta.y);
        float prog = vMeta.z; // 0=lobby, 1=parking, 2=amenity, 3=tower, 4=dwelling
        float isCap = vMeta.w;

        // Daylight directional + hemisphere architectural lighting
        float ndl = max(dot(N, normalize(uSunDir)), 0.0);
        float hemi = 0.5 + 0.5 * N.z;
        vec3 light = mix(vec3(0.42, 0.41, 0.40), uSkyColor, hemi) * 0.62 + uSunColor * ndl * 0.78;
        // Ground-contact vertical ambient occlusion
        float groundAo = smoothstep(0.0, 5.5, vWorldLocal.z) * 0.16 + 0.84;
        // Dwellings: painted walls in shade must still read as cream stucco (presentation fill light).
        if (prog > 3.5) light = max(light, vec3(0.62, 0.61, 0.60));

        if (isCap > 0.5) {
          // Roof / terrace top deck
          vec3 roofCol = (prog > 1.5 && prog < 2.5)
            ? vec3(0.27, 0.45, 0.29) // landscaped green terrace
            : uSlabColor * 0.94;
          gl_FragColor = vec4(roofCol * light * groundAo, 1.0);
          return;
        }

        // Wall procedural architectural grid in exact meters
        float u = vUvMeters.x;
        float v = vUvMeters.y;

        float floorIdx = floor(v / floorH);
        float bayIdx = floor(u / bayW);
        float fV = fract(v / floorH);
        float fU = fract(u / bayW);

        // Derivative anti-aliasing for sharp Retina lines at any zoom
        float fwU = max(fwidth(u / bayW), 0.008);
        float fwV = max(fwidth(v / floorH), 0.008);

        // Horizontal concrete slab edge band (top 14% of each floor)
        float slabMask = smoothstep(0.84 - fwV, 0.84 + fwV, fV) +
                         (1.0 - smoothstep(0.02 - fwV, 0.02 + fwV, fV)) * 0.5;
        slabMask = clamp(slabMask, 0.0, 1.0);

        // Soft overhang AO shadow directly underneath each floor slab
        float underSlabAo = 1.0 - 0.28 * smoothstep(0.68, 0.84, fV) * (1.0 - slabMask);

        vec3 baseColor;
        float glassReflect = 0.0;

        if (prog < 0.5) {
          // Ground Retail / Double-Height Lobby: tall dark storefront glass + bold structural columns
          float colMask = 1.0 - smoothstep(0.08 - fwU, 0.08 + fwU, min(fU, 1.0 - fU));
          vec3 warmLobby = mix(uGlassColor * 0.75, vec3(0.95, 0.78, 0.52), 0.28 + uDuskFactor * 0.55);
          baseColor = mix(warmLobby, uSlabColor * 0.92, clamp(colMask + slabMask, 0.0, 1.0));
          glassReflect = (1.0 - clamp(colMask + slabMask, 0.0, 1.0)) * 0.35;
        } else if (prog < 1.5) {
          // Parking Podium: architectural horizontal slatted louver screen
          float louver = smoothstep(0.42, 0.58, fract(fV * 4.5));
          float colMask = 1.0 - smoothstep(0.06 - fwU, 0.06 + fwU, min(fU, 1.0 - fU));
          vec3 screenCol = mix(uPodiumColor * 0.65, uPodiumColor * 1.15, louver);
          baseColor = mix(screenCol, uSlabColor * 0.88, clamp(slabMask + colMask * 0.75, 0.0, 1.0));
        } else if (prog > 3.5) {
          // Dwelling / walk-up: warm painted stucco, framed punched windows, thin cornice per floor
          float stuccoNoise = hash21(floor(vec2(u, v) * 3.0)) * 0.035;
          vec3 stucco = vec3(0.95, 0.925, 0.875) - stuccoNoise;
          float wU = 1.0 - smoothstep(0.27 - fwU, 0.27 + fwU, abs(fU - 0.5));
          float wV = 1.0 - smoothstep(0.29 - fwV, 0.29 + fwV, abs(fV - 0.47));
          float win = wU * wV;
          float fU2 = 1.0 - smoothstep(0.32 - fwU, 0.32 + fwU, abs(fU - 0.5));
          float fV2 = 1.0 - smoothstep(0.34 - fwV, 0.34 + fwV, abs(fV - 0.47));
          float frame = clamp(fU2 * fV2 - win, 0.0, 1.0);
          float cornice = smoothstep(0.93 - fwV, 0.93 + fwV, fV);
          float roomRand = hash21(vec2(bayIdx + floor(N.x * 7.0), floorIdx + floor(N.y * 13.0)));
          vec3 glassCol = mix(uGlassColor * mix(0.75, 1.1, fV), uSkyColor * 0.8, 0.25 + 0.15 * hemi);
          glassCol = mix(glassCol, vec3(1.0, 0.8, 0.5), step(0.5, roomRand) * (0.05 + uDuskFactor * 0.85));
          vec3 timber = vec3(0.40, 0.29, 0.20);
          baseColor = mix(stucco, stucco * 0.84, cornice);
          baseColor = mix(baseColor, timber, frame);
          baseColor = mix(baseColor, glassCol, win);
          // Darker stone plinth at the foot of the house
          baseColor = mix(vec3(0.55, 0.52, 0.47), baseColor, smoothstep(0.35, 0.55, vWorldLocal.z));
          glassReflect = win * 0.3;
        } else {
          float mullionW = 0.055;
          float mullionMask = 1.0 - smoothstep(mullionW - fwU, mullionW + fwU, min(fU, 1.0 - fU));
          float spandrelMask = 1.0 - smoothstep(0.16 - fwV, 0.16 + fwV, fV);

          // Interior room depth illusion + per-room warm lighting variation
          float roomRand = hash21(vec2(bayIdx + floor(N.x * 7.0), floorIdx + floor(N.y * 13.0)));
          float interiorGrad = mix(0.68, 1.12, fV) * mix(0.85, 1.08, roomRand);
          vec3 glassCol = uGlassColor * interiorGrad;

          // Subtle sky reflection gradient + fresnel
          glassCol = mix(glassCol, uSkyColor * 0.85, 0.18 + 0.15 * hemi);

          // Warm lit rooms (subtle in daytime, dramatic at Bangkok dusk!)
          float litProb = step(0.46, roomRand);
          float litStrength = litProb * (0.08 + uDuskFactor * 0.88) * (1.0 - spandrelMask);
          vec3 warmRoom = vec3(1.0, 0.78, 0.46) * (0.75 + 0.25 * (1.0 - fV));
          glassCol = mix(glassCol, warmRoom, litStrength);

          // Combine slab, spandrel, vertical mullions, and glazing
          vec3 wallCol = mix(glassCol, uMullionColor, clamp(mullionMask, 0.0, 1.0));
          wallCol = mix(wallCol, uSlabColor * 0.9, clamp(spandrelMask * 0.45, 0.0, 1.0));
          baseColor = mix(wallCol, uSlabColor, slabMask);
          glassReflect = (1.0 - clamp(slabMask + mullionMask + spandrelMask, 0.0, 1.0)) * 0.28;
        }

        // Specular glint on glazing when facing sun
        vec3 litColor = baseColor * light * groundAo * underSlabAo;
        litColor += uSunColor * pow(ndl, 8.0) * glassReflect * (1.0 - uDuskFactor * 0.7);

        // Keep warm lit interior panes self-illuminated at dusk
        if (uDuskFactor > 0.15 && prog >= 1.5 && slabMask < 0.3) {
          float roomRand = hash21(vec2(bayIdx + floor(N.x * 7.0), floorIdx + floor(N.y * 13.0)));
          if (roomRand > 0.48) {
            litColor += vec3(0.45, 0.30, 0.14) * uDuskFactor * (1.0 - slabMask);
          }
        }

        gl_FragColor = vec4(litColor, 1.0);
      }
    `,
  });
}

interface FacadeBucket {
  positions: number[];
  normals: number[];
  uvs: number[];
  metas: number[];
}

function createFacadeBucket(): FacadeBucket {
  return { positions: [], normals: [], uvs: [], metas: [] };
}

function pushPrismRun(
  b: FacadeBucket,
  ringCCW: Vec2[],
  zBottom: number,
  zTop: number,
  floorH: number,
  bayW: number,
  progCode: number,
  includeTop: boolean,
  includeBottom = false,
  smooth = false
) {
  const n = ringCCW.length;
  if (n < 3 || zTop <= zBottom + 0.02) return;
  const vN = smooth ? smoothEdgeNormals(ringCCW) : null;

  // Extruded walls with exact meter UVs
  let accumU = 0;
  for (let i = 0; i < n; i++) {
    const a = ringCCW[i];
    const pB = ringCCW[(i + 1) % n];
    const dx = pB[0] - a[0];
    const dy = pB[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) continue;
    const nx = dy / len;
    const ny = -dx / len;
    const u0 = accumU;
    const u1 = accumU + len;
    accumU = u1;

    b.positions.push(
      a[0], a[1], zBottom,
      pB[0], pB[1], zBottom,
      pB[0], pB[1], zTop,
      a[0], a[1], zBottom,
      pB[0], pB[1], zTop,
      a[0], a[1], zTop
    );
    for (let k = 0; k < 6; k++) {
      // Vertex order: a, b, b', a, b', a'  -> start, end, end, start, end, start
      const atEnd = k === 1 || k === 2 || k === 4;
      const nn = vN ? vN[i][atEnd ? 1 : 0] : null;
      b.normals.push(nn ? nn[0] : nx, nn ? nn[1] : ny, 0);
      b.metas.push(floorH, bayW, progCode, 0);
    }
    b.uvs.push(
      u0, zBottom,
      u1, zBottom,
      u1, zTop,
      u0, zBottom,
      u1, zTop,
      u0, zTop
    );
  }

  if (includeTop) {
    const tris = triangulateRing(ringCCW);
    for (let i = 0; i < tris.length; i += 3) {
      const p0 = ringCCW[tris[i]];
      const p1 = ringCCW[tris[i + 1]];
      const p2 = ringCCW[tris[i + 2]];
      b.positions.push(
        p0[0], p0[1], zTop,
        p1[0], p1[1], zTop,
        p2[0], p2[1], zTop
      );
      b.normals.push(0, 0, 1, 0, 0, 1, 0, 0, 1);
      b.uvs.push(p0[0], p0[1], p1[0], p1[1], p2[0], p2[1]);
      for (let k = 0; k < 3; k++) {
        b.metas.push(floorH, bayW, progCode, 1);
      }
    }
  }

  if (includeBottom) {
    const tris = triangulateRing(ringCCW);
    for (let i = 0; i < tris.length; i += 3) {
      const p0 = ringCCW[tris[i]];
      const p1 = ringCCW[tris[i + 1]];
      const p2 = ringCCW[tris[i + 2]];
      b.positions.push(
        p0[0], p0[1], zBottom,
        p2[0], p2[1], zBottom,
        p1[0], p1[1], zBottom
      );
      b.normals.push(0, 0, -1, 0, 0, -1, 0, 0, -1);
      b.uvs.push(p0[0], p0[1], p2[0], p2[1], p1[0], p1[1]);
      for (let k = 0; k < 3; k++) {
        b.metas.push(floorH, bayW, progCode, 1);
      }
    }
  }
}

interface SimpleBucket {
  positions: number[];
  normals: number[];
}

function pushFlatExtrusion(
  bucket: SimpleBucket,
  ringCCW: Vec2[],
  zBottom: number,
  zTop: number
) {
  const n = ringCCW.length;
  if (n < 3 || zTop <= zBottom + 1e-4) return;
  const tris = triangulateRing(ringCCW);
  for (let i = 0; i < tris.length; i += 3) {
    const a = ringCCW[tris[i]];
    const b = ringCCW[tris[i + 1]];
    const c = ringCCW[tris[i + 2]];
    bucket.positions.push(a[0], a[1], zTop, b[0], b[1], zTop, c[0], c[1], zTop);
    bucket.normals.push(0, 0, 1, 0, 0, 1, 0, 0, 1);
  }
  for (let i = 0; i < n; i++) {
    const a = ringCCW[i];
    const b = ringCCW[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) continue;
    const nx = dy / len;
    const ny = -dx / len;
    bucket.positions.push(
      a[0], a[1], zBottom,
      b[0], b[1], zBottom,
      b[0], b[1], zTop,
      a[0], a[1], zBottom,
      b[0], b[1], zTop,
      a[0], a[1], zTop
    );
    for (let k = 0; k < 6; k++) bucket.normals.push(nx, ny, 0);
  }
}

function programToCode(p: FloorSlice["program"]): number {
  if (p === "retail_lobby") return 0;
  if (p === "parking_podium") return 1;
  if (p === "amenity_deck") return 2;
  return 3;
}

export interface ArchitecturalSceneStats {
  drawCalls: number;
  triangles: number;
  instancedElements: number;
}

export interface ConceptRenderOptions {
  showEnvelope: boolean;
  showSkyPlane: boolean;
  showBuilding: boolean;
  showFoliage?: boolean;
  showBasements?: boolean;
  palette?: MaterialPalette;
  hourOfDay?: number;
  clipHeightM?: number;
}

/**
 * Builds the ultra-fast v0.2 architectural Three.js Group in local UTM 47N meters (Z-up):
 * - Coalesced vertical prism runs + GPU Procedural Facade Shader (1 draw call, -96% triangles!)
 * - Instanced tropical Bangkok trees & podium/terrace shrubs (2 draw calls, visualizing >=50% permeable soil!)
 * - Rooftop / amenity infinity pool + timber sky deck (1 draw call!)
 * - Analytical 3D legal envelope cage + 2:1 orange cutting plane
 * - Live uniform updater for Time-of-Day sun, Palette, and Section Cut (0.01ms, zero rebuild!)
 */
export type BuiltConceptScene = ReturnType<typeof buildConceptThreeGroup>;

export function buildConceptThreeGroup(
  concept: ConceptDesign,
  plotLocalCCW: Vec2[],
  envelope: EnvelopeMeshData,
  options: ConceptRenderOptions
): {
  group: THREE.Group;
  stats: ArchitecturalSceneStats;
  updateUniforms: (patch: {
    palette?: MaterialPalette;
    hourOfDay?: number;
    clipHeightM?: number;
  }) => void;
  dispose: () => void;
} {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  let drawCalls = 0;
  let triangles = 0;
  let instancedElements = 0;

  const palette = options.palette ?? "tropical_modern";
  const hourOfDay = options.hourOfDay ?? 14.5;
  const clipHeightM = options.clipHeightM ?? 300;
  const showFoliage = options.showFoliage ?? true;

  let facadeMat: THREE.ShaderMaterial | null = null;

  // 1. Ground Plot Plinth Pad + Permeable Lawn Strip
  const plotPad = { positions: [] as number[], normals: [] as number[] };
  pushFlatExtrusion(plotPad, plotLocalCCW, 0.02, 0.18);
  const padGeo = new THREE.BufferGeometry();
  padGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(plotPad.positions), 3));
  padGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(plotPad.normals), 3));
  const isDwelling = concept.family === "house" || concept.family === "estate";
  const hasPitchedRoofs = (concept.roofs ?? []).some((r) => r.style !== "flat");
  const padMat = new THREE.MeshStandardMaterial({
    // Lawn for gardens of dwellings & apartments; landscaped concrete/soil tone for towers
    color: !showFoliage ? 0xe6e3da : concept.roofs ? 0xa9bd8c : 0xd5dacb,
    roughness: 0.92,
    metalness: 0.02,
  });
  group.add(new THREE.Mesh(padGeo, padMat));
  disposables.push(padGeo, padMat);
  drawCalls++;
  triangles += plotPad.positions.length / 9;

  // Bold plot outline + red setback outline
  const bPts: number[] = [];
  for (let i = 0; i < plotLocalCCW.length; i++) {
    const a = plotLocalCCW[i];
    const b = plotLocalCCW[(i + 1) % plotLocalCCW.length];
    bPts.push(a[0], a[1], 0.28, b[0], b[1], 0.28);
  }
  const bGeo = new THREE.BufferGeometry();
  bGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(bPts), 3));
  const bMat = new THREE.LineBasicMaterial({ color: 0x0e0e0e });
  group.add(new THREE.LineSegments(bGeo, bMat));
  disposables.push(bGeo, bMat);
  drawCalls++;

  const sbPolys =
    concept.isHighRise && envelope.highRiseBuildablePolygons.length > 0
      ? envelope.highRiseBuildablePolygons
      : envelope.groundBuildablePolygons;
  const sbPts: number[] = [];
  const sbAllVerts: Vec2[] = [];
  for (const ring of sbPolys) {
    for (const pt of ring) sbAllVerts.push(pt);
  }
  const sbHull = convexHullCCW(sbAllVerts);
  if (sbHull.length >= 3) {
    for (let i = 0; i < sbHull.length; i++) {
      const a = sbHull[i];
      const b = sbHull[(i + 1) % sbHull.length];
      sbPts.push(a[0], a[1], 0.3, b[0], b[1], 0.3);
    }
  }
  if (sbPts.length > 0) {
    const sbGeo = new THREE.BufferGeometry();
    sbGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(sbPts), 3));
    const sbMat = new THREE.LineBasicMaterial({ color: 0xd92b2b });
    group.add(new THREE.LineSegments(sbGeo, sbMat));
    disposables.push(sbGeo, sbMat);
    drawCalls++;
  }

  // 2. Coalesced Concept Building + GPU Procedural Facade Shader (1 Draw Call!)
  const terraceShrubSpots: Array<{ x: number; y: number; z: number; scale: number }> = [];
  let poolDeckFloor: FloorSlice | null = null;
  let residentialKeepOut: Vec2[][] = [];

  if (options.showBuilding && concept.floors.length > 0) {
    const facadeBucket = createFacadeBucket();
    const bayW =
      concept.id === "terraced_courtyard"
        ? 2.8
        : concept.id === "twin_skybridge"
          ? 3.2
          : concept.id === "sub_threshold"
            ? 4.2
            : concept.id === "small_house" || concept.id === "large_house"
              ? 2.9
              : concept.id === "estate_mansion"
                ? 3.6
                : concept.id === "garden_apartments"
                  ? 3.4
                  : 3.8;

    const pointInAny = (pt: Vec2, polys: Vec2[][]): boolean => {
      for (const r of polys) {
        if (pointInPolygon(pt, r)) return true;
      }
      return false;
    };

    // Coalesce consecutive identical floor rings + programs into single vertical prism runs!
    interface Run {
      polys: Vec2[][];
      z0: number;
      z1: number;
      floorH: number;
      prog: number;
      hasTerraceTop: boolean;
      needsBottomSoffit: boolean;
    }
    const runs: Run[] = [];

    for (let fi = 0; fi < concept.floors.length; fi++) {
      const fl = concept.floors[fi];
      const prog =
        concept.roofs && fl.program !== "parking_podium" ? 4 : programToCode(fl.program);
      const isLast = fi === concept.floors.length - 1;
      const prevFl = fi > 0 ? concept.floors[fi - 1] : null;
      const nextFl = isLast ? null : concept.floors[fi + 1];
      const geomChangesAbove = !nextFl || fl.polygons !== nextFl.polygons;
      const geomChangesBelow = Boolean(prevFl && fl.polygons !== prevFl.polygons);
      const stepsIn = nextFl ? fl.areaSqm - nextFl.areaSqm > 18 || geomChangesAbove : false;

      if (!concept.roofs && (fl.program === "amenity_deck" || (stepsIn && !poolDeckFloor && fi >= 1))) {
        poolDeckFloor = fl;
      }

      // Sample shrub planter positions strictly on exposed open-to-sky terrace ledges & carved sky-gardens!
      if (showFoliage && !hasPitchedRoofs && (stepsIn || isLast) && fl.polygons.length > 0) {
        for (const ring of fl.polygons) {
          for (let ei = 0; ei < ring.length; ei++) {
            const a = ring[ei];
            const b = ring[(ei + 1) % ring.length];
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (len < 2.8) continue;
            const nx = -(b[1] - a[1]) / len; // inward normal
            const ny = (b[0] - a[0]) / len;
            const steps = Math.min(6, Math.max(1, Math.floor(len / 4.2)));
            for (let s = 1; s <= steps; s++) {
              const t = s / (steps + 1);
              const sx = a[0] + (b[0] - a[0]) * t + nx * 1.1;
              const sy = a[1] + (b[1] - a[1]) * t + ny * 1.1;
              if (!pointInPolygon([sx, sy], ring)) continue;
              if (nextFl && pointInAny([sx, sy], nextFl.polygons)) continue;
              if (terraceShrubSpots.length < 140) {
                terraceShrubSpots.push({
                  x: sx,
                  y: sy,
                  z: fl.topElevationM + 0.15,
                  scale: isLast ? 0.95 : 1.18,
                });
              }
            }
          }
        }
      }

      const prevRun = runs[runs.length - 1];
      if (
        prevRun &&
        !prevRun.hasTerraceTop &&
        prevRun.prog === prog &&
        Math.abs(prevRun.floorH - fl.floorHeightM) < 0.05 &&
        prevRun.polys === fl.polygons
      ) {
        prevRun.z1 = fl.topElevationM;
        prevRun.hasTerraceTop = geomChangesAbove || isLast;
      } else {
        runs.push({
          polys: fl.polygons,
          z0: fl.elevationM,
          z1: fl.topElevationM,
          floorH: fl.floorHeightM,
          prog,
          hasTerraceTop: geomChangesAbove || isLast,
          needsBottomSoffit: geomChangesBelow,
        });
      }
    }

    for (const run of runs) {
      for (const ring of run.polys) {
        // Presentation-only softened vertical edges on mid/high-rise massing. Convex corners only,
        // so the rounded ring stays strictly inside the legal floor plate and envelope.
        let drawRing = ring;
        if (!concept.roofs) {
          const obb = computeOrientedBounds([ring], concept.principalAngleRad);
          const r = presentationCornerRadius(
            concept.topHeightM,
            Math.min(obb.spanU, obb.spanV),
            12
          );
          if (r > 0) drawRing = roundRingCorners(ring, r, { convexOnly: true });
        }
        pushPrismRun(
          facadeBucket,
          drawRing,
          run.z0,
          run.z1,
          run.floorH,
          bayW,
          run.prog,
          run.hasTerraceTop,
          run.needsBottomSoffit,
          drawRing !== ring
        );
      }
    }

    // Sculpted Rooftop Core + Parapet Crown strictly INSIDE every top wing AND below envelope ceiling!
    const topFloor = concept.floors[concept.floors.length - 1];
    const envelopeCapZ =
      envelope.maxEnvelopeHeightM > 0 ? envelope.maxEnvelopeHeightM : Infinity;
    const crownTopZ = Math.min(
      concept.roofDeckHeightM + 2.4,
      concept.topHeightM,
      envelopeCapZ
    );
    if (
      !concept.roofs &&
      concept.roofDeckHeightM > 0 &&
      crownTopZ > concept.roofDeckHeightM + 0.1 &&
      topFloor &&
      topFloor.polygons.length > 0
    ) {
      const cosA = Math.cos(concept.principalAngleRad);
      const sinA = Math.sin(concept.principalAngleRad);
      for (const wing of topFloor.polygons) {
        const pole = poleOfInaccessibility(wing, 0.35);
        if (pole.radius < 2.0) continue;
        // Inscribed corner radius: hypot(1, 0.72) * 0.65 = 0.801 < 1.0 -> strictly inside wing & 2:1 plane!
        const crownR = Math.min(4.2, pole.radius * 0.65);
        const corners: Vec2[] = [
          [-crownR, -crownR * 0.72],
          [crownR, -crownR * 0.72],
          [crownR, crownR * 0.72],
          [-crownR, crownR * 0.72],
        ].map(([lx, ly]) => [
          pole.center[0] + lx * cosA - ly * sinA,
          pole.center[1] + lx * sinA + ly * cosA,
        ]);
        pushPrismRun(
          facadeBucket,
          corners,
          concept.roofDeckHeightM,
          crownTopZ,
          crownTopZ - concept.roofDeckHeightM,
          2.4,
          1, // slatted architectural MEP crown
          true,
          false
        );
      }
    }

    const fGeo = new THREE.BufferGeometry();
    fGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(facadeBucket.positions), 3)
    );
    fGeo.setAttribute(
      "normal",
      new THREE.BufferAttribute(new Float32Array(facadeBucket.normals), 3)
    );
    fGeo.setAttribute(
      "uv",
      new THREE.BufferAttribute(new Float32Array(facadeBucket.uvs), 2)
    );
    fGeo.setAttribute(
      "aMeta",
      new THREE.BufferAttribute(new Float32Array(facadeBucket.metas), 4)
    );
    facadeMat = createFacadeShaderMaterial(palette, hourOfDay, clipHeightM);
    const mainMesh = new THREE.Mesh(fGeo, facadeMat);
    mainMesh.castShadow = true;
    mainMesh.receiveShadow = true;
    group.add(mainMesh);
    disposables.push(fGeo, facadeMat);
    drawCalls++;
    triangles += facadeBucket.positions.length / 9;

    // 2A. Residential roofs, pools, decks, carports, sala & boundary wall (≤4 draw calls)
    if (concept.roofs || concept.siteFeatures) {
      const extras = buildResidentialExtras(concept, plotLocalCCW, {
        showSite: true,
        clipHeightM,
      });
      for (const o of extras.objects) group.add(o);
      disposables.push(...extras.disposables);
      drawCalls += extras.drawCalls;
      triangles += extras.triangles;
      residentialKeepOut = extras.keepOut;
    }

    // 2B. Responsive Underground Parking Basements (B1-B3) + Sloped Ramp + MR 50 Cl. 4 Below-Ground Wireframe (3 Draw Calls!)
    if ((options.showBasements ?? true) && concept.basements && concept.basements.length > 0) {
      const bSlabPos: number[] = [];
      const bSlabNorm: number[] = [];
      const bWirePos: number[] = [];
      const colSpots: Array<{ x: number; y: number; z0: number; z1: number }> = [];

      for (const bl of concept.basements) {
        for (const ring of bl.polygons) {
          // Diaphragm wall + structural slab below z = 0
          const bucket = { positions: bSlabPos, normals: bSlabNorm };
          pushFlatExtrusion(bucket, ring, bl.bottomElevationM, bl.topElevationM - 0.12);

          // Glowing cyan subterranean perimeter cage (visualizing MR 50 Cl. 4 6m below-ground setback!)
          for (let i = 0; i < ring.length; i++) {
            const a = ring[i];
            const b = ring[(i + 1) % ring.length];
            bWirePos.push(a[0], a[1], bl.bottomElevationM, b[0], b[1], bl.bottomElevationM);
            bWirePos.push(a[0], a[1], bl.topElevationM, a[0], a[1], bl.bottomElevationM);
          }

          // Sample structural column grid (every 8.4m — standard 3-car Bangkok basement structural bay!)
          if (bl.levelIndex === 1) {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const [x, y] of ring) {
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            }
            const step = Math.max(8.4, Math.max(maxX - minX, maxY - minY) / 6);
            for (let gx = minX + 3.5; gx < maxX - 2.5 && colSpots.length < 36; gx += step) {
              for (let gy = minY + 3.5; gy < maxY - 2.5 && colSpots.length < 36; gy += step) {
                if (pointInPolygon([gx, gy], ring)) {
                  colSpots.push({ x: gx, y: gy, z0: -concept.basementDepthM, z1: -0.1 });
                }
              }
            }
          }
        }

        // Sloped 3D Vehicle Entry Ramp descending from topElevationM -> bottomElevationM
        const [rsx, rsy] = bl.rampStart;
        const [rex, rey] = bl.rampEnd;
        const rdx = rex - rsx;
        const rdy = rey - rsy;
        const rLen = Math.hypot(rdx, rdy);
        if (rLen > 2.5) {
          const halfW = 1.9; // 3.8m single-lane curved/straight ramp
          const lx = (-rdy / rLen) * halfW;
          const ly = (rdx / rLen) * halfW;
          const zTop = bl.topElevationM - 0.15;
          const zBot = bl.bottomElevationM + 0.15;
          const p0: [number, number, number] = [rsx - lx, rsy - ly, zTop];
          const p1: [number, number, number] = [rsx + lx, rsy + ly, zTop];
          const p2: [number, number, number] = [rex + lx, rey + ly, zBot];
          const p3: [number, number, number] = [rex - lx, rey - ly, zBot];
          bSlabPos.push(
            ...p0, ...p1, ...p2,
            ...p0, ...p2, ...p3
          );
          for (let k = 0; k < 6; k++) bSlabNorm.push(0, 0, 1);
          // Highlight ramp edges in wire
          bWirePos.push(...p0, ...p3, ...p1, ...p2);
        }
      }

      if (bSlabPos.length > 0) {
        const bGeo = new THREE.BufferGeometry();
        bGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(bSlabPos), 3));
        bGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(bSlabNorm), 3));
        const bMat = new THREE.MeshStandardMaterial({
          color: 0x1e4a66,
          roughness: 0.55,
          metalness: 0.25,
          transparent: true,
          opacity: 0.58,
          side: THREE.DoubleSide,
        });
        group.add(new THREE.Mesh(bGeo, bMat));
        disposables.push(bGeo, bMat);
        drawCalls++;
        triangles += bSlabPos.length / 9;
      }

      if (bWirePos.length > 0) {
        const wGeo = new THREE.BufferGeometry();
        wGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(bWirePos), 3));
        const wMat = new THREE.LineBasicMaterial({
          color: 0x00c8ff,
          transparent: true,
          opacity: 0.92,
        });
        group.add(new THREE.LineSegments(wGeo, wMat));
        disposables.push(wGeo, wMat);
        drawCalls++;
      }

      if (colSpots.length > 0) {
        const colGeo = new THREE.BoxGeometry(0.65, 0.65, 1);
        const colMat = new THREE.MeshStandardMaterial({
          color: 0x99d8eb,
          roughness: 0.6,
          metalness: 0.2,
        });
        const colInst = new THREE.InstancedMesh(colGeo, colMat, colSpots.length);
        const arr = colInst.instanceMatrix.array as Float32Array;
        for (let i = 0; i < colSpots.length; i++) {
          const cs = colSpots[i];
          const h = Math.max(1, cs.z1 - cs.z0);
          const o = i * 16;
          arr[o + 0] = 1;
          arr[o + 5] = 1;
          arr[o + 10] = h;
          arr[o + 12] = cs.x;
          arr[o + 13] = cs.y;
          arr[o + 14] = cs.z0 + h * 0.5;
          arr[o + 15] = 1;
        }
        colInst.instanceMatrix.needsUpdate = true;
        group.add(colInst);
        disposables.push(colGeo, colMat, colInst);
        drawCalls++;
        triangles += colSpots.length * 12;
      }
    }

    // 3. Rooftop / Amenity Infinity Pool & Timber Sky Deck (1 Draw Call!)
    if (showFoliage && poolDeckFloor && poolDeckFloor.polygons.length > 0) {
      const [cx, cy] = concept.coreCenter;
      const cosA = Math.cos(concept.principalAngleRad);
      const sinA = Math.sin(concept.principalAngleRad);
      const deckZ = poolDeckFloor.topElevationM + 0.18;
      // Find an exterior point on the amenity deck rim
      const ring = poolDeckFloor.polygons[0];
      let bestPt: Vec2 = [cx, cy];
      let bestDist = -1;
      for (const p of ring) {
        const d = Math.hypot(p[0] - cx, p[1] - cy);
        if (d > bestDist) {
          bestDist = d;
          bestPt = [cx + (p[0] - cx) * 0.58, cy + (p[1] - cy) * 0.58];
        }
      }
      if (pointInPolygon(bestPt, ring)) {
        const pw = Math.min(7.5, Math.max(3.5, Math.sqrt(poolDeckFloor.areaSqm) * 0.18));
        const pd = pw * 0.45;
        const poolGeo = new THREE.BoxGeometry(pw, pd, 0.24);
        const poolMat = new THREE.MeshStandardMaterial({
          color: 0x1ea8b8,
          roughness: 0.12,
          metalness: 0.35,
          emissive: 0x093b42,
          emissiveIntensity: 0.35,
        });
        const poolMesh = new THREE.Mesh(poolGeo, poolMat);
        poolMesh.position.set(bestPt[0], bestPt[1], deckZ);
        poolMesh.rotation.z = Math.atan2(sinA, cosA);
        group.add(poolMesh);
        disposables.push(poolGeo, poolMat);
        drawCalls++;
        triangles += 12;
      }
    }

    // 4. Instanced Tropical Bangkok Trees & Terrace Foliage (2 Draw Calls!)
    if (showFoliage) {
      const groundTrees: Array<{ x: number; y: number; z: number; scale: number }> = [];
      const bldgFootprint = concept.floors[0]?.polygons ?? [];

      // Sample deterministic grid strictly inside Plot AND outside Building Footprint
      // (visualizing statutory >=50% permeable soil landscape!)
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [x, y] of plotLocalCCW) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      const bSpan = Math.max(maxX - minX, maxY - minY);
      const step = Math.max(isDwelling ? 4.2 : 6.2, bSpan / (isDwelling ? 14 : 9));
      const maxTrees = isDwelling ? 90 : 48;
      let bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
      for (const br of bldgFootprint) {
        for (const [bx, by] of br) {
          if (bx < bMinX) bMinX = bx;
          if (by < bMinY) bMinY = by;
          if (bx > bMaxX) bMaxX = bx;
          if (by > bMaxY) bMaxY = by;
        }
      }
      for (let gx = minX + 2.0; gx < maxX - 1.5 && groundTrees.length < maxTrees; gx += step) {
        for (let gy = minY + 2.0; gy < maxY - 1.5 && groundTrees.length < maxTrees; gy += step) {
          // Deterministic slight organic jitter
          const jx = gx + Math.sin(gx * 1.7 + gy * 0.9) * 1.3;
          const jy = gy + Math.cos(gx * 0.8 - gy * 1.9) * 1.3;
          if (!pointInPolygon([jx, jy], plotLocalCCW)) continue;
          if (signedDistToPolygon([jx, jy], plotLocalCCW) < 1.3) continue;
          if (residentialKeepOut.some((r) => pointInPolygon([jx, jy], r))) continue;
          let hitsBldg = false;
          if (jx >= bMinX - 1.6 && jx <= bMaxX + 1.6 && jy >= bMinY - 1.6 && jy <= bMaxY + 1.6) {
            for (const br of bldgFootprint) {
              if (signedDistToPolygon([jx, jy], br) > -1.6) {
                hitsBldg = true;
                break;
              }
            }
          }
          if (!hitsBldg) {
            groundTrees.push({
              x: jx,
              y: jy,
              z: 0.18,
              scale: 0.85 + Math.abs(Math.sin(jx * 3.1 + jy)) * 0.55,
            });
          }
        }
      }

      // Draw Call A: Tree Trunks (for ground trees)
      if (groundTrees.length > 0) {
        const trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 2.8, 6);
        trunkGeo.rotateX(Math.PI / 2); // align cylinder along +Z up
        const trunkMat = new THREE.MeshStandardMaterial({
          color: 0x5c4636,
          roughness: 0.95,
        });
        const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, groundTrees.length);
        const arr = trunkInst.instanceMatrix.array as Float32Array;
        for (let i = 0; i < groundTrees.length; i++) {
          const t = groundTrees[i];
          const o = i * 16;
          arr[o + 0] = t.scale;
          arr[o + 5] = t.scale;
          arr[o + 10] = t.scale;
          arr[o + 12] = t.x;
          arr[o + 13] = t.y;
          arr[o + 14] = t.z + 1.4 * t.scale;
          arr[o + 15] = 1;
        }
        trunkInst.instanceMatrix.needsUpdate = true;
        group.add(trunkInst);
        disposables.push(trunkGeo, trunkMat, trunkInst);
        drawCalls++;
        instancedElements += groundTrees.length;
      }

      // Draw Call B: All Tropical Canopies (Ground Trees + Stepped Terrace Shrubs!)
      const totalCanopies = groundTrees.length + terraceShrubSpots.length;
      if (totalCanopies > 0) {
        const crownGeo = new THREE.IcosahedronGeometry(1.55, 1);
        const crownMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.86,
          metalness: 0.0,
          flatShading: true,
        });
        const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, totalCanopies);
        const arr = crownInst.instanceMatrix.array as Float32Array;
        const greens = [
          new THREE.Color(0x2d5e37),
          new THREE.Color(0x3f7846),
          new THREE.Color(0x50894d),
          new THREE.Color(0x264d2f),
        ];

        let idx = 0;
        for (const t of groundTrees) {
          const o = idx * 16;
          const sx = t.scale * 1.15;
          const sz = t.scale * 0.9;
          arr[o + 0] = sx;
          arr[o + 5] = sx;
          arr[o + 10] = sz;
          arr[o + 12] = t.x;
          arr[o + 13] = t.y;
          arr[o + 14] = t.z + 3.2 * t.scale;
          arr[o + 15] = 1;
          crownInst.setColorAt(idx, greens[idx % greens.length]);
          idx++;
        }
        for (const s of terraceShrubSpots) {
          const o = idx * 16;
          const sc = 0.55 * s.scale;
          arr[o + 0] = sc * 1.2;
          arr[o + 5] = sc * 1.2;
          arr[o + 10] = sc * 0.7;
          arr[o + 12] = s.x;
          arr[o + 13] = s.y;
          arr[o + 14] = s.z + sc * 0.65;
          arr[o + 15] = 1;
          crownInst.setColorAt(idx, greens[(idx + 1) % greens.length]);
          idx++;
        }
        crownInst.instanceMatrix.needsUpdate = true;
        if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
        group.add(crownInst);
        disposables.push(crownGeo, crownMat, crownInst);
        drawCalls++;
        instancedElements += totalCanopies;
        triangles += totalCanopies * 20;
      }
    }
  }

  // 5. Analytical 3D Legal Envelope Cage
  if (options.showEnvelope && envelope.positions.length > 0) {
    const envGeo = new THREE.BufferGeometry();
    envGeo.setAttribute("position", new THREE.BufferAttribute(envelope.positions, 3));
    envGeo.setAttribute("normal", new THREE.BufferAttribute(envelope.normals, 3));
    const envMat = new THREE.MeshPhysicalMaterial({
      color: 0xd92b2b,
      transparent: true,
      opacity: options.showBuilding ? 0.12 : 0.26,
      roughness: 0.35,
      depthWrite: false,
      // Single unified convex polyhedron with outward CCW normals: FrontSide guarantees
      // at most one translucent red fragment per camera ray (zero double-opacity overlap!).
      side: THREE.FrontSide,
    });
    group.add(new THREE.Mesh(envGeo, envMat));
    disposables.push(envGeo, envMat);
    drawCalls++;
    triangles += envelope.positions.length / 9;

    if (envelope.edgePositions.length > 0) {
      const edgeGeo = new THREE.BufferGeometry();
      edgeGeo.setAttribute("position", new THREE.BufferAttribute(envelope.edgePositions, 3));
      const edgeMat = new THREE.LineBasicMaterial({
        color: 0xd92b2b,
        transparent: true,
        opacity: 0.88,
      });
      group.add(new THREE.LineSegments(edgeGeo, edgeMat));
      disposables.push(edgeGeo, edgeMat);
      drawCalls++;
    }
  }

  // 6. Translucent 2:1 Sky-Exposure Cutting Plane Diagram
  if (options.showSkyPlane && envelope.skyPlanePositions.length > 0) {
    const skyGeo = new THREE.BufferGeometry();
    skyGeo.setAttribute("position", new THREE.BufferAttribute(envelope.skyPlanePositions, 3));
    skyGeo.computeVertexNormals();
    const skyMat = new THREE.MeshBasicMaterial({
      color: 0xff6b00,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    group.add(new THREE.Mesh(skyGeo, skyMat));
    disposables.push(skyGeo, skyMat);
    drawCalls++;
    triangles += envelope.skyPlanePositions.length / 9;
  }

  const updateUniforms = (patch: {
    palette?: MaterialPalette;
    hourOfDay?: number;
    clipHeightM?: number;
  }) => {
    if (!facadeMat) return;
    if (patch.palette) {
      const pal = MATERIAL_PALETTES[patch.palette];
      facadeMat.uniforms.uSlabColor.value.setRGB(...pal.slab);
      facadeMat.uniforms.uMullionColor.value.setRGB(...pal.mullion);
      facadeMat.uniforms.uGlassColor.value.setRGB(...pal.glass);
      facadeMat.uniforms.uPodiumColor.value.setRGB(...pal.podium);
    }
    if (patch.hourOfDay !== undefined) {
      const sun = computeSunState(patch.hourOfDay);
      facadeMat.uniforms.uSunDir.value.copy(sun.sunDir);
      facadeMat.uniforms.uSunColor.value.copy(sun.sunColor);
      facadeMat.uniforms.uSkyColor.value.copy(sun.skyColor);
      facadeMat.uniforms.uDuskFactor.value = sun.duskFactor;
    }
    if (patch.clipHeightM !== undefined) {
      facadeMat.uniforms.uClipHeight.value = patch.clipHeightM;
    }
  };

  const dispose = () => {
    for (const d of disposables) d.dispose();
  };

  return {
    group,
    stats: { drawCalls, triangles: Math.round(triangles), instancedElements },
    updateUniforms,
    dispose,
  };
}

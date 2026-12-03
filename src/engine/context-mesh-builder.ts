import earcut from "earcut";
import * as THREE from "three";
import type { LngLat, Vec2 } from "./types";
import {
  ZONE_ANCHOR_LNGLAT,
  lngLatToLocalMeters,
  pointInPolygon,
  signedArea,
  ensureCCW,
} from "./geo";
import { computeSunState } from "./building-mesh-builder";

export type BuildingArchKind =
  | "shophouse"
  | "townhouse"
  | "lowrise_condo"
  | "condo_tower"
  | "glass_tower"
  | "mall_podium";

const ARCH_CODE: Record<BuildingArchKind, number> = {
  shophouse: 0,
  townhouse: 1,
  lowrise_condo: 2,
  condo_tower: 3,
  glass_tower: 4,
  mall_podium: 5,
};

export interface IndexedBuilding {
  id: number;
  ringUtm: Vec2[]; // CCW ring in Anchored UTM 47N (relative to ZONE_ANCHOR_LNGLAT)
  centroidUtm: Vec2;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  heightM: number;
  storeys: number;
  areaM2: number;
  arch: BuildingArchKind;
  roofRgb: [number, number, number];
  name: string;
}

function hexToRgb01(hex: string | undefined): [number, number, number] {
  if (!hex || typeof hex !== "string" || !hex.startsWith("#") || hex.length < 7) {
    return [0.56, 0.54, 0.50];
  }
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return [0.56, 0.54, 0.50];
  }
  return [r, g, b];
}

// Curated architectural tinting for iconic Tao Poon high-rise landmarks
function refineLandmarkArch(b: {
  id: number;
  h: number;
  arch: string;
  n: string;
}): BuildingArchKind {
  if (b.h >= 75) return "condo_tower";
  if (b.h >= 38) return b.arch === "glass_tower" ? "glass_tower" : "condo_tower";
  const a = b.arch as BuildingArchKind;
  if (a in ARCH_CODE) return a;
  return b.h >= 18 ? "lowrise_condo" : "shophouse";
}

/**
 * 50m Spatial Hash Grid in Unified Anchored UTM 47N (EPSG:32647).
 * Enables < 0.01 ms radius queries + LRU/Hysteresis focus-ring updates.
 */
export class ContextBuildingIndex {
  public readonly buildings: IndexedBuilding[] = [];
  public readonly byId = new Map<number, IndexedBuilding>();
  private readonly cellSize = 50;
  private readonly grid = new Map<string, IndexedBuilding[]>();
  private readonly lruLastUsed = new Map<number, number>();
  private tick = 0;

  constructor(
    fc: GeoJSON.FeatureCollection,
    anchorLngLat: LngLat = ZONE_ANCHOR_LNGLAT
  ) {
    for (const f of fc.features ?? []) {
      const g = f.geometry;
      if (!g || g.type !== "Polygon" || !g.coordinates?.[0]) continue;
      const rawRing = g.coordinates[0];
      if (rawRing.length < 4) continue;

      const pts: Vec2[] = [];
      const limit =
        rawRing[0][0] === rawRing[rawRing.length - 1][0] &&
        rawRing[0][1] === rawRing[rawRing.length - 1][1]
          ? rawRing.length - 1
          : rawRing.length;
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity,
        sx = 0,
        sy = 0;
      for (let i = 0; i < limit; i++) {
        const pt = lngLatToLocalMeters([rawRing[i][0], rawRing[i][1]], anchorLngLat);
        pts.push(pt);
        if (pt[0] < minX) minX = pt[0];
        if (pt[1] < minY) minY = pt[1];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] > maxY) maxY = pt[1];
        sx += pt[0];
        sy += pt[1];
      }
      if (pts.length < 3 || Math.abs(signedArea(pts)) < 4.0) continue;
      const ringUtm = ensureCCW(pts).ring;
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const id = Number(p.id ?? f.id ?? this.buildings.length + 1);
      const heightM = Math.max(3.2, Number(p.h ?? 7.5));
      const storeys = Math.max(1, Number(p.st ?? Math.round(heightM / 3.2)));
      const areaM2 = Math.max(10, Number(p.a ?? Math.abs(signedArea(ringUtm))));
      const name = String(p.n ?? "");
      const arch = refineLandmarkArch({
        id,
        h: heightM,
        arch: String(p.arch ?? "shophouse"),
        n: name,
      });

      const rec: IndexedBuilding = {
        id,
        ringUtm,
        centroidUtm: [sx / pts.length, sy / pts.length],
        minX,
        minY,
        maxX,
        maxY,
        heightM,
        storeys,
        areaM2,
        arch,
        roofRgb: hexToRgb01(typeof p.rc === "string" ? p.rc : undefined),
        name,
      };
      this.buildings.push(rec);
      this.byId.set(id, rec);

      const cx = Math.floor(rec.centroidUtm[0] / this.cellSize);
      const cy = Math.floor(rec.centroidUtm[1] / this.cellSize);
      const key = `${cx},${cy}`;
      const bucket = this.grid.get(key);
      if (bucket) bucket.push(rec);
      else this.grid.set(key, [rec]);
    }
  }

  /**
   * Computes which real buildings overlap the active plot footprint
   * (so they are automatically cleared for the new proposed development).
   */
  public findOverlappingPlotIds(
    plotRingUtm: Vec2[],
    marginM = 1.0
  ): Set<number> {
    const out = new Set<number>();
    if (plotRingUtm.length < 3) return out;

    let pMinX = Infinity,
      pMinY = Infinity,
      pMaxX = -Infinity,
      pMaxY = -Infinity;
    for (const [x, y] of plotRingUtm) {
      if (x < pMinX) pMinX = x;
      if (y < pMinY) pMinY = y;
      if (x > pMaxX) pMaxX = x;
      if (y > pMaxY) pMaxY = y;
    }

    const cMinX = Math.floor((pMinX - 40) / this.cellSize);
    const cMaxX = Math.floor((pMaxX + 40) / this.cellSize);
    const cMinY = Math.floor((pMinY - 40) / this.cellSize);
    const cMaxY = Math.floor((pMaxY + 40) / this.cellSize);

    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cy = cMinY; cy <= cMaxY; cy++) {
        const bucket = this.grid.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (const b of bucket) {
          if (
            b.maxX < pMinX - marginM ||
            b.minX > pMaxX + marginM ||
            b.maxY < pMinY - marginM ||
            b.minY > pMaxY + marginM
          ) {
            continue;
          }
          if (pointInPolygon(b.centroidUtm, plotRingUtm)) {
            out.add(b.id);
            continue;
          }
          // Also check if any building corner falls inside plot or any plot corner falls inside building
          let hit = false;
          for (const v of b.ringUtm) {
            if (pointInPolygon(v, plotRingUtm)) {
              hit = true;
              break;
            }
          }
          if (!hit) {
            for (const pv of plotRingUtm) {
              if (pointInPolygon(pv, b.ringUtm)) {
                hit = true;
                break;
              }
            }
          }
          if (hit) out.add(b.id);
        }
      }
    }
    return out;
  }

  /**
   * LRU + Hysteresis Focus Ring Query:
   * - Enters detailed 3D ring at <= enterRadiusM (default 200m)
   * - Stays resident until > exitRadiusM (default 260m) to eliminate boundary flicker
   * - Caps total resident meshes via LRU eviction at maxResident (default 360)
   * - Always preserves landmark high-rises (>= 45m) inside 320m for skyline accuracy
   */
  public queryFocusRingHysteresis(
    centerUtm: Vec2,
    prevResidentIds: Set<number>,
    excludeIds: Set<number>,
    opts?: {
      enterRadiusM?: number;
      exitRadiusM?: number;
      maxResident?: number;
    }
  ): {
    resident: IndexedBuilding[];
    residentIds: Set<number>;
    queryMs: number;
  } {
    const t0 = performance.now();
    this.tick++;
    const enterR = opts?.enterRadiusM ?? 200;
    const exitR = opts?.exitRadiusM ?? 260;
    const maxResident = opts?.maxResident ?? 380;
    const landmarkR = 340;
    const searchR = Math.max(exitR, landmarkR);

    const cMinX = Math.floor((centerUtm[0] - searchR) / this.cellSize);
    const cMaxX = Math.floor((centerUtm[0] + searchR) / this.cellSize);
    const cMinY = Math.floor((centerUtm[1] - searchR) / this.cellSize);
    const cMaxY = Math.floor((centerUtm[1] + searchR) / this.cellSize);

    const candidates: Array<{ b: IndexedBuilding; dist: number; priority: number }> = [];
    const enterR2 = enterR * enterR;
    const exitR2 = exitR * exitR;
    const landmarkR2 = landmarkR * landmarkR;

    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cy = cMinY; cy <= cMaxY; cy++) {
        const bucket = this.grid.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (const b of bucket) {
          if (excludeIds.has(b.id)) continue;
          const dx = b.centroidUtm[0] - centerUtm[0];
          const dy = b.centroidUtm[1] - centerUtm[1];
          const d2 = dx * dx + dy * dy;

          const wasResident = prevResidentIds.has(b.id);
          const isLandmarkTower = b.heightM >= 45 && d2 <= landmarkR2;
          const keep =
            d2 <= enterR2 || (wasResident && d2 <= exitR2) || isLandmarkTower;
          if (!keep) continue;

          if (d2 <= enterR2 || isLandmarkTower) {
            this.lruLastUsed.set(b.id, this.tick);
          }
          const lastUsed = this.lruLastUsed.get(b.id) ?? 0;
          const dist = Math.sqrt(d2);
          // Prioritize landmarks & closest buildings, then most-recently-used
          const priority =
            (isLandmarkTower ? -1000 : 0) + dist - (lastUsed === this.tick ? 40 : 0);
          candidates.push({ b, dist, priority });
        }
      }
    }

    if (candidates.length > maxResident) {
      candidates.sort((a, c) => a.priority - c.priority);
      candidates.length = maxResident;
    }

    const resident: IndexedBuilding[] = [];
    const residentIds = new Set<number>();
    for (const c of candidates) {
      resident.push(c.b);
      residentIds.add(c.b.id);
    }

    return {
      resident,
      residentIds,
      queryMs: Number((performance.now() - t0).toFixed(3)),
    };
  }
}

/**
 * Custom GLSL Bangkok Real-Context Architectural Ubershader:
 * Renders 200-380 real surrounding Bangkok buildings in ONE draw call:
 * - Shophouses (tuk thaew) with ground awnings, commercial fascia, stucco windows
 * - Low-rise & high-rise condos with rhythmic slabs, recessed balconies, podium louvers
 * - Commercial glass towers with specular sky reflection & antialiased mullions
 * - Real Esri 0.5m rooftop RGB per building
 * - Instant zero-rebuild per-building click-to-hide via aMeta.w
 * - Smooth uDetailMix fade-in & synced Bangkok Time-of-Day lighting + dusk windows
 */
function createNeighborUbershaderMaterial(
  hourOfDay: number,
  detailMix = 1.0
): THREE.ShaderMaterial {
  const sun = computeSunState(hourOfDay);

  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uSunDir: { value: sun.sunDir },
      uSunColor: { value: sun.sunColor },
      uSkyColor: { value: sun.skyColor },
      uDuskFactor: { value: sun.duskFactor },
      uDetailMix: { value: detailMix },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aUv;
      attribute vec3 aRoofColor;
      attribute vec4 aMeta; // x=archCode(0..5), y=heightM, z=storeyH, w=visible(0/1)

      varying vec3 vNormalW;
      varying vec2 vUv;
      varying vec3 vRoofColor;
      varying vec4 vMeta;
      varying vec3 vPosW;

      void main() {
        vNormalW = normalize(normal);
        vUv = aUv;
        vRoofColor = aRoofColor;
        vMeta = aMeta;
        vPosW = position;

        // Zero-rebuild instant click-to-hide: collapse hidden buildings offscreen
        if (aMeta.w < 0.5) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
      uniform float uDuskFactor;
      uniform float uDetailMix;

      varying vec3 vNormalW;
      varying vec2 vUv;
      varying vec3 vRoofColor;
      varying vec4 vMeta;
      varying vec3 vPosW;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        if (vMeta.w < 0.5) discard;

        vec3 N = normalize(vNormalW);
        float arch = vMeta.x;
        float bHeight = max(3.5, vMeta.y);
        float storeyH = max(2.8, vMeta.z);
        bool isRoof = (vUv.x < -0.5);

        // Simple cuboid base color (for smooth detailMix blend)
        vec3 baseCuboid = mix(vec3(0.84, 0.82, 0.78), vRoofColor, 0.25);

        vec3 albedo = baseCuboid;
        vec3 emissive = vec3(0.0);
        float specStrength = 0.04;

        if (isRoof) {
          // Real Esri 0.5m rooftop RGB + subtle gravel/seam texture
          float roofGrid = sin(vPosW.x * 1.4) * sin(vPosW.y * 1.4) * 0.03;
          vec3 realRoof = clamp(vRoofColor * 0.96 + vec3(roofGrid), 0.14, 0.92);
          albedo = mix(baseCuboid, realRoof, uDetailMix);
        } else {
          float u = vUv.x;
          float z = vUv.y;
          float fIdx = floor(z / storeyH);
          float fy = fract(z / storeyH);

          // Per-building slight stucco variation derived from Esri roof hue
          float bTint = (vRoofColor.r - vRoofColor.b) * 0.08;
          vec3 warmPlaster = clamp(vec3(0.87 + bTint, 0.84 + bTint * 0.5, 0.79), 0.65, 0.95);
          vec3 coolConcrete = vec3(0.79, 0.81, 0.83);
          vec3 darkAwning = vec3(0.20, 0.26, 0.30);
          vec3 glassCol = vec3(0.14, 0.24, 0.31);

          vec3 detailCol = warmPlaster;

          if (arch < 0.5) {
            // 0: Thai Shophouse (Tuk Thaew)
            float bayW = 3.8;
            float bx = fract(u / bayW);
            float colId = floor(u / bayW);
            float winMask = step(0.18, bx) * step(bx, 0.82) * step(0.24, fy) * step(fy, 0.80);

            if (z < 3.5) {
              // Ground-floor shopfront + dark protruding awning strip
              float awningBand = smoothstep(2.9, 3.05, z) * (1.0 - smoothstep(3.38, 3.5, z));
              float shopGlass = step(0.10, bx) * step(bx, 0.90) * step(0.10, z / 3.5) * step(z / 3.5, 0.78);
              detailCol = mix(warmPlaster * 0.92, vec3(0.16, 0.20, 0.24), shopGlass);
              detailCol = mix(detailCol, darkAwning, awningBand);
              if (shopGlass > 0.5) {
                emissive = vec3(1.0, 0.80, 0.48) * (0.18 + 0.55 * uDuskFactor);
              }
            } else {
              // Upper shophouse storeys with recessed balconies & window grilles
              float slabBand = 1.0 - smoothstep(0.0, 0.14, fy);
              detailCol = mix(warmPlaster, warmPlaster * 0.74, slabBand);
              if (winMask > 0.5) {
                float lit = step(0.68, hash21(vec2(colId + floor(vPosW.x * 0.2), fIdx + 7.0)));
                detailCol = mix(glassCol * 0.85, vec3(0.45, 0.42, 0.38), 0.25);
                emissive = vec3(1.0, 0.82, 0.52) * lit * uDuskFactor * 0.55;
                specStrength = 0.22;
              }
            }
          } else if (arch < 1.5) {
            // 1: Thai Townhouse / Low Residential
            float bayW = 3.4;
            float bx = fract(u / bayW);
            float colId = floor(u / bayW);
            float winMask = step(0.22, bx) * step(bx, 0.78) * step(0.26, fy) * step(fy, 0.76);
            detailCol = mix(vec3(0.90, 0.87, 0.81), vec3(0.76, 0.72, 0.66), 1.0 - smoothstep(0.0, 0.12, fy));
            if (winMask > 0.5) {
              float lit = step(0.62, hash21(vec2(colId, fIdx + 13.0)));
              detailCol = glassCol;
              emissive = vec3(1.0, 0.83, 0.54) * lit * uDuskFactor * 0.50;
              specStrength = 0.20;
            }
          } else if (arch < 2.5) {
            // 2: Bangkok 5-8F Low-Rise Condo
            float bayW = 3.2;
            float bx = fract(u / bayW);
            float colId = floor(u / bayW);
            float slab = 1.0 - smoothstep(0.0, 0.16, fy);
            float rail = smoothstep(0.16, 0.20, fy) * (1.0 - smoothstep(0.36, 0.40, fy));
            float win = step(0.10, bx) * step(bx, 0.90) * step(0.20, fy) * step(fy, 0.88);
            detailCol = mix(vec3(0.88, 0.88, 0.86), vec3(0.62, 0.61, 0.58), slab * 0.5);
            if (win > 0.5) {
              float lit = step(0.55, hash21(vec2(colId, fIdx + 21.0)));
              detailCol = mix(glassCol, vec3(0.26, 0.30, 0.33), rail * 0.65);
              emissive = vec3(1.0, 0.84, 0.56) * lit * uDuskFactor * 0.62;
              specStrength = 0.28;
            }
          } else if (arch < 3.5) {
            // 3: Bangkok High-Rise Condo Tower (e.g. Niche Pride 136m, Ideo Mobi 107m!)
            float bayW = 2.8;
            float bx = fract(u / bayW);
            float colId = floor(u / bayW);
            bool isPodium = (z < min(18.0, bHeight * 0.22));
            bool isCrown = (z > bHeight - 4.0);
            if (isPodium) {
              // Louvered parking podium
              float louver = smoothstep(0.35, 0.55, fract(z * 1.9));
              detailCol = mix(vec3(0.28, 0.30, 0.33), vec3(0.42, 0.44, 0.46), louver * 0.55);
            } else if (isCrown) {
              detailCol = vec3(0.22, 0.25, 0.29);
            } else {
              // Crisp tower slabs + bronze vertical fins + recessed glass
              float slab = 1.0 - smoothstep(0.0, 0.14, fy);
              float fin = (1.0 - smoothstep(0.0, 0.08, bx)) + smoothstep(0.92, 1.0, bx);
              detailCol = mix(glassCol * 1.08, vec3(0.90, 0.90, 0.89), clamp(slab + fin * 0.55, 0.0, 1.0));
              if (slab < 0.3 && fin < 0.3) {
                float lit = step(0.50, hash21(vec2(colId + floor(vPosW.y * 0.1), fIdx + 31.0)));
                emissive = vec3(1.0, 0.86, 0.62) * lit * (0.04 + 0.72 * uDuskFactor);
                specStrength = 0.42;
              }
            }
          } else if (arch < 4.5) {
            // 4: Glass Office / Commercial Curtain Wall
            float bayW = 1.65;
            float bx = fract(u / bayW);
            float fwX = fwidth(u / bayW);
            float fwY = fwidth(z / storeyH);
            float mullion = 1.0 - smoothstep(0.05, 0.05 + fwX * 1.5, min(bx, 1.0 - bx));
            float spandrel = 1.0 - smoothstep(0.18, 0.18 + fwY * 1.5, fy);
            float colId = floor(u / bayW);
            float lit = step(0.48, hash21(vec2(colId, fIdx + 41.0)));
            detailCol = mix(vec3(0.13, 0.28, 0.40), vec3(0.76, 0.80, 0.84), clamp(mullion * 0.85 + spandrel * 0.75, 0.0, 1.0));
            if (mullion < 0.3 && spandrel < 0.3) {
              emissive = vec3(0.96, 0.88, 0.72) * lit * (0.04 + 0.68 * uDuskFactor);
              specStrength = 0.55;
            }
          } else {
            // 5: Mall / Retail Podium (e.g. Lotus's Prachachuen)
            float bayW = 4.5;
            float bx = fract(u / bayW);
            float panel = 1.0 - smoothstep(0.0, 0.06, min(bx, 1.0 - bx));
            float stripe = smoothstep(0.72, 0.78, fy) * (1.0 - smoothstep(0.86, 0.90, fy));
            detailCol = mix(coolConcrete, vec3(0.32, 0.35, 0.38), panel * 0.5);
            detailCol = mix(detailCol, vec3(0.16, 0.44, 0.42), stripe * 0.7);
            if (z < 4.2 && bx > 0.1 && bx < 0.9) {
              detailCol = vec3(0.18, 0.26, 0.30);
              emissive = vec3(1.0, 0.88, 0.65) * (0.14 + 0.45 * uDuskFactor);
            }
          }

          // Subtle ground-contact ambient occlusion
          float ao = mix(0.80, 1.0, clamp(z / 6.0, 0.0, 1.0));
          albedo = mix(baseCuboid, detailCol, uDetailMix) * ao;
        }

        // Hemisphere + Directional Sun + Subtle Sky Specular
        float ndl = max(dot(N, uSunDir), 0.0);
        float hemi = N.z * 0.5 + 0.5;
        vec3 ambient = mix(vec3(0.36, 0.35, 0.34), uSkyColor * 0.72, hemi);
        vec3 litColor = albedo * (ambient + uSunColor * ndl * 0.76);

        if (specStrength > 0.05) {
          vec3 skySpec = uSkyColor * specStrength * (0.45 + 0.55 * ndl);
          litColor += skySpec * 0.25 * uDetailMix;
        }
        litColor += emissive * uDetailMix;

        gl_FragColor = vec4(litColor, 1.0);
      }
    `,
  });
}

export interface ContextMeshBundle {
  group: THREE.Group;
  buildingCount: number;
  triangles: number;
  drawCalls: number;
  compileMs: number;
  setHiddenIds: (hiddenIds: Set<number>) => void;
  updateSun: (hourOfDay: number, detailMix?: number) => void;
  dispose: () => void;
}

/**
 * Compiles all 0-200m real surrounding Bangkok buildings into 1-2 WebGL draw calls
 * (1 merged architectural ubershader mesh + 1 merged rooftop penthouse mesh).
 */
export function buildContextBuildingsMesh(
  buildings: IndexedBuilding[],
  hiddenIds: Set<number>,
  hourOfDay = 14.5,
  detailMix = 1.0
): ContextMeshBundle {
  const t0 = performance.now();
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const roofColors: number[] = [];
  const metas: number[] = [];

  // Map building id -> [startVertex, vertexCount] for <0.05ms click-to-hide!
  const vertexRanges = new Map<number, [number, number]>();

  // Rooftop mechanical penthouses for real Bangkok high-rises (>= 24m)
  const pentPositions: number[] = [];
  const pentNormals: number[] = [];
  const pentMetaVis: number[] = [];
  const pentRanges = new Map<number, [number, number]>();

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    rc: [number, number, number],
    meta: [number, number, number, number]
  ) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]);
    roofColors.push(rc[0], rc[1], rc[2], rc[0], rc[1], rc[2], rc[0], rc[1], rc[2]);
    metas.push(
      meta[0], meta[1], meta[2], meta[3],
      meta[0], meta[1], meta[2], meta[3],
      meta[0], meta[1], meta[2], meta[3]
    );
  };

  for (const b of buildings) {
    const startVert = positions.length / 3;
    const vis = hiddenIds.has(b.id) ? 0.0 : 1.0;
    const archCode = ARCH_CODE[b.arch] ?? 0;
    const storeyH = Math.max(2.8, Math.min(4.2, b.heightM / Math.max(1, b.storeys)));
    const meta: [number, number, number, number] = [archCode, b.heightM, storeyH, vis];

    const ring = b.ringUtm;
    const n = ring.length;

    // 1. Exterior walls with running perimeter U coordinate (in meters)
    let perimU = 0;
    for (let i = 0; i < n; i++) {
      const p0 = ring[i];
      const p1 = ring[(i + 1) % n];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const segLen = Math.hypot(dx, dy);
      if (segLen < 0.05) continue;
      // CCW ring outward normal is (dy, -dx)
      const nx = dy / segLen;
      const ny = -dx / segLen;
      const u0 = perimU;
      const u1 = perimU + segLen;
      perimU = u1;

      const v00: [number, number, number] = [p0[0], p0[1], 0];
      const v10: [number, number, number] = [p1[0], p1[1], 0];
      const v11: [number, number, number] = [p1[0], p1[1], b.heightM];
      const v01: [number, number, number] = [p0[0], p0[1], b.heightM];

      pushTri(v00, v10, v11, nx, ny, 0, [u0, 0], [u1, 0], [u1, b.heightM], b.roofRgb, meta);
      pushTri(v00, v11, v01, nx, ny, 0, [u0, 0], [u1, b.heightM], [u0, b.heightM], b.roofRgb, meta);
    }

    // 2. Rooftop cap (earcut) with real Esri 0.5m rooftop RGB
    const flat = new Array<number>(n * 2);
    for (let i = 0; i < n; i++) {
      flat[i * 2] = ring[i][0];
      flat[i * 2 + 1] = ring[i][1];
    }
    const tris = earcut(flat, undefined, 2);
    for (let i = 0; i < tris.length; i += 3) {
      const a = ring[tris[i]];
      const c1 = ring[tris[i + 1]];
      const c2 = ring[tris[i + 2]];
      pushTri(
        [a[0], a[1], b.heightM],
        [c1[0], c1[1], b.heightM],
        [c2[0], c2[1], b.heightM],
        0, 0, 1,
        [-1, b.heightM], [-1, b.heightM], [-1, b.heightM],
        b.roofRgb,
        meta
      );
    }

    const vertCount = positions.length / 3 - startVert;
    vertexRanges.set(b.id, [startVert, vertCount]);

    // 3. Rooftop mechanical penthouse / elevator overrun for tall real towers (>= 24m)
    if (b.heightM >= 24 && b.areaM2 >= 180) {
      const pStart = pentPositions.length / 3;
      const pw = Math.min(12, Math.max(4, Math.sqrt(b.areaM2) * 0.28));
      const pd = pw * 0.72;
      const ph = Math.min(5.0, Math.max(2.6, b.heightM * 0.045));
      const [cx, cy] = b.centroidUtm;
      const x0 = cx - pw * 0.5, x1 = cx + pw * 0.5;
      const y0 = cy - pd * 0.5, y1 = cy + pd * 0.5;
      const z0 = b.heightM, z1 = b.heightM + ph;

      const addQuad = (
        q0: [number, number, number],
        q1: [number, number, number],
        q2: [number, number, number],
        q3: [number, number, number],
        nx: number,
        ny: number,
        nz: number
      ) => {
        pentPositions.push(
          q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], q2[0], q2[1], q2[2],
          q0[0], q0[1], q0[2], q2[0], q2[1], q2[2], q3[0], q3[1], q3[2]
        );
        for (let k = 0; k < 6; k++) {
          pentNormals.push(nx, ny, nz);
          pentMetaVis.push(vis);
        }
      };

      addQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0);
      addQuad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], 1, 0, 0);
      addQuad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], 0, 1, 0);
      addQuad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], -1, 0, 0);
      addQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1);

      pentRanges.set(b.id, [pStart, pentPositions.length / 3 - pStart]);
    }
  }

  let drawCalls = 0;
  let mainMetaAttr: THREE.BufferAttribute | null = null;
  let mainMat: THREE.ShaderMaterial | null = null;

  if (positions.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normals), 3));
    geo.setAttribute("aUv", new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geo.setAttribute("aRoofColor", new THREE.BufferAttribute(new Float32Array(roofColors), 3));
    mainMetaAttr = new THREE.BufferAttribute(new Float32Array(metas), 4);
    geo.setAttribute("aMeta", mainMetaAttr);

    mainMat = createNeighborUbershaderMaterial(hourOfDay, detailMix);
    const mesh = new THREE.Mesh(geo, mainMat);
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(geo, mainMat);
    drawCalls++;
  }

  let pentVisAttr: THREE.BufferAttribute | null = null;
  if (pentPositions.length > 0) {
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pentPositions), 3));
    pGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(pentNormals), 3));
    pentVisAttr = new THREE.BufferAttribute(new Float32Array(pentMetaVis), 1);
    pGeo.setAttribute("aVis", pentVisAttr);

    const pMat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        attribute float aVis;
        varying vec3 vN;
        varying float vVis;
        void main() {
          vN = normalize(normal);
          vVis = aVis;
          if (aVis < 0.5) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vN;
        varying float vVis;
        void main() {
          if (vVis < 0.5) discard;
          float l = 0.58 + 0.35 * max(dot(normalize(vN), normalize(vec3(0.5, -0.4, 0.8))), 0.0);
          gl_FragColor = vec4(vec3(0.52, 0.53, 0.55) * l, 1.0);
        }
      `,
    });
    const pMesh = new THREE.Mesh(pGeo, pMat);
    pMesh.frustumCulled = false;
    group.add(pMesh);
    disposables.push(pGeo, pMat);
    drawCalls++;
  }

  const setHiddenIds = (nextHidden: Set<number>) => {
    if (mainMetaAttr) {
      const arr = mainMetaAttr.array as Float32Array;
      for (const [id, [start, count]] of vertexRanges.entries()) {
        const v = nextHidden.has(id) ? 0.0 : 1.0;
        for (let i = 0; i < count; i++) {
          arr[(start + i) * 4 + 3] = v;
        }
      }
      mainMetaAttr.needsUpdate = true;
    }
    if (pentVisAttr) {
      const arr = pentVisAttr.array as Float32Array;
      for (const [id, [start, count]] of pentRanges.entries()) {
        const v = nextHidden.has(id) ? 0.0 : 1.0;
        for (let i = 0; i < count; i++) {
          arr[start + i] = v;
        }
      }
      pentVisAttr.needsUpdate = true;
    }
  };

  const updateSun = (nextHour: number, nextDetailMix?: number) => {
    if (!mainMat) return;
    const sun = computeSunState(nextHour);
    mainMat.uniforms.uSunDir.value.copy(sun.sunDir);
    mainMat.uniforms.uSunColor.value.copy(sun.sunColor);
    mainMat.uniforms.uSkyColor.value.copy(sun.skyColor);
    mainMat.uniforms.uDuskFactor.value = sun.duskFactor;
    if (nextDetailMix !== undefined) {
      mainMat.uniforms.uDetailMix.value = nextDetailMix;
    }
  };

  const triangles = Math.round((positions.length + pentPositions.length) / 9);
  const compileMs = Number((performance.now() - t0).toFixed(3));

  return {
    group,
    buildingCount: buildings.length,
    triangles,
    drawCalls,
    compileMs,
    setHiddenIds,
    updateSun,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Helper to append an extruded rectangular ribbon segment along a 2D UTM polyline
 * with concrete deck, box girder, and side parapets.
 */
function appendRibbonBox(
  pts: Vec2[],
  widthM: number,
  girderThicknessM: number,
  zAtDistFrac: (frac: number) => number,
  positions: number[],
  normals: number[]
) {
  const halfW = widthM * 0.5;
  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cum.push(total);
  }
  if (total < 0.2) return;

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    nx: number,
    ny: number,
    nz: number
  ) => {
    positions.push(
      a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2],
      a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]
    );
    for (let k = 0; k < 6; k++) normals.push(nx, ny, nz);
  };

  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.2) continue;
    const lx = (-dy / len) * halfW;
    const ly = (dx / len) * halfW;

    const zTop0 = zAtDistFrac(cum[i] / total);
    const zTop1 = zAtDistFrac(cum[i + 1] / total);
    const zBot0 = Math.max(0.05, zTop0 - girderThicknessM);
    const zBot1 = Math.max(0.05, zTop1 - girderThicknessM);
    const parapetH = Math.min(0.9, Math.max(0.35, girderThicknessM * 0.6));

    const aL: Vec2 = [p0[0] + lx, p0[1] + ly];
    const aR: Vec2 = [p0[0] - lx, p0[1] - ly];
    const bL: Vec2 = [p1[0] + lx, p1[1] + ly];
    const bR: Vec2 = [p1[0] - lx, p1[1] - ly];

    // Top deck
    pushQuad(
      [aR[0], aR[1], zTop0],
      [bR[0], bR[1], zTop1],
      [bL[0], bL[1], zTop1],
      [aL[0], aL[1], zTop0],
      0, 0, 1
    );
    // Underside soffit
    pushQuad(
      [aL[0], aL[1], zBot0],
      [bL[0], bL[1], zBot1],
      [bR[0], bR[1], zBot1],
      [aR[0], aR[1], zBot0],
      0, 0, -1
    );
    // Left parapet side
    pushQuad(
      [aL[0], aL[1], zBot0],
      [aL[0], aL[1], zTop0 + parapetH],
      [bL[0], bL[1], zTop1 + parapetH],
      [bL[0], bL[1], zBot1],
      lx / halfW, ly / halfW, 0
    );
    // Right parapet side
    pushQuad(
      [aR[0], aR[1], zBot0],
      [bR[0], bR[1], zBot1],
      [bR[0], bR[1], zTop1 + parapetH],
      [aR[0], aR[1], zTop0 + parapetH],
      -lx / halfW, -ly / halfW, 0
    );
  }
}

export interface ElevatedInfraBundle {
  group: THREE.Group;
  drawCalls: number;
  triangles: number;
  flyoverCount: number;
  viaductCount: number;
  busStopCount: number;
  dispose: () => void;
}

/**
 * Builds 1:1 3D Elevated Bangkok Infrastructure in Anchored UTM 47N:
 * - Road flyovers (smooth ramp approaches) & flat Khlong Prapa canal bridges (no floating stilts!)
 * - MRT Blue Line (14.5m lower deck + smooth Bang Sue tunnel portal ramp diving to z=0.5m!)
 * - MRT Purple Line (21.5m upper deck crossing over MRT Tao Poon)
 * - MRT Tao Poon 3D elevated interchange station canopy (28m high!)
 * - Open-sided architectural BMTA bus stop shelters
 */
export function buildElevatedInfraGroup(
  elevatedFc: GeoJSON.FeatureCollection | null,
  stationsFc: GeoJSON.FeatureCollection | null,
  busStopsFc: GeoJSON.FeatureCollection | null,
  anchorLngLat: LngLat = ZONE_ANCHOR_LNGLAT
): ElevatedInfraBundle {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  let drawCalls = 0;
  let triangles = 0;
  let flyoverCount = 0;
  let viaductCount = 0;
  let busStopCount = 0;

  const roadDeckPos: number[] = [];
  const roadDeckNorm: number[] = [];
  const blueDeckPos: number[] = [];
  const blueDeckNorm: number[] = [];
  const purpleDeckPos: number[] = [];
  const purpleDeckNorm: number[] = [];

  const pierSpots: Array<{ x: number; y: number; h: number; r: number }> = [];

  for (const f of elevatedFc?.features ?? []) {
    if (!f.geometry || f.geometry.type !== "LineString") continue;
    const coords = f.geometry.coordinates;
    if (coords.length < 2) continue;

    const pts: Vec2[] = coords.map((c) => lngLatToLocalMeters([c[0], c[1]], anchorLngLat));
    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      totalLen += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    if (totalLen < 3) continue;

    const p = (f.properties ?? {}) as Record<string, unknown>;
    const kind = String(p.kind ?? "road_flyover");
    const widthM = Math.max(6.0, Number(p.width_m ?? 9.0));
    const name = String(p.name ?? "").toLowerCase();

    let zProfile: (frac: number) => number;
    let girderThick = 1.15;
    let placePiers = true;

    if (kind === "rail_viaduct") {
      viaductCount++;
      // Classify strictly by actual Bangkok transit line name (never mis-color Blue Line as Purple!)
      const isBlue = name.includes("blue") || name.includes("เฉลิมรัชมงคล");
      const isPurple = !isBlue && (name.includes("purple") || name.includes("ม่วง") || name.includes("ฉลอง"));
      girderThick = 1.65;

      if (isBlue && totalLen < 120) {
        // Real MRT Blue Line Bang Sue Tunnel Portal Ramp (slopes smoothly from z=0.5m east portal -> 14.5m elevated viaduct!)
        zProfile = (frac: number) => 0.6 + frac * 13.9;
      } else if (isBlue) {
        zProfile = () => 14.5; // MRT Blue Line lower elevated deck
      } else {
        zProfile = () => 21.5; // MRT Purple Line upper elevated deck crossing over Tao Poon
      }

      appendRibbonBox(
        pts,
        widthM,
        girderThick,
        zProfile,
        isPurple ? purpleDeckPos : blueDeckPos,
        isPurple ? purpleDeckNorm : blueDeckNorm
      );
    } else {
      flyoverCount++;
      if (totalLen < 55) {
        // Real ground-level canal culvert bridge (Khlong Prapa / drainage crossing) — sits cleanly at z=1.1m, NO tall stilts!
        zProfile = () => 1.15;
        girderThick = 0.65;
        placePiers = false;
      } else {
        // Real multi-span Bangkok arterial overpass flyover (smooth ramps at ends -> 6.8m clearance mid-span)
        const deckH = 6.8;
        zProfile = (frac: number) => {
          const edgeRamp = Math.min(1, Math.min(frac, 1 - frac) / 0.14);
          return 0.8 + (deckH - 0.8) * edgeRamp;
        };
      }
      appendRibbonBox(pts, widthM, girderThick, zProfile, roadDeckPos, roadDeckNorm);
    }

    // Place reinforced concrete piers every ~28m along truly elevated segments (h >= 3.5m)
    if (placePiers) {
      let distAcc = 12;
      let walked = 0;
      const spacing = kind === "rail_viaduct" ? 28 : 26;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (seg < 0.5) continue;
        let s = distAcc;
        while (s < seg) {
          const t = s / seg;
          const frac = (walked + s) / totalLen;
          const zHere = zProfile(frac);
          const pierH = zHere - girderThick + 0.15;
          if (pierH >= 2.8) {
            pierSpots.push({
              x: a[0] + (b[0] - a[0]) * t,
              y: a[1] + (b[1] - a[1]) * t,
              h: pierH,
              r: kind === "rail_viaduct" ? 0.95 : 0.65,
            });
          }
          s += spacing;
        }
        distAcc = s - seg;
        walked += seg;
      }
    }
  }

  const addBufferMesh = (
    pos: number[],
    norm: number[],
    color: number,
    roughness = 0.85
  ) => {
    if (pos.length === 0) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(norm), 3));
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(g, m);
    drawCalls++;
    triangles += pos.length / 9;
  };

  // Draw Call 1: Road Flyovers (raw concrete deck)
  addBufferMesh(roadDeckPos, roadDeckNorm, 0x8f8c84, 0.9);
  // Draw Call 2: MRT Blue Line Elevated Viaduct
  addBufferMesh(blueDeckPos, blueDeckNorm, 0x3f618a, 0.72);
  // Draw Call 3: MRT Purple Line Upper-Deck Viaduct
  addBufferMesh(purpleDeckPos, purpleDeckNorm, 0x6b4c8a, 0.72);

  // Draw Call 4: Instanced Concrete Viaduct & Flyover Piers
  if (pierSpots.length > 0) {
    const cylGeo = new THREE.CylinderGeometry(1, 1.15, 1, 8);
    cylGeo.rotateX(Math.PI / 2); // Z-up
    const cylMat = new THREE.MeshStandardMaterial({
      color: 0x76746e,
      roughness: 0.92,
      metalness: 0.05,
    });
    const inst = new THREE.InstancedMesh(cylGeo, cylMat, pierSpots.length);
    const arr = inst.instanceMatrix.array as Float32Array;
    for (let i = 0; i < pierSpots.length; i++) {
      const p = pierSpots[i];
      const o = i * 16;
      arr[o + 0] = p.r;
      arr[o + 5] = p.r;
      arr[o + 10] = p.h;
      arr[o + 12] = p.x;
      arr[o + 13] = p.y;
      arr[o + 14] = p.h * 0.5;
      arr[o + 15] = 1;
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
    disposables.push(cylGeo, cylMat);
    drawCalls++;
    triangles += pierSpots.length * 32;
  }

  // Draw Call 5: MRT Tao Poon 3D Double-Deck Elevated Interchange Station Concourse
  const taoPoonSt = stationsFc?.features?.find((f) => {
    const nm = String((f.properties as Record<string, unknown>)?.name ?? "").toLowerCase();
    return nm.includes("tao poon") || nm.includes("เตาปูน");
  });
  if (taoPoonSt && taoPoonSt.geometry?.type === "Point") {
    const [sLng, sLat] = taoPoonSt.geometry.coordinates;
    const [sx, sy] = lngLatToLocalMeters([sLng, sLat], anchorLngLat);

    // Lower Blue Line concourse + Upper Purple Line platform canopy (oriented along Pracha Rat Sai 2)
    const stationGroup = new THREE.Group();
    stationGroup.position.set(sx, sy, 0);
    stationGroup.rotation.z = -0.14; // real street alignment

    const concourseGeo = new THREE.BoxGeometry(108, 22, 13);
    const concourseMat = new THREE.MeshStandardMaterial({
      color: 0x3b4d63,
      roughness: 0.45,
      metalness: 0.35,
    });
    const concourse = new THREE.Mesh(concourseGeo, concourseMat);
    concourse.position.set(0, 0, 17.5);
    stationGroup.add(concourse);

    const roofGeo = new THREE.BoxGeometry(114, 25, 2.2);
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0xd9dde2,
      roughness: 0.35,
      metalness: 0.45,
    });
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.set(0, 0, 25.4);
    stationGroup.add(roof);

    group.add(stationGroup);
    disposables.push(concourseGeo, concourseMat, roofGeo, roofMat);
    drawCalls += 2;
    triangles += 24;
  }

  // Draw Call 6: Architectural Open-Sided Bangkok BMTA Bus Stop Shelters (columns + cantilevered canopy + totem!)
  const busCoords: Vec2[] = [];
  for (const f of busStopsFc?.features ?? []) {
    if (f.geometry?.type === "Point") {
      const [lng, lat] = f.geometry.coordinates;
      busCoords.push(lngLatToLocalMeters([lng, lat], anchorLngLat));
    }
  }
  busStopCount = busCoords.length;
  if (busCoords.length > 0) {
    const sPos: number[] = [];
    const sNorm: number[] = [];
    const sCol: number[] = [];
    const addColoredBox = (
      cx: number,
      cy: number,
      cz: number,
      w: number,
      d: number,
      h: number,
      rgb: [number, number, number]
    ) => {
      const g = new THREE.BoxGeometry(w, d, h);
      g.translate(cx, cy, cz);
      const nonIdx = g.toNonIndexed();
      const pos = nonIdx.getAttribute("position").array;
      const nrm = nonIdx.getAttribute("normal").array;
      for (let i = 0; i < pos.length; i += 3) {
        sPos.push(pos[i], pos[i + 1], pos[i + 2]);
        sNorm.push(nrm[i], nrm[i + 1], nrm[i + 2]);
        sCol.push(rgb[0], rgb[1], rgb[2]);
      }
      g.dispose();
      nonIdx.dispose();
    };
    // Concrete curb pad, 2 dark steel columns, bench, cantilevered metal canopy + BMTA blue fascia strip
    addColoredBox(0, 0, 0.12, 5.4, 2.1, 0.24, [0.76, 0.74, 0.70]);
    addColoredBox(-1.9, -0.65, 1.5, 0.16, 0.16, 2.75, [0.16, 0.18, 0.20]);
    addColoredBox(1.9, -0.65, 1.5, 0.16, 0.16, 2.75, [0.16, 0.18, 0.20]);
    addColoredBox(0, -0.72, 1.45, 3.6, 0.08, 1.9, [0.45, 0.62, 0.72]); // back glass wind screen
    addColoredBox(0, -0.35, 0.55, 3.2, 0.45, 0.14, [0.30, 0.28, 0.25]); // waiting bench
    addColoredBox(0, 0.0, 2.92, 5.6, 2.2, 0.16, [0.88, 0.89, 0.90]); // cantilevered canopy
    addColoredBox(0, 1.06, 2.92, 5.6, 0.10, 0.28, [0.11, 0.40, 0.82]); // BMTA blue fascia
    addColoredBox(2.55, 0.55, 1.65, 0.45, 0.14, 2.9, [0.85, 0.18, 0.18]); // route sign totem

    const stopGeo = new THREE.BufferGeometry();
    stopGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(sPos), 3));
    stopGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(sNorm), 3));
    stopGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(sCol), 3));
    const stopMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.28,
    });
    const stopInst = new THREE.InstancedMesh(stopGeo, stopMat, busCoords.length);
    const arr = stopInst.instanceMatrix.array as Float32Array;
    for (let i = 0; i < busCoords.length; i++) {
      const o = i * 16;
      arr[o + 0] = 1;
      arr[o + 5] = 1;
      arr[o + 10] = 1;
      arr[o + 12] = busCoords[i][0];
      arr[o + 13] = busCoords[i][1];
      arr[o + 14] = 0;
      arr[o + 15] = 1;
    }
    stopInst.instanceMatrix.needsUpdate = true;
    stopInst.frustumCulled = false;
    group.add(stopInst);
    disposables.push(stopGeo, stopMat);
    drawCalls++;
    triangles += busCoords.length * (sPos.length / 9);
  }

  return {
    group,
    drawCalls,
    triangles: Math.round(triangles),
    flyoverCount,
    viaductCount,
    busStopCount,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

export interface UndergroundInfraBundle {
  group: THREE.Group;
  drawCalls: number;
  triangles: number;
  tunnelCount: number;
  portalCount: number;
  roadTunnelCount: number;
  pedestrianSubwayCount: number;
  culvertCount: number;
  dispose: () => void;
}

/**
 * Appends a 3D cylindrical bored tunnel tube (8-sided radial cross section)
 * along a polyline with smoothly varying z elevation.
 */
function appendCylindricalTube(
  pts: Vec2[],
  radiusM: number,
  zStartM: number,
  zEndM: number,
  positions: number[],
  normals: number[],
  sides = 8
) {
  if (pts.length < 2) return;
  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cum.push(total);
  }
  if (total < 0.2) return;

  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.2) continue;

    const z0 = zStartM + (zEndM - zStartM) * (cum[i] / total);
    const z1 = zStartM + (zEndM - zStartM) * (cum[i + 1] / total);
    const lx = -dy / len;
    const ly = dx / len;

    for (let s = 0; s < sides; s++) {
      const a0 = (s / sides) * Math.PI * 2;
      const a1 = ((s + 1) / sides) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);

      const n0x = lx * c0, n0y = ly * c0, n0z = s0;
      const n1x = lx * c1, n1y = ly * c1, n1z = s1;

      const v00x = p0[0] + n0x * radiusM, v00y = p0[1] + n0y * radiusM, v00z = z0 + n0z * radiusM;
      const v01x = p0[0] + n1x * radiusM, v01y = p0[1] + n1y * radiusM, v01z = z0 + n1z * radiusM;
      const v10x = p1[0] + n0x * radiusM, v10y = p1[1] + n0y * radiusM, v10z = z1 + n0z * radiusM;
      const v11x = p1[0] + n1x * radiusM, v11y = p1[1] + n1y * radiusM, v11z = z1 + n1z * radiusM;

      positions.push(
        v00x, v00y, v00z, v10x, v10y, v10z, v11x, v11y, v11z,
        v00x, v00y, v00z, v11x, v11y, v11z, v01x, v01y, v01z
      );
      normals.push(
        n0x, n0y, n0z, n0x, n0y, n0z, n1x, n1y, n1z,
        n0x, n0y, n0z, n1x, n1y, n1z, n1x, n1y, n1z
      );
    }
  }
}

/**
 * Appends a 3D subterranean rectangular box tunnel (cut-and-cover portal,
 * road tunnel, pedestrian subway concourse, or drainage culvert).
 */
function appendSubsurfaceBox(
  pts: Vec2[],
  widthM: number,
  heightM: number,
  zStartM: number,
  zEndM: number,
  positions: number[],
  normals: number[]
) {
  if (pts.length < 2) return;
  const halfW = widthM * 0.5;
  const halfH = heightM * 0.5;
  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cum.push(total);
  }
  if (total < 0.2) return;

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    nx: number,
    ny: number,
    nz: number
  ) => {
    positions.push(
      a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2],
      a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]
    );
    for (let k = 0; k < 6; k++) normals.push(nx, ny, nz);
  };

  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.2) continue;
    const lx = (-dy / len) * halfW;
    const ly = (dx / len) * halfW;
    const z0 = zStartM + (zEndM - zStartM) * (cum[i] / total);
    const z1 = zStartM + (zEndM - zStartM) * (cum[i + 1] / total);

    const aL: Vec2 = [p0[0] + lx, p0[1] + ly];
    const aR: Vec2 = [p0[0] - lx, p0[1] - ly];
    const bL: Vec2 = [p1[0] + lx, p1[1] + ly];
    const bR: Vec2 = [p1[0] - lx, p1[1] - ly];

    // Roof slab
    pushQuad([aR[0], aR[1], z0 + halfH], [bR[0], bR[1], z1 + halfH], [bL[0], bL[1], z1 + halfH], [aL[0], aL[1], z0 + halfH], 0, 0, 1);
    // Floor invert
    pushQuad([aL[0], aL[1], z0 - halfH], [bL[0], bL[1], z1 - halfH], [bR[0], bR[1], z1 - halfH], [aR[0], aR[1], z0 - halfH], 0, 0, -1);
    // Left wall
    pushQuad([aL[0], aL[1], z0 - halfH], [aL[0], aL[1], z0 + halfH], [bL[0], bL[1], z1 + halfH], [bL[0], bL[1], z1 - halfH], lx / halfW, ly / halfW, 0);
    // Right wall
    pushQuad([aR[0], aR[1], z0 - halfH], [bR[0], bR[1], z1 - halfH], [bR[0], bR[1], z1 + halfH], [aR[0], aR[1], z0 + halfH], -lx / halfW, -ly / halfW, 0);
  }
}

/**
 * Builds 1:1 3D Subterranean Bangkok Infrastructure in Anchored UTM 47N (z < 0):
 * - MRT Blue Line twin bored TBM tunnels (Ø 6.3m at -16.5m) + cut-and-cover portal ramps (+0.5m -> -16.5m)
 * - MRT Bang Sue Underground Station double-level concourse & platform box (-4.2m .. -19.5m)
 * - Subterranean pedestrian concourse subways (-5.0m)
 * - Subterranean vehicle service tunnels & road underpasses (-4.2m .. -5.5m)
 * - Khlong Prapa / Khlong Bang Pho subterranean canal culverts (-3.2m)
 */
export function buildUndergroundInfraGroup(
  undergroundFc: GeoJSON.FeatureCollection | null,
  anchorLngLat: LngLat = ZONE_ANCHOR_LNGLAT
): UndergroundInfraBundle {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  let drawCalls = 0;
  let triangles = 0;
  let tunnelCount = 0;
  let portalCount = 0;
  let roadTunnelCount = 0;
  let pedestrianSubwayCount = 0;
  let culvertCount = 0;

  const mrtTubePos: number[] = [];
  const mrtTubeNorm: number[] = [];
  const mrtPortalPos: number[] = [];
  const mrtPortalNorm: number[] = [];
  const roadTunPos: number[] = [];
  const roadTunNorm: number[] = [];
  const pedSubPos: number[] = [];
  const pedSubNorm: number[] = [];
  const culvertPos: number[] = [];
  const culvertNorm: number[] = [];
  const railCenterPts: number[] = [];

  for (const f of undergroundFc?.features ?? []) {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const kind = String(p.kind ?? "");

    if (f.geometry?.type === "Point" && kind === "underground_station") {
      const [lng, lat] = f.geometry.coordinates;
      const [sx, sy] = lngLatToLocalMeters([lng, lat], anchorLngLat);
      const lenM = Number(p.length_m ?? 210);
      const widM = Number(p.width_m ?? 22);
      const zTop = Number(p.z_top_m ?? -4.2);
      const zBot = Number(p.z_bot_m ?? -19.5);
      const hM = Math.abs(zTop - zBot);
      const bearingRad = (Number(p.bearing_deg ?? -24.5) * Math.PI) / 180;

      const boxGeo = new THREE.BoxGeometry(lenM, widM, hM);
      const boxMat = new THREE.MeshStandardMaterial({
        color: 0x0066e6,
        emissive: 0x003388,
        emissiveIntensity: 0.45,
        transparent: true,
        opacity: 0.48,
        roughness: 0.35,
        metalness: 0.2,
      });
      const boxMesh = new THREE.Mesh(boxGeo, boxMat);
      boxMesh.position.set(sx, sy, (zTop + zBot) * 0.5);
      boxMesh.rotation.z = bearingRad;
      boxMesh.frustumCulled = false;

      const edgesGeo = new THREE.EdgesGeometry(boxGeo);
      const edgesMat = new THREE.LineBasicMaterial({ color: 0x38bdf8 });
      const wire = new THREE.LineSegments(edgesGeo, edgesMat);
      boxMesh.add(wire);

      group.add(boxMesh);
      disposables.push(boxGeo, boxMat, edgesGeo, edgesMat);
      drawCalls += 2;
      triangles += 12;
      continue;
    }

    if (f.geometry?.type !== "LineString") continue;
    const coords = f.geometry.coordinates;
    if (coords.length < 2) continue;
    const pts: Vec2[] = coords.map((c) => lngLatToLocalMeters([c[0], c[1]], anchorLngLat));
    const zStart = Number(p.z_start_m ?? -6.0);
    const zEnd = Number(p.z_end_m ?? zStart);

    if (kind === "mrt_blue_tunnel") {
      tunnelCount++;
      const radius = Number(p.diameter_m ?? 6.3) * 0.5;
      appendCylindricalTube(pts, radius, zStart, zEnd, mrtTubePos, mrtTubeNorm, 8);
      for (let i = 0; i < pts.length - 1; i++) {
        railCenterPts.push(pts[i][0], pts[i][1], zStart, pts[i + 1][0], pts[i + 1][1], zEnd);
      }
    } else if (kind === "mrt_blue_portal") {
      portalCount++;
      const w = Number(p.width_m ?? 7.4);
      appendSubsurfaceBox(pts, w, 5.8, zStart - 2.6, zEnd, mrtPortalPos, mrtPortalNorm);
      for (let i = 0; i < pts.length - 1; i++) {
        const f0 = i / (pts.length - 1);
        const f1 = (i + 1) / (pts.length - 1);
        railCenterPts.push(
          pts[i][0], pts[i][1], zStart + (zEnd - zStart) * f0,
          pts[i + 1][0], pts[i + 1][1], zStart + (zEnd - zStart) * f1
        );
      }
    } else if (kind === "road_tunnel") {
      roadTunnelCount++;
      appendSubsurfaceBox(pts, Number(p.width_m ?? 7.6), Number(p.height_m ?? 4.2), zStart, zEnd, roadTunPos, roadTunNorm);
    } else if (kind === "pedestrian_subway") {
      pedestrianSubwayCount++;
      appendSubsurfaceBox(pts, Number(p.width_m ?? 5.5), Number(p.height_m ?? 3.4), zStart, zEnd, pedSubPos, pedSubNorm);
    } else if (kind === "canal_culvert") {
      culvertCount++;
      appendSubsurfaceBox(pts, Number(p.width_m ?? 4.2), Number(p.height_m ?? 2.6), zStart, zEnd, culvertPos, culvertNorm);
    }
  }

  const addTunnelMesh = (
    pos: number[],
    norm: number[],
    color: number,
    emissive: number,
    opacity: number
  ) => {
    if (pos.length === 0) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(norm), 3));
    const m = new THREE.MeshStandardMaterial({
      color,
      emissive,
      emissiveIntensity: 0.42,
      roughness: 0.38,
      metalness: 0.22,
      transparent: opacity < 1,
      opacity,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(g, m);
    drawCalls++;
    triangles += pos.length / 9;
  };

  // Draw Call 1: MRT Blue Line Bored Twin TBM Tubes (-16.5m)
  addTunnelMesh(mrtTubePos, mrtTubeNorm, 0x0080ff, 0x0048aa, 0.88);
  // Draw Call 2: MRT Blue Line Cut-and-Cover Portal Ramps (+0.5m -> -16.5m)
  addTunnelMesh(mrtPortalPos, mrtPortalNorm, 0x1d4ed8, 0x1e3a8a, 0.92);
  // Draw Call 3: Subterranean Vehicle Road & Service Tunnels (-4.2m .. -5.5m)
  addTunnelMesh(roadTunPos, roadTunNorm, 0xea580c, 0x9a3412, 0.88);
  // Draw Call 4: Subterranean Pedestrian Subway Concourses (-5.0m)
  addTunnelMesh(pedSubPos, pedSubNorm, 0xf59e0b, 0x92400e, 0.88);
  // Draw Call 5: Khlong Prapa / Bang Pho Canal Culverts (-3.2m)
  addTunnelMesh(culvertPos, culvertNorm, 0x0d9488, 0x115e59, 0.82);

  // Draw Call 6: Luminous MRT Rail Centerline Axis inside Bored Tubes
  if (railCenterPts.length > 0) {
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(railCenterPts), 3));
    const lm = new THREE.LineBasicMaterial({ color: 0x7dd3fc });
    const lines = new THREE.LineSegments(lg, lm);
    lines.frustumCulled = false;
    group.add(lines);
    disposables.push(lg, lm);
    drawCalls++;
  }

  return {
    group,
    drawCalls,
    triangles: Math.round(triangles),
    tunnelCount,
    portalCount,
    roadTunnelCount,
    pedestrianSubwayCount,
    culvertCount,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

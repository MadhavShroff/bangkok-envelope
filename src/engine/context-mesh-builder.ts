import earcut from "earcut";
import * as THREE from "three";
import type { LngLat, Vec2 } from "./types";
import {
  ZONE_ANCHOR_LNGLAT,
  lngLatToLocalMeters,
  pointInPolygon,
  poleOfInaccessibility,
  signedArea,
  ensureCCW,
} from "./geo";
import { computeSunState } from "./building-mesh-builder";
import { presentationCornerRadius, roundRingCorners, smoothEdgeNormals } from "./rounding";

export type BuildingArchKind =
  | "shophouse"
  | "townhouse"
  | "lowrise_condo"
  | "condo_tower"
  | "glass_tower"
  | "mall_podium"
  | "transit_station";

const ARCH_CODE: Record<BuildingArchKind, number> = {
  shophouse: 0,
  townhouse: 1,
  lowrise_condo: 2,
  condo_tower: 3,
  glass_tower: 4,
  mall_podium: 5,
  transit_station: 5,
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

// Curated architectural tinting for iconic Bangkok high-rise landmarks & glass towers
export function refineLandmarkArch(b: {
  id: number;
  h: number;
  arch: string;
  n: string;
}): BuildingArchKind {
  if (b.arch === "glass_tower") return "glass_tower";
  if (b.arch === "transit_station") return "transit_station";
  if (b.h >= 75) return "condo_tower";
  if (b.h >= 38) return "condo_tower";
  if (Object.hasOwn(ARCH_CODE, b.arch)) return b.arch as BuildingArchKind;
  return b.h >= 18 ? "lowrise_condo" : "shophouse";
}

/**
 * 50m Spatial Hash Grid in Unified Anchored UTM 47N (EPSG:32647).
 * Enables < 0.01 ms radius queries + LRU/Hysteresis focus-ring updates.
 */
export class ContextBuildingIndex {
  public readonly buildings: IndexedBuilding[] = [];
  public readonly byId = new Map<number, IndexedBuilding>();
  private readonly anchorLngLat: LngLat;
  private readonly cellSize = 50;
  private readonly grid = new Map<string, IndexedBuilding[]>();
  private readonly lruLastUsed = new Map<number, number>();
  private tick = 0;

  constructor(
    fc: GeoJSON.FeatureCollection,
    anchorLngLat: LngLat = ZONE_ANCHOR_LNGLAT
  ) {
    this.anchorLngLat = anchorLngLat;
    this.appendFeatures(fc);
  }

  /**
   * Dynamically ingests newly streamed BMA BUILDING_2569 tiles from any of Bangkok's 50 districts
   * into the 50m spatial hash grid (O(k), deduplicated by BMA OBJECTID).
   */
  public appendFeatures(fc: GeoJSON.FeatureCollection | null | undefined): number {
    let added = 0;
    for (const f of fc?.features ?? []) {
      const g = f.geometry;
      if (!g || g.type !== "Polygon" || !g.coordinates?.[0]) continue;
      const rawRing = g.coordinates[0];
      if (rawRing.length < 4) continue;

      const p = (f.properties ?? {}) as Record<string, unknown>;
      const id = Number(p.id ?? f.id ?? this.buildings.length + 1);
      if (this.byId.has(id)) continue;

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
        const pt = lngLatToLocalMeters([rawRing[i][0], rawRing[i][1]], this.anchorLngLat);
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
      added++;

      const cx = Math.floor(rec.centroidUtm[0] / this.cellSize);
      const cy = Math.floor(rec.centroidUtm[1] / this.cellSize);
      const key = `${cx},${cy}`;
      const bucket = this.grid.get(key);
      if (bucket) bucket.push(rec);
      else this.grid.set(key, [rec]);
    }
    return added;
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
   * - Enters detailed 3D ring at <= enterRadiusM (default 280m)
   * - Stays resident until > exitRadiusM (default 340m) to eliminate boundary flicker
   * - Caps total resident meshes via LRU eviction at maxResident (default 480)
   * - Always preserves tall skyline towers (>= 36m) inside 560m so tall towers get full
   *   textured geometry + architectural ubershader detail instead of colorless grey blocks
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
    const enterR = opts?.enterRadiusM ?? 280;
    const exitR = opts?.exitRadiusM ?? 340;
    const maxResident = opts?.maxResident ?? 480;
    const landmarkR = 560;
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
          const isLandmarkTower = b.heightM >= 36 && d2 <= landmarkR2;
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
 * Renders up to 480 real surrounding Bangkok buildings & skyline towers in ONE draw call:
 * - Shophouses (tuk thaew) with ground awnings, commercial fascia, stucco windows
 * - Low-rise & high-rise condos with rhythmic slabs, recessed balconies, podium louvers
 * - Commercial glass towers with specular sky reflection & antialiased mullions
 * - Per-building deterministic Bangkok material palettes via `aStyle` (0..4 + 5 MahaNakhon):
 *     0: Warm travertine + bronze horizontal fins + emerald glass
 *     1: Crisp ivory-white condo slabs + recessed dark balconies + teal glass
 *     2: Deep sapphire-blue reflective commercial curtain wall + silver mullions
 *     3: Champagne-gold / smoked-bronze modern office curtain wall
 *     4: Warm sandstone / slate-charcoal brutalist louvered residential tower
 *     5: King Power MahaNakhon dark cobalt-silver glass + illuminated spiral pixel terraces
 * - Subtle realistic Esri 0.5m rooftop RGB per building (never neon/cartoonish)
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
      attribute float aStyle; // 0..4 deterministic Bangkok palette, 5=MahaNakhon landmark

      varying vec3 vNormalW;
      varying vec2 vUv;
      varying vec3 vRoofColor;
      varying vec4 vMeta;
      varying vec3 vPosW;
      varying float vStyle;

      void main() {
        vNormalW = normalize(normal);
        vUv = aUv;
        vRoofColor = aRoofColor;
        vMeta = aMeta;
        vPosW = position;
        vStyle = aStyle;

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
      varying float vStyle;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      // Deterministic Bangkok architectural palette lookup (0..5)
      void getTowerPalette(
        float styleId,
        out vec3 slabCol,
        out vec3 finCol,
        out vec3 glassCol,
        out vec3 recessCol,
        out vec3 warmLight
      ) {
        if (styleId < 0.5) {
          // 0: Warm travertine + satin bronze horizontal fins + emerald glass
          slabCol = vec3(0.84, 0.79, 0.70);
          finCol = vec3(0.49, 0.39, 0.28);
          glassCol = vec3(0.11, 0.27, 0.24);
          recessCol = vec3(0.24, 0.22, 0.19);
          warmLight = vec3(1.0, 0.85, 0.58);
        } else if (styleId < 1.5) {
          // 1: Crisp ivory-white condo slabs + recessed dark balconies + teal glass
          slabCol = vec3(0.92, 0.90, 0.86);
          finCol = vec3(0.80, 0.78, 0.73);
          glassCol = vec3(0.11, 0.29, 0.34);
          recessCol = vec3(0.19, 0.22, 0.26);
          warmLight = vec3(1.0, 0.87, 0.62);
        } else if (styleId < 2.5) {
          // 2: Deep sapphire-blue reflective commercial curtain wall + silver mullions
          slabCol = vec3(0.76, 0.80, 0.85);
          finCol = vec3(0.66, 0.72, 0.79);
          glassCol = vec3(0.10, 0.22, 0.39);
          recessCol = vec3(0.16, 0.22, 0.31);
          warmLight = vec3(0.96, 0.89, 0.72);
        } else if (styleId < 3.5) {
          // 3: Champagne-gold / smoked-bronze modern office curtain wall
          slabCol = vec3(0.77, 0.69, 0.54);
          finCol = vec3(0.62, 0.52, 0.38);
          glassCol = vec3(0.24, 0.21, 0.18);
          recessCol = vec3(0.18, 0.16, 0.14);
          warmLight = vec3(1.0, 0.86, 0.60);
        } else if (styleId < 4.5) {
          // 4: Warm sandstone / slate-charcoal brutalist louvered residential tower
          slabCol = vec3(0.77, 0.71, 0.62);
          finCol = vec3(0.29, 0.31, 0.34);
          glassCol = vec3(0.16, 0.23, 0.28);
          recessCol = vec3(0.21, 0.23, 0.26);
          warmLight = vec3(1.0, 0.83, 0.56);
        } else {
          // 5: King Power MahaNakhon — dark cobalt-silver reflective glass
          slabCol = vec3(0.73, 0.78, 0.85);
          finCol = vec3(0.56, 0.63, 0.72);
          glassCol = vec3(0.08, 0.16, 0.29);
          recessCol = vec3(0.12, 0.16, 0.23);
          warmLight = vec3(1.0, 0.86, 0.56);
        }
      }

      void main() {
        if (vMeta.w < 0.5) discard;

        vec3 N = normalize(vNormalW);
        float arch = vMeta.x;
        float bHeight = max(3.5, vMeta.y);
        float storeyH = max(2.8, vMeta.z);
        float styleId = floor(vStyle + 0.5);

        bool isRoof = (vUv.x < -0.5 && vUv.x > -1.5);
        bool isArchTrim = (vUv.x <= -1.5 && vUv.x > -2.5);
        bool isRecessGlass = (vUv.x <= -2.5 && vUv.x > -3.5);
        bool isSkyGarden = (vUv.x <= -3.5);

        vec3 palSlab, palFin, palGlass, palRecess, palLight;
        getTowerPalette(styleId, palSlab, palFin, palGlass, palRecess, palLight);

        // Cohesive architectural base color (eliminates flat grey blocks during fade)
        vec3 roofDesat = mix(vec3(dot(vRoofColor, vec3(0.299, 0.587, 0.114))), vRoofColor, 0.52);
        vec3 baseCuboid = bHeight >= 20.0
          ? mix(palSlab * 0.88, palGlass * 1.15, 0.22)
          : mix(vec3(0.84, 0.82, 0.78), roofDesat, 0.22);

        vec3 albedo = baseCuboid;
        vec3 emissive = vec3(0.0);
        float specStrength = 0.04;

        if (isRoof) {
          // Subtle realistic architectural rooftop gravel/concrete + toned Esri 0.5m tint
          float roofGrid = sin(vPosW.x * 1.35) * sin(vPosW.y * 1.35) * 0.022;
          vec3 mutedRoof = mix(vec3(0.56, 0.55, 0.52), roofDesat, 0.58);
          if (bHeight >= 20.0) {
            mutedRoof = mix(mutedRoof, palSlab * 0.72, 0.35);
          }
          vec3 realRoof = clamp(mutedRoof + vec3(roofGrid), 0.22, 0.84);
          albedo = mix(baseCuboid, realRoof, uDetailMix);
        } else if (isArchTrim) {
          // Crisp cantilevered horizontal slab fins, corner buttress blades, parapet bands
          float fineSeam = sin(vPosW.z * 2.5) * 0.02;
          vec3 trimCol = (styleId > 4.5)
            ? vec3(0.72, 0.77, 0.83)
            : mix(palSlab, palFin, 0.38);
          albedo = mix(baseCuboid, clamp(trimCol + vec3(fineSeam), 0.18, 0.94), uDetailMix);
          specStrength = (styleId > 1.5 && styleId < 4.0) || styleId > 4.5 ? 0.32 : 0.12;
        } else if (isRecessGlass) {
          // Recessed sky-lounge notch & MahaNakhon pixelated spiral terrace glass
          float fIdx = floor(vPosW.z / storeyH);
          float fy = fract(vPosW.z / storeyH);
          float bay = fract((vPosW.x + vPosW.y) * 0.45);
          float mull = 1.0 - smoothstep(0.04, 0.09, min(bay, 1.0 - bay));
          float slabLine = 1.0 - smoothstep(0.0, 0.14, fy);
          vec3 recCol = mix(palGlass * 0.82, palFin, clamp(mull * 0.65 + slabLine * 0.7, 0.0, 1.0));
          float lit = step(0.32, hash21(vec2(floor(vPosW.x * 0.35 + vPosW.y * 0.35), fIdx + 61.0)));
          float glowBoost = (styleId > 4.5) ? (0.14 + 0.85 * uDuskFactor) : (0.10 + 0.75 * uDuskFactor);
          if (mull < 0.35 && slabLine < 0.35) {
            emissive = palLight * lit * glowBoost;
            specStrength = 0.58;
          }
          albedo = mix(baseCuboid, recCol, uDetailMix);
        } else if (isSkyGarden) {
          // Tasteful botanical sky-garden terrace planting bed on Style 4 sky-garden notches
          float leafNoise = hash21(floor(vPosW.xy * 1.4));
          vec3 gardenCol = mix(vec3(0.18, 0.38, 0.20), vec3(0.28, 0.48, 0.25), leafNoise);
          albedo = mix(baseCuboid, gardenCol, uDetailMix);
          specStrength = 0.04;
        } else {
          float u = vUv.x;
          float z = vUv.y;
          float fIdx = floor(z / storeyH);
          float fy = fract(z / storeyH);

          // Per-building slight stucco variation derived from Esri roof hue
          float bTint = (vRoofColor.r - vRoofColor.b) * 0.07;
          vec3 warmPlaster = clamp(vec3(0.87 + bTint, 0.84 + bTint * 0.5, 0.79), 0.65, 0.95);
          vec3 coolConcrete = vec3(0.79, 0.81, 0.83);
          vec3 darkAwning = vec3(0.20, 0.26, 0.30);
          vec3 glassCol = vec3(0.14, 0.24, 0.31);

          vec3 detailCol = warmPlaster;

          if (styleId > 4.5) {
            // King Power MahaNakhon — razor-sharp dark cobalt-silver reflective curtain wall
            float bayW = 1.55;
            float bx = fract(u / bayW);
            float fwX = fwidth(u / bayW);
            float fwY = fwidth(z / storeyH);
            float mullion = 1.0 - smoothstep(0.05, 0.05 + fwX * 1.5, min(bx, 1.0 - bx));
            float spandrel = 1.0 - smoothstep(0.16, 0.16 + fwY * 1.5, fy);
            float colId = floor(u / bayW);
            float lit = step(0.52, hash21(vec2(colId + floor(vPosW.x * 0.1), fIdx + 73.0)));
            float skyGrad = mix(0.88, 1.18, clamp(z / bHeight, 0.0, 1.0));
            detailCol = mix(
              palGlass * skyGrad,
              palSlab,
              clamp(mullion * 0.82 + spandrel * 0.74, 0.0, 1.0)
            );
            if (mullion < 0.3 && spandrel < 0.3) {
              emissive = palLight * lit * (0.06 + 0.72 * uDuskFactor);
              specStrength = 0.68;
            }
          } else if (arch < 0.5) {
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
            // 2: Bangkok 5-8F Low-Rise Condo (inherits deterministic palette when >= 20m!)
            float bayW = 3.2;
            float bx = fract(u / bayW);
            float colId = floor(u / bayW);
            float slab = 1.0 - smoothstep(0.0, 0.16, fy);
            float rail = smoothstep(0.16, 0.20, fy) * (1.0 - smoothstep(0.36, 0.40, fy));
            float win = step(0.10, bx) * step(bx, 0.90) * step(0.20, fy) * step(fy, 0.88);
            vec3 bodyBase = bHeight >= 20.0 ? palSlab : vec3(0.88, 0.88, 0.86);
            vec3 bodyGlass = bHeight >= 20.0 ? palGlass : glassCol;
            vec3 bodyFin = bHeight >= 20.0 ? palFin : vec3(0.62, 0.61, 0.58);
            detailCol = mix(bodyBase, bodyFin, slab * 0.55);
            if (win > 0.5) {
              float lit = step(0.55, hash21(vec2(colId, fIdx + 21.0)));
              detailCol = mix(bodyGlass, palRecess, rail * 0.62);
              emissive = palLight * lit * uDuskFactor * 0.62;
              specStrength = 0.30;
            }
          } else if (arch < 3.5) {
            // 3: Bangkok High-Rise Condo Tower with deterministic 5-palette diversity!
            float bayW = (styleId < 1.5) ? 2.8 : (styleId < 3.5 ? 2.2 : 2.6);
            float bx = fract(u / bayW);
            float colId = floor(u / bayW);
            bool isPodium = (z < min(18.0, bHeight * 0.20));
            bool isCrown = (z > bHeight - 3.6);
            if (isPodium) {
              // Louvered parking podium harmonized to tower palette
              float louver = smoothstep(0.32, 0.58, fract(z * 1.9));
              detailCol = mix(palRecess * 1.15, mix(palSlab, palFin, 0.6) * 0.72, louver * 0.62);
            } else if (isCrown) {
              float crownBand = smoothstep(0.18, 0.35, fy);
              detailCol = mix(palFin * 0.82, palSlab * 0.90, crownBand * 0.55);
              specStrength = 0.22;
            } else {
              float slab = 1.0 - smoothstep(0.0, 0.15, fy);
              float fin = (1.0 - smoothstep(0.0, 0.08, bx)) + smoothstep(0.92, 1.0, bx);
              float balconyShadow = smoothstep(0.15, 0.24, fy) * (1.0 - smoothstep(0.42, 0.48, fy));
              vec3 glazing = mix(palGlass * 1.06, palRecess, balconyShadow * (styleId > 3.5 ? 0.52 : 0.32));
              vec3 frameCol = mix(palSlab, palFin, clamp(fin * 0.85, 0.0, 1.0));
              detailCol = mix(glazing, frameCol, clamp(slab + fin * 0.62, 0.0, 1.0));
              if (slab < 0.3 && fin < 0.3) {
                float lit = step(0.50, hash21(vec2(colId + floor(vPosW.y * 0.1), fIdx + 31.0)));
                emissive = palLight * lit * (0.05 + 0.74 * uDuskFactor);
                specStrength = (styleId > 1.5 && styleId < 3.5) ? 0.52 : 0.40;
              }
            }
          } else if (arch < 4.5) {
            // 4: Glass Office / Commercial Curtain Wall with deterministic 5-palette diversity!
            float bayW = 1.65;
            float bx = fract(u / bayW);
            float fwX = fwidth(u / bayW);
            float fwY = fwidth(z / storeyH);
            float mullion = 1.0 - smoothstep(0.05, 0.05 + fwX * 1.5, min(bx, 1.0 - bx));
            float spandrel = 1.0 - smoothstep(0.18, 0.18 + fwY * 1.5, fy);
            float colId = floor(u / bayW);
            float lit = step(0.48, hash21(vec2(colId, fIdx + 41.0)));
            float skyShift = mix(0.90, 1.14, clamp(z / bHeight, 0.0, 1.0));
            vec3 frameCol = mix(palSlab, palFin, 0.35);
            detailCol = mix(
              palGlass * skyShift,
              frameCol,
              clamp(mullion * 0.82 + spandrel * 0.74, 0.0, 1.0)
            );
            if (mullion < 0.3 && spandrel < 0.3) {
              emissive = palLight * lit * (0.05 + 0.70 * uDuskFactor);
              specStrength = 0.58;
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
          litColor += skySpec * 0.26 * uDetailMix;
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

interface BuildingOBB {
  cx: number;
  cy: number;
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  halfU: number;
  halfV: number;
}

function computeBuildingOBB(ring: Vec2[]): BuildingOBB {
  let bestLen = -1;
  let ux = 1;
  let uy = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len > bestLen) {
      bestLen = len;
      ux = dx / Math.max(1e-6, len);
      uy = dy / Math.max(1e-6, len);
    }
  }
  const vx = -uy;
  const vy = ux;
  let minU = Infinity,
    maxU = -Infinity,
    minV = Infinity,
    maxV = -Infinity;
  for (const [x, y] of ring) {
    const u = x * ux + y * uy;
    const v = x * vx + y * vy;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const cu = (minU + maxU) * 0.5;
  const cv = (minV + maxV) * 0.5;
  return {
    cx: cu * ux + cv * vx,
    cy: cu * uy + cv * vy,
    ux,
    uy,
    vx,
    vy,
    halfU: Math.max(1.5, (maxU - minU) * 0.5),
    halfV: Math.max(1.5, (maxV - minV) * 0.5),
  };
}

function obbRectRing(
  obb: BuildingOBB,
  scaleU: number,
  scaleV: number,
  shiftU = 0,
  shiftV = 0
): Vec2[] {
  const hu = Math.max(1.2, obb.halfU * scaleU);
  const hv = Math.max(1.2, obb.halfV * scaleV);
  const ccx = obb.cx + shiftU * obb.ux + shiftV * obb.vx;
  const ccy = obb.cy + shiftU * obb.uy + shiftV * obb.vy;
  return [
    [ccx - hu * obb.ux - hv * obb.vx, ccy - hu * obb.uy - hv * obb.vy],
    [ccx + hu * obb.ux - hv * obb.vx, ccy + hu * obb.uy - hv * obb.vy],
    [ccx + hu * obb.ux + hv * obb.vx, ccy + hu * obb.uy + hv * obb.vy],
    [ccx - hu * obb.ux + hv * obb.vx, ccy - hu * obb.uy + hv * obb.vy],
  ];
}

function insetRingSafe(
  ring: Vec2[],
  centroid: Vec2,
  obb: BuildingOBB,
  scale: number
): Vec2[] {
  if (ring.length <= 24 && pointInPolygon(centroid, ring)) {
    const out: Vec2[] = new Array(ring.length);
    for (let i = 0; i < ring.length; i++) {
      out[i] = [
        centroid[0] + (ring[i][0] - centroid[0]) * scale,
        centroid[1] + (ring[i][1] - centroid[1]) * scale,
      ];
    }
    if (signedArea(out) > 4.0) return out;
  }
  const pole = poleOfInaccessibility(ring, 0.5);
  const r = Math.max(2.0, pole.radius * scale);
  const hu = Math.min(obb.halfU * scale, r * 1.15);
  const hv = Math.min(obb.halfV * scale, r * 1.15);
  const [px, py] = pole.center;
  return [
    [px - hu * obb.ux - hv * obb.vx, py - hu * obb.uy - hv * obb.vy],
    [px + hu * obb.ux - hv * obb.vx, py + hu * obb.uy - hv * obb.vy],
    [px + hu * obb.ux + hv * obb.vx, py + hu * obb.uy + hv * obb.vy],
    [px - hu * obb.ux + hv * obb.vx, py - hu * obb.uy + hv * obb.vy],
  ];
}

const PALETTE_CROWN_COLORS: Array<[number, number, number]> = [
  [0.54, 0.44, 0.33], // 0: satin bronze louver
  [0.84, 0.82, 0.78], // 1: crisp ivory crown
  [0.72, 0.77, 0.83], // 2: anodized silver-blue
  [0.73, 0.64, 0.49], // 3: champagne gold metal
  [0.34, 0.36, 0.40], // 4: slate charcoal architectural louver
  [0.74, 0.79, 0.86], // 5: MahaNakhon brushed steel silver
];

/**
 * Compiles all resident surrounding Bangkok buildings & skyline landmarks into 2 WebGL draw calls:
 * 1. Merged architectural ubershader mesh (facades, setbacks, fins, MahaNakhon voxel spiral, sky-gardens)
 * 2. Merged sun-lit rooftop architectural crowns, louver hats, spires, pergolas, and mechanical volumes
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
  const styles: number[] = [];

  // Map building id -> [startVertex, vertexCount] for <0.05ms click-to-hide!
  const vertexRanges = new Map<number, [number, number]>();

  // Draw Call 2: Rooftop mechanical louver hats, spires, pergolas, twin volumes & crown trim
  const pentPositions: number[] = [];
  const pentNormals: number[] = [];
  const pentColors: number[] = [];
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
    meta: [number, number, number, number],
    styleVal: number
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
    styles.push(styleVal, styleVal, styleVal);
  };

  const pushQuadMain = (
    q0: [number, number, number],
    q1: [number, number, number],
    q2: [number, number, number],
    q3: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number],
    rc: [number, number, number],
    meta: [number, number, number, number],
    styleVal: number
  ) => {
    pushTri(q0, q1, q2, nx, ny, nz, uv0, uv1, uv2, rc, meta, styleVal);
    pushTri(q0, q2, q3, nx, ny, nz, uv0, uv2, uv3, rc, meta, styleVal);
  };

  /** Wall quad with separate start/end normals so rounded corners shade smoothly. */
  const pushWallQuadSmooth = (
    q0: [number, number, number],
    q1: [number, number, number],
    q2: [number, number, number],
    q3: [number, number, number],
    n0: Vec2,
    n1: Vec2,
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number],
    rc: [number, number, number],
    meta: [number, number, number, number],
    styleVal: number
  ) => {
    const tri = (
      a: [number, number, number], b: [number, number, number], c: [number, number, number],
      na: Vec2, nb: Vec2, nc: Vec2,
      ua: [number, number], ub: [number, number], uc: [number, number]
    ) => {
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      normals.push(na[0], na[1], 0, nb[0], nb[1], 0, nc[0], nc[1], 0);
      uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
      roofColors.push(rc[0], rc[1], rc[2], rc[0], rc[1], rc[2], rc[0], rc[1], rc[2]);
      for (let k = 0; k < 3; k++) metas.push(meta[0], meta[1], meta[2], meta[3]);
      styles.push(styleVal, styleVal, styleVal);
    };
    tri(q0, q1, q2, n0, n1, n1, uv0, uv1, uv2);
    tri(q0, q2, q3, n0, n1, n0, uv0, uv2, uv3);
  };

  // Presentation corner radius of the building being emitted (0 = keep sharp).
  let curRoundR = 0;

  const pushCapMain = (
    ring: Vec2[],
    z: number,
    upward: boolean,
    uvCode: number,
    rc: [number, number, number],
    meta: [number, number, number, number],
    styleVal: number
  ) => {
    const n = ring.length;
    if (n < 3) return;
    const flat = new Array<number>(n * 2);
    for (let i = 0; i < n; i++) {
      flat[i * 2] = ring[i][0];
      flat[i * 2 + 1] = ring[i][1];
    }
    const tris = earcut(flat, undefined, 2);
    const nz = upward ? 1 : -1;
    for (let i = 0; i < tris.length; i += 3) {
      const a = ring[tris[i]];
      const c1 = ring[tris[i + 1]];
      const c2 = ring[tris[i + 2]];
      if (upward) {
        pushTri(
          [a[0], a[1], z],
          [c1[0], c1[1], z],
          [c2[0], c2[1], z],
          0, 0, nz,
          [uvCode, z], [uvCode, z], [uvCode, z],
          rc, meta, styleVal
        );
      } else {
        pushTri(
          [a[0], a[1], z],
          [c2[0], c2[1], z],
          [c1[0], c1[1], z],
          0, 0, nz,
          [uvCode, z], [uvCode, z], [uvCode, z],
          rc, meta, styleVal
        );
      }
    }
  };

  const extrudeRingTier = (
    ringIn: Vec2[],
    z0: number,
    z1: number,
    rc: [number, number, number],
    meta: [number, number, number, number],
    styleVal: number,
    opts?: { wallUvOverride?: number; capTop?: boolean; topUvCode?: number; capBot?: boolean }
  ) => {
    const ring = curRoundR > 0 ? roundRingCorners(ringIn, curRoundR) : ringIn;
    const vNormals = curRoundR > 0 ? smoothEdgeNormals(ring) : null;
    const n = ring.length;
    let perimU = 0;
    const uvOvr = opts?.wallUvOverride;
    for (let i = 0; i < n; i++) {
      const p0 = ring[i];
      const p1 = ring[(i + 1) % n];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const segLen = Math.hypot(dx, dy);
      if (segLen < 0.05) continue;
      const nx = dy / segLen;
      const ny = -dx / segLen;
      const u0 = uvOvr !== undefined ? uvOvr : perimU;
      const u1 = uvOvr !== undefined ? uvOvr : perimU + segLen;
      perimU += segLen;

      if (vNormals) {
        pushWallQuadSmooth(
          [p0[0], p0[1], z0],
          [p1[0], p1[1], z0],
          [p1[0], p1[1], z1],
          [p0[0], p0[1], z1],
          vNormals[i][0],
          vNormals[i][1],
          [u0, z0], [u1, z0], [u1, z1], [u0, z1],
          rc, meta, styleVal
        );
        continue;
      }
      pushQuadMain(
        [p0[0], p0[1], z0],
        [p1[0], p1[1], z0],
        [p1[0], p1[1], z1],
        [p0[0], p0[1], z1],
        nx, ny, 0,
        [u0, z0], [u1, z0], [u1, z1], [u0, z1],
        rc, meta, styleVal
      );
    }
    if (opts?.capTop !== false) {
      pushCapMain(ring, z1, true, opts?.topUvCode ?? -1, rc, meta, styleVal);
    }
    if (opts?.capBot) {
      pushCapMain(ring, z0, false, -2, rc, meta, styleVal);
    }
  };

  const extrudeTaperedTier = (
    ringBotIn: Vec2[],
    ringTopIn: Vec2[],
    z0: number,
    z1: number,
    rc: [number, number, number],
    meta: [number, number, number, number],
    styleVal: number,
    topUvCode = -1
  ) => {
    // Same rounding on both rings keeps them index-aligned (every corner emits segs+1 points).
    const ringBot = curRoundR > 0 ? roundRingCorners(ringBotIn, curRoundR) : ringBotIn;
    const ringTop = curRoundR > 0 ? roundRingCorners(ringTopIn, curRoundR) : ringTopIn;
    const n = ringBot.length;
    if (n !== ringTop.length || n < 3) {
      extrudeRingTier(ringTopIn, z0, z1, rc, meta, styleVal, { topUvCode });
      return;
    }
    let perimU = 0;
    for (let i = 0; i < n; i++) {
      const b0 = ringBot[i];
      const b1 = ringBot[(i + 1) % n];
      const t0p = ringTop[i];
      const t1p = ringTop[(i + 1) % n];
      const segLen = Math.hypot(b1[0] - b0[0], b1[1] - b0[1]);
      if (segLen < 0.05) continue;
      const ex = b1[0] - b0[0], ey = b1[1] - b0[1], ez = 0;
      const fx = t0p[0] - b0[0], fy = t0p[1] - b0[1], fz = z1 - z0;
      let nx = ey * fz - ez * fy;
      let ny = ez * fx - ex * fz;
      let nz = ex * fy - ey * fx;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen; ny /= nLen; nz /= nLen;

      const u0 = perimU;
      const u1 = perimU + segLen;
      perimU = u1;
      pushQuadMain(
        [b0[0], b0[1], z0],
        [b1[0], b1[1], z0],
        [t1p[0], t1p[1], z1],
        [t0p[0], t0p[1], z1],
        nx, ny, nz,
        [u0, z0], [u1, z0], [u1, z1], [u0, z1],
        rc, meta, styleVal
      );
    }
    pushCapMain(ringTop, z1, true, topUvCode, rc, meta, styleVal);
  };

  // Emit a crisp solid projecting horizontal architectural slab fin / parapet ledge around a ring
  const appendSlabBand = (
    ring: Vec2[],
    centroid: Vec2,
    obb: BuildingOBB,
    outScale: number,
    z0: number,
    z1: number,
    rc: [number, number, number],
    meta: [number, number, number, number],
    styleVal: number
  ) => {
    const finRing =
      ring.length <= 24 && pointInPolygon(centroid, ring)
        ? ring.map(([x, y]): Vec2 => [
            centroid[0] + (x - centroid[0]) * outScale,
            centroid[1] + (y - centroid[1]) * outScale,
          ])
        : obbRectRing(obb, outScale, outScale);
    extrudeRingTier(finRing, z0, z1, rc, meta, styleVal, {
      wallUvOverride: -2,
      capTop: true,
      topUvCode: -2,
      capBot: true,
    });
  };

  // Emit a solid oriented box into the main ubershader buffer (for columns, buttresses, voxels)
  const appendMainOBBBox = (
    px: number,
    py: number,
    ux: number,
    uy: number,
    vx: number,
    vy: number,
    hu: number,
    hv: number,
    z0: number,
    z1: number,
    uvCode: number,
    rc: [number, number, number],
    meta: [number, number, number, number],
    styleVal: number,
    capBot = true
  ) => {
    const c00: Vec2 = [px - hu * ux - hv * vx, py - hu * uy - hv * vy];
    const c10: Vec2 = [px + hu * ux - hv * vx, py + hu * uy - hv * vy];
    const c11: Vec2 = [px + hu * ux + hv * vx, py + hu * uy + hv * vy];
    const c01: Vec2 = [px - hu * ux + hv * vx, py - hu * uy + hv * vy];
    const uv0: [number, number] = [uvCode, z0];
    const uv1: [number, number] = [uvCode, z1];
    pushQuadMain([c00[0], c00[1], z0], [c10[0], c10[1], z0], [c10[0], c10[1], z1], [c00[0], c00[1], z1], -vx, -vy, 0, uv0, uv0, uv1, uv1, rc, meta, styleVal);
    pushQuadMain([c10[0], c10[1], z0], [c11[0], c11[1], z0], [c11[0], c11[1], z1], [c10[0], c10[1], z1], ux, uy, 0, uv0, uv0, uv1, uv1, rc, meta, styleVal);
    pushQuadMain([c11[0], c11[1], z0], [c01[0], c01[1], z0], [c01[0], c01[1], z1], [c11[0], c11[1], z1], vx, vy, 0, uv0, uv0, uv1, uv1, rc, meta, styleVal);
    pushQuadMain([c01[0], c01[1], z0], [c00[0], c00[1], z0], [c00[0], c00[1], z1], [c01[0], c01[1], z1], -ux, -uy, 0, uv0, uv0, uv1, uv1, rc, meta, styleVal);
    pushQuadMain([c00[0], c00[1], z1], [c10[0], c10[1], z1], [c11[0], c11[1], z1], [c01[0], c01[1], z1], 0, 0, 1, uv1, uv1, uv1, uv1, rc, meta, styleVal);
    if (capBot) {
      pushQuadMain([c00[0], c00[1], z0], [c01[0], c01[1], z0], [c11[0], c11[1], z0], [c10[0], c10[1], z0], 0, 0, -1, uv0, uv0, uv0, uv0, rc, meta, styleVal);
    }
  };

  // Emit a solid oriented box into Draw Call 2 (rooftop crowns, louver hats, spires, pergolas)
  const addPentQuad = (
    q0: [number, number, number],
    q1: [number, number, number],
    q2: [number, number, number],
    q3: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
    col: [number, number, number],
    vis: number
  ) => {
    pentPositions.push(
      q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], q2[0], q2[1], q2[2],
      q0[0], q0[1], q0[2], q2[0], q2[1], q2[2], q3[0], q3[1], q3[2]
    );
    for (let k = 0; k < 6; k++) {
      pentNormals.push(nx, ny, nz);
      pentColors.push(col[0], col[1], col[2]);
      pentMetaVis.push(vis);
    }
  };

  const appendPentOBBBox = (
    px: number,
    py: number,
    ux: number,
    uy: number,
    vx: number,
    vy: number,
    hu: number,
    hv: number,
    z0: number,
    z1: number,
    col: [number, number, number],
    vis: number,
    capBot = false
  ) => {
    const c00: Vec2 = [px - hu * ux - hv * vx, py - hu * uy - hv * vy];
    const c10: Vec2 = [px + hu * ux - hv * vx, py + hu * uy - hv * vy];
    const c11: Vec2 = [px + hu * ux + hv * vx, py + hu * uy + hv * vy];
    const c01: Vec2 = [px - hu * ux + hv * vx, py - hu * uy + hv * vy];
    addPentQuad([c00[0], c00[1], z0], [c10[0], c10[1], z0], [c10[0], c10[1], z1], [c00[0], c00[1], z1], -vx, -vy, 0, col, vis);
    addPentQuad([c10[0], c10[1], z0], [c11[0], c11[1], z0], [c11[0], c11[1], z1], [c10[0], c10[1], z1], ux, uy, 0, col, vis);
    addPentQuad([c11[0], c11[1], z0], [c01[0], c01[1], z0], [c01[0], c01[1], z1], [c11[0], c11[1], z1], vx, vy, 0, col, vis);
    addPentQuad([c01[0], c01[1], z0], [c00[0], c00[1], z0], [c00[0], c00[1], z1], [c01[0], c01[1], z1], -ux, -uy, 0, col, vis);
    addPentQuad([c00[0], c00[1], z1], [c10[0], c10[1], z1], [c11[0], c11[1], z1], [c01[0], c01[1], z1], 0, 0, 1, col, vis);
    if (capBot) {
      addPentQuad([c00[0], c00[1], z0], [c01[0], c01[1], z0], [c11[0], c11[1], z0], [c10[0], c10[1], z0], 0, 0, -1, col, vis);
    }
  };

  for (const b of buildings) {
    const startVert = positions.length / 3;
    const pStart = pentPositions.length / 3;
    const vis = hiddenIds.has(b.id) ? 0.0 : 1.0;
    const archCode = ARCH_CODE[b.arch] ?? 0;
    const storeyH = Math.max(2.8, Math.min(4.2, b.heightM / Math.max(1, b.storeys)));
    const meta: [number, number, number, number] = [archCode, b.heightM, storeyH, vis];
    const h = b.heightM;
    const ring = b.ringUtm;
    const nameLower = b.name.toLowerCase();
    {
      const o = computeBuildingOBB(ring);
      curRoundR = presentationCornerRadius(h, 2 * Math.min(o.halfU, o.halfV));
    }

    // Deterministic style archetype & material palette seeded from building id (0..4)
    const detStyle = Math.abs(b.id) % 5;
    const isMahaNakhon = h >= 290;
    const isNichePrideOrIdeoMobi =
      !isMahaNakhon &&
      ((b.arch === "condo_tower" && h >= 95) ||
        nameLower.includes("niche pride") ||
        nameLower.includes("ideo mobi"));

    const styleVal = isMahaNakhon
      ? 5.0
      : isNichePrideOrIdeoMobi
        ? h >= 120
          ? 1.0 // Niche Pride Tao Poon: crisp warm ivory slabs + teal glass
          : 0.0 // Ideo Mobi Bang Sue: warm travertine/ivory + bronze + emerald glass
        : detStyle;
    const crownCol = PALETTE_CROWN_COLORS[Math.min(5, Math.round(styleVal))] ?? [0.62, 0.64, 0.68];
    const steelCol: [number, number, number] = [0.78, 0.81, 0.85];

    if (isMahaNakhon) {
      // =========================================================================
      // KNOWN LANDMARK 1: KING POWER MAHANAKHON (313.9m Silom)
      // Unmistakable pixelated spiral architectural ribbon of cantilevered
      // glass/concrete voxel step-ins + dark cobalt-silver reflective glass crown!
      // =========================================================================
      const obb = computeBuildingOBB(ring);
      const zPodium = h * 0.11;
      const zCrownBase = h * 0.92;

      // 1. Ground-to-podium solid shaft
      extrudeRingTier(ring, 0, zPodium, b.roofRgb, meta, styleVal, {
        capTop: true,
        topUvCode: -2,
      });

      // 2. 5 x 4 x 22 3D pixelated spiral voxel shaft (only exposed boundary faces emitted!)
      const NX = 5;
      const NY = 4;
      const NZ = 22;
      const cellU = (obb.halfU * 2) / NX;
      const cellV = (obb.halfV * 2) / NY;
      const cellZ = (zCrownBase - zPodium) / NZ;

      const occ: boolean[][][] = [];
      for (let ix = 0; ix < NX; ix++) {
        occ[ix] = [];
        for (let iy = 0; iy < NY; iy++) {
          occ[ix][iy] = new Array(NZ).fill(true);
        }
      }

      // Carve helical pixelated spiral ribbon winding ~1.55 turns up the corners & facades
      for (let iz = 0; iz < NZ; iz++) {
        const spiralAng = -0.55 + (iz / NZ) * Math.PI * 3.1;
        for (let ix = 0; ix < NX; ix++) {
          for (let iy = 0; iy < NY; iy++) {
            const onBorder = ix === 0 || ix === NX - 1 || iy === 0 || iy === NY - 1;
            if (!onBorder) continue;
            const cellAng = Math.atan2(
              (iy + 0.5) / NY - 0.5,
              (ix + 0.5) / NX - 0.5
            );
            const dAng = Math.atan2(
              Math.sin(cellAng - spiralAng),
              Math.cos(cellAng - spiralAng)
            );
            const jitter = (((ix * 7 + iy * 13 + iz * 5) % 3) - 1) * 0.15;
            if (Math.abs(dAng + jitter) < 0.64) {
              occ[ix][iy][iz] = false;
              // Secondary corner step-in pixel on alternating tiers for dramatic voxel overhang
              if (Math.abs(dAng) < 0.28 && iz % 2 === 0) {
                const inX = ix === 0 ? 1 : ix === NX - 1 ? NX - 2 : ix;
                const inY = iy === 0 ? 1 : iy === NY - 1 ? NY - 2 : iy;
                if (!(inX === 2 && inY === 1) && !(inX === 2 && inY === 2)) {
                  occ[inX][inY][iz] = false;
                }
              }
            }
          }
        }
      }

      const cellPt = (gx: number, gy: number, gz: number): [number, number, number] => {
        const su = -obb.halfU + gx * cellU;
        const sv = -obb.halfV + gy * cellV;
        return [
          obb.cx + su * obb.ux + sv * obb.vx,
          obb.cy + su * obb.uy + sv * obb.vy,
          zPodium + gz * cellZ,
        ];
      };

      for (let iz = 0; iz < NZ; iz++) {
        for (let ix = 0; ix < NX; ix++) {
          for (let iy = 0; iy < NY; iy++) {
            if (!occ[ix][iy][iz]) continue;
            const z0 = zPodium + iz * cellZ;
            const z1 = z0 + cellZ;

            // -U face (ix - 1)
            if (ix === 0 || !occ[ix - 1][iy][iz]) {
              const isCarved = ix > 0;
              const uA = isCarved ? -3 : iy * cellV;
              const uB = isCarved ? -3 : (iy + 1) * cellV;
              pushQuadMain(
                cellPt(ix, iy + 1, iz),
                cellPt(ix, iy, iz),
                cellPt(ix, iy, iz + 1),
                cellPt(ix, iy + 1, iz + 1),
                -obb.ux, -obb.uy, 0,
                [uA, z0], [uB, z0], [uB, z1], [uA, z1],
                b.roofRgb, meta, styleVal
              );
            }
            // +U face (ix + 1)
            if (ix === NX - 1 || !occ[ix + 1][iy][iz]) {
              const isCarved = ix < NX - 1;
              const uA = isCarved ? -3 : iy * cellV;
              const uB = isCarved ? -3 : (iy + 1) * cellV;
              pushQuadMain(
                cellPt(ix + 1, iy, iz),
                cellPt(ix + 1, iy + 1, iz),
                cellPt(ix + 1, iy + 1, iz + 1),
                cellPt(ix + 1, iy, iz + 1),
                obb.ux, obb.uy, 0,
                [uA, z0], [uB, z0], [uB, z1], [uA, z1],
                b.roofRgb, meta, styleVal
              );
            }
            // -V face (iy - 1)
            if (iy === 0 || !occ[ix][iy - 1][iz]) {
              const isCarved = iy > 0;
              const uA = isCarved ? -3 : ix * cellU;
              const uB = isCarved ? -3 : (ix + 1) * cellU;
              pushQuadMain(
                cellPt(ix, iy, iz),
                cellPt(ix + 1, iy, iz),
                cellPt(ix + 1, iy, iz + 1),
                cellPt(ix, iy, iz + 1),
                -obb.vx, -obb.vy, 0,
                [uA, z0], [uB, z0], [uB, z1], [uA, z1],
                b.roofRgb, meta, styleVal
              );
            }
            // +V face (iy + 1)
            if (iy === NY - 1 || !occ[ix][iy + 1][iz]) {
              const isCarved = iy < NY - 1;
              const uA = isCarved ? -3 : ix * cellU;
              const uB = isCarved ? -3 : (ix + 1) * cellU;
              pushQuadMain(
                cellPt(ix + 1, iy + 1, iz),
                cellPt(ix, iy + 1, iz),
                cellPt(ix, iy + 1, iz + 1),
                cellPt(ix + 1, iy + 1, iz + 1),
                obb.vx, obb.vy, 0,
                [uA, z0], [uB, z0], [uB, z1], [uA, z1],
                b.roofRgb, meta, styleVal
              );
            }
            // +Z terrace top face
            if (iz === NZ - 1 || !occ[ix][iy][iz + 1]) {
              pushQuadMain(
                cellPt(ix, iy, iz + 1),
                cellPt(ix + 1, iy, iz + 1),
                cellPt(ix + 1, iy + 1, iz + 1),
                cellPt(ix, iy + 1, iz + 1),
                0, 0, 1,
                [-2, z1], [-2, z1], [-2, z1], [-2, z1],
                b.roofRgb, meta, styleVal
              );
            }
            // -Z cantilevered voxel soffit underside
            if (iz > 0 && !occ[ix][iy][iz - 1]) {
              pushQuadMain(
                cellPt(ix, iy, iz),
                cellPt(ix, iy + 1, iz),
                cellPt(ix + 1, iy + 1, iz),
                cellPt(ix + 1, iy, iz),
                0, 0, -1,
                [-2, z0], [-2, z0], [-2, z0], [-2, z0],
                b.roofRgb, meta, styleVal
              );
            }
          }
        }
      }

      // 3. Dark cobalt-silver reflective observation crown + cantilevered SkyWalk glass tray
      const crownRing = obbRectRing(obb, 0.84, 0.84);
      extrudeRingTier(crownRing, zCrownBase, h, b.roofRgb, meta, styleVal, {
        capTop: true,
        topUvCode: -2,
      });
      // Cantilevered SkyWalk glass tray projecting boldly near the top crown
      appendMainOBBBox(
        obb.cx + obb.halfU * 0.92 * obb.ux,
        obb.cy + obb.halfU * 0.92 * obb.uy,
        obb.ux, obb.uy, obb.vx, obb.vy,
        4.6, Math.min(7.5, obb.halfV * 0.42),
        h - 14.0, h - 9.2,
        -3, b.roofRgb, meta, styleVal, true
      );
      // Brushed-silver architectural crown rim + rooftop beacon masts in Draw Call 2
      const rimH = 4.2;
      const rimW = 1.4;
      for (const sgn of [-1, 1]) {
        appendPentOBBBox(
          obb.cx + sgn * (obb.halfU * 0.84 - rimW * 0.5) * obb.ux,
          obb.cy + sgn * (obb.halfU * 0.84 - rimW * 0.5) * obb.uy,
          obb.ux, obb.uy, obb.vx, obb.vy,
          rimW * 0.5, obb.halfV * 0.84, h, h + rimH, steelCol, vis
        );
        appendPentOBBBox(
          obb.cx + sgn * (obb.halfV * 0.84 - rimW * 0.5) * obb.vx,
          obb.cy + sgn * (obb.halfV * 0.84 - rimW * 0.5) * obb.vy,
          obb.ux, obb.uy, obb.vx, obb.vy,
          obb.halfU * 0.84, rimW * 0.5, h, h + rimH, steelCol, vis
        );
      }
      appendPentOBBBox(
        obb.cx, obb.cy, obb.ux, obb.uy, obb.vx, obb.vy,
        obb.halfU * 0.36, obb.halfV * 0.36, h, h + 5.8, [0.22, 0.28, 0.36], vis
      );
    } else if (isNichePrideOrIdeoMobi) {
      // =========================================================================
      // KNOWN LANDMARKS 2 & 3: NICHE PRIDE TAO POON (136.3m) & IDEO MOBI BANG SUE (106.7m)
      // Distinct stepped top-crown setback + crisp warm ivory horizontal slab fins
      // + recessed sky-lounge notch!
      // =========================================================================
      const obb = computeBuildingOBB(ring);
      const zNotchBot = h * 0.72;
      const zNotchTop = h * 0.80;
      const zCrownStep = h * 0.91;

      // 1. Lower tower shaft (0 .. 0.72h)
      extrudeRingTier(ring, 0, zNotchBot, b.roofRgb, meta, styleVal, {
        capTop: true,
        topUvCode: -2,
      });

      // Crisp warm ivory projecting horizontal slab fins at podium cap, mid-tower, and sky-lounge sill
      const finLevels = [
        Math.min(18.0, h * 0.16),
        h * 0.46,
        zNotchBot - 0.8,
        zNotchTop,
      ];
      for (const zf of finLevels) {
        appendSlabBand(ring, b.centroidUtm, obb, 1.045, zf, zf + 0.95, b.roofRgb, meta, styleVal);
      }

      // 2. Recessed sky-lounge notch (0.72h .. 0.80h) with glowing sky-lounge glass + corner structural fins
      const notchRing = insetRingSafe(ring, b.centroidUtm, obb, 0.82);
      extrudeRingTier(notchRing, zNotchBot, zNotchTop, b.roofRgb, meta, styleVal, {
        wallUvOverride: -3,
        capTop: false,
      });
      // 4 crisp perimeter structural blades framing the open sky-lounge corners
      for (const [su, sv] of [[-0.92, -0.92], [0.92, -0.92], [0.92, 0.92], [-0.92, 0.92]]) {
        appendMainOBBBox(
          obb.cx + su * obb.halfU * obb.ux + sv * obb.halfV * obb.vx,
          obb.cy + su * obb.halfU * obb.uy + sv * obb.halfV * obb.vy,
          obb.ux, obb.uy, obb.vx, obb.vy,
          1.05, 1.05, zNotchBot, zNotchTop, -2, b.roofRgb, meta, styleVal, false
        );
      }

      // 3. Stepped upper tower + stepped top-crown setback (0.80h .. 1.00h)
      const upperRing = insetRingSafe(ring, b.centroidUtm, obb, 0.95);
      extrudeRingTier(upperRing, zNotchTop, zCrownStep, b.roofRgb, meta, styleVal, {
        capTop: true,
        topUvCode: -2,
        capBot: true,
      });
      // Eyebrow architectural cornice slab at 0.91h
      appendSlabBand(upperRing, b.centroidUtm, obb, 1.05, zCrownStep - 0.6, zCrownStep + 0.5, b.roofRgb, meta, styleVal);

      // Final stepped top-crown setback (0.91h .. 1.00h)
      const topCrownRing = insetRingSafe(ring, b.centroidUtm, obb, h >= 120 ? 0.72 : 0.76);
      extrudeRingTier(topCrownRing, zCrownStep, h, b.roofRgb, meta, styleVal, {
        capTop: true,
        topUvCode: -1,
      });

      // Architectural rooftop crown louver frame + sky-deck mechanical core in Draw Call 2
      const pentU = Math.min(8.5, obb.halfU * 0.45);
      const pentV = Math.min(6.2, obb.halfV * 0.42);
      const pentH = h >= 120 ? 5.6 : 4.4;
      appendPentOBBBox(
        obb.cx, obb.cy, obb.ux, obb.uy, obb.vx, obb.vy,
        pentU, pentV, h, h + pentH, [0.88, 0.86, 0.81], vis
      );
      // Warm ivory crown portal blade crowning Niche Pride / Ideo Mobi
      appendPentOBBBox(
        obb.cx, obb.cy, obb.ux, obb.uy, obb.vx, obb.vy,
        pentU * 1.18, 0.65, h + pentH, h + pentH + 2.4, [0.92, 0.90, 0.86], vis
      );
    } else if (h >= 20 && b.areaM2 >= 110) {
      // =========================================================================
      // UNKNOWN TALL BUILDINGS (>= 20m): 5 DETERMINISTIC GEOMETRIC ARCHETYPES
      // Seeded cleanly from b.id % 5 (zero flicker across frames!)
      // =========================================================================
      const obb = computeBuildingOBB(ring);

      if (detStyle === 0) {
        // Style 0: Stepped upper setback crown (inset upper 18% tier + architectural parapet band)
        const zStep = h * 0.82;
        extrudeRingTier(ring, 0, zStep, b.roofRgb, meta, styleVal, {
          capTop: true,
          topUvCode: -2,
        });
        appendSlabBand(ring, b.centroidUtm, obb, 1.035, zStep - 0.55, zStep + 0.35, b.roofRgb, meta, styleVal);
        const topRing = insetRingSafe(ring, b.centroidUtm, obb, 0.76);
        extrudeRingTier(topRing, zStep, h, b.roofRgb, meta, styleVal, {
          capTop: true,
          topUvCode: -1,
        });
        appendSlabBand(topRing, b.centroidUtm, obb, 1.04, h - 0.65, h + 0.75, b.roofRgb, meta, styleVal);
        // Subtle mechanical penthouse centered inside stepped crown
        if (h >= 28) {
          appendPentOBBBox(
            obb.cx, obb.cy, obb.ux, obb.uy, obb.vx, obb.vy,
            Math.min(6.5, obb.halfU * 0.35),
            Math.min(5.0, obb.halfV * 0.35),
            h, h + Math.min(4.2, Math.max(2.2, h * 0.04)),
            crownCol, vis
          );
        }
      } else if (detStyle === 1) {
        // Style 1: Architectural mechanical louver fin hat + tall brushed-steel spire/antenna
        const zCollar = h * 0.91;
        extrudeRingTier(ring, 0, zCollar, b.roofRgb, meta, styleVal, {
          capTop: true,
          topUvCode: -2,
        });
        const crownRing = insetRingSafe(ring, b.centroidUtm, obb, 0.86);
        extrudeRingTier(crownRing, zCollar, h, b.roofRgb, meta, styleVal, {
          capTop: true,
          topUvCode: -1,
        });

        // Mechanical louver fin hat in Draw Call 2
        const hatU = Math.min(11.0, Math.max(3.2, obb.halfU * 0.52));
        const hatV = Math.min(8.5, Math.max(2.6, obb.halfV * 0.48));
        const hatH = Math.min(7.2, Math.max(2.8, h * 0.075));
        appendPentOBBBox(
          obb.cx, obb.cy, obb.ux, obb.uy, obb.vx, obb.vy,
          hatU, hatV, h, h + hatH, crownCol, vis
        );
        // Vertical architectural louver fins wrapping the mechanical hat
        const finCount = 5;
        for (let fi = 0; fi < finCount; fi++) {
          const frac = (fi / (finCount - 1)) * 2 - 1;
          const su = frac * hatU * 0.85;
          appendPentOBBBox(
            obb.cx + su * obb.ux, obb.cy + su * obb.uy,
            obb.ux, obb.uy, obb.vx, obb.vy,
            0.22, hatV + 0.35, h + 0.3, h + hatH + 0.45, steelCol, vis
          );
        }
        // Tall tapered brushed-steel architectural spire/antenna
        const spireH = Math.min(18.0, Math.max(6.0, h * 0.14));
        const baseR = Math.min(1.1, Math.max(0.45, Math.min(hatU, hatV) * 0.2));
        appendPentOBBBox(
          obb.cx, obb.cy, obb.ux, obb.uy, obb.vx, obb.vy,
          baseR, baseR, h + hatH, h + hatH + spireH * 0.35, steelCol, vis
        );
        appendPentOBBBox(
          obb.cx, obb.cy, obb.ux, obb.uy, obb.vx, obb.vy,
          baseR * 0.48, baseR * 0.48, h + hatH + spireH * 0.35, h + hatH + spireH, [0.85, 0.88, 0.92], vis
        );
      } else if (detStyle === 2) {
        // Style 2: Chamfered / double-tiered crown + cantilevered sky-frame pergola overhang
        const zTier1 = h * 0.84;
        const zTier2 = h * 0.92;
        extrudeRingTier(ring, 0, zTier1, b.roofRgb, meta, styleVal, {
          capTop: true,
          topUvCode: -2,
        });
        const midRing = insetRingSafe(ring, b.centroidUtm, obb, 0.86);
        extrudeRingTier(midRing, zTier1, zTier2, b.roofRgb, meta, styleVal, {
          capTop: false,
        });
        const topRing = insetRingSafe(ring, b.centroidUtm, obb, 0.68);
        extrudeTaperedTier(midRing, topRing, zTier2, h, b.roofRgb, meta, styleVal, -1);

        // Cantilevered sky-frame pergola overhang supported by 4 corner columns (Draw Call 2)
        const pergU = Math.min(13.0, Math.max(3.5, obb.halfU * 0.78));
        const pergV = Math.min(11.0, Math.max(3.0, obb.halfV * 0.78));
        const pergZ = h + Math.min(3.6, Math.max(2.0, h * 0.045));
        const beamT = 0.55;
        // 4 corner columns rising from top crown to cantilevered pergola ring
        for (const [su, sv] of [[-0.72, -0.72], [0.72, -0.72], [0.72, 0.72], [-0.72, 0.72]]) {
          appendPentOBBBox(
            obb.cx + su * pergU * obb.ux + sv * pergV * obb.vx,
            obb.cy + su * pergU * obb.uy + sv * pergV * obb.vy,
            obb.ux, obb.uy, obb.vx, obb.vy,
            0.38, 0.38, h - 0.3, pergZ, crownCol, vis
          );
        }
        // Overhanging perimeter sky-frame beams
        for (const sgn of [-1, 1]) {
          appendPentOBBBox(
            obb.cx + sgn * pergU * obb.ux,
            obb.cy + sgn * pergU * obb.uy,
            obb.ux, obb.uy, obb.vx, obb.vy,
            beamT, pergV + beamT, pergZ, pergZ + 0.75, crownCol, vis, true
          );
          appendPentOBBBox(
            obb.cx + sgn * pergV * obb.vx,
            obb.cy + sgn * pergV * obb.vy,
            obb.ux, obb.uy, obb.vx, obb.vy,
            pergU + beamT, beamT, pergZ, pergZ + 0.75, crownCol, vis, true
          );
        }
        // 3 cross pergola shade slats
        for (const frac of [-0.45, 0, 0.45]) {
          appendPentOBBBox(
            obb.cx + frac * pergU * obb.ux,
            obb.cy + frac * pergU * obb.uy,
            obb.ux, obb.uy, obb.vx, obb.vy,
            0.22, pergV, pergZ + 0.12, pergZ + 0.62, steelCol, vis, true
          );
        }
      } else if (detStyle === 3) {
        // Style 3: Podium-to-tower vertical rib blades / buttress fins along corners
        const zPodium = Math.min(16.0, Math.max(5.0, h * 0.18));
        extrudeRingTier(ring, 0, zPodium, b.roofRgb, meta, styleVal, {
          capTop: true,
          topUvCode: -2,
        });
        appendSlabBand(ring, b.centroidUtm, obb, 1.03, zPodium - 0.45, zPodium + 0.35, b.roofRgb, meta, styleVal);
        const shaftRing = insetRingSafe(ring, b.centroidUtm, obb, 0.90);
        extrudeRingTier(shaftRing, zPodium, h, b.roofRgb, meta, styleVal, {
          capTop: true,
          topUvCode: -1,
        });

        // Pick up to 8 well-spaced tower vertices for bold vertical corner buttress blades
        const chosenPts: Vec2[] = [];
        for (const pt of shaftRing) {
          let farEnough = true;
          for (const prev of chosenPts) {
            if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 5.0) {
              farEnough = false;
              break;
            }
          }
          if (farEnough) {
            chosenPts.push(pt);
            if (chosenPts.length >= 8) break;
          }
        }
        const bladeTop = h + Math.min(3.2, Math.max(1.4, h * 0.04));
        for (const [vxPt, vyPt] of chosenPts) {
          const rx = vxPt - b.centroidUtm[0];
          const ry = vyPt - b.centroidUtm[1];
          const rLen = Math.hypot(rx, ry) || 1;
          const rux = rx / rLen;
          const ruy = ry / rLen;
          const rvx = -ruy;
          const rvy = rux;
          appendMainOBBBox(
            vxPt + rux * 0.45,
            vyPt + ruy * 0.45,
            rux, ruy, rvx, rvy,
            0.85, 0.38, zPodium, bladeTop, -2, b.roofRgb, meta, styleVal, true
          );
        }
        // Rooftop service core
        if (h >= 26) {
          appendPentOBBBox(
            obb.cx, obb.cy, obb.ux, obb.uy, obb.vx, obb.vy,
            Math.min(6.0, obb.halfU * 0.36),
            Math.min(4.8, obb.halfV * 0.34),
            h, h + Math.min(4.0, Math.max(2.2, h * 0.04)),
            crownCol, vis
          );
        }
      } else {
        // Style 4: Angled modern sky-garden notch + twin rooftop mechanical volumes
        const zNotchBot = h * 0.66;
        const zNotchTop = h * 0.77;
        extrudeRingTier(ring, 0, zNotchBot, b.roofRgb, meta, styleVal, {
          capTop: true,
          topUvCode: -4, // lush botanical sky-garden terrace bed exposed on notch floor!
        });

        // Asymmetric sky-garden notch: tower core shifts to one half of OBB while the other
        // half carves open as a dramatic recessed planted sky-garden balcony!
        const shiftDir = (b.id & 1) === 0 ? 1 : -1;
        const notchCore = obbRectRing(
          obb,
          0.66,
          0.84,
          shiftDir * obb.halfU * 0.20,
          0
        );
        extrudeRingTier(notchCore, zNotchBot, zNotchTop, b.roofRgb, meta, styleVal, {
          wallUvOverride: -3,
          capTop: false,
        });
        // Crisp diagonal / corner support fin spanning the open sky-garden corner
        appendMainOBBBox(
          obb.cx - shiftDir * obb.halfU * 0.84 * obb.ux,
          obb.cy - shiftDir * obb.halfU * 0.84 * obb.uy,
          obb.ux, obb.uy, obb.vx, obb.vy,
          0.65, obb.halfV * 0.76, zNotchBot, zNotchBot + 1.15, -2, b.roofRgb, meta, styleVal, false
        );

        // Cantilevered upper tower resuming above the sky-garden notch
        extrudeRingTier(ring, zNotchTop, h, b.roofRgb, meta, styleVal, {
          capTop: true,
          topUvCode: -1,
          capBot: true,
        });

        // Twin parallel rooftop mechanical volumes + connecting sky-bridge beam (Draw Call 2)
        const volU = Math.min(5.2, Math.max(2.0, obb.halfU * 0.24));
        const volV = Math.min(6.5, Math.max(2.2, obb.halfV * 0.44));
        const volOffset = Math.min(obb.halfU * 0.44, volU + 2.2);
        const volH = Math.min(5.2, Math.max(2.6, h * 0.055));
        for (const sgn of [-1, 1]) {
          appendPentOBBBox(
            obb.cx + sgn * volOffset * obb.ux,
            obb.cy + sgn * volOffset * obb.uy,
            obb.ux, obb.uy, obb.vx, obb.vy,
            volU, volV, h, h + volH, crownCol, vis
          );
        }
        // Sleek architectural bridge beam linking the twin mechanical volumes
        appendPentOBBBox(
          obb.cx, obb.cy, obb.ux, obb.uy, obb.vx, obb.vy,
          volOffset, Math.min(1.1, volV * 0.35),
          h + volH - 0.85, h + volH, steelCol, vis, true
        );
      }
    } else {
      // Standard low-rise shophouses, townhouses & small footprint buildings (< 20m)
      extrudeRingTier(ring, 0, h, b.roofRgb, meta, styleVal, {
        capTop: true,
        topUvCode: -1,
      });
    }

    const vertCount = positions.length / 3 - startVert;
    vertexRanges.set(b.id, [startVert, vertCount]);

    const pCount = pentPositions.length / 3 - pStart;
    if (pCount > 0) {
      pentRanges.set(b.id, [pStart, pCount]);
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
    geo.setAttribute("aStyle", new THREE.BufferAttribute(new Float32Array(styles), 1));

    mainMat = createNeighborUbershaderMaterial(hourOfDay, detailMix);
    const mesh = new THREE.Mesh(geo, mainMat);
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(geo, mainMat);
    drawCalls++;
  }

  let pentVisAttr: THREE.BufferAttribute | null = null;
  let pentMat: THREE.ShaderMaterial | null = null;
  if (pentPositions.length > 0) {
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pentPositions), 3));
    pGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(pentNormals), 3));
    pGeo.setAttribute("aColor", new THREE.BufferAttribute(new Float32Array(pentColors), 3));
    pentVisAttr = new THREE.BufferAttribute(new Float32Array(pentMetaVis), 1);
    pGeo.setAttribute("aVis", pentVisAttr);

    const sun = computeSunState(hourOfDay);
    pentMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uSunDir: { value: sun.sunDir.clone() },
        uSunColor: { value: sun.sunColor.clone() },
        uSkyColor: { value: sun.skyColor.clone() },
      },
      vertexShader: /* glsl */ `
        attribute float aVis;
        attribute vec3 aColor;
        varying vec3 vN;
        varying vec3 vCol;
        varying float vVis;
        void main() {
          vN = normalize(normal);
          vCol = aColor;
          vVis = aVis;
          if (aVis < 0.5) {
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
        varying vec3 vN;
        varying vec3 vCol;
        varying float vVis;
        void main() {
          if (vVis < 0.5) discard;
          vec3 N = normalize(vN);
          float ndl = max(dot(N, uSunDir), 0.0);
          float hemi = N.z * 0.5 + 0.5;
          vec3 ambient = mix(vec3(0.36, 0.35, 0.34), uSkyColor * 0.72, hemi);
          vec3 lit = vCol * (ambient + uSunColor * ndl * 0.78);
          gl_FragColor = vec4(lit, 1.0);
        }
      `,
    });
    const pMesh = new THREE.Mesh(pGeo, pentMat);
    pMesh.frustumCulled = false;
    group.add(pMesh);
    disposables.push(pGeo, pentMat);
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
    const sun = computeSunState(nextHour);
    if (mainMat) {
      mainMat.uniforms.uSunDir.value.copy(sun.sunDir);
      mainMat.uniforms.uSunColor.value.copy(sun.sunColor);
      mainMat.uniforms.uSkyColor.value.copy(sun.skyColor);
      mainMat.uniforms.uDuskFactor.value = sun.duskFactor;
      if (nextDetailMix !== undefined) {
        mainMat.uniforms.uDetailMix.value = nextDetailMix;
      }
    }
    if (pentMat) {
      pentMat.uniforms.uSunDir.value.copy(sun.sunDir);
      pentMat.uniforms.uSunColor.value.copy(sun.sunColor);
      pentMat.uniforms.uSkyColor.value.copy(sun.skyColor);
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

interface RibbonDetailTargets {
  copingPos: number[];
  copingNorm: number[];
  metalPos: number[];
  metalNorm: number[];
  metalCol: number[];
  parapetHeightM: number;
  includeRailTracks: boolean;
  subdivideMaxSegM?: number;
}

function subdividePolylineForSlope(rawPts: Vec2[], maxSegM: number): Vec2[] {
  if (rawPts.length < 2) return rawPts;
  const out: Vec2[] = [rawPts[0]];
  for (let i = 0; i < rawPts.length - 1; i++) {
    const a = rawPts[i];
    const b = rawPts[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.05) continue;
    const steps = Math.max(1, Math.ceil(len / maxSegM));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

function computeMiterLeftVectors(pts: Vec2[]): Vec2[] {
  const n = pts.length;
  const segLeft: Vec2[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dy) || 1;
    segLeft.push([-dy / len, dx / len]);
  }
  const out: Vec2[] = new Array(n);
  out[0] = segLeft[0];
  out[n - 1] = segLeft[n - 2];
  for (let i = 1; i < n - 1; i++) {
    const a = segLeft[i - 1];
    const b = segLeft[i];
    const mx = a[0] + b[0];
    const my = a[1] + b[1];
    const mLen = Math.hypot(mx, my);
    if (mLen < 1e-4) {
      out[i] = b;
    } else {
      const ux = mx / mLen;
      const uy = my / mLen;
      const dot = ux * a[0] + uy * a[1];
      const miter = Math.min(1.35, 1 / Math.max(0.55, dot));
      out[i] = [ux * miter, uy * miter];
    }
  }
  return out;
}

/**
 * Appends a mitered concrete box-girder ribbon along a 2D UTM polyline with:
 * - Solid tapered concrete box-girder deck & 3D side safety parapet walls (0.95m road, 1.25m MRT acoustic)
 * - Continuous concrete parapet coping trim along both edges (following exact zProfile slope!)
 * - Continuous brushed-steel top safety handrail + mid rail bar along both edges (zero gaps!)
 * - Evenly spaced brushed-steel vertical railing stanchion posts every 6m along both sides
 * - Crisp twin dark-steel running rails (±0.72m gauge) on MRT viaduct deck beds (incl. portal ramps!)
 */
function appendRibbonBox(
  rawPts: Vec2[],
  widthM: number,
  girderThicknessM: number,
  zAtDistFrac: (frac: number) => number,
  positions: number[],
  normals: number[],
  details?: RibbonDetailTargets
) {
  const pts =
    details?.subdivideMaxSegM && details.subdivideMaxSegM > 0
      ? subdividePolylineForSlope(rawPts, details.subdivideMaxSegM)
      : rawPts;

  const cleanPts: Vec2[] = [];
  for (const pt of pts) {
    if (
      cleanPts.length === 0 ||
      Math.hypot(pt[0] - cleanPts[cleanPts.length - 1][0], pt[1] - cleanPts[cleanPts.length - 1][1]) >= 0.2
    ) {
      cleanPts.push(pt);
    }
  }
  if (cleanPts.length < 2) return;

  const halfW = widthM * 0.5;
  const parapetH =
    details?.parapetHeightM ?? Math.min(0.95, Math.max(0.45, girderThicknessM * 0.65));
  const parapetT = details?.includeRailTracks ? 0.34 : 0.32;
  const innerHalfW = Math.max(0.5, halfW - parapetT);
  const soffitHalfW = halfW * 0.74;

  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < cleanPts.length; i++) {
    total += Math.hypot(
      cleanPts[i][0] - cleanPts[i - 1][0],
      cleanPts[i][1] - cleanPts[i - 1][1]
    );
    cum.push(total);
  }
  if (total < 0.2) return;

  const leftVec = computeMiterLeftVectors(cleanPts);
  const zTops = cum.map((c) => zAtDistFrac(c / total));
  const zBots = zTops.map((z) => Math.max(0.05, z - girderThicknessM));

  const pushQuadTo = (
    dstPos: number[],
    dstNorm: number[],
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    nx: number,
    ny: number,
    nz: number
  ) => {
    dstPos.push(
      a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2],
      a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]
    );
    for (let k = 0; k < 6; k++) dstNorm.push(nx, ny, nz);
  };

  const pushColoredQuadTo = (
    dstPos: number[],
    dstNorm: number[],
    dstCol: number[],
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
    col: [number, number, number]
  ) => {
    dstPos.push(
      a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2],
      a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]
    );
    for (let k = 0; k < 6; k++) {
      dstNorm.push(nx, ny, nz);
      dstCol.push(col[0], col[1], col[2]);
    }
  };

  // Emit a continuous rectangular 3D beam/bar following the polyline & zAtDistFrac profile
  const appendContinuousBar = (
    dstPos: number[],
    dstNorm: number[],
    dstCol: number[] | null,
    centerOffsetS: number,
    barHalfW: number,
    zOffBot: number,
    zOffTop: number,
    sideCol: [number, number, number],
    topCol?: [number, number, number]
  ) => {
    const tCol = topCol ?? sideCol;
    const sL = centerOffsetS + barHalfW;
    const sR = centerOffsetS - barHalfW;
    for (let i = 0; i < cleanPts.length - 1; i++) {
      const p0 = cleanPts[i];
      const p1 = cleanPts[i + 1];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const segLen = Math.hypot(dx, dy);
      if (segLen < 0.05) continue;
      const nLx = -dy / segLen;
      const nLy = dx / segLen;

      const l0 = leftVec[i];
      const l1 = leftVec[i + 1];
      const zb0 = zTops[i] + zOffBot;
      const zt0 = zTops[i] + zOffTop;
      const zb1 = zTops[i + 1] + zOffBot;
      const zt1 = zTops[i + 1] + zOffTop;

      const aLx = p0[0] + l0[0] * sL, aLy = p0[1] + l0[1] * sL;
      const aRx = p0[0] + l0[0] * sR, aRy = p0[1] + l0[1] * sR;
      const bLx = p1[0] + l1[0] * sL, bLy = p1[1] + l1[1] * sL;
      const bRx = p1[0] + l1[0] * sR, bRy = p1[1] + l1[1] * sR;

      if (dstCol) {
        // Top
        pushColoredQuadTo(dstPos, dstNorm, dstCol, [aRx, aRy, zt0], [bRx, bRy, zt1], [bLx, bLy, zt1], [aLx, aLy, zt0], 0, 0, 1, tCol);
        // Bottom
        pushColoredQuadTo(dstPos, dstNorm, dstCol, [aLx, aLy, zb0], [bLx, bLy, zb1], [bRx, bRy, zb1], [aRx, aRy, zb0], 0, 0, -1, sideCol);
        // Left side
        pushColoredQuadTo(dstPos, dstNorm, dstCol, [aLx, aLy, zb0], [aLx, aLy, zt0], [bLx, bLy, zt1], [bLx, bLy, zb1], nLx, nLy, 0, sideCol);
        // Right side
        pushColoredQuadTo(dstPos, dstNorm, dstCol, [aRx, aRy, zb0], [bRx, bRy, zb1], [bRx, bRy, zt1], [aRx, aRy, zt0], -nLx, -nLy, 0, sideCol);
      } else {
        pushQuadTo(dstPos, dstNorm, [aRx, aRy, zt0], [bRx, bRy, zt1], [bLx, bLy, zt1], [aLx, aLy, zt0], 0, 0, 1);
        pushQuadTo(dstPos, dstNorm, [aLx, aLy, zb0], [bLx, bLy, zb1], [bRx, bRy, zb1], [aRx, aRy, zb0], 0, 0, -1);
        pushQuadTo(dstPos, dstNorm, [aLx, aLy, zb0], [aLx, aLy, zt0], [bLx, bLy, zt1], [bLx, bLy, zb1], nLx, nLy, 0);
        pushQuadTo(dstPos, dstNorm, [aRx, aRy, zb0], [bRx, bRy, zb1], [bRx, bRy, zt1], [aRx, aRy, zt0], -nLx, -nLy, 0);
      }
    }
  };

  // 1. Concrete box-girder deck + tapered soffit cheeks + solid 3D concrete side safety parapets
  for (let i = 0; i < cleanPts.length - 1; i++) {
    const p0 = cleanPts[i];
    const p1 = cleanPts[i + 1];
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.05) continue;
    const nLx = -dy / len;
    const nLy = dx / len;
    const l0 = leftVec[i];
    const l1 = leftVec[i + 1];

    const zTop0 = zTops[i];
    const zTop1 = zTops[i + 1];
    const zBot0 = zBots[i];
    const zBot1 = zBots[i + 1];
    const zDeckEdge0 = Math.max(zBot0, zTop0 - 0.34);
    const zDeckEdge1 = Math.max(zBot1, zTop1 - 0.34);
    const zPar0 = zTop0 + parapetH;
    const zPar1 = zTop1 + parapetH;

    const pt0 = (s: number): Vec2 => [p0[0] + l0[0] * s, p0[1] + l0[1] * s];
    const pt1 = (s: number): Vec2 => [p1[0] + l1[0] * s, p1[1] + l1[1] * s];

    const aLO = pt0(halfW), aLI = pt0(innerHalfW), aLS = pt0(soffitHalfW);
    const aRO = pt0(-halfW), aRI = pt0(-innerHalfW), aRS = pt0(-soffitHalfW);
    const bLO = pt1(halfW), bLI = pt1(innerHalfW), bLS = pt1(soffitHalfW);
    const bRO = pt1(-halfW), bRI = pt1(-innerHalfW), bRS = pt1(-soffitHalfW);

    // Top deck roadway / trackbed
    pushQuadTo(positions, normals, [aRI[0], aRI[1], zTop0], [bRI[0], bRI[1], zTop1], [bLI[0], bLI[1], zTop1], [aLI[0], aLI[1], zTop0], 0, 0, 1);
    // Tapered box-girder underside soffit
    pushQuadTo(positions, normals, [aLS[0], aLS[1], zBot0], [bLS[0], bLS[1], zBot1], [bRS[0], bRS[1], zBot1], [aRS[0], aRS[1], zBot0], 0, 0, -1);
    // Left angled box-girder haunch cheek
    pushQuadTo(positions, normals, [aLS[0], aLS[1], zBot0], [aLO[0], aLO[1], zDeckEdge0], [bLO[0], bLO[1], zDeckEdge1], [bLS[0], bLS[1], zBot1], nLx * 0.78, nLy * 0.78, -0.62);
    // Right angled box-girder haunch cheek
    pushQuadTo(positions, normals, [aRS[0], aRS[1], zBot0], [bRS[0], bRS[1], zBot1], [bRO[0], bRO[1], zDeckEdge1], [aRO[0], aRO[1], zDeckEdge0], -nLx * 0.78, -nLy * 0.78, -0.62);

    // Left solid concrete safety parapet wall (outer face + inner face + top when no coping)
    pushQuadTo(positions, normals, [aLO[0], aLO[1], zDeckEdge0], [aLO[0], aLO[1], zPar0], [bLO[0], bLO[1], zPar1], [bLO[0], bLO[1], zDeckEdge1], nLx, nLy, 0);
    pushQuadTo(positions, normals, [aLI[0], aLI[1], zTop0], [bLI[0], bLI[1], zTop1], [bLI[0], bLI[1], zPar1], [aLI[0], aLI[1], zPar0], -nLx, -nLy, 0);

    // Right solid concrete safety parapet wall (outer face + inner face)
    pushQuadTo(positions, normals, [aRO[0], aRO[1], zDeckEdge0], [bRO[0], bRO[1], zDeckEdge1], [bRO[0], bRO[1], zPar1], [aRO[0], aRO[1], zPar0], -nLx, -nLy, 0);
    pushQuadTo(positions, normals, [aRI[0], aRI[1], zTop0], [aRI[0], aRI[1], zPar0], [bRI[0], bRI[1], zPar1], [bRI[0], bRI[1], zTop1], nLx, nLy, 0);

    if (!details) {
      pushQuadTo(positions, normals, [aLI[0], aLI[1], zPar0], [bLI[0], bLI[1], zPar1], [bLO[0], bLO[1], zPar1], [aLO[0], aLO[1], zPar0], 0, 0, 1);
      pushQuadTo(positions, normals, [aRO[0], aRO[1], zPar0], [bRO[0], bRO[1], zPar1], [bRI[0], bRI[1], zPar1], [aRI[0], aRI[1], zPar0], 0, 0, 1);
    }
  }

  if (!details) return;

  const parCenterS = halfW - parapetT * 0.5;
  const copingH = 0.14;
  const copingHalfW = parapetT * 0.5 + 0.06;
  const railZTopBot = parapetH + copingH + 0.36;
  const railZTopTop = parapetH + copingH + 0.46;
  const railZMidBot = parapetH + copingH + 0.16;
  const railZMidTop = parapetH + copingH + 0.23;

  const brushedSteel: [number, number, number] = [0.79, 0.83, 0.87];
  const brushedSteelHi: [number, number, number] = [0.88, 0.91, 0.95];
  const stanchionCol: [number, number, number] = [0.64, 0.68, 0.73];
  const railDarkSteel: [number, number, number] = [0.22, 0.25, 0.29];
  const railHeadSteel: [number, number, number] = [0.54, 0.58, 0.63];

  // 2. Continuous architectural concrete coping trim + brushed-steel top & mid safety handrails on BOTH sides
  for (const sideSgn of [1, -1]) {
    const sEdge = sideSgn * parCenterS;
    // Continuous concrete coping cap crowning the safety parapet wall
    appendContinuousBar(
      details.copingPos,
      details.copingNorm,
      null,
      sEdge,
      copingHalfW,
      parapetH,
      parapetH + copingH,
      brushedSteel
    );
    // Continuous metallic brushed-steel top safety handrail
    appendContinuousBar(
      details.metalPos,
      details.metalNorm,
      details.metalCol,
      sEdge,
      0.055,
      railZTopBot,
      railZTopTop,
      brushedSteel,
      brushedSteelHi
    );
    // Continuous sleek mid safety horizontal rail bar
    appendContinuousBar(
      details.metalPos,
      details.metalNorm,
      details.metalCol,
      sEdge,
      0.036,
      railZMidBot,
      railZMidTop,
      stanchionCol,
      brushedSteel
    );
  }

  // 3. Evenly spaced brushed-steel railing stanchion posts (every 6m in active 1.6km Bangkok zone, 32m far out)
  const postHalf = 0.048;
  const pushStanchion = (
    px: number,
    py: number,
    fx: number,
    fy: number,
    lx: number,
    ly: number,
    z0: number,
    z1: number
  ) => {
    const p00: Vec2 = [px - postHalf * fx - postHalf * lx, py - postHalf * fy - postHalf * ly];
    const p10: Vec2 = [px + postHalf * fx - postHalf * lx, py + postHalf * fy - postHalf * ly];
    const p11: Vec2 = [px + postHalf * fx + postHalf * lx, py + postHalf * fy + postHalf * ly];
    const p01: Vec2 = [px - postHalf * fx + postHalf * lx, py - postHalf * fy + postHalf * ly];
    pushColoredQuadTo(details.metalPos, details.metalNorm, details.metalCol, [p00[0], p00[1], z0], [p10[0], p10[1], z0], [p10[0], p10[1], z1], [p00[0], p00[1], z1], -lx, -ly, 0, stanchionCol);
    pushColoredQuadTo(details.metalPos, details.metalNorm, details.metalCol, [p10[0], p10[1], z0], [p11[0], p11[1], z0], [p11[0], p11[1], z1], [p10[0], p10[1], z1], fx, fy, 0, stanchionCol);
    pushColoredQuadTo(details.metalPos, details.metalNorm, details.metalCol, [p11[0], p11[1], z0], [p01[0], p01[1], z0], [p01[0], p01[1], z1], [p11[0], p11[1], z1], lx, ly, 0, stanchionCol);
    pushColoredQuadTo(details.metalPos, details.metalNorm, details.metalCol, [p01[0], p01[1], z0], [p00[0], p00[1], z0], [p00[0], p00[1], z1], [p01[0], p01[1], z1], -fx, -fy, 0, stanchionCol);
  };

  let nextPostAt = 0.5;
  let lastPostAt = -10;
  for (let i = 0; i < cleanPts.length - 1; i++) {
    const p0 = cleanPts[i];
    const p1 = cleanPts[i + 1];
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const segLen = Math.hypot(dx, dy);
    if (segLen < 0.05) continue;
    const fx = dx / segLen;
    const fy = dy / segLen;
    const lx = -fy;
    const ly = fx;
    const segStartDist = cum[i];
    const segEndDist = cum[i + 1];

    while (nextPostAt <= segEndDist) {
      const t = Math.max(0, Math.min(1, (nextPostAt - segStartDist) / segLen));
      const cx = p0[0] + dx * t;
      const cy = p0[1] + dy * t;
      const distFromAnchor = Math.hypot(cx, cy);
      if (distFromAnchor <= 2000) {
        const zDeck = zTops[i] + (zTops[i + 1] - zTops[i]) * t;
        const zb = zDeck + parapetH + copingH - 0.02;
        const zt = zDeck + railZTopBot + 0.04;
        pushStanchion(cx + lx * parCenterS, cy + ly * parCenterS, fx, fy, lx, ly, zb, zt);
        pushStanchion(cx - lx * parCenterS, cy - ly * parCenterS, fx, fy, lx, ly, zb, zt);
        lastPostAt = nextPostAt;
        nextPostAt += 6.0;
      } else {
        nextPostAt += 48.0;
      }
    }
  }
  // Ensure terminal stanchion posts at the far end of every flyover, ramp & short canal bridge
  if (total > 2.0 && total - lastPostAt > 1.5) {
    const pPrev = cleanPts[cleanPts.length - 2];
    const pEnd = cleanPts[cleanPts.length - 1];
    const dx = pEnd[0] - pPrev[0];
    const dy = pEnd[1] - pPrev[1];
    const segLen = Math.hypot(dx, dy);
    if (segLen > 0.2 && Math.hypot(pEnd[0], pEnd[1]) <= 2000) {
      const fx = dx / segLen;
      const fy = dy / segLen;
      const lx = -fy;
      const ly = fx;
      const back = Math.min(0.5, segLen * 0.45);
      const cx = pEnd[0] - fx * back;
      const cy = pEnd[1] - fy * back;
      const t = 1 - back / segLen;
      const zDeck =
        zTops[zTops.length - 2] + (zTops[zTops.length - 1] - zTops[zTops.length - 2]) * t;
      const zb = zDeck + parapetH + copingH - 0.02;
      const zt = zDeck + railZTopBot + 0.04;
      pushStanchion(cx + lx * parCenterS, cy + ly * parCenterS, fx, fy, lx, ly, zb, zt);
      pushStanchion(cx - lx * parCenterS, cy - ly * parCenterS, fx, fy, lx, ly, zb, zt);
    }
  }

  // 4. Crisp twin dark-steel running rails along MRT viaduct deck beds (1.435m standard gauge: ±0.72m)
  if (details.includeRailTracks) {
    for (const railGaugeS of [0.72, -0.72]) {
      appendContinuousBar(
        details.metalPos,
        details.metalNorm,
        details.metalCol,
        railGaugeS,
        0.075,
        0.0,
        0.18,
        railDarkSteel,
        railHeadSteel
      );
    }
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
 * - Road flyovers (0.95m safety parapets + coping + brushed-steel handrails & 6m stanchions)
 * - MRT Blue Line (14.5m lower deck + smooth Bang Sue tunnel portal ramp + 1.25m acoustic parapets + twin steel rails)
 * - MRT Purple Line (21.5m upper deck crossing over MRT Tao Poon + 1.25m acoustic parapets + twin steel rails)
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

  // +2 companion architectural railing/rail buffers shared across ALL flyovers & MRT viaducts!
  const copingPos: number[] = [];
  const copingNorm: number[] = [];
  const metalPos: number[] = [];
  const metalNorm: number[] = [];
  const metalCol: number[] = [];

  const pierSpots: Array<{ x: number; y: number; h: number; r: number }> = [];

  for (const f of elevatedFc?.features ?? []) {
    if (!f.geometry || f.geometry.type !== "LineString") continue;
    const coords = f.geometry.coordinates;
    if (coords.length < 2) continue;

    const rawPts: Vec2[] = coords.map((c) => lngLatToLocalMeters([c[0], c[1]], anchorLngLat));
    let rawLen = 0;
    for (let i = 1; i < rawPts.length; i++) {
      rawLen += Math.hypot(rawPts[i][0] - rawPts[i - 1][0], rawPts[i][1] - rawPts[i - 1][1]);
    }
    if (rawLen < 3) continue;

    // Clip 12-18km regional rail viaducts to 1,250m local 3D hero radius (beyond 1.25km, LOD 0/1 metro-transit renders citywide!)
    // Prevents extruding 60+ km of offscreen 6m steel railing stanchions (>175k wasted triangles!)
    let pts: Vec2[] = rawPts;
    if (rawLen > 1200) {
      const MAX_R = 1250;
      const clipped: Vec2[] = [];
      for (let i = 0; i < rawPts.length; i++) {
        const prevIn = i > 0 && Math.hypot(rawPts[i - 1][0], rawPts[i - 1][1]) <= MAX_R;
        const curIn = Math.hypot(rawPts[i][0], rawPts[i][1]) <= MAX_R;
        const nextIn = i + 1 < rawPts.length && Math.hypot(rawPts[i + 1][0], rawPts[i + 1][1]) <= MAX_R;
        if (curIn || prevIn || nextIn) {
          clipped.push(rawPts[i]);
        }
      }
      if (clipped.length < 2) continue;
      pts = clipped;
    }

    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      totalLen += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    if (totalLen < 3) continue;

    const p = (f.properties ?? {}) as Record<string, unknown>;
    const kind = String(p.kind ?? "road_flyover");
    const rawWidthM = Math.max(6.0, Number(p.width_m ?? 9.0));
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
      // Single-track box girder width (4.6m) nests cleanly beside twin track centerlines (4.0-6.2m apart)
      const trackDeckW = Math.min(4.8, Math.max(4.4, rawWidthM * 0.45));
      const isPortalRamp = isBlue && totalLen < 120;

      if (isPortalRamp) {
        // Real MRT Blue Line Bang Sue Tunnel Portal Ramp (slopes smoothly from z=0.6m east portal -> 14.5m viaduct!)
        zProfile = (frac: number) => 0.6 + frac * 13.9;
      } else if (isBlue) {
        zProfile = () => 14.5; // MRT Blue Line lower elevated deck
      } else {
        zProfile = () => 21.5; // MRT Purple Line upper elevated deck crossing over Tao Poon
      }

      appendRibbonBox(
        pts,
        trackDeckW,
        girderThick,
        zProfile,
        isPurple ? purpleDeckPos : blueDeckPos,
        isPurple ? purpleDeckNorm : blueDeckNorm,
        {
          copingPos,
          copingNorm,
          metalPos,
          metalNorm,
          metalCol,
          parapetHeightM: 1.25,
          includeRailTracks: true,
          subdivideMaxSegM: isPortalRamp ? 10.0 : undefined,
        }
      );
    } else {
      flyoverCount++;
      const isCulvert = totalLen < 55;
      if (isCulvert) {
        // Real ground-level canal culvert bridge (Khlong Prapa / drainage crossing) — sits cleanly at z=1.15m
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
      appendRibbonBox(pts, rawWidthM, girderThick, zProfile, roadDeckPos, roadDeckNorm, {
        copingPos,
        copingNorm,
        metalPos,
        metalNorm,
        metalCol,
        parapetHeightM: 0.95,
        includeRailTracks: false,
        subdivideMaxSegM: isCulvert ? undefined : 12.0,
      });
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
    roughness = 0.85,
    metalness = 0.08
  ) => {
    if (pos.length === 0) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(norm), 3));
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(g, m);
    drawCalls++;
    triangles += pos.length / 9;
  };

  // Draw Call 1: Road Flyovers (raw concrete box girder + 0.95m safety parapets)
  addBufferMesh(roadDeckPos, roadDeckNorm, 0x8f8c84, 0.9);
  // Draw Call 2: MRT Blue Line Elevated Viaduct (+ 1.25m acoustic parapets)
  addBufferMesh(blueDeckPos, blueDeckNorm, 0x3f618a, 0.72);
  // Draw Call 3: MRT Purple Line Upper-Deck Viaduct (+ 1.25m acoustic parapets)
  addBufferMesh(purpleDeckPos, purpleDeckNorm, 0x6b4c8a, 0.72);
  // Draw Call 4 (+1): Continuous Light Concrete Parapet Coping Trim (all flyovers & MRT viaducts)
  addBufferMesh(copingPos, copingNorm, 0xd4d0c7, 0.78, 0.06);
  // Draw Call 5 (+2): Continuous Brushed-Steel Handrails + 6m Stanchion Posts + Twin Dark-Steel MRT Running Rails
  if (metalPos.length > 0) {
    const mg = new THREE.BufferGeometry();
    mg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(metalPos), 3));
    mg.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(metalNorm), 3));
    mg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(metalCol), 3));
    const mm = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.28,
      metalness: 0.70,
      side: THREE.DoubleSide,
    });
    const mMesh = new THREE.Mesh(mg, mm);
    mMesh.frustumCulled = false;
    group.add(mMesh);
    disposables.push(mg, mm);
    drawCalls++;
    triangles += metalPos.length / 9;
  }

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
    disposables.push(cylGeo, cylMat, inst);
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
    disposables.push(stopGeo, stopMat, stopInst);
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

/**
 * Unified 3-Tier Level of Detail (LOD 0 / LOD 1 / LOD 2) System for Metropolitan Bangkok.
 *
 * Guarantees strict cross-asset consistency: when the map is at LOD k (0, 1, or 2),
 * ALL FIVE asset classes operate at LOD k simultaneously with zoom hysteresis
 * so assets never flicker or mix incongruous detail tiers across the city:
 *
 *   LOD 0 (MACRO METRO, zoom < 13.6):
 *     - Buildings: City-wide Greater Bangkok + outskirts 3D vector skyline (openmaptiles)
 *     - Terrain:   30m AWS Terrarium DEM hillshade & Chao Phraya basin relief
 *     - Transit:   All 446 BMA BTS/MRT corridors + OpenFreeMap expressways
 *     - Zoning:    All 607 BMA B.E. 2556 enacted zoning polygons (50 districts, 1,568 km²)
 *     - Life:      Paused (0 GPU cost for 60 FPS metropolitan flying)
 *
 *   LOD 1 (DISTRICT MID, 13.6 <= zoom < 15.8):
 *     - Buildings: Streamed authoritative BMA BUILDING_2569 measured heights + vector surround
 *     - Terrain:   BMA geodetic ground datum (+1.44m MSL) + optional BMA 1:1000 city survey tiles
 *     - Transit:   Color-coded elevated viaducts vs city-wide MRT Blue underground corridors + hubs
 *     - Zoning:    Subzone boundaries + automatic point-in-polygon zone detection anywhere in BKK
 *     - Life:      Elevated MRT trains & soaring birds active
 *
 *   LOD 2 (ARCHITECTURAL HERO, zoom >= 15.8):
 *     - Buildings: Custom Three.js Architectural Ubershader 0–220m Focus Ring around active site
 *     - Terrain:   Local Anchored UTM 47N (<1mm) ground plane + B1–B3 subsurface X-Ray cutaway
 *     - Transit:   3D viaduct decks, concrete piers, portal ramps, Ø6.3m bored tunnels & bus shelters
 *     - Zoning:    Exact local 3D half-space legal envelope, 2:1 cutting plane & 4 creative concepts
 *     - Life:      Full sculpted LHT cars/taxis, hovering EVE pedestrians on disjoint walkways, trains & birds
 */

export type LodTier = 0 | 1 | 2;
export type LodMode = "auto" | 0 | 1 | 2;

export interface UnifiedLodProfile {
  tier: LodTier;
  code: "LOD 0" | "LOD 1" | "LOD 2";
  label: string;
  // Consistent 5-asset directives:
  buildingsMode: "metro_vector_skyline" | "bma_measured_extrusions" | "ubershader_hero_ring";
  terrainMode: "dem_basin_relief" | "district_datum_curbs" | "utm47n_subsurface_ground";
  transitMode: "metro_corridors" | "district_elevated_and_ug_guides" | "full_3d_viaducts_and_tubes";
  zoningMode: "metro_50_districts" | "subzone_boundaries" | "local_3d_legal_envelope";
  lifeMode: "paused" | "transit_and_birds" | "full_street_and_pedestrians";
  // Concrete visual parameters derived deterministically from tier
  metroZoningFillOpacity: number;
  threeFocusRingEnabled: boolean;
  threeInfraDetailEnabled: boolean;
  livingTrafficEnabled: boolean;
  livingAerialEnabled: boolean;
  demHillshadeOpacity: number;
}

export const LOD_PROFILES: Record<LodTier, UnifiedLodProfile> = {
  0: {
    tier: 0,
    code: "LOD 0",
    label: "MACRO METRO (ALL BANGKOK)",
    buildingsMode: "metro_vector_skyline",
    terrainMode: "dem_basin_relief",
    transitMode: "metro_corridors",
    zoningMode: "metro_50_districts",
    lifeMode: "paused",
    metroZoningFillOpacity: 0.22,
    threeFocusRingEnabled: false,
    threeInfraDetailEnabled: false,
    livingTrafficEnabled: false,
    livingAerialEnabled: false,
    demHillshadeOpacity: 0.42,
  },
  1: {
    tier: 1,
    code: "LOD 1",
    label: "DISTRICT MID (BMA 2569)",
    buildingsMode: "bma_measured_extrusions",
    terrainMode: "district_datum_curbs",
    transitMode: "district_elevated_and_ug_guides",
    zoningMode: "subzone_boundaries",
    lifeMode: "transit_and_birds",
    metroZoningFillOpacity: 0.11,
    threeFocusRingEnabled: false,
    threeInfraDetailEnabled: true,
    livingTrafficEnabled: false,
    livingAerialEnabled: true,
    demHillshadeOpacity: 0.24,
  },
  2: {
    tier: 2,
    code: "LOD 2",
    label: "HERO ARCHITECTURAL (0-220M)",
    buildingsMode: "ubershader_hero_ring",
    terrainMode: "utm47n_subsurface_ground",
    transitMode: "full_3d_viaducts_and_tubes",
    zoningMode: "local_3d_legal_envelope",
    lifeMode: "full_street_and_pedestrians",
    metroZoningFillOpacity: 0.05,
    threeFocusRingEnabled: true,
    threeInfraDetailEnabled: true,
    livingTrafficEnabled: true,
    livingAerialEnabled: true,
    demHillshadeOpacity: 0.12,
  },
};

/**
 * Resolves the active unified LOD tier with 0.35-zoom hysteresis bands so zooming near a
 * threshold never causes rapid LOD oscillation or visual pop-in across the 5 asset classes.
 */
export function resolveLodTierWithHysteresis(
  zoom: number,
  prevTier: LodTier,
  mode: LodMode = "auto"
): LodTier {
  if (mode !== "auto") return mode;

  if (prevTier === 0) {
    if (zoom >= 15.95) return 2;
    if (zoom >= 13.8) return 1;
    return 0;
  }
  if (prevTier === 1) {
    if (zoom < 13.45) return 0;
    if (zoom >= 15.95) return 2;
    return 1;
  }
  // prevTier === 2
  if (zoom < 13.45) return 0;
  if (zoom < 15.6) return 1;
  return 2;
}

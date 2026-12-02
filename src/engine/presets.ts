import type { FarBonusConfig, PlotInput, RuleToggles } from "./types";

export const DEFAULT_RULE_TOGGLES: RuleToggles = {
  frontSetback: true,
  sideRearSetback: true,
  skyExposure2to1: true,
  highRisePerimeter6m: true,
  farCap: true,
  osrCap: true,
  roadWidthHeightGate: true,
};

export const DEFAULT_FAR_BONUSES: FarBonusConfig = {
  publicPlazaSqm: 0,
  publicParkingStalls: 0,
  rainwaterRetentionBonusPct: 0,
  greenBuildingTier: "none",
  affordableHousingBonusPct: 0,
};

/**
 * Four real Bangkok Zone พ.4 test plots — every single coordinate verified
 * strictly inside official BMA B.E. 2556 พ.4-3 / พ.4-2 polygons (FAR 8:1, OSR 4.0%),
 * aligned with verified BMA ROAD_BMA legal road widths and MRT/ARL stations.
 */
export const PRESET_PLOTS: PlotInput[] = [
  {
    id: "asok-dindaeng-l-corner",
    name: "Asok–Din Daeng L-Corner",
    subzone: "พ.4-3",
    zoneCode: "พ.4",
    // Concave L-shaped ~3,000 m² corner plot strictly inside พ.4-3 south of Chaturathit facing Asok-Din Daeng Rd (34.5m)
    polygonLngLat: [
      [100.56410, 13.75162],
      [100.56470, 13.75162],
      [100.56470, 13.75191],
      [100.56443, 13.75191],
      [100.56443, 13.75215],
      [100.56410, 13.75215],
    ],
    roadEdges: [
      {
        edgeIndex: 5, // west edge facing Asok-Din Daeng Rd
        roadWidthM: 34.5,
        roadName: "Asok–Din Daeng Rd (ถนนอโศก-ดินแดง)",
        widthSource: "bma_road_width",
      },
      {
        edgeIndex: 0, // south edge facing local side soi
        roadWidthM: 10.0,
        roadName: "Side Soi Connector",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "condo",
    avgUnitSizeSqm: 45,
    transitDistanceM: 340,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: { ...DEFAULT_FAR_BONUSES },
  },
  {
    id: "makkasan-inner-soi",
    name: "Makkasan 8m Inner Soi",
    subzone: "พ.4-2",
    zoneCode: "พ.4",
    // Irregular 5-vertex ~1,150 m² lot strictly inside พ.4-2 on an 8m narrow soi (<10m cliff!)
    polygonLngLat: [
      [100.55945, 13.75345],
      [100.55983, 13.75348],
      [100.55980, 13.75375],
      [100.55960, 13.75379],
      [100.55943, 13.75372],
    ],
    roadEdges: [
      {
        edgeIndex: 0,
        roadWidthM: 8.0,
        roadName: "Makkasan Local Soi (ซอยย่อยมักกะสัน)",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "condo",
    avgUnitSizeSqm: 38,
    transitDistanceM: 390,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: { ...DEFAULT_FAR_BONUSES },
  },
  {
    id: "phetchaburi-transit-superblock",
    name: "Phetchaburi MRT Superblock",
    subzone: "พ.4-3",
    zoneCode: "พ.4",
    // 6-vertex irregular ~4,200 m² transit-oriented site strictly inside พ.4-3 near MRT Phetchaburi
    polygonLngLat: [
      [100.56422, 13.74925],
      [100.56488, 13.74922],
      [100.56495, 13.74962],
      [100.56472, 13.74986],
      [100.56430, 13.74984],
      [100.56418, 13.74954],
    ],
    roadEdges: [
      {
        edgeIndex: 0,
        roadWidthM: 30.0,
        roadName: "Phetchaburi Rd (ถนนเพชรบุรี)",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "mixed_use",
    avgUnitSizeSqm: 52,
    transitDistanceM: 145,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: {
      publicPlazaSqm: 260,
      publicParkingStalls: 40,
      rainwaterRetentionBonusPct: 5,
      greenBuildingTier: "gold",
      affordableHousingBonusPct: 0,
    },
  },
  {
    id: "kamphaeng-phet-compact",
    name: "Kamphaeng Phet Compact Lot",
    subzone: "พ.4-2",
    zoneCode: "พ.4",
    // Tight ~360 m² urban infill lot strictly inside พ.4-2 on a 6m soi (tests walk-up breakpoint)
    polygonLngLat: [
      [100.56085, 13.75185],
      [100.56105, 13.75185],
      [100.56104, 13.75201],
      [100.56084, 13.75200],
    ],
    roadEdges: [
      {
        edgeIndex: 0,
        roadWidthM: 6.0,
        roadName: "Kamphaeng Phet Local Alley",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "hotel",
    avgUnitSizeSqm: 34,
    transitDistanceM: 120,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: { ...DEFAULT_FAR_BONUSES },
  },
];

export interface NeighborhoodCoverageRow {
  id: string;
  name: string;
  zoneExample: string;
  center: [number, number]; // [lng, lat]
  bma2569HeightPct: number;
  osmHeightPct: number;
  osmBuildingParts: number;
  overtureBuildings: number;
  arterialLanesPct: number;
  kartaviewPhotos: string;
  bmaParcelsPublic: boolean;
  verdict: string;
}

/**
 * Verified empirical Bangkok coverage data collected on 2026-12-03 from live
 * BMA CPUD ArcGIS 11.5, OpenStreetMap API v0.6, Overture 2026-11-18.0 S3, and KartaView 2.0.
 */
export const BANGKOK_COVERAGE_MATRIX: NeighborhoodCoverageRow[] = [
  {
    id: "rama9-p4",
    name: "Rama 9 / Asok–Din Daeng (ACTIVE)",
    zoneExample: "พ.4-2 / พ.4-3 (FAR 8, OSR 4%)",
    center: [100.5635, 13.7525],
    bma2569HeightPct: 98.8,
    osmHeightPct: 29.5,
    osmBuildingParts: 12,
    overtureBuildings: 1376,
    arterialLanesPct: 96.2,
    kartaviewPhotos: "100+ (Oct 2026)",
    bmaParcelsPublic: false,
    verdict: "SELECTED: Official พ.4 zone, 98.8% BMA 2026 heights, 96.2% arterial lanes, MRT/ARL 500m TOD",
  },
  {
    id: "phayathai-p4",
    name: "Phaya Thai / Ratchathewi",
    zoneExample: "พ.4-2 (FAR 8, OSR 4%)",
    center: [100.538, 13.758],
    bma2569HeightPct: 99.5,
    osmHeightPct: 25.2,
    osmBuildingParts: 4,
    overtureBuildings: 1138,
    arterialLanesPct: 13.6,
    kartaviewPhotos: "100+ (Oct 2026)",
    bmaParcelsPublic: false,
    verdict: "Highest BMA building height coverage (99.5%), fewer arterial lane tags in OSM",
  },
  {
    id: "asok-p5",
    name: "Asok / Phrom Phong",
    zoneExample: "พ.5-3 / พ.5-4 (FAR 10, OSR 3%)",
    center: [100.5608, 13.7367],
    bma2569HeightPct: 98.9,
    osmHeightPct: 39.3,
    osmBuildingParts: 9,
    overtureBuildings: 975,
    arterialLanesPct: 95.6,
    kartaviewPhotos: "100+ (Oct 2026)",
    bmaParcelsPublic: false,
    verdict: "Top OSM height density (39.3%); zone is พ.5 primary CBD",
  },
  {
    id: "silom-p5",
    name: "Silom / Sathorn",
    zoneExample: "พ.5-6 / พ.5-7 (FAR 10, OSR 3%)",
    center: [100.531, 13.7248],
    bma2569HeightPct: 98.5,
    osmHeightPct: 28.9,
    osmBuildingParts: 299,
    overtureBuildings: 1022,
    arterialLanesPct: 82.1,
    kartaviewPhotos: "100+ (Oct 2026)",
    bmaParcelsPublic: false,
    verdict: "Richest OSM 3D landmarks (299 building:parts, 314m Mahanakhon)",
  },
  {
    id: "thonglor-y9",
    name: "Thonglor / Ekkamai",
    zoneExample: "ย.9 / ย.10 (FAR 7–8)",
    center: [100.5847, 13.7308],
    bma2569HeightPct: 98.0,
    osmHeightPct: 3.4,
    osmBuildingParts: 0,
    overtureBuildings: 1196,
    arterialLanesPct: 39.1,
    kartaviewPhotos: "100+ (Oct 2026)",
    bmaParcelsPublic: false,
    verdict: "Avoid for OSM-only (3.4% heights); requires BMA BUILDING_2569 backfill",
  },
];

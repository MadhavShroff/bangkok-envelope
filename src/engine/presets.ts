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
 * Four 100% REAL official BMA surveyed Chanote parcels (`BMA_PARCEL_01`, edited 2026-01-20)
 * strictly inside enacted B.E. 2556 Zone พ.3-6 (Bang Sue / MRT Tao Poon Interchange,
 * FAR 7:1, OSR 4.5%; Draft 4 upzone พ.8-2 FAR 10:1).
 * Verified 0% road overlap against BMA 1:1000 road curbs (`CPUD_Basemap_2568/MapServer/9`).
 */
export const PRESET_PLOTS: PlotInput[] = [
  {
    id: "taopoon-pracharat-38608",
    name: "Pracharat Sai 2 Parcel #38608",
    subzone: "พ.3-6",
    zoneCode: "พ.3",
    draft4Preview: false,
    parcelMeta: {
      fid: 262132,
      parcelNo: "38608",
      landNo: "57",
      surveyNo: "2653",
      isOfficialParcel: true,
    },
    polygonLngLat: [
      [100.535733, 13.804637],
      [100.535694, 13.804727],
      [100.535425, 13.804816],
      [100.535404, 13.804285],
      [100.535525, 13.804248],
    ],
    roadEdges: [
      {
        edgeIndex: 1,
        roadWidthM: 25.0,
        roadName: "Pracharat Sai 2 Rd (ถนนประชาราษฎร์สาย 2)",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "condo",
    avgUnitSizeSqm: 44,
    transitDistanceM: 480,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: { ...DEFAULT_FAR_BONUSES },
  },
  {
    id: "taopoon-concave-7637",
    name: "Krungthep–Nonthaburi L #7637",
    subzone: "พ.3-6",
    zoneCode: "พ.3",
    draft4Preview: false,
    parcelMeta: {
      fid: 241014,
      parcelNo: "7637",
      landNo: "339",
      surveyNo: "821",
      isOfficialParcel: true,
    },
    // Real 20-vertex concave L-shaped Chanote parcel 305m N of MRT Tao Poon
    polygonLngLat: [
      [100.530629, 13.809056],
      [100.530635, 13.808997],
      [100.530807, 13.809008],
      [100.530813, 13.808927],
      [100.53064, 13.808927],
      [100.530658, 13.808661],
      [100.530991, 13.808689],
      [100.530995, 13.808724],
      [100.53087, 13.808734],
      [100.530874, 13.808769],
      [100.530878, 13.808805],
      [100.530884, 13.808843],
      [100.530887, 13.808879],
      [100.530891, 13.80891],
      [100.530897, 13.808947],
      [100.530899, 13.808978],
      [100.530904, 13.809019],
      [100.53091, 13.809056],
      [100.530911, 13.809084],
      [100.530649, 13.809062],
    ],
    roadEdges: [
      {
        edgeIndex: 5,
        roadWidthM: 25.0,
        roadName: "Krungthep–Nonthaburi Rd (ถนนกรุงเทพ-นนทบุรี)",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "condo",
    avgUnitSizeSqm: 42,
    transitDistanceM: 305,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: { ...DEFAULT_FAR_BONUSES },
  },
  {
    id: "taopoon-inner-soi-148053",
    name: "Tao Poon 8m Inner Soi #148053",
    subzone: "พ.3-6",
    zoneCode: "พ.3",
    draft4Preview: false,
    parcelMeta: {
      fid: 277500,
      parcelNo: "148053",
      landNo: "353",
      surveyNo: "10799",
      isOfficialParcel: true,
    },
    polygonLngLat: [
      [100.532542, 13.80926],
      [100.532481, 13.809256],
      [100.532451, 13.809251],
      [100.532426, 13.809247],
      [100.532362, 13.809245],
      [100.532244, 13.80923],
      [100.532285, 13.808895],
      [100.532587, 13.808947],
      [100.532567, 13.809098],
      [100.532549, 13.80926],
    ],
    roadEdges: [
      {
        edgeIndex: 6,
        roadWidthM: 8.0,
        roadName: "Tao Poon Local Soi (ซอยย่อยเตาปูน)",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "condo",
    avgUnitSizeSqm: 38,
    transitDistanceM: 380,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: { ...DEFAULT_FAR_BONUSES },
  },
  {
    id: "taopoon-superblock-1601",
    name: "Bang Sue Superblock #1601",
    subzone: "พ.3-6",
    zoneCode: "พ.3",
    draft4Preview: false,
    parcelMeta: {
      fid: 262777,
      parcelNo: "1601",
      landNo: "66",
      surveyNo: "120",
      isOfficialParcel: true,
    },
    polygonLngLat: [
      [100.534343, 13.804042],
      [100.534839, 13.804009],
      [100.534984, 13.803989],
      [100.535111, 13.804019],
      [100.535397, 13.804016],
      [100.535525, 13.804248],
      [100.535404, 13.804285],
      [100.53521, 13.804292],
      [100.534917, 13.804312],
      [100.534683, 13.804327],
      [100.534357, 13.804345],
    ],
    roadEdges: [
      {
        edgeIndex: 5,
        roadWidthM: 25.0,
        roadName: "Pracharat Sai 2 / Thoet Damri Corridor",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "mixed_use",
    avgUnitSizeSqm: 50,
    transitDistanceM: 460,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: {
      publicPlazaSqm: 220,
      publicParkingStalls: 35,
      rainwaterRetentionBonusPct: 5,
      greenBuildingTier: "gold",
      affordableHousingBonusPct: 0,
    },
  },
];

/**
 * Mainland Bangkok Metropolitan CBD & Outskirt Hero Sites (enacted B.E. 2556 zoning):
 * Lets users jump across downtown Silom/Sathorn (พ.5-6 FAR 10:1), Asoke/Sukhumvit (พ.5-3 FAR 10:1),
 * and Outer East Bang Na (ย.7-28 FAR 5:1) with live-streamed BMA BUILDING_2569 3D surroundings!
 */
export const METROPOLITAN_BANGKOK_SITES: PlotInput[] = [
  {
    id: "silom-chong-nonsi-p56",
    name: "Silom / Chong Nonsi CBD (พ.5-6)",
    subzone: "พ.5-6",
    zoneCode: "พ.5",
    draft4Preview: false,
    // Clean foreground plot immediately SW of King Power MahaNakhon (313.9m) & Sathorn Square (173.9m)
    polygonLngLat: [
      [100.52735, 13.72215],
      [100.5279, 13.72212],
      [100.52794, 13.72262],
      [100.52738, 13.72265],
    ],
    roadEdges: [
      {
        edgeIndex: 0,
        roadWidthM: 32.0,
        roadName: "Silom / Naradhiwas Corridor (ถนนสีลม-นราธิวาส)",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "office",
    avgUnitSizeSqm: 55,
    transitDistanceM: 120,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: { ...DEFAULT_FAR_BONUSES },
  },
  {
    id: "asoke-sukhumvit-p53",
    name: "Asoke / Sukhumvit Core (พ.5-3)",
    subzone: "พ.5-3",
    zoneCode: "พ.5",
    draft4Preview: false,
    polygonLngLat: [
      [100.5608, 13.7368],
      [100.5613, 13.73682],
      [100.56128, 13.73732],
      [100.56078, 13.73729],
    ],
    roadEdges: [
      {
        edgeIndex: 0,
        roadWidthM: 30.0,
        roadName: "Asok Montri / Sukhumvit 21 Rd (ถนนอโศกมนตรี)",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "mixed_use",
    avgUnitSizeSqm: 52,
    transitDistanceM: 140,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: { ...DEFAULT_FAR_BONUSES },
  },
  {
    id: "bangna-outer-y728",
    name: "Bang Na Outer Corridor (ย.7-28)",
    subzone: "ย.7-28",
    zoneCode: "ย.7",
    draft4Preview: false,
    polygonLngLat: [
      [100.6042, 13.6678],
      [100.60485, 13.6678],
      [100.60485, 13.66835],
      [100.6042, 13.66835],
    ],
    roadEdges: [
      {
        edgeIndex: 0,
        roadWidthM: 36.0,
        roadName: "Debaratna / Bang Na–Trat Rd (ถนนเทพรัตน)",
        widthSource: "bma_road_width",
      },
    ],
    buildingType: "condo",
    avgUnitSizeSqm: 44,
    transitDistanceM: 490,
    ruleToggles: { ...DEFAULT_RULE_TOGGLES },
    farBonuses: { ...DEFAULT_FAR_BONUSES },
  },
];

export interface NeighborhoodCoverageRow {
  id: string;
  name: string;
  zoneExample: string;
  center: [number, number];
  bma2569HeightPct: number;
  osmHeightPct: number;
  osmBuildingParts: number;
  overtureBuildings: number;
  arterialLanesPct: number;
  kartaviewPhotos: string;
  bmaParcelsPublic: boolean;
  verdict: string;
}

export const BANGKOK_COVERAGE_MATRIX: NeighborhoodCoverageRow[] = [
  {
    id: "taopoon-p36",
    name: "Bang Sue / MRT Tao Poon (ACTIVE)",
    zoneExample: "พ.3-6 (FAR 7, OSR 4.5% -> Draft 4 FAR 10)",
    center: [100.5326, 13.8068],
    bma2569HeightPct: 99.1,
    osmHeightPct: 24.0,
    osmBuildingParts: 3,
    overtureBuildings: 1210,
    arterialLanesPct: 88.0,
    kartaviewPhotos: "391 (Jul 2026)",
    bmaParcelsPublic: true,
    verdict:
      "SELECTED: 1,573 real surveyed BMA_PARCEL_01 Chanote plots, 100% WGS84 datum alignment, MRT Blue+Purple interchange, 136m skyline",
  },
  {
    id: "rama9-p4",
    name: "Rama 9 / Asok–Din Daeng",
    zoneExample: "พ.4-2 / พ.4-3 (FAR 8, OSR 4%)",
    center: [100.5635, 13.7525],
    bma2569HeightPct: 98.8,
    osmHeightPct: 29.5,
    osmBuildingParts: 12,
    overtureBuildings: 1376,
    arterialLanesPct: 96.2,
    kartaviewPhotos: "100+ (Oct 2026)",
    bmaParcelsPublic: false,
    verdict: "Strong BMA heights & lanes, but 0 public BMA_PARCEL_01 cadastral plots",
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
    kartaviewPhotos: "300+ (Oct 2026)",
    bmaParcelsPublic: false,
    verdict: "Top OSM height density (39.3%); 0 public BMA parcels",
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
    kartaviewPhotos: "205 (Oct 2026)",
    bmaParcelsPublic: false,
    verdict: "Richest OSM 3D landmarks (299 building:parts); 0 public BMA parcels",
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
    kartaviewPhotos: "207 (Oct 2026)",
    bmaParcelsPublic: false,
    verdict: "Poor OSM height coverage (3.4%); 0 public BMA parcels",
  },
];

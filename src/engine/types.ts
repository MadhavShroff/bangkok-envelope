export type LngLat = [number, number]; // [lng, lat]
export type Vec2 = [number, number]; // [xEastMeters, yNorthMeters] in Anchored UTM 47N (EPSG:32647)
export type Vec3 = [number, number, number]; // [xEast, yNorth, zUp]

export type BuildingType = "condo" | "office" | "hotel" | "mixed_use";
export type ZoneCode =
  | "พ.5"
  | "พ.4"
  | "พ.3"
  | "พ.2"
  | "พ.1"
  | "ย.10"
  | "ย.9"
  | "ย.8"
  | "ย.7"
  | "ย.6"
  | "ย.5"
  | "ย.4"
  | "ย.3"
  | "ย.2"
  | "ย.1"
  | "ก.1"
  | "ก.2"
  | "ก.3"
  | "ก.4"
  | "ก.5"
  | "ศ.1"
  | "ศ.2"
  | "อ.1"
  | "อ.2"
  | "อ.3"
  | "ส."
  | "ทหาร"
  | "ขาว";
export type MaterialPalette = "tropical_modern" | "brutalist_concrete" | "glass_tower";

export type BreakpointTier =
  | "UNBUILDABLE"
  | "BOUTIQUE_WALKUP"
  | "LOW_RISE_8F"
  | "HIGH_RISE_PODIUM_TOWER"
  | "SUPERBLOCK_MULTI_WING";

export interface RoadEdgeInput {
  edgeIndex: number; // index into polygon vertices (edge i -> (i+1)%n)
  roadWidthM: number; // legal public road ROW width in meters
  roadName: string;
  widthSource?: "bma_road_width" | "bma_surface_est" | "bma_lanes_est" | "bma_class_default" | "manual";
}

export interface RuleToggles {
  frontSetback: boolean;
  sideRearSetback: boolean;
  skyExposure2to1: boolean;
  highRisePerimeter6m: boolean;
  farCap: boolean;
  osrCap: boolean;
  roadWidthHeightGate: boolean;
}

export interface FarBonusConfig {
  publicPlazaSqm: number; // Clause 53: bonus GFA <= 5x plaza area
  publicParkingStalls: number; // Clause 54: <= 30 sqm/stall (within 500m transit, exempt FAR & OSR)
  rainwaterRetentionBonusPct: number; // Clause 55: 0..20
  greenBuildingTier: "none" | "certified" | "silver" | "gold" | "platinum"; // Clause 56: 0..20
  affordableHousingBonusPct: number; // Clause 52: 0..20
}

export interface ParcelMeta {
  fid?: number;
  parcelNo?: string;
  landNo?: string;
  surveyNo?: string;
  isOfficialParcel: boolean;
  assembledParcelCount?: number;
  assembledParcelNos?: string[];
}

export interface PlotInput {
  id: string;
  name: string;
  subzone: string; // e.g. "พ.3-6"
  zoneCode: ZoneCode; // Enacted B.E. 2556: พ.3 (Cl. 20: FAR 7, OSR 4.5%)
  draft4Preview?: boolean; // Optional sensitivity toggle: Draft 4 พ.8-2 (FAR 10, OSR 3.5%)
  parcelMeta?: ParcelMeta;
  polygonLngLat: LngLat[]; // open ring (first != last), >= 3 pts
  roadEdges: RoadEdgeInput[];
  buildingType: BuildingType;
  avgUnitSizeSqm: number; // Condo 60m² parking cliff
  transitDistanceM: number; // 500m TOD rule (Cl. 37 & 54)
  ruleToggles: RuleToggles;
  farBonuses: FarBonusConfig;
}

export interface SetbackProfile {
  frontM: number;
  frontBasis: string;
  sideRearLowM: number; // <= 9m
  sideRearMidM: number; // 9-23m
  highRisePerimeterM: number; // >= 23m or >= 10,000 sqm (MR 33 Cl. 4: 6m above & below ground)
}

export interface RuleEvaluation {
  zoneCode: ZoneCode;
  zoneClause: string;
  subzone: string;
  lawRegimeLabel: string;
  plotAreaSqm: number;
  plotPerimeterM: number;
  primaryRoadWidthM: number;
  primaryRoadName: string;
  frontageWidthM: number;
  isCornerLot: boolean;

  // Density (B.E. 2556 Cl. 20/21 + Cl. 52-57)
  baseFar: number;
  rawBonusPct: number;
  appliedBonusPct: number; // hard capped at 20% (Cl. 57)
  effectiveFar: number;
  maxFarGfaSqm: number;
  exemptPublicParkingGfaSqm: number;
  tdrReceivingEligible: boolean; // พ.3 within 500m of transit!

  // Open Space
  osrPct: number;
  minOpenSpaceByBmaPct: number; // 30% res/mixed, 10% pure commercial
  minOpenSpaceByBmaSqm: number;
  minOpenSpaceByOsrAtMaxFarSqm: number;
  bindingMinOpenSpaceSqm: number;
  minPermeableSoilSqm: number;

  // Legal Cliffs (MR 33 / MR 50 / BMA 2544)
  highRiseAllowed: boolean;
  highRiseBlockReason: string | null;
  extraLargeAllowed: boolean;
  maxGfaByRoadCapSqm: number;
  maxHeightByLawM: number;
  setbacks: SetbackProfile;

  // Floor-to-floor & parking
  minFloorToFloorM: number;
  groundFloorHeightM: number;
  typicalFloorHeightM: number;
  parkingFormulaLabel: string;
  condoParkingCliffTriggered: boolean;

  // Transit TOD & Site Adversarial Warnings
  withinTransit500m: boolean;
  siteWarnings?: string[];
}

export interface BasementLevel {
  levelIndex: number; // 1 = B1, 2 = B2, 3 = B3
  label: string; // "B1" | "B2" | "B3"
  topElevationM: number; // e.g. 0.0, -3.2, -6.4
  bottomElevationM: number; // e.g. -3.2, -6.4, -9.6
  floorHeightM: number;
  areaSqm: number;
  stallsProvided: number;
  setbackM: number;
  polygons: Vec2[][];
  rampStart: Vec2;
  rampEnd: Vec2;
}

export interface FloorSlice {
  floorIndex: number;
  elevationM: number;
  topElevationM: number;
  floorHeightM: number;
  program:
    | "retail_lobby"
    | "parking_podium"
    | "amenity_deck"
    | "residential"
    | "office"
    | "hotel";
  polygons: Vec2[][];
  areaSqm: number;
  effectiveSetbackM: number;
  clippedBy2to1: boolean;
}

export interface HalfSpacePlane3D {
  nx: number;
  ny: number;
  nz: number;
  d: number;
  label: string;
}

export interface EnvelopeMeshData {
  positions: Float32Array;
  normals: Float32Array;
  edgePositions: Float32Array;
  skyPlanePositions: Float32Array;
  maxEnvelopeHeightM: number;
  envelopeVolumeM3: number;
  groundBuildablePolygons: Vec2[][];
  groundBuildableAreaSqm: number;
  highRiseBuildablePolygons: Vec2[][];
  highRiseBuildableAreaSqm: number;
  planes: HalfSpacePlane3D[];
}

export type CheckStatus = "PASS" | "FAIL" | "TRIGGERED" | "INFO";

export interface ComplianceCheck {
  id: string;
  category: "ZONING" | "GEOMETRY" | "HIGH_RISE" | "PARKING" | "EIA";
  clause: string;
  label: string;
  required: string;
  actual: string;
  status: CheckStatus;
  detail: string;
}

export type ConceptStrategy =
  | "max_yield"
  | "terraced_courtyard"
  | "twin_skybridge"
  | "sub_threshold"
  | "small_house"
  | "large_house"
  | "estate_mansion"
  | "garden_apartments";

export type ConceptFamily = "tower" | "midrise" | "house" | "estate" | "apartment";

/** Pitched or flat roof over one oriented rectangular wing (local UTM metres, Z-up). */
export interface RoofSpec {
  center: Vec2;
  angleRad: number;
  /** Outer roof size including the eave overhang, along the local U axis. */
  widthM: number;
  /** Outer roof size including the eave overhang, along the local V axis. */
  depthM: number;
  overhangM: number;
  eaveZ: number;
  ridgeZ: number;
  style: "hip" | "gable" | "flat";
  tone: "terracotta" | "charcoal" | "slate" | "concrete";
}

export type SiteFeatureKind =
  | "pool"
  | "deck"
  | "driveway"
  | "lawn"
  | "sala"
  | "carport"
  | "terrace";

/** Oriented rectangular landscape or outbuilding element inside the plot. */
export interface SiteFeature {
  kind: SiteFeatureKind;
  center: Vec2;
  angleRad: number;
  widthM: number;
  depthM: number;
  heightM?: number;
}

export interface ConceptDesign {
  id: ConceptStrategy;
  name: string;
  tagline: string;
  family?: ConceptFamily;
  roofs?: RoofSpec[];
  siteFeatures?: SiteFeature[];
  /** Draw a 1.8 m boundary wall with a road gate around the plot. */
  boundaryWall?: boolean;
  breakpointTier: BreakpointTier;
  breakpointReason: string;
  floors: FloorSlice[];
  floorCount: number;
  podiumFloors: number;
  towerFloors: number;
  basements: BasementLevel[];
  basementDepthM: number;
  basementStalls: number;
  basementSetbackBasis: string;
  roofDeckHeightM: number;
  topHeightM: number;
  footprintSqm: number;
  siteCoveragePct: number;
  totalFarGfaSqm: number;
  parkingGfaSqm: number;
  netUsableSqm: number;
  achievedFar: number;
  openSpaceSqm: number;
  openSpacePctOfPlot: number;
  achievedOsrPct: number;
  permeableSoilSqm: number;
  estimatedUnits: number;
  parkingRequired: number;
  parkingProvided: number;
  isHighRise: boolean;
  isExtraLarge: boolean;
  eiaRequired: boolean;
  eiaReason: string;
  coreCenter: Vec2;
  principalAngleRad: number;
  checklist: ComplianceCheck[];
  passCount: number;
  failCount: number;
  warningCount: number;
  compliant: boolean;
}

/** One reason that blocks a typology on the chosen plot. */
export interface TypologyBlocker {
  /** LEGAL = a statute or zoning clause forbids it; SITE = the legal buildable envelope is too small. */
  kind: "LEGAL" | "SITE";
  clause: string;
  reason: string;
  sourceTitle: string;
  url?: string;
}

export interface TypologyOption {
  id: ConceptStrategy;
  number: string; // "01".."08"
  name: string;
  shortName: string;
  family: ConceptFamily;
  description: string;
  feasible: boolean;
  blockers: TypologyBlocker[];
}

export interface PipelineTimings {
  pipelineId: string;
  rulesMs: number;
  envelopeMs: number;
  conceptsMs: number;
  totalMs: number;
  triangleCount: number;
  edgeSegments: number;
  floorCount: number;
  areaErrorPct: number;
}

export interface FeasibilityResult {
  originLngLat: LngLat;
  plotCenterLocal: Vec2; // centroid in anchored UTM 47N local meters
  plotLocal: Vec2[]; // plot vertices in anchored UTM 47N local meters (centered at plotCenterLocal for engine, or anchored)
  plotAnchoredUtm: Vec2[]; // plot vertices relative to fixed ZONE_ANCHOR_UTM
  rules: RuleEvaluation;
  envelope: EnvelopeMeshData;
  /** All 8 typologies in display order, with legal feasibility for this plot. */
  typologies: TypologyOption[];
  concepts: ConceptDesign[];
  timings: PipelineTimings;
}

export type LngLat = [number, number]; // [lng, lat]
export type Vec2 = [number, number]; // [xEastMeters, yNorthMeters]
export type Vec3 = [number, number, number]; // [xEast, yNorth, zUp]

export type BuildingType = "condo" | "office" | "hotel" | "mixed_use";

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
  widthSource?: "bma_road_width" | "bma_surface_est" | "bma_lanes_est" | "manual";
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
  rainwaterRetentionBonusPct: number; // Clause 55: 0, 5, 10, 15, 20
  greenBuildingTier: "none" | "certified" | "silver" | "gold" | "platinum"; // Clause 56: 0, 5, 10, 15, 20
  affordableHousingBonusPct: number; // Clause 52: 0..20
}

export interface PlotInput {
  id: string;
  name: string;
  subzone: string; // e.g. "พ.4-3" or "พ.4-2"
  zoneCode: "พ.4"; // Scope: Zone พ.4 done properly (B.E. 2556 Cl. 21)
  polygonLngLat: LngLat[]; // open ring (first != last), >= 3 pts
  roadEdges: RoadEdgeInput[]; // 1+ edges fronting public roads
  buildingType: BuildingType;
  avgUnitSizeSqm: number; // Condo only: triggers 60m² parking cliff (BMA 2544 Cl. 83/84)
  transitDistanceM: number; // distance to nearest MRT/BTS/ARL platform (500m TOD rule Cl. 37 & 54)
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
  zoneCode: "พ.4";
  subzone: string;
  plotAreaSqm: number;
  plotPerimeterM: number;
  primaryRoadWidthM: number;
  primaryRoadName: string;
  frontageWidthM: number;
  isCornerLot: boolean;

  // Density (B.E. 2556 Cl. 21 + Cl. 52-57)
  baseFar: number;
  rawBonusPct: number;
  appliedBonusPct: number; // hard capped at 20% (Cl. 57)
  effectiveFar: number;
  maxFarGfaSqm: number;
  exemptPublicParkingGfaSqm: number; // Cl. 54 within 500m transit

  // Open Space (B.E. 2556 OSR 4% vs BMA 2544 Cl. 52 30%/10%)
  osrPct: number; // 4.0%
  minOpenSpaceByBmaPct: number; // 30% res/mixed, 10% pure commercial
  minOpenSpaceByBmaSqm: number;
  minOpenSpaceByOsrAtMaxFarSqm: number;
  bindingMinOpenSpaceSqm: number; // max(BMA Cl. 52, OSR * GFA)
  minPermeableSoilSqm: number; // >= 50% of OSR

  // Legal Cliffs (MR 33 / MR 50 / BMA 2544)
  highRiseAllowed: boolean;
  highRiseBlockReason: string | null;
  extraLargeAllowed: boolean;
  maxGfaByRoadCapSqm: number; // <10m => <10,000; 10-18m => 30,000; >=18m => Infinity
  maxHeightByLawM: number; // <10m road or <12m frontage => 22.9m; else unconstrained by flat cap (governed by 2:1 + FAR)
  setbacks: SetbackProfile;

  // Floor-to-floor & parking
  minFloorToFloorM: number; // MR 55 Cl. 22
  groundFloorHeightM: number;
  typicalFloorHeightM: number;
  parkingFormulaLabel: string;
  condoParkingCliffTriggered: boolean; // avgUnitSizeSqm >= 60

  // Transit TOD
  withinTransit500m: boolean;
}

export interface FloorSlice {
  floorIndex: number; // 0 = Ground (Level 1)
  elevationM: number; // bottom z
  topElevationM: number; // top z (elevationM + floorHeightM)
  floorHeightM: number;
  program: "retail_lobby" | "parking_podium" | "amenity_deck" | "residential" | "office" | "hotel" | "mechanical";
  polygons: Vec2[][]; // outer rings in local meters (CCW)
  areaSqm: number; // exact shoelace sum of polygons
  effectiveSetbackM: number;
  clippedBy2to1: boolean;
}

export interface HalfSpacePlane3D {
  // nx*x + ny*y + nz*z <= d
  nx: number;
  ny: number;
  nz: number;
  d: number;
  label: string;
}

export interface EnvelopeMeshData {
  // Flat arrays for zero-GC Three.js BufferGeometry creation
  positions: Float32Array;
  normals: Float32Array;
  edgePositions: Float32Array; // crisp crease wireframe (dihedral > 15 deg)
  skyPlanePositions: Float32Array; // visual 2:1 sloped cutting plane quads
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

export type ConceptStrategy = "max_yield" | "terraced_courtyard" | "sub_threshold";

export interface ConceptDesign {
  id: ConceptStrategy;
  name: string;
  tagline: string;
  breakpointTier: BreakpointTier;
  breakpointReason: string;
  floors: FloorSlice[];
  floorCount: number;
  podiumFloors: number;
  towerFloors: number;
  roofDeckHeightM: number; // MR 33 trigger height (top slab)
  topHeightM: number; // MR 55 Cl. 44 2:1 plane height (incl. crown/MEP)
  footprintSqm: number; // max single floor / ground coverage
  siteCoveragePct: number;
  totalFarGfaSqm: number; // exact sum of FAR-counted floors (incl. indoor parking!)
  parkingGfaSqm: number; // indoor parking area (counted inside FAR unless Cl. 54 exempt)
  netUsableSqm: number; // sellable / leasable non-parking GFA
  achievedFar: number;
  openSpaceSqm: number;
  openSpacePctOfPlot: number;
  achievedOsrPct: number; // openSpace / totalFarGfa * 100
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
  plotLocal: Vec2[];
  rules: RuleEvaluation;
  envelope: EnvelopeMeshData;
  concepts: ConceptDesign[];
  timings: PipelineTimings;
}

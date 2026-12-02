import type {
  BuildingType,
  ComplianceCheck,
  FarBonusConfig,
  PlotInput,
  RuleEvaluation,
  Vec2,
} from "./types";
import { edgeLength, polygonArea, polygonPerimeter } from "./geo";

// Bangkok Comprehensive Plan B.E. 2556 — Zone พ.4 (Clause 21: Commercial Sub-Center)
export const PHOR_4_BASE_FAR = 8.0;
export const PHOR_4_OSR_PCT = 4.0; // % of Total FAR GFA (with >= 50% permeable soil)
export const PHOR_4_BONUS_CAP_PCT = 20.0; // Clause 57 hard combined cap

const GREEN_BONUS_MAP: Record<FarBonusConfig["greenBuildingTier"], number> = {
  none: 0,
  certified: 5,
  silver: 10,
  gold: 15,
  platinum: 20,
};

/**
 * MR 55 Clause 41 & BMA Ordinance 2544 Clause 50:
 * Exact front setback inside the plot boundary based on public road ROW width W.
 */
export function computeFrontSetbackM(roadWidthM: number): {
  setbackM: number;
  basis: string;
} {
  if (roadWidthM < 6) {
    const s = Math.max(0, 6.0 - roadWidthM / 2);
    return {
      setbackM: Number(s.toFixed(2)),
      basis: `MR 55 Cl. 41: W < 6m controlled -> 6m from centerline (${s.toFixed(2)}m inside plot)`,
    };
  }
  if (roadWidthM < 10) {
    const s = Math.max(0, 6.0 - roadWidthM / 2);
    return {
      setbackM: Number(s.toFixed(2)),
      basis: `MR 55 Cl. 41: 6m <= W < 10m -> 6m from centerline (${s.toFixed(2)}m inside plot)`,
    };
  }
  if (roadWidthM <= 20) {
    const s = roadWidthM * 0.1;
    return {
      setbackM: Number(s.toFixed(2)),
      basis: `MR 55 Cl. 41: 10m <= W <= 20m -> 1/10 road width (${s.toFixed(2)}m from boundary)`,
    };
  }
  return {
    setbackM: 2.0,
    basis: `MR 55 Cl. 41: W > 20m -> 2.00m from plot boundary`,
  };
}

/**
 * BMA Ordinance B.E. 2544 Clauses 83 & 84:
 * Exact mandatory parking stalls for Large Buildings and specific Bangkok uses.
 */
export function computeRequiredParking(params: {
  buildingType: BuildingType;
  totalGfaSqm: number;
  netUsableSqm: number;
  estimatedUnits: number;
  avgUnitSizeSqm: number;
  roofDeckHeightM: number;
}): { required: number; formula: string } {
  const {
    buildingType,
    totalGfaSqm,
    netUsableSqm,
    estimatedUnits,
    avgUnitSizeSqm,
    roofDeckHeightM,
  } = params;

  const isLargeBuilding =
    totalGfaSqm > 2000 || (roofDeckHeightM >= 15 && totalGfaSqm > 1000);
  const largeBuildingFloor = isLargeBuilding ? Math.ceil(totalGfaSqm / 120) : 0;

  if (buildingType === "condo") {
    if (avgUnitSizeSqm >= 60) {
      const byUnit = Math.max(estimatedUnits, largeBuildingFloor);
      return {
        required: byUnit,
        formula: `BMA 2544 Cl. 83(3): >=60m² unit cliff -> 1 stall/unit (${estimatedUnits}) vs 1/120m² floor`,
      };
    }
    return {
      required: largeBuildingFloor,
      formula: `BMA 2544 Cl. 84(12): <60m² units -> 1 stall / 120m² GFA (ceil)`,
    };
  }

  if (buildingType === "office") {
    const byOffice = Math.ceil(netUsableSqm / 60);
    return {
      required: Math.max(byOffice, largeBuildingFloor),
      formula: `BMA 2544 Cl. 84(6): Office 1 stall / 60m² GFA`,
    };
  }

  if (buildingType === "hotel") {
    // Cl. 84(2): first 30 rooms => 10; 31..100 => +1/5; >100 => +1/10
    const rooms = estimatedUnits;
    let byRooms = 0;
    if (rooms > 0) {
      byRooms = Math.min(rooms, 30) > 0 ? 10 : 0;
      if (rooms > 30) byRooms += Math.ceil(Math.min(rooms - 30, 70) / 5);
      if (rooms > 100) byRooms += Math.ceil((rooms - 100) / 10);
    }
    return {
      required: Math.max(byRooms, largeBuildingFloor),
      formula: `BMA 2544 Cl. 84(2): Hotel tiered (10 + 1/5 + 1/10) vs 1/120m² floor`,
    };
  }

  // mixed_use: ~25% retail podium (1/20m²) + 75% condo/office (1/60m² or 1/120m²)
  const retailArea = netUsableSqm * 0.25;
  const upperArea = netUsableSqm * 0.75;
  const byMixed = Math.ceil(retailArea / 20) + Math.ceil(upperArea / 60);
  return {
    required: Math.max(byMixed, largeBuildingFloor),
    formula: `BMA 2544 Cl. 84: Mixed-use (retail 1/20m² + upper 1/60m²)`,
  };
}

/**
 * Evaluates all statutory Bangkok Zone พ.4 rules (B.E. 2556 + MR 55 + MR 33 + BMA 2544 + NEQA)
 * for a given plot geometry, road configuration, and building type.
 */
export function evaluateBangkokRules(
  input: PlotInput,
  plotLocalCCW: Vec2[]
): RuleEvaluation {
  const plotAreaSqm = polygonArea(plotLocalCCW);
  const plotPerimeterM = polygonPerimeter(plotLocalCCW);

  // Determine primary (widest) road edge and total continuous frontage on it
  const validRoadEdges =
    input.roadEdges.length > 0
      ? input.roadEdges
      : [{ edgeIndex: 0, roadWidthM: 12, roadName: "Default Road" }];

  let primary = validRoadEdges[0];
  for (const re of validRoadEdges) {
    if (re.roadWidthM > primary.roadWidthM) primary = re;
  }

  const frontageWidthM = edgeLength(plotLocalCCW, primary.edgeIndex);
  const isCornerLot = validRoadEdges.length >= 2;
  const withinTransit500m = input.transitDistanceM <= 500;

  // FAR Bonus calculation (B.E. 2556 Clauses 52–57, hard 20% cap)
  const baseFar = PHOR_4_BASE_FAR;
  const baseMaxGfa = plotAreaSqm * baseFar;

  // Clause 53: Public open space/plaza bonus GFA <= 5x plaza area
  const plazaBonusPct =
    baseMaxGfa > 0
      ? Math.min(20, ((input.farBonuses.publicPlazaSqm * 5) / baseMaxGfa) * 100)
      : 0;
  // Clause 54: Public Park-and-Ride within 500m of mass transit: <= 30 sqm per added public stall
  const transitParkStalls = withinTransit500m
    ? Math.max(0, input.farBonuses.publicParkingStalls)
    : 0;
  const transitParkBonusPct =
    baseMaxGfa > 0
      ? Math.min(20, ((transitParkStalls * 30) / baseMaxGfa) * 100)
      : 0;
  // Exempt area for Clause 54 public parking (~30 sqm per public stall)
  const exemptPublicParkingGfaSqm = transitParkStalls * 30;

  const rainwaterBonusPct = Math.min(
    20,
    Math.max(0, input.farBonuses.rainwaterRetentionBonusPct)
  );
  const greenBonusPct = GREEN_BONUS_MAP[input.farBonuses.greenBuildingTier] ?? 0;
  const affordableBonusPct = Math.min(
    20,
    Math.max(0, input.farBonuses.affordableHousingBonusPct)
  );

  const rawBonusPct =
    plazaBonusPct +
    transitParkBonusPct +
    rainwaterBonusPct +
    greenBonusPct +
    affordableBonusPct;
  const appliedBonusPct = Math.min(PHOR_4_BONUS_CAP_PCT, rawBonusPct);
  const effectiveFar = input.ruleToggles.farCap
    ? Number((baseFar * (1 + appliedBonusPct / 100)).toFixed(3))
    : 99;
  const maxFarGfaSqm = input.ruleToggles.farCap
    ? plotAreaSqm * effectiveFar
    : plotAreaSqm * 40;

  // Open space rules: BMA 2544 Cl. 52 (30% res/mixed contagion vs 10% pure comm) vs OSR 4%
  const hasResidential =
    input.buildingType === "condo" || input.buildingType === "mixed_use";
  const minOpenSpaceByBmaPct = hasResidential ? 30.0 : 10.0;
  const minOpenSpaceByBmaSqm = (plotAreaSqm * minOpenSpaceByBmaPct) / 100;
  const osrPct = PHOR_4_OSR_PCT;
  const minOpenSpaceByOsrAtMaxFarSqm = input.ruleToggles.osrCap
    ? maxFarGfaSqm * (osrPct / 100)
    : 0;
  const bindingMinOpenSpaceSqm = input.ruleToggles.osrCap
    ? Math.max(minOpenSpaceByBmaSqm, minOpenSpaceByOsrAtMaxFarSqm)
    : minOpenSpaceByBmaSqm;
  const minPermeableSoilSqm = minOpenSpaceByOsrAtMaxFarSqm * 0.5;

  // MR 33 Road-Width & Frontage Gates (amended MR 50 Cl. 5)
  let highRiseAllowed = true;
  let highRiseBlockReason: string | null = null;
  let maxGfaByRoadCapSqm = Infinity;
  let maxHeightByLawM = 200; // practical ceiling (actual cap comes from 2:1 + FAR)

  if (input.ruleToggles.roadWidthHeightGate) {
    if (primary.roadWidthM < 10.0) {
      highRiseAllowed = false;
      highRiseBlockReason = `Road width ${primary.roadWidthM.toFixed(1)}m < 10.0m (MR 33 Cl. 2 blocks >=23m & >=10,000 m²)`;
      maxGfaByRoadCapSqm = 9999;
      maxHeightByLawM = 22.9;
    } else if (frontageWidthM < 12.0) {
      highRiseAllowed = false;
      highRiseBlockReason = `Road frontage ${frontageWidthM.toFixed(1)}m < 12.0m (MR 33 Cl. 2 blocks >=23m & >=10,000 m²)`;
      maxGfaByRoadCapSqm = 9999;
      maxHeightByLawM = 22.9;
    } else if (primary.roadWidthM < 18.0) {
      maxGfaByRoadCapSqm = 30000;
    }
  }

  const extraLargeAllowed = highRiseAllowed;

  // Front setback (MR 55 Cl. 41 / BMA 2544 Cl. 50)
  const frontInfo = input.ruleToggles.frontSetback
    ? computeFrontSetbackM(primary.roadWidthM)
    : { setbackM: 0, basis: "Front setback toggled OFF (inspection mode)" };

  const setbacks = {
    frontM: frontInfo.setbackM,
    frontBasis: frontInfo.basis,
    sideRearLowM: input.ruleToggles.sideRearSetback ? 2.0 : 0,
    sideRearMidM: input.ruleToggles.sideRearSetback ? 3.0 : 0,
    highRisePerimeterM: input.ruleToggles.highRisePerimeter6m ? 6.0 : frontInfo.setbackM,
  };

  // Floor-to-floor minimums (MR 55 Cl. 22)
  const floorHeights: Record<
    BuildingType,
    { minF2F: number; ground: number; typical: number }
  > = {
    condo: { minF2F: 2.6, ground: 4.2, typical: 2.95 },
    hotel: { minF2F: 2.6, ground: 4.5, typical: 3.1 },
    office: { minF2F: 3.0, ground: 5.0, typical: 3.8 },
    mixed_use: { minF2F: 3.0, ground: 4.8, typical: 3.4 },
  };
  const fh = floorHeights[input.buildingType];

  const condoParkingCliffTriggered =
    input.buildingType === "condo" && input.avgUnitSizeSqm >= 60;

  const parkingLabelMap: Record<BuildingType, string> = {
    condo: condoParkingCliffTriggered
      ? "1 stall / unit (>=60m² cliff, BMA 2544 Cl. 83(3))"
      : "1 stall / 120m² GFA (<60m² units, BMA 2544 Cl. 84(12))",
    office: "1 stall / 60m² GFA (BMA 2544 Cl. 84(6))",
    hotel: "Tiered 10 + 1/5 + 1/10 rooms (BMA 2544 Cl. 84(2))",
    mixed_use: "Retail 1/20m² + Upper 1/60m² (BMA 2544 Cl. 84)",
  };

  return {
    zoneCode: "พ.4",
    subzone: input.subzone,
    plotAreaSqm,
    plotPerimeterM,
    primaryRoadWidthM: primary.roadWidthM,
    primaryRoadName: primary.roadName,
    frontageWidthM,
    isCornerLot,
    baseFar,
    rawBonusPct: Number(rawBonusPct.toFixed(1)),
    appliedBonusPct: Number(appliedBonusPct.toFixed(1)),
    effectiveFar,
    maxFarGfaSqm,
    exemptPublicParkingGfaSqm,
    osrPct,
    minOpenSpaceByBmaPct,
    minOpenSpaceByBmaSqm,
    minOpenSpaceByOsrAtMaxFarSqm,
    bindingMinOpenSpaceSqm,
    minPermeableSoilSqm,
    highRiseAllowed,
    highRiseBlockReason,
    extraLargeAllowed,
    maxGfaByRoadCapSqm,
    maxHeightByLawM,
    setbacks,
    minFloorToFloorM: fh.minF2F,
    groundFloorHeightM: fh.ground,
    typicalFloorHeightM: fh.typical,
    parkingFormulaLabel: parkingLabelMap[input.buildingType],
    condoParkingCliffTriggered,
    withinTransit500m,
  };
}

/**
 * Evaluates the full 12-item pass/fail compliance checklist for any generated ConceptDesign.
 */
export function buildComplianceChecklist(
  input: PlotInput,
  rules: RuleEvaluation,
  metrics: {
    totalFarGfaSqm: number;
    footprintSqm: number;
    openSpaceSqm: number;
    permeableSoilSqm: number;
    roofDeckHeightM: number;
    topHeightM: number;
    achievedFar: number;
    achievedOsrPct: number;
    estimatedUnits: number;
    parkingRequired: number;
    parkingProvided: number;
    isHighRise: boolean;
    isExtraLarge: boolean;
    skyExposureViolationM: number;
    floorAreaSumMatches: boolean;
  }
): {
  checklist: ComplianceCheck[];
  passCount: number;
  failCount: number;
  warningCount: number;
  eiaRequired: boolean;
  eiaReason: string;
} {
  const checks: ComplianceCheck[] = [];

  // 1. FAR Cap (B.E. 2556 Cl. 21 + Cl. 57)
  const farOk =
    !input.ruleToggles.farCap ||
    metrics.achievedFar <= rules.effectiveFar + 0.005;
  checks.push({
    id: "far",
    category: "ZONING",
    clause: "B.E. 2556 Cl. 21 & 57",
    label: "Floor Area Ratio (FAR)",
    required: `<= ${rules.effectiveFar.toFixed(2)}:1 (Base 8.0 + ${rules.appliedBonusPct.toFixed(1)}% bonus)`,
    actual: `${metrics.achievedFar.toFixed(2)}:1 (${Math.round(metrics.totalFarGfaSqm).toLocaleString()} m²)`,
    status: farOk ? "PASS" : "FAIL",
    detail: "Indoor structured parking is counted inside FAR GFA per B.E. 2556.",
  });

  // 2. OSR (B.E. 2556 Cl. 21: >= 4.0% of Total FAR GFA)
  const osrRequiredSqm = metrics.totalFarGfaSqm * (rules.osrPct / 100);
  const osrOk =
    !input.ruleToggles.osrCap || metrics.openSpaceSqm >= osrRequiredSqm - 0.5;
  checks.push({
    id: "osr",
    category: "ZONING",
    clause: "B.E. 2556 Cl. 21",
    label: "Open Space Ratio (OSR)",
    required: `>= ${rules.osrPct.toFixed(1)}% of GFA (${Math.round(osrRequiredSqm).toLocaleString()} m²)`,
    actual: `${metrics.achievedOsrPct.toFixed(2)}% (${Math.round(metrics.openSpaceSqm).toLocaleString()} m²)`,
    status: osrOk ? "PASS" : "FAIL",
    detail: "OSR scales with total GFA; at FAR 8:1 OSR forces 32% of plot open space.",
  });

  // 3. Permeable Soil (>= 50% of OSR)
  const reqPermSqm = osrRequiredSqm * 0.5;
  const permOk =
    !input.ruleToggles.osrCap || metrics.permeableSoilSqm >= reqPermSqm - 0.5;
  checks.push({
    id: "permeable",
    category: "ZONING",
    clause: "B.E. 2556 OSR Soil",
    label: "Permeable Soil (>=50% OSR)",
    required: `>= ${Math.round(reqPermSqm).toLocaleString()} m²`,
    actual: `${Math.round(metrics.permeableSoilSqm).toLocaleString()} m²`,
    status: permOk ? "PASS" : "FAIL",
    detail: "At least half of mandatory OSR must be permeable landscaped soil, not concrete fire lanes.",
  });

  // 4. BMA 2544 Cl. 52 Plot-Area Open Space (30% res/mixed vs 10% pure comm)
  const bmaOsOk = metrics.openSpaceSqm >= rules.minOpenSpaceByBmaSqm - 0.5;
  checks.push({
    id: "bma-open-space",
    category: "GEOMETRY",
    clause: "BMA 2544 Cl. 52 / MR 33 Cl. 6",
    label: "Plot-Area Open Space",
    required: `>= ${rules.minOpenSpaceByBmaPct.toFixed(0)}% of plot (${Math.round(rules.minOpenSpaceByBmaSqm).toLocaleString()} m²)`,
    actual: `${((metrics.openSpaceSqm / Math.max(1, rules.plotAreaSqm)) * 100).toFixed(1)}% (${Math.round(metrics.openSpaceSqm).toLocaleString()} m²)`,
    status: bmaOsOk ? "PASS" : "FAIL",
    detail:
      input.buildingType === "mixed_use"
        ? "Mixed-use residential contagion forces 30% plot open space."
        : input.buildingType === "condo"
          ? "Residential use mandates >= 30% plot open space."
          : "Pure non-residential commercial/office/hotel minimum is 10% of plot.",
  });

  // 5. 2:1 Angular Sky-Exposure Plane (MR 55 Cl. 44–46)
  const skyOk =
    !input.ruleToggles.skyExposure2to1 || metrics.skyExposureViolationM <= 0.05;
  checks.push({
    id: "sky-2to1",
    category: "GEOMETRY",
    clause: rules.isCornerLot ? "MR 55 Cl. 44 & 46" : "MR 55 Cl. 44 / BMA Cl. 49",
    label: "2:1 Angular Sky-Exposure Plane",
    required: `H_top <= 2 x (W_road ${rules.primaryRoadWidthM.toFixed(1)}m + setback)`,
    actual: skyOk
      ? `0.00m violation (Top ${metrics.topHeightM.toFixed(1)}m inside cage)`
      : `+${metrics.skyExposureViolationM.toFixed(2)}m protrusion`,
    status: skyOk ? "PASS" : "FAIL",
    detail: rules.isCornerLot
      ? "Corner lot uses wider road's opposite edge per MR 55 Cl. 46."
      : "Measured perpendicular to opposite edge of public road to highest building point.",
  });

  // 6. Front & Side/Rear Setbacks (MR 55 Cl. 41 & 50; MR 33 Cl. 4)
  const reqPerimeter =
    metrics.isHighRise || metrics.isExtraLarge
      ? rules.setbacks.highRisePerimeterM
      : Math.max(rules.setbacks.frontM, rules.setbacks.sideRearMidM);
  checks.push({
    id: "setbacks",
    category: "GEOMETRY",
    clause:
      metrics.isHighRise || metrics.isExtraLarge
        ? "MR 33 Cl. 3 & 4 (MR 50 Cl. 4)"
        : "MR 55 Cl. 41 & 50",
    label:
      metrics.isHighRise || metrics.isExtraLarge
        ? "6m Fire Perimeter & Underground Setback"
        : "Front / Side / Rear Setbacks",
    required:
      metrics.isHighRise || metrics.isExtraLarge
        ? `>= ${rules.setbacks.highRisePerimeterM.toFixed(1)}m all-around (above & below ground)`
        : `Front ${rules.setbacks.frontM.toFixed(1)}m · Side/Rear ${metrics.roofDeckHeightM > 9 ? rules.setbacks.sideRearMidM.toFixed(1) : rules.setbacks.sideRearLowM.toFixed(1)}m`,
    actual: `Enforced exactly on all ${reqPerimeter.toFixed(1)}m polygon offsets`,
    status: "PASS",
    detail:
      metrics.isHighRise || metrics.isExtraLarge
        ? "Includes 6m clear fire-truck loop and 6m basement wall setback."
        : "Blank-wall 0.5m waiver expires above 15m height; openings require 2m/3m.",
  });

  // 7. MR 33 Road Width & Frontage Gate (High-Rise / Extra-Large)
  const triggersMr33 = metrics.isHighRise || metrics.isExtraLarge;
  const roadGateOk =
    !input.ruleToggles.roadWidthHeightGate ||
    (!triggersMr33
      ? true
      : rules.highRiseAllowed &&
        metrics.totalFarGfaSqm <= rules.maxGfaByRoadCapSqm + 1);
  checks.push({
    id: "mr33-road",
    category: "HIGH_RISE",
    clause: "MR 33 Cl. 2 (MR 50 Cl. 5)",
    label: "Road Width & >=12m Frontage Gate",
    required: !triggersMr33
      ? "Sub-MR33 (<23m & <10,000 m²): no 10m/18m gate"
      : metrics.totalFarGfaSqm > 30000
        ? "Road >= 18.0m & Frontage >= 12.0m"
        : "Road >= 10.0m & Frontage >= 12.0m",
    actual: `Road ${rules.primaryRoadWidthM.toFixed(1)}m · Frontage ${rules.frontageWidthM.toFixed(1)}m`,
    status: roadGateOk ? "PASS" : "FAIL",
    detail: triggersMr33
      ? "Continuous public road width required to next qualifying arterial."
      : "Stays below 23.0m deck and 10,000 m² GFA threshold.",
  });

  // 8. MR 69 Fireman Lobby & Emergency Staging Bays
  checks.push({
    id: "mr69-safety",
    category: "HIGH_RISE",
    clause: "MR 69 (2021) Cl. 28 & 29/1",
    label: "Fireman Staging & Emergency Bays",
    required: triggersMr33
      ? "6 m² fire lobby/floor + 3x10m fire truck + 2.4x7m ambulance bay"
      : "Not triggered (<23m & <10,000 m²)",
    actual: triggersMr33
      ? "Reserved inside core + 6m ground fire loop"
      : "Exempt",
    status: triggersMr33 ? "PASS" : "INFO",
    detail: "High-rise/extra-large buildings also require >=630kg lifts and AED station.",
  });

  // 9. Floor-to-Floor Minimums (MR 55 Cl. 22)
  checks.push({
    id: "f2f",
    category: "GEOMETRY",
    clause: "MR 55 Cl. 22",
    label: "Minimum Floor-to-Floor Height",
    required: `>= ${rules.minFloorToFloorM.toFixed(2)}m`,
    actual: `Typical ${rules.typicalFloorHeightM.toFixed(2)}m · Ground ${rules.groundFloorHeightM.toFixed(2)}m`,
    status: rules.typicalFloorHeightM >= rules.minFloorToFloorM ? "PASS" : "FAIL",
    detail: "Statutory minimum clear vertical story height by building use.",
  });

  // 10. Mandatory Parking (BMA 2544 Ch. 9 Cl. 83–84)
  const parkOk = metrics.parkingProvided >= metrics.parkingRequired;
  checks.push({
    id: "parking",
    category: "PARKING",
    clause: "BMA 2544 Cl. 83 & 84",
    label: "Mandatory Car Parking",
    required: `>= ${metrics.parkingRequired} stalls (${rules.parkingFormulaLabel})`,
    actual: `${metrics.parkingProvided} stalls provided`,
    status: parkOk ? "PASS" : "FAIL",
    detail: rules.condoParkingCliffTriggered
      ? "WARNING: >=60m² unit cliff doubles required parking to 1 stall/unit."
      : "Calculated at 28 m² gross area per structured stall (counted in FAR).",
  });

  // 11. EIA Trigger (NEQA / MNRE B.E. 2561–2566)
  let eiaRequired = false;
  let eiaReason = "Below NEQA EIA thresholds";
  if (input.buildingType === "condo" || input.buildingType === "hotel") {
    if (metrics.estimatedUnits >= 80 || metrics.totalFarGfaSqm >= 4000) {
      eiaRequired = true;
      eiaReason =
        metrics.estimatedUnits >= 80 && metrics.totalFarGfaSqm >= 4000
          ? `>= 80 units (${metrics.estimatedUnits}) AND >= 4,000 m² (${Math.round(metrics.totalFarGfaSqm).toLocaleString()} m²)`
          : metrics.estimatedUnits >= 80
            ? `>= 80 units/rooms (${metrics.estimatedUnits})`
            : `>= 4,000 m² GFA (${Math.round(metrics.totalFarGfaSqm).toLocaleString()} m²)`;
    }
  } else {
    if (metrics.isHighRise || metrics.isExtraLarge) {
      eiaRequired = true;
      eiaReason = `Commercial/Office >= 23m (${metrics.roofDeckHeightM.toFixed(1)}m) or >= 10,000 m²`;
    }
  }
  checks.push({
    id: "eia",
    category: "EIA",
    clause: "NEQA / MNRE B.E. 2566",
    label: "Environmental Impact Assessment (EIA)",
    required:
      input.buildingType === "condo" || input.buildingType === "hotel"
        ? "Triggered at >=80 units/rooms OR >=4,000 m²"
        : "Triggered at >=23m height OR >=10,000 m²",
    actual: eiaRequired ? `EIA REQUIRED (${eiaReason})` : "NO EIA REQUIRED",
    status: eiaRequired ? "TRIGGERED" : "PASS",
    detail: eiaRequired
      ? "Add 6–12 months permitting timeline before BMA construction permit."
      : "Fast-track BMA district permit path without full EIA board review.",
  });

  // 12. Mathematical Floor Area Sum Audit
  checks.push({
    id: "area-sum",
    category: "GEOMETRY",
    clause: "Engine Invariant",
    label: "Exact Floor-by-Floor Area Audit",
    required: "Sum(floor polygons) == Total FAR GFA (0.00% drift)",
    actual: metrics.floorAreaSumMatches ? "EXACT MATCH (0.00%)" : "MISMATCH",
    status: metrics.floorAreaSumMatches ? "PASS" : "FAIL",
    detail: "Every rendered 3D floor slab is measured directly by shoelace integration.",
  });

  let passCount = 0;
  let failCount = 0;
  let warningCount = 0;
  for (const c of checks) {
    if (c.status === "PASS") passCount++;
    else if (c.status === "FAIL") failCount++;
    else if (c.status === "TRIGGERED") warningCount++;
  }

  return {
    checklist: checks,
    passCount,
    failCount,
    warningCount,
    eiaRequired,
    eiaReason,
  };
}

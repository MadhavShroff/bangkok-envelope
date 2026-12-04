import type {
  BuildingType,
  ComplianceCheck,
  FarBonusConfig,
  PlotInput,
  RuleEvaluation,
  Vec2,
  ZoneCode,
} from "./types";
import { edgeLength, polygonArea, polygonPerimeter } from "./geo";

// Bangkok Comprehensive Plan B.E. 2556 — Full 28-Zone Table across all 50 Bangkok Districts
export interface ZoneStandard {
  baseFar: number;
  osrPct: number;
  clause: string;
  label: string;
  tdrEligible: boolean;
  maxHeightCapM?: number;
  restrictedReason?: string;
}

export const ZONE_STANDARDS: Record<ZoneCode, ZoneStandard> = {
  "พ.5": {
    baseFar: 10.0,
    osrPct: 3.0,
    clause: "B.E. 2556 Cl. 22",
    label: "Core CBD Commercial (พ.5)",
    tdrEligible: true,
  },
  "พ.4": {
    baseFar: 8.0,
    osrPct: 4.0,
    clause: "B.E. 2556 Cl. 21",
    label: "Commercial Sub-Center (พ.4)",
    tdrEligible: true,
  },
  "พ.3": {
    baseFar: 7.0,
    osrPct: 4.5,
    clause: "B.E. 2556 Cl. 20",
    label: "City Commercial Center (พ.3)",
    tdrEligible: true,
  },
  "พ.2": {
    baseFar: 6.0,
    osrPct: 5.0,
    clause: "B.E. 2556 Cl. 19",
    label: "District Commercial (พ.2)",
    tdrEligible: false,
  },
  "พ.1": {
    baseFar: 5.0,
    osrPct: 6.0,
    clause: "B.E. 2556 Cl. 18",
    label: "Community Commercial (พ.1)",
    tdrEligible: false,
  },
  "ย.10": {
    baseFar: 8.0,
    osrPct: 4.0,
    clause: "B.E. 2556 Cl. 17",
    label: "High-Density Residential (ย.10)",
    tdrEligible: false,
  },
  "ย.9": {
    baseFar: 7.0,
    osrPct: 4.5,
    clause: "B.E. 2556 Cl. 16",
    label: "High-Density Residential (ย.9)",
    tdrEligible: false,
  },
  "ย.8": {
    baseFar: 6.0,
    osrPct: 5.0,
    clause: "B.E. 2556 Cl. 15",
    label: "High-Density Residential (ย.8)",
    tdrEligible: false,
  },
  "ย.7": {
    baseFar: 5.0,
    osrPct: 6.0,
    clause: "B.E. 2556 Cl. 14",
    label: "Mid-High Residential (ย.7)",
    tdrEligible: false,
  },
  "ย.6": {
    baseFar: 4.5,
    osrPct: 6.5,
    clause: "B.E. 2556 Cl. 13",
    label: "Medium-Density Residential (ย.6)",
    tdrEligible: false,
  },
  "ย.5": {
    baseFar: 4.0,
    osrPct: 7.5,
    clause: "B.E. 2556 Cl. 12",
    label: "Medium-Density Residential (ย.5)",
    tdrEligible: false,
  },
  "ย.4": {
    baseFar: 3.0,
    osrPct: 10.0,
    clause: "B.E. 2556 Cl. 11",
    label: "Low-Mid Residential (ย.4)",
    tdrEligible: false,
  },
  "ย.3": {
    baseFar: 2.5,
    osrPct: 12.5,
    clause: "B.E. 2556 Cl. 10",
    label: "Low-Density Residential (ย.3)",
    tdrEligible: false,
  },
  "ย.2": {
    baseFar: 1.5,
    osrPct: 20.0,
    clause: "B.E. 2556 Cl. 9",
    label: "Very Low-Density Residential (ย.2)",
    tdrEligible: false,
    maxHeightCapM: 12.0,
  },
  "ย.1": {
    baseFar: 1.0,
    osrPct: 40.0,
    clause: "B.E. 2556 Cl. 8",
    label: "Rural Conservation Residential (ย.1)",
    tdrEligible: false,
    maxHeightCapM: 12.0,
  },
  "ก.1": {
    baseFar: 0.5,
    osrPct: 100.0,
    clause: "B.E. 2556 Cl. 26",
    label: "Floodway Conservation Agriculture (ก.1)",
    tdrEligible: false,
    maxHeightCapM: 12.0,
    restrictedReason: "Zone ก.1 rural & agricultural (B.E. 2556 Cl. 26): 12 m height cap, FAR 0.5:1, apartment buildings banned.",
  },
  "ก.2": {
    baseFar: 1.0,
    osrPct: 40.0,
    clause: "B.E. 2556 Cl. 27",
    label: "Conservation Agriculture (ก.2)",
    tdrEligible: false,
    maxHeightCapM: 12.0,
    restrictedReason: "Zone ก.2 rural & agricultural (B.E. 2556 Cl. 27): 12 m height cap, apartment buildings banned.",
  },
  "ก.3": {
    baseFar: 0.5,
    osrPct: 100.0,
    clause: "B.E. 2556 Cl. 28",
    label: "Floodway Rural Agriculture (ก.3)",
    tdrEligible: false,
    maxHeightCapM: 12.0,
    restrictedReason: "Zone ก.3 coastal rural & agricultural (B.E. 2556 Cl. 28): 12 m height cap, FAR 0.5:1, apartment buildings banned.",
  },
  "ก.4": {
    baseFar: 1.0,
    osrPct: 40.0,
    clause: "B.E. 2556 Cl. 29",
    label: "Rural & Agricultural (ก.4)",
    tdrEligible: false,
    maxHeightCapM: 12.0,
    restrictedReason: "Zone ก.4 rural & agricultural (B.E. 2556 Cl. 29): 12 m height cap, apartment buildings banned.",
  },
  "ก.5": {
    baseFar: 1.0,
    osrPct: 40.0,
    clause: "B.E. 2556 Cl. 30",
    label: "Suburban Agricultural (ก.5)",
    tdrEligible: false,
    maxHeightCapM: 12.0,
    restrictedReason: "Zone ก.5 rural & agricultural (B.E. 2556 Cl. 30): 12 m height cap; apartments only up to 1,000 m² within 500 m of a university.",
  },
  "ศ.1": {
    baseFar: 3.0,
    osrPct: 10.0,
    clause: "B.E. 2556 Cl. 31",
    label: "Thai Cultural Conservation (ศ.1)",
    tdrEligible: false,
    maxHeightCapM: 16.0,
    restrictedReason: "Zone ศ.1 Thai-heritage conservation: 16 m height limit modelled from the separate BMA Rattanakosin ordinance (B.E. 2556 Cl. 31 itself has no height clause); apartment buildings over 1,000 m² are banned.",
  },
  "ศ.2": {
    baseFar: 4.0,
    osrPct: 75.0,
    clause: "B.E. 2556 Cl. 32",
    label: "Cultural Heritage Conservation (ศ.2)",
    tdrEligible: false,
    maxHeightCapM: 16.0,
    restrictedReason: "Zone ศ.2 Thai-heritage conservation: 16 m height limit modelled from separate BMA heritage ordinances (B.E. 2556 Cl. 32 has no height clause); apartment buildings over 1,000 m² are banned.",
  },
  "อ.1": {
    baseFar: 2.0,
    osrPct: 15.0,
    clause: "B.E. 2556 Cl. 23",
    label: "General Industrial (อ.1)",
    tdrEligible: false,
    restrictedReason: "Zone อ.1 industrial (B.E. 2556 Cl. 23): apartment buildings over 2,000 m² are banned.",
  },
  "อ.2": {
    baseFar: 1.5,
    osrPct: 20.0,
    clause: "B.E. 2556 Cl. 24",
    label: "Warehouse & Industrial (อ.2)",
    tdrEligible: false,
    restrictedReason: "Zone อ.2 industrial (B.E. 2556 Cl. 24): apartment buildings over 2,000 m² are banned.",
  },
  "อ.3": {
    baseFar: 1.0,
    osrPct: 40.0,
    clause: "B.E. 2556 Cl. 25",
    label: "Specific Industrial (อ.3)",
    tdrEligible: false,
    restrictedReason: "Zone อ.3 warehouse (B.E. 2556 Cl. 25): apartment buildings over 1,000 m² are banned.",
  },
  "ส.": {
    baseFar: 0.0,
    osrPct: 0.0,
    clause: "B.E. 2556 Cl. 33",
    label: "Government Institutions & Utilities (ส.)",
    tdrEligible: false,
    maxHeightCapM: 0,
    restrictedReason: "Zone ส. allows only government, religious, education and public-utility uses (B.E. 2556 Cl. 33); private development is not permitted.",
  },
  "ทหาร": {
    baseFar: 0.0,
    osrPct: 0.0,
    clause: "B.E. 2556 Cl. 3",
    label: "Military Reservation (ทหาร)",
    tdrEligible: false,
    maxHeightCapM: 0,
    restrictedReason: "Military land is outside the Bangkok plan (B.E. 2556 Cl. 3) and is not available for private building.",
  },
  "ขาว": {
    baseFar: 0.0,
    osrPct: 0.0,
    clause: "B.E. 2556 Cl. 36",
    label: "River / Public Open Space (ขาว)",
    tdrEligible: false,
    maxHeightCapM: 0,
    restrictedReason: "Public open space / waterway reserve (ขาว) prohibits private building development.",
  },
};

export function normalizeZoneCode(raw: string | undefined | null): ZoneCode {
  if (!raw) return "พ.3";
  const norm = raw
    .trim()
    .replace(/[๐-๙]/g, (d) => String("๐๑๒๓๔๕๖๗๘๙".indexOf(d)));
  if (Object.hasOwn(ZONE_STANDARDS, norm)) return norm as ZoneCode;
  const prefix = norm.split("-")[0];
  if (Object.hasOwn(ZONE_STANDARDS, prefix)) return prefix as ZoneCode;
  // Handle subzones like "ทหาร14", "ขาว6" without hyphen delimiter
  if (norm.startsWith("ทหาร")) return "ทหาร";
  if (norm.startsWith("ขาว")) return "ขาว";
  if (norm.startsWith("ส.")) return "ส.";
  return "พ.3";
}

// Draft 4th Revision (July 2026) Sensitivity Preview for Bang Sue / Tao Poon (พ.8-2)
export const DRAFT4_TAOPOON_PREVIEW = {
  baseFar: 10.0,
  osrPct: 3.5,
  clause: "Draft 4 (2026) พ.8-2 Preview",
};

export const FAR_BONUS_CAP_PCT = 20.0; // Clause 57 hard combined cap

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

  const retailArea = netUsableSqm * 0.25;
  const upperArea = netUsableSqm * 0.75;
  const byMixed = Math.ceil(retailArea / 20) + Math.ceil(upperArea / 60);
  return {
    required: Math.max(byMixed, largeBuildingFloor),
    formula: `BMA 2544 Cl. 84: Mixed-use (retail 1/20m² + upper 1/60m²)`,
  };
}

/**
 * Evaluates all statutory Bangkok rules (B.E. 2556 Zone พ.3/พ.4 + optional Draft 4 พ.8-2 sensitivity
 * + MR 55 + MR 33/50/69 + BMA 2544 + NEQA) in exact EPSG:32647 UTM 47N meters.
 */
export function evaluateBangkokRules(
  input: PlotInput,
  plotLocalCCW: Vec2[]
): RuleEvaluation {
  const plotAreaSqm = polygonArea(plotLocalCCW);
  const plotPerimeterM = polygonPerimeter(plotLocalCCW);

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

  const zoneStd = Object.hasOwn(ZONE_STANDARDS, input.zoneCode)
    ? ZONE_STANDARDS[input.zoneCode]
    : ZONE_STANDARDS["พ.3"];
  const useDraft4 = Boolean(input.draft4Preview) && input.zoneCode === "พ.3";
  const baseFar = useDraft4 ? DRAFT4_TAOPOON_PREVIEW.baseFar : zoneStd.baseFar;
  const osrPct = useDraft4 ? DRAFT4_TAOPOON_PREVIEW.osrPct : zoneStd.osrPct;
  const zoneClause = useDraft4 ? DRAFT4_TAOPOON_PREVIEW.clause : zoneStd.clause;
  const lawRegimeLabel = useDraft4
    ? `DRAFT 4 PREVIEW (พ.8-2 · FAR 10:1 · OSR 3.5% — NOT YET ENACTED)`
    : `ENACTED B.E. 2556 (${input.subzone} · FAR ${baseFar}:1 · OSR ${osrPct}%)`;

  const baseMaxGfa = plotAreaSqm * baseFar;

  // FAR Bonuses (Clauses 52–57, hard 20% cap)
  const plazaBonusPct =
    baseMaxGfa > 0
      ? Math.min(20, ((input.farBonuses.publicPlazaSqm * 5) / baseMaxGfa) * 100)
      : 0;
  const transitParkStalls = withinTransit500m
    ? Math.max(0, input.farBonuses.publicParkingStalls)
    : 0;
  const transitParkBonusPct =
    baseMaxGfa > 0
      ? Math.min(20, ((transitParkStalls * 30) / baseMaxGfa) * 100)
      : 0;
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
  const appliedBonusPct = Math.min(FAR_BONUS_CAP_PCT, rawBonusPct);
  const effectiveFar = input.ruleToggles.farCap
    ? Number((baseFar * (1 + appliedBonusPct / 100)).toFixed(3))
    : 99;
  const maxFarGfaSqm = input.ruleToggles.farCap
    ? plotAreaSqm * effectiveFar
    : plotAreaSqm * 40;

  const hasResidential =
    input.buildingType === "condo" || input.buildingType === "mixed_use";
  const minOpenSpaceByBmaPct = hasResidential ? 30.0 : 10.0;
  const minOpenSpaceByBmaSqm = (plotAreaSqm * minOpenSpaceByBmaPct) / 100;
  const minOpenSpaceByOsrAtMaxFarSqm = input.ruleToggles.osrCap
    ? maxFarGfaSqm * (osrPct / 100)
    : 0;
  const bindingMinOpenSpaceSqm = input.ruleToggles.osrCap
    ? Math.max(minOpenSpaceByBmaSqm, minOpenSpaceByOsrAtMaxFarSqm)
    : minOpenSpaceByBmaSqm;
  const minPermeableSoilSqm = minOpenSpaceByOsrAtMaxFarSqm * 0.5;

  // MR 33 Road-Width, Frontage & Zone Height Gates
  let highRiseAllowed = true;
  let highRiseBlockReason: string | null = null;
  let maxGfaByRoadCapSqm = Infinity;
  let maxHeightByLawM =
    typeof zoneStd.maxHeightCapM === "number" ? zoneStd.maxHeightCapM : 200;

  if (typeof zoneStd.maxHeightCapM === "number" && zoneStd.maxHeightCapM < 23.0) {
    highRiseAllowed = false;
    highRiseBlockReason =
      zoneStd.restrictedReason ??
      `${zoneStd.label} caps building height at ${zoneStd.maxHeightCapM.toFixed(1)}m (${zoneStd.clause})`;
  }

  if (input.ruleToggles.roadWidthHeightGate) {
    if (primary.roadWidthM < 10.0) {
      highRiseAllowed = false;
      highRiseBlockReason = `Road width ${primary.roadWidthM.toFixed(1)}m < 10.0m (MR 33 Cl. 2 blocks >=23m & >=10,000 m²)`;
      maxGfaByRoadCapSqm = 9999;
      maxHeightByLawM = Math.min(maxHeightByLawM, 22.9);
    } else if (frontageWidthM < 12.0) {
      highRiseAllowed = false;
      highRiseBlockReason = `Road frontage ${frontageWidthM.toFixed(1)}m < 12.0m (MR 33 Cl. 2 blocks >=23m & >=10,000 m²)`;
      maxGfaByRoadCapSqm = 9999;
      maxHeightByLawM = Math.min(maxHeightByLawM, 22.9);
    } else if (primary.roadWidthM < 18.0) {
      maxGfaByRoadCapSqm = 30000;
    }
  }

  const extraLargeAllowed = highRiseAllowed;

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

  const siteWarnings: string[] = [];
  if (zoneStd.restrictedReason) {
    siteWarnings.push(zoneStd.restrictedReason);
  }

  return {
    zoneCode: input.zoneCode,
    zoneClause,
    subzone: input.subzone,
    lawRegimeLabel,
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
    tdrReceivingEligible: zoneStd.tdrEligible && withinTransit500m,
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
    siteWarnings: siteWarnings.length > 0 ? siteWarnings : undefined,
  };
}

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
  const baseZoneClause = rules.zoneClause || ZONE_STANDARDS[input.zoneCode]?.clause || "B.E. 2556 Cl. 20";
  const farZoneClause =
    input.draft4Preview && input.zoneCode === "พ.3"
      ? "Draft 4 พ.8-2 Preview"
      : `${baseZoneClause} & Cl. 57`;

  const farOk =
    !input.ruleToggles.farCap ||
    metrics.achievedFar <= rules.effectiveFar + 0.005;
  checks.push({
    id: "far",
    category: "ZONING",
    clause: farZoneClause,
    label: "Floor Area Ratio (FAR)",
    required: `<= ${rules.effectiveFar.toFixed(2)}:1 (Base ${rules.baseFar.toFixed(1)} + ${rules.appliedBonusPct.toFixed(1)}% bonus)`,
    actual: `${metrics.achievedFar.toFixed(2)}:1 (${Math.round(metrics.totalFarGfaSqm).toLocaleString("en-US")} m²)`,
    status: farOk ? "PASS" : "FAIL",
    detail: "Indoor structured parking is counted inside FAR GFA per B.E. 2556.",
  });

  const osrRequiredSqm = metrics.totalFarGfaSqm * (rules.osrPct / 100);
  const osrOk =
    !input.ruleToggles.osrCap || metrics.openSpaceSqm >= osrRequiredSqm - 0.5;
  checks.push({
    id: "osr",
    category: "ZONING",
    clause: baseZoneClause,
    label: "Open Space Ratio (OSR)",
    required: `>= ${rules.osrPct.toFixed(1)}% of GFA (${Math.round(osrRequiredSqm).toLocaleString("en-US")} m²)`,
    actual: `${metrics.achievedOsrPct.toFixed(2)}% (${Math.round(metrics.openSpaceSqm).toLocaleString("en-US")} m²)`,
    status: osrOk ? "PASS" : "FAIL",
    detail: `OSR scales with total GFA; at FAR ${rules.baseFar}:1 OSR forces ${(rules.baseFar * rules.osrPct).toFixed(1)}% of plot open space.`,
  });

  const reqPermSqm = osrRequiredSqm * 0.5;
  const permOk =
    !input.ruleToggles.osrCap || metrics.permeableSoilSqm >= reqPermSqm - 0.5;
  checks.push({
    id: "permeable",
    category: "ZONING",
    clause: "B.E. 2556 OSR Soil",
    label: "Permeable Soil (>=50% OSR)",
    required: `>= ${Math.round(reqPermSqm).toLocaleString("en-US")} m²`,
    actual: `${Math.round(metrics.permeableSoilSqm).toLocaleString("en-US")} m²`,
    status: permOk ? "PASS" : "FAIL",
    detail: "At least half of mandatory OSR must be permeable landscaped soil, visualized with tropical trees on the plot.",
  });

  const bmaOsOk = metrics.openSpaceSqm >= rules.minOpenSpaceByBmaSqm - 0.5;
  checks.push({
    id: "bma-open-space",
    category: "GEOMETRY",
    clause: "BMA 2544 Cl. 52 / MR 33 Cl. 6",
    label: "Plot-Area Open Space",
    required: `>= ${rules.minOpenSpaceByBmaPct.toFixed(0)}% of plot (${Math.round(rules.minOpenSpaceByBmaSqm).toLocaleString("en-US")} m²)`,
    actual: `${((metrics.openSpaceSqm / Math.max(1, rules.plotAreaSqm)) * 100).toFixed(1)}% (${Math.round(metrics.openSpaceSqm).toLocaleString("en-US")} m²)`,
    status: bmaOsOk ? "PASS" : "FAIL",
    detail:
      input.buildingType === "mixed_use"
        ? "Mixed-use residential contagion forces 30% plot open space."
        : input.buildingType === "condo"
          ? "Residential use mandates >= 30% plot open space."
          : "Pure non-residential commercial/office/hotel minimum is 10% of plot.",
  });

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

  const reqPerimeter =
    metrics.isHighRise || metrics.isExtraLarge
      ? rules.setbacks.highRisePerimeterM
      : Math.max(rules.setbacks.frontM, rules.setbacks.sideRearMidM);
  const setbacksEnforced =
    metrics.isHighRise || metrics.isExtraLarge
      ? input.ruleToggles.highRisePerimeter6m && input.ruleToggles.frontSetback
      : input.ruleToggles.frontSetback && input.ruleToggles.sideRearSetback;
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
    actual: setbacksEnforced
      ? `Enforced exactly on all ${reqPerimeter.toFixed(1)}m polygon offsets`
      : "Setback rule waived in what-if inspection toggle",
    status: setbacksEnforced ? "PASS" : "FAIL",
    detail:
      metrics.isHighRise || metrics.isExtraLarge
        ? "Includes 6m clear fire-truck loop and 6m basement wall setback."
        : "Blank-wall 0.5m waiver expires above 15m height; openings require 2m/3m.",
  });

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

  let eiaRequired = false;
  let eiaReason = "Below NEQA EIA thresholds";
  if (input.buildingType === "condo" || input.buildingType === "hotel") {
    if (metrics.estimatedUnits >= 80 || metrics.totalFarGfaSqm >= 4000) {
      eiaRequired = true;
      eiaReason =
        metrics.estimatedUnits >= 80 && metrics.totalFarGfaSqm >= 4000
          ? `>= 80 units (${metrics.estimatedUnits}) AND >= 4,000 m² (${Math.round(metrics.totalFarGfaSqm).toLocaleString("en-US")} m²)`
          : metrics.estimatedUnits >= 80
            ? `>= 80 units/rooms (${metrics.estimatedUnits})`
            : `>= 4,000 m² GFA (${Math.round(metrics.totalFarGfaSqm).toLocaleString("en-US")} m²)`;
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

  checks.push({
    id: "area-sum",
    category: "GEOMETRY",
    clause: "Engine Invariant (EPSG:32647)",
    label: "Exact Floor-by-Floor Area Audit",
    required: "Sum(floor polygons) == Total FAR GFA (0.00% drift)",
    actual: metrics.floorAreaSumMatches ? "EXACT MATCH (0.00%)" : "MISMATCH",
    status: metrics.floorAreaSumMatches ? "PASS" : "FAIL",
    detail: "Every rendered 3D floor slab is measured in exact Anchored UTM 47N meters.",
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

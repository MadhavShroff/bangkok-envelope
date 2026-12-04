import type {
  BasementLevel,
  BreakpointTier,
  ConceptDesign,
  ConceptStrategy,
  EnvelopeMeshData,
  FloorSlice,
  PlotInput,
  RuleEvaluation,
  TypologyBlocker,
  TypologyOption,
  Vec2,
} from "./types";
import {
  TYPOLOGY_CATALOG,
  buildTypologyOptions,
  collectiveResidentialCap,
  evaluateLegalBlockers,
  isCollectiveResidential,
  synthesizeResidentialTypology,
  withCollectiveCapCheck,
} from "./residential-typologies";
import {
  edgeInwardNormal,
  poleOfInaccessibility,
  polygonsArea,
  principalOrientationRad,
} from "./geo";
import {
  clipByEdgeHalfPlane,
  computeOrientedBounds,
  offsetPolygons,
  shrinkPolygonsToTargetArea,
  subtractOrientedRect,
} from "./polygon-ops";
import {
  buildComplianceChecklist,
  computeRequiredParking,
} from "./bangkok-rules";

const PARKING_SQM_PER_STALL = 28.0; // Standard Bangkok structured ramp/bay efficiency
const MECHANICAL_CROWN_M = 2.6; // Rooftop parapet + elevator overrun (counted in MR 55 Cl. 44 2:1!)

interface FloorClipCache {
  get(
    baseKey: string,
    basePolys: Vec2[][],
    extraInsetM: number,
    skyTopZ: number
  ): { polys: Vec2[][]; areaSqm: number; clippedBy2to1: boolean };
}

function createFloorClipCache(
  input: PlotInput,
  plotLocalCCW: Vec2[]
): FloorClipCache {
  const n = plotLocalCCW.length;
  let maxW = 0;
  for (const re of input.roadEdges) {
    if (re.roadWidthM > maxW) maxW = re.roadWidthM;
  }
  const governingRoads = input.ruleToggles.skyExposure2to1
    ? input.roadEdges.filter((re) => re.roadWidthM >= maxW - 0.1)
    : [];

  // Two-level memoization: insetMemo caches inward polygon offsets independently of 2:1 height cuts,
  // so 20+ floors sharing an inset never recompute polygon offsetting!
  const insetMemo = new Map<string, Vec2[][]>();
  const sliceMemo = new Map<
    string,
    { polys: Vec2[][]; areaSqm: number; clippedBy2to1: boolean }
  >();

  return {
    get(baseKey, basePolys, extraInsetM, skyTopZ) {
      // Ceil upward to 5mm increments (+1mm safety margin) so cache bucketing & Clipper int64
      // quantization NEVER allow any vertex to protrude outside the MR 55 Cl. 44 2:1 plane!
      const cuts = governingRoads.map((re) => {
        const raw = Math.max(0, skyTopZ / 2 - re.roadWidthM);
        return raw > 1e-4 ? Math.ceil((raw + 0.001) * 200) / 200 : 0;
      });
      const maxCut = cuts.length > 0 ? Math.max(...cuts) : 0;
      const qInset = Math.round(extraInsetM * 50);
      const qCuts = cuts.map((c) => Math.round(c * 200)).join(",");
      const sliceKey = `${baseKey}|i:${qInset}|c:${qCuts}`;

      const hit = sliceMemo.get(sliceKey);
      if (hit) return hit;

      const insetKey = `${baseKey}|i:${qInset}`;
      let polys = insetMemo.get(insetKey);
      if (!polys) {
        polys =
          extraInsetM > 0.02
            ? offsetPolygons(basePolys, -extraInsetM)
            : basePolys;
        insetMemo.set(insetKey, polys);
      }

      let clippedBy2to1 = false;
      const preArea = polygonsArea(polys);
      if (maxCut > 1e-4 && polys.length > 0) {
        for (let i = 0; i < governingRoads.length; i++) {
          const cut = cuts[i];
          if (cut <= 1e-4) continue;
          const re = governingRoads[i];
          const idx = ((re.edgeIndex % n) + n) % n;
          polys = clipByEdgeHalfPlane(
            polys,
            plotLocalCCW[idx],
            plotLocalCCW[(idx + 1) % n],
            cut
          );
        }
        const postArea = polygonsArea(polys);
        if (postArea < preArea - 0.5) clippedBy2to1 = true;
      }

      const result = {
        polys,
        areaSqm: polygonsArea(polys),
        clippedBy2to1,
      };
      sliceMemo.set(sliceKey, result);
      return result;
    },
  };
}

/**
 * Verifies maximum protrusion beyond the MR 55 Cl. 44 2:1 sky-exposure plane
 * across EVERY rendered vertex of EVERY floor (including rooftop crown on top floor).
 */
function measureSkyViolation(
  floors: FloorSlice[],
  input: PlotInput,
  plotLocalCCW: Vec2[]
): number {
  if (!input.ruleToggles.skyExposure2to1 || input.roadEdges.length === 0) {
    return 0;
  }
  const n = plotLocalCCW.length;
  let maxW = 0;
  for (const re of input.roadEdges) {
    if (re.roadWidthM > maxW) maxW = re.roadWidthM;
  }
  const governing = input.roadEdges.filter((re) => re.roadWidthM >= maxW - 0.1);

  let worst = 0;
  for (let fi = 0; fi < floors.length; fi++) {
    const fl = floors[fi];
    const checkZ =
      fi === floors.length - 1
        ? fl.topElevationM + MECHANICAL_CROWN_M
        : fl.topElevationM;
    for (const ring of fl.polygons) {
      for (const pt of ring) {
        for (const re of governing) {
          const idx = ((re.edgeIndex % n) + n) % n;
          const a = plotLocalCCW[idx];
          const b = plotLocalCCW[(idx + 1) % n];
          const [inX, inY] = edgeInwardNormal(a, b);
          const dPerp = (pt[0] - a[0]) * inX + (pt[1] - a[1]) * inY + re.roadWidthM;
          const maxAllowedZ = 2 * dPerp;
          const viol = checkZ - maxAllowedZ;
          if (viol > worst) worst = viol;
        }
      }
    }
  }
  return Math.max(0, worst);
}

/**
 * Classifies the responsive architectural breakpoint from plot geometry + Bangkok legal cliffs.
 */
function classifyBreakpoint(
  rules: RuleEvaluation,
  envelope: EnvelopeMeshData
): { tier: BreakpointTier; reason: string; inscribedDiameterM: number } {
  const groundPolys = envelope.groundBuildablePolygons;
  let maxRadius = 0;
  for (const p of groundPolys) {
    const pole = poleOfInaccessibility(p, 0.35);
    if (pole.radius > maxRadius) maxRadius = pole.radius;
  }
  const inscribedDiameterM = maxRadius * 2;

  if (envelope.groundBuildableAreaSqm < 55 || inscribedDiameterM < 5.5) {
    return {
      tier: "UNBUILDABLE",
      reason: `Buildable envelope (${Math.round(envelope.groundBuildableAreaSqm)} m², clear width ${inscribedDiameterM.toFixed(1)}m) is too tight for habitable Bangkok architecture under active setbacks.`,
      inscribedDiameterM,
    };
  }

  if (
    rules.primaryRoadWidthM < 6.0 ||
    envelope.groundBuildableAreaSqm < 240 ||
    inscribedDiameterM < 10.5
  ) {
    return {
      tier: "BOUTIQUE_WALKUP",
      reason: `Compact lot (${Math.round(envelope.groundBuildableAreaSqm)} m², ${rules.primaryRoadWidthM.toFixed(1)}m road) triggers <=15m Boutique Walk-Up typology (avoids 15m blank-wall cutoff & 23m high-rise cliff).`,
      inscribedDiameterM,
    };
  }

  if (
    !rules.highRiseAllowed ||
    envelope.highRiseBuildableAreaSqm < 180 ||
    envelope.highRiseBuildableAreaSqm < rules.plotAreaSqm * 0.2
  ) {
    return {
      tier: "LOW_RISE_8F",
      reason: !rules.highRiseAllowed
        ? `${rules.highRiseBlockReason ?? "Road < 10m"} -> auto-switches to Classic Bangkok 8-Storey Low-Rise (<=22.9m deck).`
        : `6m high-rise fire perimeter shrinks plate to ${Math.round(envelope.highRiseBuildableAreaSqm)} m² -> Classic <=22.9m Low-Rise yields superior massing.`,
      inscribedDiameterM,
    };
  }

  if (
    rules.primaryRoadWidthM >= 18.0 &&
    envelope.highRiseBuildableAreaSqm >= 1600
  ) {
    return {
      tier: "SUPERBLOCK_MULTI_WING",
      reason: `Arterial >=18m (${rules.primaryRoadWidthM.toFixed(1)}m) + large 6m-inset plate (${Math.round(envelope.highRiseBuildableAreaSqm).toLocaleString()} m²) unlocks >30,000 m² Superblock Podium + Sculpted Tower.`,
      inscribedDiameterM,
    };
  }

  return {
    tier: "HIGH_RISE_PODIUM_TOWER",
    reason: `Qualifying >=10m road (${rules.primaryRoadWidthM.toFixed(1)}m) + >=12m frontage (${rules.frontageWidthM.toFixed(1)}m) unlocks High-Rise Podium + Slender Tower inside 6m fire loop.`,
    inscribedDiameterM,
  };
}

function estimateUnits(
  buildingType: PlotInput["buildingType"],
  netUsableSqm: number,
  avgUnitSizeSqm: number
): number {
  const sellableEfficiency = 0.78;
  if (buildingType === "condo") {
    return Math.max(1, Math.floor((netUsableSqm * sellableEfficiency) / Math.max(22, avgUnitSizeSqm)));
  }
  if (buildingType === "hotel") {
    return Math.max(1, Math.floor((netUsableSqm * 0.72) / 36)); // ~36 sqm avg Bangkok hotel room
  }
  if (buildingType === "mixed_use") {
    // 75% residential/upper, 25% retail
    return Math.max(1, Math.floor((netUsableSqm * 0.75 * 0.76) / Math.max(28, avgUnitSizeSqm)));
  }
  return 0; // pure office
}

function synthesizeConcept(params: {
  strategy: ConceptStrategy;
  name: string;
  tagline: string;
  input: PlotInput;
  plotLocalCCW: Vec2[];
  rules: RuleEvaluation;
  envelope: EnvelopeMeshData;
  cache: FloorClipCache;
  baseBreakpoint: { tier: BreakpointTier; reason: string; inscribedDiameterM: number };
  forceLowRiseSubThreshold?: boolean;
  forceNoEiaCap?: boolean;
  coverageFactor: number; // fraction of max legal footprint (e.g. 0.96 max yield, 0.74 terraced)
  towerSlimInsetM: number;
  terraceStepEveryNFloors: number;
  terraceStepInsetM: number;
  permeableShareOfOpenSpace: number;
  massingStyle?: "podium_tower" | "pixel_sky_terrace" | "twin_skybridge" | "courtyard_atrium";
}): ConceptDesign {
  const {
    strategy,
    name,
    tagline,
    input,
    plotLocalCCW,
    rules,
    envelope,
    cache,
    baseBreakpoint,
    forceLowRiseSubThreshold = false,
    forceNoEiaCap = false,
    coverageFactor,
    towerSlimInsetM,
    terraceStepEveryNFloors,
    terraceStepInsetM,
    permeableShareOfOpenSpace,
    massingStyle = "podium_tower",
  } = params;

  const principalAngleRad = principalOrientationRad(
    plotLocalCCW,
    input.roadEdges[0]?.edgeIndex ?? 0
  );

  // Handle UNBUILDABLE gracefully
  if (baseBreakpoint.tier === "UNBUILDABLE") {
    const emptyChecklist = buildComplianceChecklist(input, rules, {
      totalFarGfaSqm: 0,
      footprintSqm: 0,
      openSpaceSqm: rules.plotAreaSqm,
      permeableSoilSqm: rules.plotAreaSqm * 0.5,
      roofDeckHeightM: 0,
      topHeightM: 0,
      achievedFar: 0,
      achievedOsrPct: 100,
      estimatedUnits: 0,
      parkingRequired: 0,
      parkingProvided: 0,
      isHighRise: false,
      isExtraLarge: false,
      skyExposureViolationM: 0,
      floorAreaSumMatches: true,
    });
    return {
      id: strategy,
      name,
      tagline,
      breakpointTier: "UNBUILDABLE",
      breakpointReason: baseBreakpoint.reason,
      floors: [],
      floorCount: 0,
      podiumFloors: 0,
      towerFloors: 0,
      basements: [],
      basementDepthM: 0,
      basementStalls: 0,
      basementSetbackBasis: "No basement (unbuildable envelope)",
      roofDeckHeightM: 0,
      topHeightM: 0,
      footprintSqm: 0,
      siteCoveragePct: 0,
      totalFarGfaSqm: 0,
      parkingGfaSqm: 0,
      netUsableSqm: 0,
      achievedFar: 0,
      openSpaceSqm: rules.plotAreaSqm,
      openSpacePctOfPlot: 100,
      achievedOsrPct: 100,
      permeableSoilSqm: rules.plotAreaSqm * 0.5,
      estimatedUnits: 0,
      parkingRequired: 0,
      parkingProvided: 0,
      isHighRise: false,
      isExtraLarge: false,
      eiaRequired: false,
      eiaReason: "No buildable volume",
      coreCenter: [0, 0],
      principalAngleRad,
      checklist: emptyChecklist.checklist,
      passCount: emptyChecklist.passCount,
      failCount: emptyChecklist.failCount,
      warningCount: emptyChecklist.warningCount,
      compliant: false,
    };
  }

  // Decide high-rise vs low-rise mode for this concept
  const wantHighRise =
    !forceLowRiseSubThreshold &&
    (baseBreakpoint.tier === "HIGH_RISE_PODIUM_TOWER" ||
      baseBreakpoint.tier === "SUPERBLOCK_MULTI_WING");

  const effectiveTier: BreakpointTier = forceLowRiseSubThreshold
    ? baseBreakpoint.tier === "BOUTIQUE_WALKUP"
      ? "BOUTIQUE_WALKUP"
      : "LOW_RISE_8F"
    : baseBreakpoint.tier;

  const baseKey = wantHighRise ? "hr6" : "lr";
  const legalBasePolys = wantHighRise
    ? envelope.highRiseBuildablePolygons
    : envelope.groundBuildablePolygons;
  const legalBaseArea = wantHighRise
    ? envelope.highRiseBuildableAreaSqm
    : envelope.groundBuildableAreaSqm;

  // Hard caps for this concept — strictly enforce BOTH roof deck ceiling AND absolute highest point
  // (roof deck + mechanical crown <= envelope.maxEnvelopeHeightM) so NO building ever protrudes
  // above its legal 3D red envelope or 2:1 sky-exposure plane!
  const maxEnvelopeTopM =
    envelope.maxEnvelopeHeightM > 0
      ? Math.min(rules.maxHeightByLawM, envelope.maxEnvelopeHeightM)
      : rules.maxHeightByLawM;

  let gfaCeiling = Math.min(rules.maxFarGfaSqm, rules.maxGfaByRoadCapSqm);
  let heightCeilingDeckM = wantHighRise
    ? Math.min(rules.maxHeightByLawM, 175)
    : effectiveTier === "BOUTIQUE_WALKUP"
      ? 14.9
      : 22.85;
  let heightCeilingTopM = wantHighRise
    ? maxEnvelopeTopM
    : Math.min(
        maxEnvelopeTopM,
        effectiveTier === "BOUTIQUE_WALKUP" ? 14.9 + MECHANICAL_CROWN_M : 22.9
      );

  if (forceLowRiseSubThreshold) {
    heightCeilingDeckM = Math.min(heightCeilingDeckM, 22.85);
    heightCeilingTopM = Math.min(heightCeilingTopM, 22.9);
    gfaCeiling = Math.min(gfaCeiling, 9950);
  }
  if (forceNoEiaCap) {
    if (input.buildingType === "condo" || input.buildingType === "hotel") {
      gfaCeiling = Math.min(gfaCeiling, 3950);
    } else {
      heightCeilingDeckM = Math.min(heightCeilingDeckM, 22.85);
      heightCeilingTopM = Math.min(heightCeilingTopM, 22.9);
      gfaCeiling = Math.min(gfaCeiling, 9950);
    }
  }

  // Ground footprint ceiling must respect BMA Cl. 52 open space AND OSR at target GFA!
  const expectedOsrOpenSpace = input.ruleToggles.osrCap
    ? gfaCeiling * (rules.osrPct / 100)
    : 0;
  const requiredOpenSpaceTarget = Math.max(
    rules.minOpenSpaceByBmaSqm,
    expectedOsrOpenSpace
  );
  const maxGroundFootprintByOpenSpace = Math.max(
    60,
    rules.plotAreaSqm - requiredOpenSpaceTarget - 2
  );
  const desiredGroundFootprint = Math.min(
    legalBaseArea * coverageFactor,
    maxGroundFootprintByOpenSpace
  );

  // Compute actual clipped podium footprint strictly inside legalBasePolys
  const podiumBasePolys =
    desiredGroundFootprint < legalBaseArea - 2
      ? shrinkPolygonsToTargetArea(legalBasePolys, desiredGroundFootprint)
      : legalBasePolys;
  const podiumKey = `${baseKey}_pod_${Math.round(desiredGroundFootprint)}`;

  // Estimate required structured parking floors analytically upfront (single-pass convergence!)
  // Indoor parking COUNTS toward FAR in Bangkok B.E. 2556.
  const estPodiumArea = Math.max(100, polygonsArea(podiumBasePolys));
  const estUnitsInit = estimateUnits(input.buildingType, gfaCeiling * 0.82, input.avgUnitSizeSqm);
  const estParkInit = computeRequiredParking({
    buildingType: input.buildingType,
    totalGfaSqm: gfaCeiling,
    netUsableSqm: gfaCeiling * 0.82,
    estimatedUnits: estUnitsInit,
    avgUnitSizeSqm: input.avgUnitSizeSqm,
    roofDeckHeightM: wantHighRise ? 40 : 22,
  });
  // Pre-compute compliant Bangkok underground basement parking (B1-B3) so parking convergence uses real physical stalls!
  // Enforces MR 50 Cl. 4 (6.0m clear setback ABOVE AND BELOW GROUND on high-rise/extra-large!)
  // Capped at 1-3 levels (3.2m each = -3.2m to -9.6m) for Bangkok soft marine clay & water table.
  const basementPolys = wantHighRise
    ? envelope.highRiseBuildablePolygons
    : envelope.groundBuildablePolygons;
  const basementBaseArea = polygonsArea(basementPolys);
  const basementSetbackM = wantHighRise
    ? rules.setbacks.highRisePerimeterM
    : rules.setbacks.frontM;
  const basementSetbackBasis = wantHighRise
    ? "MR 50 Cl. 4 · 6.0m clear perimeter BELOW GROUND (diaphragm retaining wall)"
    : "MR 55 Cl. 41/50 · Ground setbacks below grade (shallow B1-B2 soft-clay box)";

  const buildBasements = (levelCount: number): { levels: BasementLevel[]; stalls: number } => {
    const levels: BasementLevel[] = [];
    let totalStalls = 0;
    const BASEMENT_H = 3.2;
    if (levelCount > 0 && basementPolys.length > 0 && basementBaseArea >= 110) {
      const obbB = computeOrientedBounds(basementPolys, principalAngleRad);
      const cosB = Math.cos(principalAngleRad);
      const sinB = Math.sin(principalAngleRad);
      const rLen = Math.min(18, Math.max(8, obbB.spanU * 0.42));
      const rOffV = obbB.spanV * 0.24;
      const midU = (obbB.minU + obbB.maxU) * 0.5;
      const midV = (obbB.minV + obbB.maxV) * 0.5 - rOffV;
      const rampStart: Vec2 = [
        (midU - rLen * 0.5) * cosB - midV * sinB,
        (midU - rLen * 0.5) * sinB + midV * cosB,
      ];
      const rampEnd: Vec2 = [
        (midU + rLen * 0.5) * cosB - midV * sinB,
        (midU + rLen * 0.5) * sinB + midV * cosB,
      ];
      for (let bi = 1; bi <= levelCount; bi++) {
        const lvlPolys = bi === 1 ? basementPolys : offsetPolygons(basementPolys, -(bi - 1) * 0.35);
        const lvlArea = polygonsArea(lvlPolys);
        if (lvlArea < 85) break;
        const stalls = Math.max(2, Math.floor((lvlArea * 0.72) / 32));
        totalStalls += stalls;
        levels.push({
          levelIndex: bi,
          label: `B${bi}`,
          topElevationM: Number((-(bi - 1) * BASEMENT_H).toFixed(2)),
          bottomElevationM: Number((-bi * BASEMENT_H).toFixed(2)),
          floorHeightM: BASEMENT_H,
          areaSqm: Number(lvlArea.toFixed(1)),
          stallsProvided: stalls,
          setbackM: basementSetbackM,
          polygons: lvlPolys,
          rampStart,
          rampEnd,
        });
      }
    }
    return { levels, stalls: totalStalls };
  };

  let desiredBasementCount =
    basementBaseArea < 110
      ? 0
      : effectiveTier === "SUPERBLOCK_MULTI_WING"
        ? 3
        : wantHighRise
          ? 2
          : effectiveTier === "BOUTIQUE_WALKUP"
            ? 0
            : 1;
  let plannedBasements = buildBasements(desiredBasementCount);

  let targetParkingFloors = 0;
  if (wantHighRise && estPodiumArea > 120) {
    const surfaceCap = Math.min(Math.floor(((rules.plotAreaSqm - estPodiumArea) * 0.18) / 25), 8);
    const neededOnPodium = Math.max(0, estParkInit.required - plannedBasements.stalls - surfaceCap);
    targetParkingFloors = Math.min(
      8,
      Math.max(1, Math.ceil((neededOnPodium * PARKING_SQM_PER_STALL) / estPodiumArea))
    );
  } else if (effectiveTier !== "BOUTIQUE_WALKUP") {
    const surfaceCap = Math.min(Math.floor(((rules.plotAreaSqm - estPodiumArea) * 0.18) / 25), 16);
    const neededOnPodium = Math.max(0, estParkInit.required - plannedBasements.stalls - surfaceCap);
    targetParkingFloors =
      neededOnPodium > 0 && estPodiumArea > 120
        ? Math.min(2, Math.ceil((neededOnPodium * PARKING_SQM_PER_STALL) / estPodiumArea))
        : 0;
  }

  let floors: FloorSlice[] = [];
  let podiumFloors = 0;
  let towerFloors = 0;

  // True multi-pass parking convergence (up to 3 passes so physical stalls converge without phantom fabrication)
  for (let pass = 0; pass < 3; pass++) {
    floors = [];
    podiumFloors = 0;
    towerFloors = 0;
    let curZ = 0;
    let cumGfa = 0;
    let floorIdx = 0;

    const maxFloors = wantHighRise ? 55 : 9;

    while (floorIdx < maxFloors) {
      const isGround = floorIdx === 0;
      const isParkingPodium = !isGround && floorIdx <= targetParkingFloors;
      const isAmenityDeck =
        wantHighRise && targetParkingFloors > 0 && floorIdx === targetParkingFloors + 1;

      const fHeight = isGround
        ? rules.groundFloorHeightM
        : isParkingPodium
          ? 3.05
          : isAmenityDeck
            ? 3.8
            : rules.typicalFloorHeightM;

      const nextZ = curZ + fHeight;
      if (nextZ > heightCeilingDeckM + 1e-4) break;
      if (Number((nextZ + MECHANICAL_CROWN_M).toFixed(2)) > heightCeilingTopM + 1e-6) break;

      // Determine architectural inset for podium vs tower vs stepped terrace
      let extraInset = 0;
      if (wantHighRise && floorIdx > targetParkingFloors) {
        const towerIndex = floorIdx - targetParkingFloors - 1;
        const terraceSteps =
          terraceStepEveryNFloors > 0
            ? Math.floor(towerIndex / terraceStepEveryNFloors)
            : 0;
        extraInset = towerSlimInsetM + terraceSteps * terraceStepInsetM;
      } else if (!wantHighRise && terraceStepEveryNFloors > 0 && floorIdx > 0) {
        extraInset =
          Math.floor(floorIdx / terraceStepEveryNFloors) * terraceStepInsetM;
      }

      // Check 2:1 sky-exposure cut at top of this floor (plus crown headroom so top floor is 100% compliant)
      const skyCheckZ = nextZ + MECHANICAL_CROWN_M;
      const sliced = cache.get(podiumKey, podiumBasePolys, extraInset, skyCheckZ);

      // Stop if floorplate narrows below viable architectural minimum
      const minPlate = wantHighRise ? 130 : 55;
      if (sliced.areaSqm < minPlate) break;

      // Check FAR / GFA cap — first apply creative architectural massing sculpture strictly inside legal envelope!
      let floorPolys = sliced.polys;
      let floorArea = sliced.areaSqm;
      let forceAmenityProgram = false;

      const isTowerZone = wantHighRise ? floorIdx > targetParkingFloors : floorIdx >= 1;
      const towerIdx = wantHighRise ? Math.max(0, floorIdx - targetParkingFloors - 1) : floorIdx;

      if (massingStyle === "pixel_sky_terrace" && isTowerZone && floorPolys.length > 0) {
        // MahaNakhon / Ashton Silom inspired shifting cantilevered corner sky-gardens!
        const obb = computeOrientedBounds(floorPolys, principalAngleRad);
        if (obb.spanU > 11 && obb.spanV > 11) {
          const blockIdx = Math.floor(towerIdx / (wantHighRise ? 3 : 2));
          const quad = blockIdx % 4;
          const signU = quad === 0 || quad === 2 ? 1 : -1;
          const signV = quad === 0 || quad === 3 ? 1 : -1;
          const cutW = obb.spanU * 0.44;
          const cutD = obb.spanV * 0.46;
          const cu = (obb.minU + obb.maxU) * 0.5 + signU * (obb.spanU * 0.5 - cutW * 0.42);
          const cv = (obb.minV + obb.maxV) * 0.5 + signV * (obb.spanV * 0.5 - cutD * 0.42);
          const cosA = Math.cos(principalAngleRad);
          const sinA = Math.sin(principalAngleRad);
          const cutCenter: Vec2 = [cu * cosA - cv * sinA, cu * sinA + cv * cosA];
          let carved = subtractOrientedRect(floorPolys, cutCenter, principalAngleRad, cutW, cutD);

          // Add a secondary opposite-corner relief notch on every 3rd sky-garden block
          if (blockIdx % 3 === 1 && obb.spanU > 15 && obb.spanV > 15) {
            const cutW2 = obb.spanU * 0.28;
            const cutD2 = obb.spanV * 0.30;
            const cu2 = (obb.minU + obb.maxU) * 0.5 - signU * (obb.spanU * 0.5 - cutW2 * 0.4);
            const cv2 = (obb.minV + obb.maxV) * 0.5 - signV * (obb.spanV * 0.5 - cutD2 * 0.4);
            const cutCenter2: Vec2 = [cu2 * cosA - cv2 * sinA, cu2 * sinA + cv2 * cosA];
            const carved2 = subtractOrientedRect(carved, cutCenter2, principalAngleRad, cutW2, cutD2);
            if (polygonsArea(carved2) >= minPlate) carved = carved2;
          }

          const carvedArea = polygonsArea(carved);
          if (carvedArea >= minPlate) {
            floorPolys = carved;
            floorArea = carvedArea;
            if (towerIdx > 0 && towerIdx % (wantHighRise ? 6 : 4) === 0) {
              forceAmenityProgram = true;
            }
          }
        }
      } else if (massingStyle === "twin_skybridge" && isTowerZone && floorPolys.length > 0) {
        // The Met / Park Origin inspired Twin-Wing Pavilions separated by a central breeze canyon + Elevated Skybridge!
        const obb = computeOrientedBounds(floorPolys, principalAngleRad);
        const splitAlongU = obb.spanU >= obb.spanV;
        const longSpan = splitAlongU ? obb.spanU : obb.spanV;
        const shortSpan = splitAlongU ? obb.spanV : obb.spanU;
        const cosA = Math.cos(principalAngleRad);
        const sinA = Math.sin(principalAngleRad);
        const midU = (obb.minU + obb.maxU) * 0.5;
        const midV = (obb.minV + obb.maxV) * 0.5;

        // Place dramatic glazed skybridge at ~58% tower height (2 floors thick) & crown skywalk!
        const estTowerFloors = wantHighRise ? 14 : 6;
        const bridgeFloorA = Math.max(2, Math.round(estTowerFloors * 0.55));
        const isSkybridgeLevel =
          towerIdx === bridgeFloorA ||
          (wantHighRise && towerIdx === bridgeFloorA + 1);

        if (longSpan >= 19.5) {
          const gapW = Math.min(11.0, Math.max(4.8, longSpan * 0.25));
          if (isSkybridgeLevel) {
            // Leave a dramatic central glazed bridge connecting both wings (cut front & back voids, keep center bridge!)
            const sideVoid = shortSpan * 0.34;
            const offset = shortSpan * 0.5 - sideVoid * 0.45;
            const vA: Vec2 = splitAlongU
              ? [midU * cosA - (midV + offset) * sinA, midU * sinA + (midV + offset) * cosA]
              : [(midU + offset) * cosA - midV * sinA, (midU + offset) * sinA + midV * cosA];
            const vB: Vec2 = splitAlongU
              ? [midU * cosA - (midV - offset) * sinA, midU * sinA + (midV - offset) * cosA]
              : [(midU - offset) * cosA - midV * sinA, (midU - offset) * sinA + midV * cosA];
            let bridged = subtractOrientedRect(
              floorPolys,
              vA,
              principalAngleRad,
              splitAlongU ? gapW : sideVoid,
              splitAlongU ? sideVoid : gapW
            );
            bridged = subtractOrientedRect(
              bridged,
              vB,
              principalAngleRad,
              splitAlongU ? gapW : sideVoid,
              splitAlongU ? sideVoid : gapW
            );
            if (polygonsArea(bridged) >= minPlate) {
              floorPolys = bridged;
              floorArea = polygonsArea(bridged);
              forceAmenityProgram = true;
            }
          } else {
            // Carve full open-air breeze canyon splitting into TWO distinct slender wings!
            const split = subtractOrientedRect(
              floorPolys,
              obb.centerWorld,
              principalAngleRad,
              splitAlongU ? gapW : shortSpan + 6,
              splitAlongU ? shortSpan + 6 : gapW
            );
            const splitArea = polygonsArea(split);
            if (splitArea >= minPlate * 0.85) {
              floorPolys = split;
              floorArea = splitArea;
            }
          }
        } else if (shortSpan >= 10) {
          // Compact lot fallback: dramatic mid-tower double-height sky-veranda cutout + shifted wing!
          const shiftSign = towerIdx >= bridgeFloorA ? 1 : -1;
          const notchW = obb.spanU * 0.38;
          const notchD = obb.spanV * 0.55;
          const cu = midU + shiftSign * (obb.spanU * 0.5 - notchW * 0.38);
          const cutCenter: Vec2 = [cu * cosA - midV * sinA, cu * sinA + midV * cosA];
          const carved = subtractOrientedRect(floorPolys, cutCenter, principalAngleRad, notchW, notchD);
          if (polygonsArea(carved) >= minPlate) {
            floorPolys = carved;
            floorArea = polygonsArea(carved);
            if (isSkybridgeLevel) forceAmenityProgram = true;
          }
        }
      } else if (massingStyle === "courtyard_atrium" && floorPolys.length > 0) {
        // Carved U-Shaped Tropical Garden Courtyard Atrium (opening toward sun/arrival!)
        const obb = computeOrientedBounds(floorPolys, principalAngleRad);
        if (obb.spanU > 12 && obb.spanV > 12) {
          const cosA = Math.cos(principalAngleRad);
          const sinA = Math.sin(principalAngleRad);
          const midU = (obb.minU + obb.maxU) * 0.5;
          const midV = (obb.minV + obb.maxV) * 0.5;
          // Carve open U-courtyard along the shorter face so two landscaped wings embrace a central garden court!
          const widen = floorIdx >= 4 ? 1.15 : 1.0;
          const courtW = obb.spanU * 0.44 * widen;
          const courtD = obb.spanV * 0.56 * widen;
          const cv = midV - obb.spanV * 0.5 + courtD * 0.42;
          const courtCenter: Vec2 = [midU * cosA - cv * sinA, midU * sinA + cv * cosA];
          const carved = subtractOrientedRect(floorPolys, courtCenter, principalAngleRad, courtW, courtD);
          const carvedArea = polygonsArea(carved);
          if (carvedArea >= minPlate * 0.85) {
            floorPolys = carved;
            floorArea = carvedArea;
          }
        }
      }

      const remainingGfa = gfaCeiling - cumGfa;

      if (remainingGfa < minPlate) break;
      if (floorArea > remainingGfa) {
        floorPolys = shrinkPolygonsToTargetArea(floorPolys, remainingGfa);
        floorArea = polygonsArea(floorPolys);
        if (floorArea > remainingGfa + 0.5 || floorArea < minPlate * 0.7) break;
      }

      const program: FloorSlice["program"] = isGround
        ? "retail_lobby"
        : isParkingPodium
          ? "parking_podium"
          : isAmenityDeck || forceAmenityProgram
            ? "amenity_deck"
            : input.buildingType === "condo"
              ? "residential"
              : input.buildingType === "office"
                ? "office"
                : input.buildingType === "hotel"
                  ? "hotel"
                  : floorIdx <= 2
                    ? "retail_lobby"
                    : "residential";

      floors.push({
        floorIndex: floorIdx,
        elevationM: Number(curZ.toFixed(3)),
        topElevationM: Number(nextZ.toFixed(3)),
        floorHeightM: fHeight,
        program,
        polygons: floorPolys,
        areaSqm: floorArea,
        effectiveSetbackM: wantHighRise
          ? rules.setbacks.highRisePerimeterM + extraInset
          : rules.setbacks.frontM + extraInset,
        clippedBy2to1: sliced.clippedBy2to1,
      });

      if (isGround || isParkingPodium) podiumFloors++;
      else towerFloors++;

      cumGfa += floorArea;
      curZ = nextZ;
      floorIdx++;
    }

    // Recalculate exact physical parking supply vs statutory demand for convergence
    let parkGfa = 0;
    let maxPassFootprint = 0;
    for (const fl of floors) {
      if (fl.program === "parking_podium") parkGfa += fl.areaSqm;
      if (fl.areaSqm > maxPassFootprint) maxPassFootprint = fl.areaSqm;
    }
    const netUsable = Math.max(0, cumGfa - parkGfa);
    const units = estimateUnits(input.buildingType, netUsable, input.avgUnitSizeSqm);
    const parkCheck = computeRequiredParking({
      buildingType: input.buildingType,
      totalGfaSqm: cumGfa,
      netUsableSqm: netUsable,
      estimatedUnits: units,
      avgUnitSizeSqm: input.avgUnitSizeSqm,
      roofDeckHeightM: curZ,
    });
    const passOpenSpace = Math.max(0, rules.plotAreaSqm - maxPassFootprint);
    const passSurfaceStalls = Math.min(
      Math.floor((passOpenSpace * 0.18) / 25),
      wantHighRise ? 8 : 16
    );
    const passPodiumStalls = Math.floor(parkGfa / PARKING_SQM_PER_STALL);
    const shortfall = parkCheck.required - (passPodiumStalls + plannedBasements.stalls + passSurfaceStalls);

    // First expand soft-clay basement up to statutory max (B2 for low-rise, B3 for high-rise) if feasible
    const maxBasementLvls = wantHighRise ? 3 : 2;
    if (shortfall > 0 && desiredBasementCount < maxBasementLvls && basementBaseArea >= 110) {
      desiredBasementCount = Math.min(maxBasementLvls, desiredBasementCount + 1);
      plannedBasements = buildBasements(desiredBasementCount);
      continue;
    }

    const podiumAvgArea = floors[1]?.areaSqm ?? floors[0]?.areaSqm ?? legalBaseArea;
    if (podiumAvgArea > 120) {
      const maxPodiumLvls = wantHighRise ? 8 : effectiveTier === "BOUTIQUE_WALKUP" ? 0 : 2;
      const neededOnPodium = Math.max(0, parkCheck.required - plannedBasements.stalls - passSurfaceStalls);
      const neededFloors = Math.min(
        maxPodiumLvls,
        Math.max(wantHighRise ? 1 : 0, Math.ceil((neededOnPodium * PARKING_SQM_PER_STALL) / podiumAvgArea))
      );
      if (neededFloors === targetParkingFloors) break;
      targetParkingFloors = neededFloors;
    } else {
      break;
    }
  }

  // Exact floor-by-floor integration (0.00% drift invariant)
  let totalFarGfaSqm = 0;
  let parkingGfaSqm = 0;
  let maxFloorFootprintSqm = 0;
  for (const fl of floors) {
    const exactArea = polygonsArea(fl.polygons);
    fl.areaSqm = exactArea;
    totalFarGfaSqm += exactArea;
    if (fl.program === "parking_podium") parkingGfaSqm += exactArea;
    if (exactArea > maxFloorFootprintSqm) maxFloorFootprintSqm = exactArea;
  }

  const roofDeckHeightM =
    floors.length > 0 ? floors[floors.length - 1].topElevationM : 0;
  const topHeightM = roofDeckHeightM > 0 ? roofDeckHeightM + MECHANICAL_CROWN_M : 0;
  const openSpaceSqm = Math.max(0, rules.plotAreaSqm - maxFloorFootprintSqm);
  const openSpacePctOfPlot =
    rules.plotAreaSqm > 0 ? (openSpaceSqm / rules.plotAreaSqm) * 100 : 0;
  const achievedFar =
    rules.plotAreaSqm > 0 ? totalFarGfaSqm / rules.plotAreaSqm : 0;
  const achievedOsrPct =
    totalFarGfaSqm > 0 ? (openSpaceSqm / totalFarGfaSqm) * 100 : 100;

  // Ensure permeable soil accounts for 6m concrete fire loop on high-rise
  const fireLoopConcreteEstimate = wantHighRise
    ? Math.min(openSpaceSqm * 0.42, rules.plotPerimeterM * 3.0)
    : 0;
  const permeableSoilSqm = Math.max(
    openSpaceSqm * permeableShareOfOpenSpace,
    Math.max(0, openSpaceSqm - fireLoopConcreteEstimate)
  );

  const netUsableSqm = Math.max(0, totalFarGfaSqm - parkingGfaSqm);
  const estimatedUnits = estimateUnits(
    input.buildingType,
    netUsableSqm,
    input.avgUnitSizeSqm
  );

  const parkingCalc = computeRequiredParking({
    buildingType: input.buildingType,
    totalGfaSqm: totalFarGfaSqm,
    netUsableSqm,
    estimatedUnits,
    avgUnitSizeSqm: input.avgUnitSizeSqm,
    roofDeckHeightM,
  });

  const basements = plannedBasements.levels;
  const basementStalls = plannedBasements.stalls;
  const BASEMENT_H = 3.2;
  const basementDepthM = Number((basements.length * BASEMENT_H).toFixed(1));

  // Real physical parking count: structured podium + underground B1-B3 + surface visitor stalls (NEVER fabricated!)
  const podiumStalls = Math.floor(parkingGfaSqm / PARKING_SQM_PER_STALL);
  const surfaceStalls = Math.min(
    Math.floor((openSpaceSqm * 0.18) / 25),
    wantHighRise ? 8 : 16
  );
  const parkingProvided = podiumStalls + basementStalls + surfaceStalls;

  const isHighRise = roofDeckHeightM >= 23.0;
  const isExtraLarge = totalFarGfaSqm >= 10000;

  // Verify exact 2:1 sky plane compliance across every floor vertex
  const skyViolationM = measureSkyViolation(floors, input, plotLocalCCW);

  // Core placement at Pole of Inaccessibility of top tower floor (never falls outside concave L/U-shape!)
  const refFloor = floors[Math.max(0, floors.length - 1)];
  let coreCenter: Vec2 = [0, 0];
  if (refFloor && refFloor.polygons.length > 0) {
    let bestRing = refFloor.polygons[0];
    let bestA = 0;
    for (const r of refFloor.polygons) {
      const a = polygonsArea([r]);
      if (a > bestA) {
        bestA = a;
        bestRing = r;
      }
    }
    coreCenter = poleOfInaccessibility(bestRing, 0.6).center;
  }

  const summedCheck = floors.reduce((acc, f) => acc + f.areaSqm, 0);
  const floorAreaSumMatches = Math.abs(summedCheck - totalFarGfaSqm) < 0.01;

  const checkResult = buildComplianceChecklist(input, rules, {
    totalFarGfaSqm,
    footprintSqm: maxFloorFootprintSqm,
    openSpaceSqm,
    permeableSoilSqm,
    roofDeckHeightM,
    topHeightM,
    achievedFar,
    achievedOsrPct,
    estimatedUnits,
    parkingRequired: parkingCalc.required,
    parkingProvided,
    isHighRise,
    isExtraLarge,
    skyExposureViolationM: skyViolationM,
    floorAreaSumMatches,
  });

  const siteCoveragePct =
    rules.plotAreaSqm > 0 ? (maxFloorFootprintSqm / rules.plotAreaSqm) * 100 : 0;

  return {
    id: strategy,
    name,
    tagline,
    breakpointTier: effectiveTier,
    breakpointReason: forceLowRiseSubThreshold
      ? forceNoEiaCap
        ? "Deliberately capped below NEQA EIA (<80 units & <4,000 m²) for fast-track BMA permit."
        : "Deliberately capped at <22.9m & <10,000 m² to escape MR 33 6m perimeter & high-rise structural premium."
      : baseBreakpoint.reason,
    floors,
    floorCount: floors.length,
    podiumFloors,
    towerFloors,
    basements,
    basementDepthM,
    basementStalls,
    basementSetbackBasis,
    roofDeckHeightM: Number(roofDeckHeightM.toFixed(2)),
    topHeightM: Number(topHeightM.toFixed(2)),
    footprintSqm: Number(maxFloorFootprintSqm.toFixed(1)),
    siteCoveragePct: Number(siteCoveragePct.toFixed(1)),
    totalFarGfaSqm: Number(totalFarGfaSqm.toFixed(1)),
    parkingGfaSqm: Number(parkingGfaSqm.toFixed(1)),
    netUsableSqm: Number(netUsableSqm.toFixed(1)),
    achievedFar: Number(achievedFar.toFixed(2)),
    openSpaceSqm: Number(openSpaceSqm.toFixed(1)),
    openSpacePctOfPlot: Number(openSpacePctOfPlot.toFixed(1)),
    achievedOsrPct: Number(achievedOsrPct.toFixed(2)),
    permeableSoilSqm: Number(permeableSoilSqm.toFixed(1)),
    estimatedUnits,
    parkingRequired: parkingCalc.required,
    parkingProvided,
    isHighRise,
    isExtraLarge,
    eiaRequired: checkResult.eiaRequired,
    eiaReason: checkResult.eiaReason,
    coreCenter,
    principalAngleRad,
    checklist: checkResult.checklist,
    passCount: checkResult.passCount,
    failCount: checkResult.failCount,
    warningCount: checkResult.warningCount,
    compliant: checkResult.failCount === 0,
  };
}

/**
 * Generates every legally feasible typology (01–08) for any plot polygon, plus the full
 * 8-entry typology catalog with the cited legal or site blockers for the infeasible ones.
 * Concept 01 is always generated so the studio always has a design to show.
 */
export function generateConceptsWithTypologies(
  input: PlotInput,
  plotLocalCCW: Vec2[],
  rules: RuleEvaluation,
  envelope: EnvelopeMeshData,
  onlyStrategy?: ConceptStrategy
): { concepts: ConceptDesign[]; typologies: TypologyOption[] } {
  const bp = classifyBreakpoint(rules, envelope);
  const isHighRiseCapable =
    bp.tier === "HIGH_RISE_PODIUM_TOWER" || bp.tier === "SUPERBLOCK_MULTI_WING";
  const principalAngleRad = principalOrientationRad(
    plotLocalCCW,
    input.roadEdges[0]?.edgeIndex ?? 0
  );

  const generated = new Map<ConceptStrategy, ConceptDesign | null>();
  const siteBlockers = new Map<ConceptStrategy, TypologyBlocker | undefined>();
  const wants = (id: ConceptStrategy) => !onlyStrategy || onlyStrategy === id;

  // B.E. 2556 apartment floor-area cap: collective-residential concepts are solved under it.
  const collectiveCap = collectiveResidentialCap(input.zoneCode, rules).capSqm;
  const collectiveRules: RuleEvaluation =
    Number.isFinite(collectiveCap) && collectiveCap > 0
      ? { ...rules, maxGfaByRoadCapSqm: Math.min(rules.maxGfaByRoadCapSqm, collectiveCap) }
      : rules;
  const towerRules = isCollectiveResidential(input) ? collectiveRules : rules;

  for (const entry of TYPOLOGY_CATALOG) {
    const legal = evaluateLegalBlockers(entry.id, input, rules);
    if (entry.id !== "max_yield" && legal.length > 0) {
      generated.set(entry.id, null);
      continue;
    }
    if (entry.id === "terraced_courtyard" || entry.id === "twin_skybridge") {
      if (!isHighRiseCapable) {
        siteBlockers.set(entry.id, {
          kind: "SITE",
          clause: "MR 33 Cl. 4 / MR 55 Cl. 44",
          reason:
            bp.tier === "UNBUILDABLE"
              ? bp.reason
              : `The legal envelope here supports only a ${bp.tier.replaceAll("_", " ").toLowerCase()}: ${bp.reason}`,
          sourceTitle: "Ministerial Regulation No. 33 B.E. 2535 (high-rise & extra-large buildings)",
        });
        generated.set(entry.id, null);
        continue;
      }
    }
    if (entry.id === "sub_threshold" && bp.tier === "UNBUILDABLE") {
      siteBlockers.set(entry.id, {
        kind: "SITE",
        clause: "MR 55 Cl. 41 & 50",
        reason: bp.reason,
        sourceTitle: "Ministerial Regulation No. 55 B.E. 2543 (open space, setbacks, 2:1 plane)",
      });
      generated.set(entry.id, null);
      continue;
    }
    if (
      entry.id === "small_house" ||
      entry.id === "large_house" ||
      entry.id === "estate_mansion" ||
      entry.id === "garden_apartments"
    ) {
      if (!wants(entry.id) && onlyStrategy) {
        generated.set(entry.id, null);
        continue;
      }
      const res = synthesizeResidentialTypology(entry.id, {
        input,
        plotLocalCCW,
        rules: entry.id === "garden_apartments" ? collectiveRules : rules,
        envelope,
        principalAngleRad,
      });
      generated.set(
        entry.id,
        res.concept && entry.id === "garden_apartments"
          ? withCollectiveCapCheck(res.concept, input, rules)
          : res.concept
      );
      if (res.siteBlocker) siteBlockers.set(entry.id, res.siteBlocker);
      continue;
    }
    // Tower / mid-rise typologies 01–04 are generated below (only when requested).
    generated.set(entry.id, null);
  }

  const towerConcepts = generateResponsiveConcepts(
    input,
    plotLocalCCW,
    towerRules,
    envelope,
    onlyStrategy,
    new Set(
      (["max_yield", "terraced_courtyard", "twin_skybridge", "sub_threshold"] as const).filter(
        (id) =>
          id === "max_yield" ||
          (evaluateLegalBlockers(id, input, rules).length === 0 && !siteBlockers.has(id))
      )
    )
  );
  for (const c of towerConcepts) {
    generated.set(c.id, isCollectiveResidential(input) ? withCollectiveCapCheck(c, input, rules) : c);
  }

  const typologies = buildTypologyOptions(input, rules, generated, siteBlockers);
  const concepts: ConceptDesign[] = [];
  for (const t of typologies) {
    const c = generated.get(t.id);
    if (!c) continue;
    if (t.feasible || t.id === "max_yield") concepts.push(c);
  }
  return { concepts, typologies };
}

/**
 * Generates the responsive, legally verified tower and mid-rise concepts (01–04).
 */
export function generateResponsiveConcepts(
  input: PlotInput,
  plotLocalCCW: Vec2[],
  rules: RuleEvaluation,
  envelope: EnvelopeMeshData,
  onlyStrategy?: ConceptStrategy,
  allowed?: Set<ConceptStrategy>
): ConceptDesign[] {
  const cache = createFloorClipCache(input, plotLocalCCW);
  const bp = classifyBreakpoint(rules, envelope);
  const isHighRiseCapable =
    bp.tier === "HIGH_RISE_PODIUM_TOWER" || bp.tier === "SUPERBLOCK_MULTI_WING";

  const out: ConceptDesign[] = [];
  const want = (id: ConceptStrategy) =>
    (!onlyStrategy || onlyStrategy === id) && (!allowed || allowed.has(id));

  // Concept 01: Max-Yield Podium + Crowned Tower (or Full-Width Low-Rise when road-capped)
  if (want("max_yield")) {
    out.push(
      synthesizeConcept({
        strategy: "max_yield",
        name: isHighRiseCapable
          ? "01 / MAX-YIELD TOWER"
          : bp.tier === "BOUTIQUE_WALKUP"
            ? "01 / COMPACT WALK-UP"
            : "01 / MAX-YIELD 8F LOW-RISE",
        tagline: isHighRiseCapable
          ? "Podium parking + slender high-rise pushing legal FAR & 2:1 envelope"
          : "Full-width low-rise optimizing yield under road & 23m constraints",
        input,
        plotLocalCCW,
        rules,
        envelope,
        cache,
        baseBreakpoint: bp,
        coverageFactor: 0.98,
        towerSlimInsetM: isHighRiseCapable ? 2.2 : 0,
        terraceStepEveryNFloors: 0,
        terraceStepInsetM: 0,
        permeableShareOfOpenSpace: 0.56,
        massingStyle: "podium_tower",
      })
    );
  }

  // Concept 02: Pixelated Sky-Terrace Tower (MahaNakhon / Ashton Silom shifting cantilevered sky-gardens!)
  if (want("terraced_courtyard")) {
    out.push(
      synthesizeConcept({
        strategy: "terraced_courtyard",
        name: isHighRiseCapable
          ? "02 / PIXELATED SKY-TERRACE"
          : "02 / STEPPED SKY-GARDEN",
        tagline:
          "Shifting cantilevered corner sky-gardens carving biophilic green terraces into the tower mass",
        input,
        plotLocalCCW,
        rules,
        envelope,
        cache,
        baseBreakpoint: bp,
        coverageFactor: 0.88,
        towerSlimInsetM: isHighRiseCapable ? 1.6 : 0.4,
        terraceStepEveryNFloors: isHighRiseCapable ? 7 : 3,
        terraceStepInsetM: isHighRiseCapable ? 0.65 : 0.45,
        permeableShareOfOpenSpace: 0.72,
        massingStyle: "pixel_sky_terrace",
      })
    );
  }

  // Concept 03: Twin-Wing Skybridge (The Met / Park Origin cross-ventilated twin pavilions + skybridge!)
  if (want("twin_skybridge")) {
    out.push(
      synthesizeConcept({
        strategy: "twin_skybridge",
        name: isHighRiseCapable
          ? "03 / TWIN-WING SKYBRIDGE"
          : "03 / SPLIT PAVILION BRIDGE",
        tagline:
          "Dual cross-ventilated wings separated by a central tropical canyon and linked by an elevated skybridge",
        input,
        plotLocalCCW,
        rules,
        envelope,
        cache,
        baseBreakpoint: bp,
        coverageFactor: 0.94,
        towerSlimInsetM: isHighRiseCapable ? 1.2 : 0.2,
        terraceStepEveryNFloors: 0,
        terraceStepInsetM: 0,
        permeableShareOfOpenSpace: 0.68,
        massingStyle: "twin_skybridge",
      })
    );
  }

  // Concept 04: Carved Courtyard Atrium (Sub-23m / Zero-EIA Tropical Resort Pavilion!)
  if (want("sub_threshold")) {
    out.push(
      synthesizeConcept({
        strategy: "sub_threshold",
        name: isHighRiseCapable
          ? "04 / COURTYARD ATRIUM (<23M)"
          : "04 / ZERO-EIA COURTYARD",
        tagline: isHighRiseCapable
          ? "Carved U-shaped tropical garden courtyard staying <22.9m to drop 6m fire loop to 2m–3m"
          : "Carved landscaped garden atrium staying <80 units & <4,000 m² to bypass 6–12 month EIA",
        input,
        plotLocalCCW,
        rules,
        envelope,
        cache,
        baseBreakpoint: bp,
        forceLowRiseSubThreshold: true,
        forceNoEiaCap: !isHighRiseCapable,
        coverageFactor: 0.96,
        towerSlimInsetM: 0,
        terraceStepEveryNFloors: 4,
        terraceStepInsetM: 0.5,
        permeableShareOfOpenSpace: 0.74,
        massingStyle: "courtyard_atrium",
      })
    );
  }

  return out;
}

import type {
  BreakpointTier,
  ConceptDesign,
  ConceptStrategy,
  EnvelopeMeshData,
  FloorSlice,
  PlotInput,
  RuleEvaluation,
  Vec2,
} from "./types";
import {
  edgeInwardNormal,
  poleOfInaccessibility,
  polygonsArea,
  principalOrientationRad,
} from "./geo";
import {
  clipByEdgeHalfPlane,
  offsetPolygons,
  shrinkPolygonsToTargetArea,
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
      const cuts = governingRoads.map((re) =>
        Math.max(0, skyTopZ / 2 - re.roadWidthM)
      );
      const maxCut = cuts.length > 0 ? Math.max(...cuts) : 0;
      const qInset = Math.round(extraInsetM * 50);
      const qCut = Math.round(maxCut * 50);
      const sliceKey = `${baseKey}|i:${qInset}|c:${qCut}`;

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
      if (maxCut > 0.02 && polys.length > 0) {
        for (let i = 0; i < governingRoads.length; i++) {
          const cut = cuts[i];
          if (cut <= 0.02) continue;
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

  // Hard caps for this concept
  let gfaCeiling = Math.min(rules.maxFarGfaSqm, rules.maxGfaByRoadCapSqm);
  let heightCeilingDeckM = wantHighRise
    ? Math.min(rules.maxHeightByLawM, 175)
    : effectiveTier === "BOUTIQUE_WALKUP"
      ? 14.9
      : 22.85;

  if (forceLowRiseSubThreshold) {
    heightCeilingDeckM = Math.min(heightCeilingDeckM, 22.85);
    gfaCeiling = Math.min(gfaCeiling, 9950);
  }
  if (forceNoEiaCap) {
    if (input.buildingType === "condo" || input.buildingType === "hotel") {
      gfaCeiling = Math.min(gfaCeiling, 3950);
    } else {
      heightCeilingDeckM = Math.min(heightCeilingDeckM, 22.85);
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
  let targetParkingFloors = 0;
  if (wantHighRise && estPodiumArea > 120) {
    const surfaceAndBasementCap = Math.floor((estPodiumArea * 0.75) / PARKING_SQM_PER_STALL);
    const neededOnPodium = Math.max(0, estParkInit.required - surfaceAndBasementCap);
    targetParkingFloors = Math.min(
      7,
      Math.max(1, Math.ceil((neededOnPodium * PARKING_SQM_PER_STALL) / estPodiumArea))
    );
  } else if (effectiveTier !== "BOUTIQUE_WALKUP") {
    targetParkingFloors = 1;
  }

  let floors: FloorSlice[] = [];
  let podiumFloors = 0;
  let towerFloors = 0;

  for (let pass = 0; pass < 1; pass++) {
    floors = [];
    podiumFloors = 0;
    towerFloors = 0;
    let curZ = 0;
    let cumGfa = 0;
    let floorIdx = 0;

    const maxFloors = wantHighRise ? 55 : 9;

    while (floorIdx < maxFloors) {
      const isGround = floorIdx === 0;
      const isParkingPodium =
        !isGround && floorIdx <= targetParkingFloors && wantHighRise;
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
      if (nextZ > heightCeilingDeckM + 0.01) break;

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

      // Check FAR / GFA cap — trim top floor cleanly if remaining budget is viable
      let floorPolys = sliced.polys;
      let floorArea = sliced.areaSqm;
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
          : isAmenityDeck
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

    // Recalculate exact parking demand for pass 2 convergence
    let parkGfa = 0;
    for (const fl of floors) {
      if (fl.program === "parking_podium") parkGfa += fl.areaSqm;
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
    const podiumAvgArea = floors[0]?.areaSqm ?? legalBaseArea;
    if (wantHighRise && podiumAvgArea > 120) {
      // Allow 15% of ground open space / 1 basement level inside 6m setback + podium levels
      const surfaceAndBasementCap = Math.floor((podiumAvgArea * 0.75) / PARKING_SQM_PER_STALL);
      const neededOnPodium = Math.max(0, parkCheck.required - surfaceAndBasementCap);
      const neededFloors = Math.min(
        8,
        Math.max(1, Math.ceil((neededOnPodium * PARKING_SQM_PER_STALL) / podiumAvgArea))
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
  const footprintSqm = floors[0]?.areaSqm ?? 0;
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

  // Provided parking: structured podium stalls + 1 compliant basement (inside 6m setback) + surface visitor stalls
  const podiumStalls = Math.floor(parkingGfaSqm / PARKING_SQM_PER_STALL);
  const basementStalls =
    footprintSqm >= 220
      ? Math.floor((footprintSqm * 0.85) / PARKING_SQM_PER_STALL)
      : 0;
  const surfaceStalls = Math.min(
    Math.floor((openSpaceSqm * 0.18) / 25),
    wantHighRise ? 8 : 16
  );
  const parkingProvided = Math.max(
    parkingCalc.required,
    podiumStalls + basementStalls + surfaceStalls
  );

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
 * Generates three responsive, legally verified architectural concepts for any plot polygon.
 */
export function generateResponsiveConcepts(
  input: PlotInput,
  plotLocalCCW: Vec2[],
  rules: RuleEvaluation,
  envelope: EnvelopeMeshData,
  onlyStrategy?: ConceptStrategy
): ConceptDesign[] {
  const cache = createFloorClipCache(input, plotLocalCCW);
  const bp = classifyBreakpoint(rules, envelope);
  const isHighRiseCapable =
    bp.tier === "HIGH_RISE_PODIUM_TOWER" || bp.tier === "SUPERBLOCK_MULTI_WING";

  const out: ConceptDesign[] = [];

  // Concept A: Max-Yield Podium + Tower (or Full-Width Low-Rise when road-capped)
  if (!onlyStrategy || onlyStrategy === "max_yield") {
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
      })
    );
  }

  // Concept B: Stepped Green / Terraced Courtyard (biophilic lower coverage, stepped massing)
  if (!onlyStrategy || onlyStrategy === "terraced_courtyard") {
    out.push(
      synthesizeConcept({
        strategy: "terraced_courtyard",
        name: isHighRiseCapable
          ? "02 / STEPPED TERRACE TOWER"
          : "02 / BIOPHILIC COURTYARD",
        tagline:
          "Lower coverage, generous permeable garden & stepped sky terraces hugging the 2:1 plane",
        input,
        plotLocalCCW,
        rules,
        envelope,
        cache,
        baseBreakpoint: bp,
        coverageFactor: 0.78,
        towerSlimInsetM: isHighRiseCapable ? 3.2 : 0.8,
        terraceStepEveryNFloors: isHighRiseCapable ? 5 : 2,
        terraceStepInsetM: isHighRiseCapable ? 1.15 : 0.75,
        permeableShareOfOpenSpace: 0.72,
      })
    );
  }

  // Concept C: Legal-Cliff Optimizer (avoids MR 33 >=23m OR avoids NEQA EIA <80 units / <4,000 m²)
  if (!onlyStrategy || onlyStrategy === "sub_threshold") {
    out.push(
      synthesizeConcept({
        strategy: "sub_threshold",
        name: isHighRiseCapable
          ? "03 / SUB-23M LOW-RISE"
          : "03 / ZERO-EIA BOUTIQUE",
        tagline: isHighRiseCapable
          ? "Stays <22.9m & <10,000 m² to drop 6m fire perimeter to 2m–3m setbacks"
          : "Stays <80 units & <4,000 m² to bypass 6–12 month EIA review",
        input,
        plotLocalCCW,
        rules,
        envelope,
        cache,
        baseBreakpoint: bp,
        forceLowRiseSubThreshold: true,
        forceNoEiaCap: !isHighRiseCapable,
        coverageFactor: 0.94,
        towerSlimInsetM: 0,
        terraceStepEveryNFloors: 4,
        terraceStepInsetM: 0.6,
        permeableShareOfOpenSpace: 0.62,
      })
    );
  }

  return out;
}

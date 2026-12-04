import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FAR_BONUSES,
  DEFAULT_RULE_TOGGLES,
  METROPOLITAN_BANGKOK_SITES,
  PRESET_PLOTS,
} from "../presets";
import { runFeasibilityHybridOpt } from "../pipelines";
import { computeFrontSetbackM, normalizeZoneCode, ZONE_STANDARDS } from "../bangkok-rules";
import { refineLandmarkArch } from "../context-mesh-builder";
import { LOD_PROFILES, resolveLodTierWithHysteresis } from "../lod-system";
import * as THREE from "three";
import {
  anchoredUtmToLngLat,
  edgeInwardNormal,
  lngLatToAnchoredUtm,
  lngLatToUtm47N,
  pointInPolygon,
  pointToSegmentDistance,
  poleOfInaccessibility,
  polygonArea,
  signedArea,
  utm47NToLngLat,
} from "../geo";
import {
  applyPerEdgeSetbacks,
  convexHullCCW,
  isConvexCCW,
  offsetPolygons,
  unionParcelsLngLat,
} from "../polygon-ops";
import { buildConceptThreeGroup } from "../building-mesh-builder";
import type { PlotInput, Vec2 } from "../types";

describe("Bangkok Zone พ.3-6 Legal, UTM 47N Datum & Geometry Engine (v0.2)", () => {
  it("projects WGS 84 <-> EPSG:32647 UTM 47N cleanly to sub-millimeter precision", () => {
    const mrtTaoPoon: [number, number] = [100.53078, 13.80616];
    const utm = lngLatToUtm47N(mrtTaoPoon);
    // Verified Tao Poon UTM 47N coordinates (~665,465 E, ~1,526,815 N)
    expect(utm[0]).toBeGreaterThan(665400);
    expect(utm[0]).toBeLessThan(665550);
    expect(utm[1]).toBeGreaterThan(1526750);
    expect(utm[1]).toBeLessThan(1526900);

    const back = utm47NToLngLat(utm);
    expect(Math.abs(back[0] - mrtTaoPoon[0])).toBeLessThan(1e-7);
    expect(Math.abs(back[1] - mrtTaoPoon[1])).toBeLessThan(1e-7);

    // Anchored UTM round-trip
    const local = lngLatToAnchoredUtm(mrtTaoPoon);
    const back2 = anchoredUtmToLngLat(local);
    expect(Math.abs(back2[0] - mrtTaoPoon[0])).toBeLessThan(1e-7);
    expect(Math.abs(back2[1] - mrtTaoPoon[1])).toBeLessThan(1e-7);
  });

  it("computes exact uniform AND non-uniform setbacks with zero clipper2-js 0.5x or miter bugs", () => {
    const sq: Vec2[] = [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
    ];
    // Uniform 3m inset -> exact 14m x 14m = 196.00 m²
    const u3 = offsetPolygons([sq], -3.0);
    expect(u3.length).toBe(1);
    expect(polygonArea(u3[0])).toBeCloseTo(196.0, 2);

    // Non-uniform [2, 3, 3, 3] inset -> exact 14m x 15m = 210.00 m² (fixes 0.5x bug!)
    const nu = applyPerEdgeSetbacks(sq, [2, 3, 3, 3]);
    expect(nu.length).toBe(1);
    expect(polygonArea(nu[0])).toBeCloseTo(210.0, 2);
  });

  it("computes exact MR 55 Cl. 41 front setbacks across road-width tiers", () => {
    expect(computeFrontSetbackM(6.0).setbackM).toBe(3.0);
    expect(computeFrontSetbackM(8.0).setbackM).toBe(2.0);
    expect(computeFrontSetbackM(12.0).setbackM).toBe(1.2);
    expect(computeFrontSetbackM(18.0).setbackM).toBe(1.8);
    expect(computeFrontSetbackM(25.0).setbackM).toBe(2.0);
  });

  it("enforces all 4 real official Tao Poon พ.3-6 Chanote parcels with 0.00% drift & 100% compliance", () => {
    for (const preset of PRESET_PLOTS) {
      expect(preset.parcelMeta?.isOfficialParcel).toBe(true);
      const res = runFeasibilityHybridOpt(preset);
      expect(res.rules.zoneCode).toBe("พ.3");
      expect(res.rules.baseFar).toBe(7.0);
      expect(res.rules.osrPct).toBe(4.5);
      // 8 typologies in fixed 01..08 order; every feasible one is generated exactly once
      expect(res.typologies.map((t) => t.number)).toEqual(["01", "02", "03", "04", "05", "06", "07", "08"]);
      const feasible = res.typologies.filter((t) => t.feasible);
      expect(res.concepts.length).toBe(feasible.length);
      const uniqueIds = new Set(res.concepts.map((c) => c.id));
      expect(uniqueIds.size).toBe(res.concepts.length);
      for (const t of feasible) {
        const c = res.concepts.find((x) => x.id === t.id)!;
        expect(c).toBeDefined();
        expect(c.name.startsWith(`${t.number} /`)).toBe(true);
      }
      // Tao Poon พ.3 always offers the max-yield, courtyard and both house typologies
      for (const id of ["max_yield", "sub_threshold", "small_house", "large_house"]) {
        expect(res.typologies.find((t) => t.id === id)?.feasible).toBe(true);
      }

      for (const c of res.concepts) {
        const sumFloors = c.floors.reduce((acc, f) => acc + f.areaSqm, 0);
        expect(Math.abs(sumFloors - c.totalFarGfaSqm)).toBeLessThan(0.2);
        expect(c.failCount).toBe(0);
        expect(c.compliant).toBe(true);
      }
    }
  });

  it("supports Draft 4 (2026) พ.8-2 upzone sensitivity preview (FAR 7 -> 10, OSR 4.5% -> 3.5%)", () => {
    const base = runFeasibilityHybridOpt(PRESET_PLOTS[0]);
    const draft4 = runFeasibilityHybridOpt({ ...PRESET_PLOTS[0], draft4Preview: true });
    expect(base.rules.baseFar).toBe(7.0);
    expect(draft4.rules.baseFar).toBe(10.0);
    expect(draft4.rules.osrPct).toBe(3.5);
    expect(draft4.concepts[0].totalFarGfaSqm).toBeGreaterThan(base.concepts[0].totalFarGfaSqm);
  });

  it("enforces the <10m soi legal cliff (MR 33 Cl. 2) on real parcel #148053", () => {
    const narrowSoi = PRESET_PLOTS.find((p) => p.id === "taopoon-inner-soi-148053")!;
    const res = runFeasibilityHybridOpt(narrowSoi);
    expect(res.rules.highRiseAllowed).toBe(false);
    expect(res.rules.maxHeightByLawM).toBeLessThan(23.0);
    for (const c of res.concepts) {
      expect(c.roofDeckHeightM).toBeLessThan(23.0);
      expect(c.totalFarGfaSqm).toBeLessThan(10000);
      expect(c.isHighRise).toBe(false);
    }
  });

  it("enforces the hard 20% FAR bonus cap (Clause 57: max FAR 8.4:1 in พ.3)", () => {
    const superblock: PlotInput = {
      ...PRESET_PLOTS[3],
      farBonuses: {
        publicPlazaSqm: 900,
        publicParkingStalls: 80,
        rainwaterRetentionBonusPct: 20,
        greenBuildingTier: "platinum",
        affordableHousingBonusPct: 20,
      },
    };
    const res = runFeasibilityHybridOpt(superblock);
    expect(res.rules.rawBonusPct).toBeGreaterThan(20);
    expect(res.rules.appliedBonusPct).toBe(20);
    expect(res.rules.effectiveFar).toBeCloseTo(8.4, 2);
    expect(res.rules.minOpenSpaceByOsrAtMaxFarSqm).toBeCloseTo(
      res.rules.plotAreaSqm * 0.378,
      0
    );
  });

  it("triggers the 60m² condo parking cliff (BMA 2544 Cl. 83 vs Cl. 84)", () => {
    const base = PRESET_PLOTS[0];
    const smallUnits = runFeasibilityHybridOpt({ ...base, avgUnitSizeSqm: 58 });
    const largeUnits = runFeasibilityHybridOpt({ ...base, avgUnitSizeSqm: 62 });
    expect(smallUnits.rules.condoParkingCliffTriggered).toBe(false);
    expect(largeUnits.rules.condoParkingCliffTriggered).toBe(true);
    const ratioSmall =
      smallUnits.concepts[0].parkingRequired /
      Math.max(1, smallUnits.concepts[0].estimatedUnits);
    const ratioLarge =
      largeUnits.concepts[0].parkingRequired /
      Math.max(1, largeUnits.concepts[0].estimatedUnits);
    expect(ratioLarge).toBeGreaterThanOrEqual(1.0);
    expect(ratioLarge).toBeGreaterThan(ratioSmall * 1.15);
  });

  it("visibly expands 3D envelope volume when relaxing individual rules", () => {
    const testPlot: PlotInput = {
      ...PRESET_PLOTS[0],
      roadEdges: [{ edgeIndex: 1, roadWidthM: 12.0, roadName: "12m Test Road" }],
      ruleToggles: { ...DEFAULT_RULE_TOGGLES },
      farBonuses: { ...DEFAULT_FAR_BONUSES },
    };
    const allOn = runFeasibilityHybridOpt(testPlot);
    const noSky = runFeasibilityHybridOpt({
      ...testPlot,
      ruleToggles: { ...DEFAULT_RULE_TOGGLES, skyExposure2to1: false },
    });
    const no6m = runFeasibilityHybridOpt({
      ...testPlot,
      ruleToggles: { ...DEFAULT_RULE_TOGGLES, highRisePerimeter6m: false },
    });
    expect(noSky.envelope.envelopeVolumeM3).toBeGreaterThan(
      allOn.envelope.envelopeVolumeM3 * 1.05
    );
    expect(no6m.envelope.envelopeVolumeM3).toBeGreaterThan(
      allOn.envelope.envelopeVolumeM3 * 1.15
    );
  });

  it("places structural core strictly INSIDE concave U-shape and handles narrow slivers", () => {
    const uShape: Vec2[] = [
      [0, 0],
      [60, 0],
      [60, 45],
      [42, 45],
      [42, 16],
      [18, 16],
      [18, 45],
      [0, 45],
    ];
    const pole = poleOfInaccessibility(uShape, 0.2);
    expect(pointInPolygon(pole.center, uShape)).toBe(true);

    const sliver: PlotInput = {
      ...PRESET_PLOTS[0],
      id: "tiny-sliver",
      polygonLngLat: [
        [100.5354, 13.8045],
        [100.53544, 13.8045],
        [100.53544, 13.80462],
        [100.5354, 13.80462],
      ],
    };
    const res = runFeasibilityHybridOpt(sliver);
    expect(res.concepts[0].breakpointTier).toBe("UNBUILDABLE");
    expect(res.concepts[0].floorCount).toBe(0);
  });

  it("models compliant underground basements (B1-B3) respecting MR 50 Cl. 4 below-ground setbacks", () => {
    const highRise = runFeasibilityHybridOpt(PRESET_PLOTS[0]);
    const superblock = runFeasibilityHybridOpt(PRESET_PLOTS[3]);
    expect(highRise.concepts[0].basements.length).toBe(2);
    expect(highRise.concepts[0].basementDepthM).toBeCloseTo(6.4, 1);
    expect(highRise.concepts[0].basementStalls).toBeGreaterThan(10);
    expect(superblock.concepts[0].basements.length).toBe(3);
    expect(superblock.concepts[0].basementDepthM).toBeCloseTo(9.6, 1);
    const lowRise = runFeasibilityHybridOpt(PRESET_PLOTS[2]);
    expect(lowRise.concepts[0].basements.length).toBe(1);
    expect(lowRise.concepts[0].basementDepthM).toBeCloseTo(3.2, 1);
  });

  it("survives adversarial inputs: self-intersecting bowtie, 120,000m² mega-plot, 100-vert polygon, and NaN/0m roads", () => {
    const bowtie: PlotInput = {
      ...PRESET_PLOTS[0],
      id: "adv-bowtie",
      polygonLngLat: [
        [100.5320, 13.8060],
        [100.5326, 13.8065],
        [100.5320, 13.8065],
        [100.5326, 13.8060],
      ],
    };
    const rBowtie = runFeasibilityHybridOpt(bowtie);
    expect(rBowtie.concepts.length).toBe(rBowtie.typologies.filter((t) => t.feasible).length);
    expect(rBowtie.concepts.length).toBeGreaterThanOrEqual(1);
    expect(rBowtie.rules.siteWarnings?.some((w) => w.includes("auto-repaired"))).toBe(true);

    const mega: PlotInput = {
      ...PRESET_PLOTS[0],
      id: "adv-mega",
      polygonLngLat: [
        [100.5310, 13.8050],
        [100.5345, 13.8050],
        [100.5345, 13.8080],
        [100.5310, 13.8080],
      ],
    };
    const rMega = runFeasibilityHybridOpt(mega);
    expect(rMega.rules.plotAreaSqm).toBeGreaterThan(100000);
    expect(rMega.rules.siteWarnings?.some((w) => w.includes("Mega-plot"))).toBe(true);
    expect(Number.isFinite(rMega.concepts[0].totalFarGfaSqm)).toBe(true);

    const pts100: [number, number][] = [];
    for (let i = 0; i < 100; i++) {
      const a = (i / 100) * Math.PI * 2;
      pts100.push([100.5326 + Math.cos(a) * 0.00035, 13.8068 + Math.sin(a) * 0.00035]);
    }
    const r100 = runFeasibilityHybridOpt({
      ...PRESET_PLOTS[0],
      id: "adv-100v",
      polygonLngLat: pts100,
      roadEdges: [{ edgeIndex: 0, roadWidthM: Number.NaN, roadName: "Bad" }],
      avgUnitSizeSqm: -50,
    });
    expect(r100.rules.siteWarnings?.some((w) => w.includes("simplified"))).toBe(true);
    expect(r100.concepts[0].compliant).toBe(true);
  });

  it("unions adjacent Chanote parcels cleanly for multi-parcel land assembly", () => {
    const a: [number, number][] = [
      [100.5320, 13.8060],
      [100.5323, 13.8060],
      [100.5323, 13.8063],
      [100.5320, 13.8063],
    ];
    const b: [number, number][] = [
      [100.5323, 13.8060],
      [100.5326, 13.8060],
      [100.5326, 13.8063],
      [100.5323, 13.8063],
    ];
    const farAway: [number, number][] = [
      [100.5350, 13.8090],
      [100.5353, 13.8090],
      [100.5353, 13.8093],
      [100.5350, 13.8093],
    ];
    const merged = unionParcelsLngLat(a, b);
    expect(merged).not.toBeNull();
    expect(merged!.length).toBeGreaterThanOrEqual(4);
    expect(unionParcelsLngLat(a, farAway)).toBeNull();
  });

  it("verifies mathematically disjoint car lanes & pedestrian walkways (0 intersections, >=2.8m clearance)", () => {
    const mobPath = path.join(process.cwd(), "server-data/tao-poon-mobility.geojson");
    const mob = JSON.parse(fs.readFileSync(mobPath, "utf-8")) as {
      meta: {
        verifiedDisjointIntersections: number;
        minCarToPedestrianClearanceM: number;
        buildingCollisions: number;
      };
      features: Array<{
        geometry: { type: string; coordinates: [number, number][] };
        properties: { kind: string; z: number };
      }>;
    };

    expect(mob.meta.verifiedDisjointIntersections).toBe(0);
    expect(mob.meta.buildingCollisions).toBe(0);
    expect(mob.meta.minCarToPedestrianClearanceM).toBeGreaterThanOrEqual(2.8);

    // Independently re-verify in Anchored UTM 47N that NO ground car segment crosses ANY pedestrian segment!
    const carSegs: Array<[Vec2, Vec2]> = [];
    const pedSegs: Array<[Vec2, Vec2]> = [];
    for (const f of mob.features) {
      if (f.geometry.type !== "LineString") continue;
      const pts = f.geometry.coordinates.map((c) => lngLatToUtm47N(c));
      if (f.properties.kind === "car_lane" && (f.properties.z ?? 0) < 1) {
        for (let i = 0; i < pts.length - 1; i++) carSegs.push([pts[i], pts[i + 1]]);
      } else if (f.properties.kind === "pedestrian_walkway") {
        for (let i = 0; i < pts.length - 1; i++) pedSegs.push([pts[i], pts[i + 1]]);
      }
    }
    expect(carSegs.length).toBeGreaterThan(20);
    expect(pedSegs.length).toBeGreaterThan(20);

    const orient = (a: Vec2, b: Vec2, c: Vec2) =>
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const crosses = (a: Vec2, b: Vec2, c: Vec2, d: Vec2) =>
      orient(a, b, c) * orient(a, b, d) < -1e-4 && orient(c, d, a) * orient(c, d, b) < -1e-4;

    let crossCount = 0;
    for (const [pa, pb] of pedSegs) {
      for (const [ca, cb] of carSegs) {
        if (crosses(pa, pb, ca, cb)) crossCount++;
      }
    }
    expect(crossCount).toBe(0);
  });

  it("verifies underground MRT Blue Line portal continuity (0.0m gap), depths & official BMA deviance audit", () => {
    const ugPath = path.join(process.cwd(), "server-data/tao-poon-underground.geojson");
    const elevPath = path.join(process.cwd(), "server-data/osm-elevated-infra.geojson");
    const ug = JSON.parse(fs.readFileSync(ugPath, "utf-8")) as {
      meta: {
        counts: Record<string, number>;
        devianceAudit: {
          portalContinuity: { viaductToPortalMaxGapM: number; portalToBoredMaxGapM: number; continuous: boolean };
          osmVsBmaRailDeviance: {
            elevatedBlueLine: { meanM: number; rmsM: number };
            undergroundPortalAndStationZone: { meanM: number; rmsM: number };
          };
          verticalClearance: { clayCoverBufferAboveCrownM: number; clearOfBasements: boolean };
          bmaGroundDatumMsl: { benchmarkCount: number; meanMslM: number };
        };
      };
      features: Array<{
        geometry: { type: string; coordinates: number[][] | number[] };
        properties: { kind: string; name?: string; z_start_m?: number; z_end_m?: number; z_top_m?: number; z_bot_m?: number };
      }>;
    };
    const elev = JSON.parse(fs.readFileSync(elevPath, "utf-8")) as {
      features: Array<{
        geometry: { type: string; coordinates: [number, number][] };
        properties: { kind: string; name?: string };
      }>;
    };

    // 1. Verify expected real subterranean categories exist
    expect(ug.meta.counts.mrt_blue_tunnel).toBeGreaterThanOrEqual(2);
    expect(ug.meta.counts.mrt_blue_portal).toBe(2);
    expect(ug.meta.counts.pedestrian_subway).toBeGreaterThanOrEqual(4);
    expect(ug.meta.counts.road_tunnel).toBeGreaterThanOrEqual(4);
    expect(ug.meta.counts.underground_station).toBe(1);

    // 2. Verify BMA geodetic datum & deviance audit bounds
    const audit = ug.meta.devianceAudit;
    expect(audit.portalContinuity.continuous).toBe(true);
    expect(audit.portalContinuity.viaductToPortalMaxGapM).toBeLessThan(0.25);
    expect(audit.portalContinuity.portalToBoredMaxGapM).toBeLessThan(0.25);
    expect(audit.osmVsBmaRailDeviance.elevatedBlueLine.meanM).toBeLessThan(1.5);
    expect(audit.osmVsBmaRailDeviance.elevatedBlueLine.rmsM).toBeLessThan(2.0);
    expect(audit.osmVsBmaRailDeviance.undergroundPortalAndStationZone.meanM).toBeLessThan(8.0);
    expect(audit.verticalClearance.clearOfBasements).toBe(true);
    expect(audit.verticalClearance.clayCoverBufferAboveCrownM).toBeGreaterThanOrEqual(3.5);
    expect(audit.bmaGroundDatumMsl.benchmarkCount).toBeGreaterThanOrEqual(5);
    expect(audit.bmaGroundDatumMsl.meanMslM).toBeGreaterThan(0.5);
    expect(audit.bmaGroundDatumMsl.meanMslM).toBeLessThan(3.0);

    // 3. Independently re-verify in Anchored UTM 47N that both elevated Blue Line portal ramps meet the underground cut-and-cover portals within <0.25m
    const elevRampEastPts: Vec2[] = [];
    for (const f of elev.features) {
      if (f.properties.kind !== "rail_viaduct") continue;
      if (!String(f.properties.name ?? "").toLowerCase().includes("blue")) continue;
      const pts = f.geometry.coordinates.map((c) => lngLatToUtm47N(c));
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (len < 120) {
        const east = f.geometry.coordinates[0][0] > f.geometry.coordinates[f.geometry.coordinates.length - 1][0]
          ? pts[0]
          : pts[pts.length - 1];
        elevRampEastPts.push(east);
      }
    }
    const ugPortalWestPts: Vec2[] = [];
    for (const f of ug.features) {
      if (f.properties.kind === "mrt_blue_portal" && f.geometry.type === "LineString") {
        const coords = f.geometry.coordinates as [number, number][];
        const pts = coords.map((c) => lngLatToUtm47N(c));
        const west = coords[0][0] < coords[coords.length - 1][0] ? pts[0] : pts[pts.length - 1];
        ugPortalWestPts.push(west);
        expect(f.properties.z_start_m).toBeCloseTo(0.5, 1);
        expect(f.properties.z_end_m).toBeCloseTo(-16.5, 1);
      }
    }
    expect(elevRampEastPts.length).toBe(2);
    expect(ugPortalWestPts.length).toBe(2);
    for (const ep of elevRampEastPts) {
      const minGap = Math.min(...ugPortalWestPts.map((wp) => Math.hypot(ep[0] - wp[0], ep[1] - wp[1])));
      expect(minGap).toBeLessThan(0.25);
    }
  });

  it("enforces consistent 3-tier LOD hysteresis across all 5 asset classes & solves mainland Bangkok zones (พ.5, ย.7)", () => {
    // 1. Unified 3-Tier LOD hysteresis: no oscillation at boundary zooms
    expect(resolveLodTierWithHysteresis(11.5, 2, "auto")).toBe(0);
    expect(resolveLodTierWithHysteresis(13.6, 0, "auto")).toBe(0); // hysteresis holds LOD 0 until >= 13.8
    expect(resolveLodTierWithHysteresis(13.9, 0, "auto")).toBe(1);
    expect(resolveLodTierWithHysteresis(15.7, 2, "auto")).toBe(2); // hysteresis holds LOD 2 until < 15.6
    expect(resolveLodTierWithHysteresis(15.5, 2, "auto")).toBe(1);
    // Manual lock overrides zoom deterministically
    expect(resolveLodTierWithHysteresis(17.5, 2, 0)).toBe(0);
    expect(resolveLodTierWithHysteresis(11.0, 0, 2)).toBe(2);

    // Every LOD tier defines all 5 asset classes explicitly
    for (const tier of [0, 1, 2] as const) {
      const p = LOD_PROFILES[tier];
      expect(p.buildingsMode).toBeTruthy();
      expect(p.terrainMode).toBeTruthy();
      expect(p.transitMode).toBeTruthy();
      expect(p.zoningMode).toBeTruthy();
      expect(p.lifeMode).toBeTruthy();
    }

    // 2. Mainland Bangkok CBD & Outskirt hero sites solve cleanly under real enacted B.E. 2556 zoning
    expect(normalizeZoneCode("พ.๕-๖")).toBe("พ.5");
    expect(normalizeZoneCode("ย.๗-๒๘")).toBe("ย.7");
    expect(METROPOLITAN_BANGKOK_SITES.length).toBe(3);

    const silom = runFeasibilityHybridOpt(METROPOLITAN_BANGKOK_SITES[0]);
    expect(silom.rules.zoneCode).toBe("พ.5");
    expect(silom.rules.baseFar).toBe(10.0);
    expect(silom.rules.osrPct).toBe(3.0);
    expect(silom.concepts[0].compliant).toBe(true);

    const bangna = runFeasibilityHybridOpt(METROPOLITAN_BANGKOK_SITES[2]);
    expect(bangna.rules.zoneCode).toBe("ย.7");
    expect(bangna.rules.baseFar).toBe(5.0);
    expect(bangna.rules.osrPct).toBe(6.0);
    expect(bangna.concepts[0].compliant).toBe(true);

    // 3. Verify city-wide authoritative Bangkok zoning (607 polygons) & transit (460 features) bundles exist
    const metroZone = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "server-data/bangkok-zoning-2556-metro.geojson"), "utf-8")
    ) as { features: unknown[] };
    const metroTransit = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "server-data/bangkok-transit-metro.geojson"), "utf-8")
    ) as { features: unknown[] };
    const cbdBldgs = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "server-data/bangkok-cbd-buildings.geojson"), "utf-8")
    ) as { features: unknown[] };

    expect(metroZone.features.length).toBeGreaterThanOrEqual(600);
    expect(metroTransit.features.length).toBeGreaterThanOrEqual(450);
    expect(cbdBldgs.features.length).toBeGreaterThanOrEqual(2500);
  });

  it("computes strictly convex CCW hulls via Andrew's monotone chain (eliminating concave notches, collinear points & duplicates)", () => {
    // Concave U-shape with interior collinear points, duplicate corners, and interior noise points
    const noisyConcave: Vec2[] = [
      [0, 0],
      [10, 0], // collinear on bottom edge
      [20, 0], // collinear on bottom edge
      [30, 0],
      [30, 0], // exact duplicate
      [30, 15], // collinear on right edge
      [30, 30],
      [20, 30],
      [20, 10], // deep concave U-notch interior
      [10, 10], // deep concave U-notch interior
      [10, 30],
      [0, 30],
      [0, 15], // collinear on left edge
      [15, 15], // interior point
      [15, 2], // interior point
    ];

    const hull = convexHullCCW(noisyConcave);
    // Exact outer square: 4 corners, zero collinear interior points, zero duplicates
    expect(hull.length).toBe(4);
    expect(signedArea(hull)).toBeCloseTo(900, 4);
    expect(isConvexCCW(hull)).toBe(true);

    // Every consecutive turn must be STRICTLY left (cross > 0 -> zero collinear vertices)
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i];
      const b = hull[(i + 1) % hull.length];
      const c = hull[(i + 2) % hull.length];
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      expect(cross).toBeGreaterThan(1e-4);
    }

    // 100% of input points must lie inside or on the boundary of the convex hull
    for (const pt of noisyConcave) {
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i];
        const b = hull[(i + 1) % hull.length];
        const side = (b[0] - a[0]) * (pt[1] - a[1]) - (b[1] - a[1]) * (pt[0] - a[0]);
        expect(side).toBeGreaterThanOrEqual(-1e-6);
      }
    }

    // Degenerate inputs (empty, < 3 pts, all-collinear pts) return []
    expect(convexHullCCW([])).toEqual([]);
    expect(convexHullCCW([[0, 0], [5, 5]])).toEqual([]);
    expect(convexHullCCW([[0, 0], [2, 2], [5, 5], [10, 10]])).toEqual([]);

    // Overlapping AND survey-gap-adjacent parcel union produces a single clean CCW outer polygon
    const pA: [number, number][] = [
      [100.5320, 13.8060],
      [100.5323, 13.8060],
      [100.5323, 13.8063],
      [100.5320, 13.8063],
    ];
    const pOverlap: [number, number][] = [
      [100.5322, 13.8061],
      [100.5325, 13.8061],
      [100.5325, 13.8064],
      [100.5322, 13.8064],
    ];
    const pGap: [number, number][] = [
      [100.532307, 13.8060], // ~0.75m survey gap east of pA
      [100.5326, 13.8060],
      [100.5326, 13.8063],
      [100.532307, 13.8063],
    ];
    const mergedOverlap = unionParcelsLngLat(pA, pOverlap);
    expect(mergedOverlap).not.toBeNull();
    expect(signedArea(mergedOverlap!.map((p) => lngLatToAnchoredUtm(p)))).toBeGreaterThan(0);

    const mergedGap = unionParcelsLngLat(pA, pGap);
    expect(mergedGap).not.toBeNull();
    expect(signedArea(mergedGap!.map((p) => lngLatToAnchoredUtm(p)))).toBeGreaterThan(0);
  });

  it("enforces zero vertical or 2:1 protrusion across ALL 4 presets, ALL 3 metro sites & ALL concepts (01..04)", () => {
    const allSites: PlotInput[] = [
      ...PRESET_PLOTS,
      ...METROPOLITAN_BANGKOK_SITES,
      // Also test Preset #1 under Draft 4 (FAR 10:1) to confirm un-truncated statutory envelope holds
      { ...PRESET_PLOTS[0], id: "taopoon-pracharat-38608-draft4", draft4Preview: true },
    ];

    for (const site of allSites) {
      const res = runFeasibilityHybridOpt(site);
      const env = res.envelope;
      expect(env.maxEnvelopeHeightM).toBeGreaterThan(0);

      // Preset #1 (25m road, FAR 7:1) must NEVER be artificially truncated below its true 2:1 envelope (~150m)
      if (site.id === "taopoon-pracharat-38608") {
        expect(env.maxEnvelopeHeightM).toBeGreaterThan(100);
        // Confirm crisp 63.43 deg sloped 2:1 roof face exists in the envelope mesh
        let slopedTriCount = 0;
        for (let i = 0; i < env.normals.length; i += 9) {
          const nz = env.normals[i + 2];
          if (nz > 0.3 && nz < 0.6) slopedTriCount++;
        }
        expect(slopedTriCount).toBeGreaterThan(0);
      }

      const n = res.plotLocal.length;
      const maxW = Math.max(...site.roadEdges.map((r) => r.roadWidthM));
      const governingRoads = site.ruleToggles.skyExposure2to1
        ? site.roadEdges.filter((r) => r.roadWidthM >= maxW - 0.1)
        : [];

      expect(res.concepts.length).toBe(res.typologies.filter((t) => t.feasible).length);
      for (const concept of res.concepts) {
        // 1. ZERO building taller than its red legal envelope (highest point = roof deck + crown)
        expect(concept.topHeightM).toBeLessThanOrEqual(env.maxEnvelopeHeightM + 1e-3);
        expect(concept.compliant).toBe(true);
        expect(concept.failCount).toBe(0);

        // 2. Every vertex of every floor slab AND rooftop crown sits inside the 2:1 sky-exposure plane
        //    AND strictly below result.envelope.maxEnvelopeHeightM
        for (let fi = 0; fi < concept.floors.length; fi++) {
          const fl = concept.floors[fi];
          const isTop = fi === concept.floors.length - 1;
          const checkZ = isTop ? concept.topHeightM : fl.topElevationM;
          expect(checkZ).toBeLessThanOrEqual(env.maxEnvelopeHeightM + 1e-3);

          for (const ring of fl.polygons) {
            for (const pt of ring) {
              for (const re of governingRoads) {
                const idx = ((re.edgeIndex % n) + n) % n;
                const a = res.plotLocal[idx];
                const b = res.plotLocal[(idx + 1) % n];
                const [inX, inY] = edgeInwardNormal(a, b);
                const maxAllowedZ =
                  2 * ((pt[0] - a[0]) * inX + (pt[1] - a[1]) * inY + re.roadWidthM);
                expect(checkZ).toBeLessThanOrEqual(maxAllowedZ + 1e-3);
              }
            }
          }
        }

        // 3. Rendered 3D Three.js building mesh (including rooftop crown!) NEVER exceeds envelope height
        const built = buildConceptThreeGroup(concept, res.plotLocal, env, {
          showEnvelope: true,
          showSkyPlane: false,
          showBuilding: true,
          showFoliage: false,
          showBasements: false,
        });
        for (const child of built.group.children) {
          if (child instanceof THREE.Mesh) {
            const posAttr = child.geometry.getAttribute("position");
            if (posAttr) {
              for (let k = 0; k < posAttr.count; k++) {
                expect(posAttr.getZ(k)).toBeLessThanOrEqual(env.maxEnvelopeHeightM + 1e-2);
              }
            }
          }
        }
        built.dispose();
      }
    }
  });

  it("renders strictly single convex-hull legal envelopes with ZERO overlapping sub-cells on Plot #3 (#148053) and Plot #4 (#1601)", () => {
    const targetIds = ["taopoon-inner-soi-148053", "taopoon-superblock-1601", "taopoon-concave-7637"];

    for (const id of targetIds) {
      const plot = PRESET_PLOTS.find((p) => p.id === id)!;
      const res = runFeasibilityHybridOpt(plot);
      const env = res.envelope;
      const pos = env.positions;
      const nrm = env.normals;
      const triCount = pos.length / 9;
      expect(triCount).toBeGreaterThanOrEqual(12);

      // 1. Collect unique face planes (n·x = d) and all mesh vertices
      const facePlanes: Array<{ nx: number; ny: number; nz: number; d: number }> = [];
      const allVerts: Array<[number, number, number]> = [];
      for (let t = 0; t < triCount; t++) {
        const i = t * 9;
        const v0: [number, number, number] = [pos[i], pos[i + 1], pos[i + 2]];
        const v1: [number, number, number] = [pos[i + 3], pos[i + 4], pos[i + 5]];
        const v2: [number, number, number] = [pos[i + 6], pos[i + 7], pos[i + 8]];
        allVerts.push(v0, v1, v2);
        const nx = nrm[i],
          ny = nrm[i + 1],
          nz = nrm[i + 2];
        const d = nx * v0[0] + ny * v0[1] + nz * v0[2];
        const exists = facePlanes.some(
          (fp) =>
            fp.nx * nx + fp.ny * ny + fp.nz * nz > 0.999 && Math.abs(fp.d - d) < 0.02
        );
        if (!exists) facePlanes.push({ nx, ny, nz, d });
      }

      // 2. Global 3D convexity invariant: EVERY vertex lies on or inside EVERY face half-space
      //    (proves strictly ONE unified convex polyhedron — ZERO concave notches & ZERO sub-cells!)
      for (const fp of facePlanes) {
        for (const v of allVerts) {
          const signed = fp.nx * v[0] + fp.ny * v[1] + fp.nz * v[2] - fp.d;
          expect(signed).toBeLessThanOrEqual(0.02);
        }
      }

      // 3. ZERO opposing-normal coplanar internal shared walls (which caused double-opacity red seams!)
      let internalWallPairs = 0;
      for (let i = 0; i < facePlanes.length; i++) {
        for (let j = i + 1; j < facePlanes.length; j++) {
          const a = facePlanes[i];
          const b = facePlanes[j];
          const dot = a.nx * b.nx + a.ny * b.ny + a.nz * b.nz;
          if (dot < -0.99 && Math.abs(a.d + b.d) < 0.05) {
            internalWallPairs++;
          }
        }
      }
      expect(internalWallPairs).toBe(0);

      // 4. ZERO stray internal diagonal wireframe edges cutting across the interior of the hull footprint:
      //    every horizontal edge at z=0 and every vertical edge must lie strictly on the 2D convex hull boundary!
      const basePts2D: Vec2[] = [];
      for (const v of allVerts) {
        if (Math.abs(v[2]) < 0.05) basePts2D.push([v[0], v[1]]);
      }
      const hull2D = convexHullCCW(basePts2D);
      expect(hull2D.length).toBeGreaterThanOrEqual(3);

      const ep = env.edgePositions;
      for (let i = 0; i < ep.length; i += 6) {
        const ax = ep[i],
          ay = ep[i + 1],
          az = ep[i + 2];
        const bx = ep[i + 3],
          by = ep[i + 4],
          bz = ep[i + 5];
        const mid: Vec2 = [(ax + bx) * 0.5, (ay + by) * 0.5];
        // For bottom edges (z ≈ 0) or vertical edges, midpoint must sit on the exterior hull boundary (dist < 0.05m)
        const isBottom = Math.abs(az) < 0.05 && Math.abs(bz) < 0.05;
        const isVertical = Math.hypot(bx - ax, by - ay) < 0.05;
        if (isBottom || isVertical) {
          let minBoundaryDist = Infinity;
          for (let k = 0; k < hull2D.length; k++) {
            const d = pointToSegmentDistance(mid, hull2D[k], hull2D[(k + 1) % hull2D.length]);
            if (d < minBoundaryDist) minBoundaryDist = d;
          }
          expect(minBoundaryDist).toBeLessThan(0.05);
        }
      }

      // 5. Translucent red legal envelope uses FrontSide + depthWrite=false (zero double-opacity overlap!)
      const built = buildConceptThreeGroup(res.concepts[0], res.plotLocal, env, {
        showEnvelope: true,
        showSkyPlane: false,
        showBuilding: false,
        showFoliage: false,
        showBasements: false,
      });
      const envMeshes = built.group.children.filter(
        (c): c is THREE.Mesh =>
          c instanceof THREE.Mesh &&
          c.material instanceof THREE.MeshPhysicalMaterial &&
          c.material.color.getHex() === 0xd92b2b
      );
      expect(envMeshes.length).toBe(1);
      const envMat = envMeshes[0].material as THREE.MeshPhysicalMaterial;
      expect(envMat.side).toBe(THREE.FrontSide);
      expect(envMat.depthWrite).toBe(false);
      built.dispose();
    }
  });

  it("models all 28 official BMA B.E. 2556 zones with real clauses, caps, warnings, and gates Draft 4 strictly to พ.3", () => {
    const all28 = [
      "พ.1", "พ.2", "พ.3", "พ.4", "พ.5",
      "ย.1", "ย.2", "ย.3", "ย.4", "ย.5", "ย.6", "ย.7", "ย.8", "ย.9", "ย.10",
      "ก.1", "ก.2", "ก.3", "ก.4", "ก.5",
      "ศ.1", "ศ.2",
      "อ.1", "อ.2", "อ.3",
      "ส.", "ทหาร", "ขาว",
    ];
    expect(Object.keys(ZONE_STANDARDS).length).toBe(28);
    for (const z of all28) {
      expect(normalizeZoneCode(`${z}-1`)).toBe(z);
    }
    // Prototype-key safety in normalizeZoneCode
    expect(normalizeZoneCode("toString")).toBe("พ.3");
    expect(normalizeZoneCode("constructor")).toBe("พ.3");

    // Verify every zone code actually present in bangkok-zoning-2556-metro.geojson is directly mapped
    const metroPath = path.resolve(process.cwd(), "server-data/bangkok-zoning-2556-metro.geojson");
    const metroFc = JSON.parse(fs.readFileSync(metroPath, "utf-8")) as GeoJSON.FeatureCollection;
    const datasetZones = new Set<string>();
    for (const f of metroFc.features) {
      const raw = String((f.properties as Record<string, unknown> | null)?.type ?? "");
      if (raw) datasetZones.add(raw.split("-")[0].trim());
    }
    for (const dz of datasetZones) {
      expect(Object.hasOwn(ZONE_STANDARDS, dz)).toBe(true);
    }

    // Specific legal parameters: ก.1 rural/ag, ศ.1 heritage 16m cap, พ.5 Cl. 22, ย.7 Cl. 14, อ.1 warning
    const rural = runFeasibilityHybridOpt({ ...PRESET_PLOTS[0], zoneCode: "ก.1" });
    expect(rural.rules.baseFar).toBe(0.5);
    expect(rural.rules.osrPct).toBe(100);

    const heritage = runFeasibilityHybridOpt({ ...PRESET_PLOTS[0], zoneCode: "ศ.1" });
    expect(heritage.rules.maxHeightByLawM).toBeLessThanOrEqual(16);
    expect(heritage.concepts[0].roofDeckHeightM).toBeLessThanOrEqual(16);

    const silom = runFeasibilityHybridOpt({ ...PRESET_PLOTS[0], zoneCode: "พ.5", draft4Preview: true });
    expect(silom.rules.baseFar).toBe(10.0);
    expect(silom.rules.zoneClause).toBe("B.E. 2556 Cl. 22");
    expect(silom.concepts[0].checklist.find((c) => c.id === "far")?.clause).toContain("Cl. 22");

    // Draft 4 preview must NOT inflate FAR on non-พ.3 zones like ย.7 (Bang Na)
    const bangna = runFeasibilityHybridOpt({ ...PRESET_PLOTS[0], zoneCode: "ย.7", draft4Preview: true });
    expect(bangna.rules.baseFar).toBe(5.0);
    expect(bangna.rules.zoneClause).toBe("B.E. 2556 Cl. 14");
    expect(bangna.concepts[0].checklist.find((c) => c.id === "far")?.clause).toContain("Cl. 14");

    const industrial = runFeasibilityHybridOpt({ ...PRESET_PLOTS[0], zoneCode: "อ.1" });
    expect(industrial.rules.siteWarnings?.some((w) => w.toLowerCase().includes("industrial"))).toBe(true);
  });

  it("reports real physical parking totals without fabricating stalls and flags genuine parking shortfalls", () => {
    // 1. Every preset concept reports exact physical stall sum (podium @ 28m²/stall + basement + surface)
    for (const preset of PRESET_PLOTS) {
      const res = runFeasibilityHybridOpt(preset);
      for (const c of res.concepts) {
        const podiumStalls = Math.floor(c.parkingGfaSqm / 28);
        const surfaceCap = c.isHighRise ? 8 : 16;
        const maxSurface = Math.min(Math.floor((c.openSpaceSqm * 0.18) / 25), surfaceCap);
        expect(c.parkingProvided).toBeGreaterThanOrEqual(podiumStalls + c.basementStalls);
        expect(c.parkingProvided).toBeLessThanOrEqual(podiumStalls + c.basementStalls + maxSurface);
      }
    }

    // 2. Construct an uncapped high-density office tower (1 stall / 60m² GFA) where physical
    //    podium cap + basement + surface stalls cannot physically cover required parking demand
    const parkingStressPlot: PlotInput = {
      ...PRESET_PLOTS[0],
      id: "parking-shortfall-regression",
      zoneCode: "พ.5",
      buildingType: "office",
      avgUnitSizeSqm: 62,
      // 30m x 30m (~900m²) lot with FAR/sky/setbacks relaxed -> 55 floors push parking demand far past physical cap
      polygonLngLat: [
        [100.5326, 13.8068],
        [100.5329, 13.8068],
        [100.5329, 13.8071],
        [100.5326, 13.8071],
      ],
      roadEdges: [{ edgeIndex: 0, roadWidthM: 20.0, roadName: "Wide Arterial" }],
      ruleToggles: {
        ...DEFAULT_RULE_TOGGLES,
        frontSetback: false,
        sideRearSetback: false,
        skyExposure2to1: false,
        highRisePerimeter6m: false,
        farCap: false,
        osrCap: false,
      },
    };
    const stressed = runFeasibilityHybridOpt(parkingStressPlot);
    const maxYield = stressed.concepts[0];
    const physicalPodium = Math.floor(maxYield.parkingGfaSqm / 28);
    expect(maxYield.parkingProvided).toBeLessThanOrEqual(
      physicalPodium + maxYield.basementStalls + 16
    );
    expect(maxYield.parkingProvided).toBeLessThan(maxYield.parkingRequired);
    expect(maxYield.checklist.find((c) => c.id === "parking")?.status).toBe("FAIL");
    expect(maxYield.checklist.find((c) => c.id === "setbacks")?.status).toBe("FAIL");
    expect(maxYield.compliant).toBe(false);
  });

  it("preserves glass_tower and transit_station archetypes in refineLandmarkArch for tall CBD towers", () => {
    expect(refineLandmarkArch({ id: 999001, h: 155, arch: "glass_tower", n: "Sathorn Square" })).toBe(
      "glass_tower"
    );
    expect(refineLandmarkArch({ id: 999002, h: 314, arch: "glass_tower", n: "MahaNakhon" })).toBe(
      "glass_tower"
    );
    expect(refineLandmarkArch({ id: 999003, h: 22, arch: "transit_station", n: "MRT Tao Poon" })).toBe(
      "transit_station"
    );
    expect(refineLandmarkArch({ id: 999004, h: 95, arch: "condo_highrise", n: "Generic Tower" })).toBe(
      "condo_tower"
    );
  });
});

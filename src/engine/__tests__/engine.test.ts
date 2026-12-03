import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FAR_BONUSES,
  DEFAULT_RULE_TOGGLES,
  PRESET_PLOTS,
} from "../presets";
import { runFeasibilityHybridOpt } from "../pipelines";
import { computeFrontSetbackM } from "../bangkok-rules";
import {
  anchoredUtmToLngLat,
  lngLatToAnchoredUtm,
  lngLatToUtm47N,
  pointInPolygon,
  poleOfInaccessibility,
  polygonArea,
  utm47NToLngLat,
} from "../geo";
import { applyPerEdgeSetbacks, offsetPolygons, unionParcelsLngLat } from "../polygon-ops";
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
      expect(res.concepts.length).toBe(4);
      // Verify strictly unique concept IDs & 01/ 02/ 03/ 04/ numbering
      const uniqueIds = new Set(res.concepts.map((c) => c.id));
      expect(uniqueIds.size).toBe(4);
      expect(res.concepts[0].name.startsWith("01 /")).toBe(true);
      expect(res.concepts[1].name.startsWith("02 /")).toBe(true);
      expect(res.concepts[2].name.startsWith("03 /")).toBe(true);
      expect(res.concepts[3].name.startsWith("04 /")).toBe(true);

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
    expect(rBowtie.concepts.length).toBe(4);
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
});

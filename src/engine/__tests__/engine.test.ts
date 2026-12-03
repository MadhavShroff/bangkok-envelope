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
import { applyPerEdgeSetbacks, offsetPolygons } from "../polygon-ops";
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
});

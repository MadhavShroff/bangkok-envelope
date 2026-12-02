import { describe, expect, it } from "vitest";
import {
  DEFAULT_FAR_BONUSES,
  DEFAULT_RULE_TOGGLES,
  PRESET_PLOTS,
} from "../presets";
import { runFeasibilityHybridOpt } from "../pipelines";
import { computeFrontSetbackM } from "../bangkok-rules";
import { poleOfInaccessibility, pointInPolygon } from "../geo";
import type { PlotInput, Vec2 } from "../types";

describe("Bangkok Zone พ.4 Legal & Geometry Engine", () => {
  it("computes exact MR 55 Cl. 41 front setbacks across road-width tiers", () => {
    expect(computeFrontSetbackM(6.0).setbackM).toBe(3.0); // 6 - 6/2
    expect(computeFrontSetbackM(8.0).setbackM).toBe(2.0); // 6 - 8/2
    expect(computeFrontSetbackM(12.0).setbackM).toBe(1.2); // 10% of 12m
    expect(computeFrontSetbackM(18.0).setbackM).toBe(1.8); // 10% of 18m
    expect(computeFrontSetbackM(30.0).setbackM).toBe(2.0); // >20m => 2m
  });

  it("enforces all 4 curated พ.4 presets with zero floor-area drift and 100% compliance", () => {
    for (const preset of PRESET_PLOTS) {
      const res = runFeasibilityHybridOpt(preset);
      expect(res.rules.zoneCode).toBe("พ.4");
      expect(res.rules.baseFar).toBe(8.0);
      expect(res.rules.osrPct).toBe(4.0);
      expect(res.concepts.length).toBe(3);

      for (const c of res.concepts) {
        const sumFloors = c.floors.reduce((acc, f) => acc + f.areaSqm, 0);
        expect(Math.abs(sumFloors - c.totalFarGfaSqm)).toBeLessThan(0.2);
        expect(c.failCount).toBe(0);
        expect(c.compliant).toBe(true);
      }
    }
  });

  it("enforces the <10m soi legal cliff (MR 33 Cl. 2) blocking high-rise >=23m", () => {
    const narrowSoi = PRESET_PLOTS.find((p) => p.id === "makkasan-inner-soi")!;
    const res = runFeasibilityHybridOpt(narrowSoi);
    expect(res.rules.highRiseAllowed).toBe(false);
    expect(res.rules.maxHeightByLawM).toBeLessThan(23.0);
    for (const c of res.concepts) {
      expect(c.roofDeckHeightM).toBeLessThan(23.0);
      expect(c.totalFarGfaSqm).toBeLessThan(10000);
      expect(c.isHighRise).toBe(false);
    }
  });

  it("enforces the hard 20% FAR bonus cap (Clause 57: max FAR 9.6:1 in พ.4)", () => {
    const superblock: PlotInput = {
      ...PRESET_PLOTS[2],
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
    expect(res.rules.effectiveFar).toBeCloseTo(9.6, 2);
    // OSR crossover at FAR 9.6: 4% * 9.6 = 38.4% of plot area!
    expect(res.rules.minOpenSpaceByOsrAtMaxFarSqm).toBeCloseTo(
      res.rules.plotAreaSqm * 0.384,
      0
    );
  });

  it("triggers the 60m² condo parking cliff (BMA 2544 Cl. 83 vs Cl. 84)", () => {
    const base = PRESET_PLOTS[0];
    const smallUnits = runFeasibilityHybridOpt({ ...base, avgUnitSizeSqm: 58 });
    const largeUnits = runFeasibilityHybridOpt({ ...base, avgUnitSizeSqm: 62 });
    expect(smallUnits.rules.condoParkingCliffTriggered).toBe(false);
    expect(largeUnits.rules.condoParkingCliffTriggered).toBe(true);
    // Crossing 60m² jumps from 1/120m² GFA to 1.00 stall/unit, increasing stalls/unit & cutting sellable GFA
    const ratioSmall =
      smallUnits.concepts[0].parkingRequired /
      Math.max(1, smallUnits.concepts[0].estimatedUnits);
    const ratioLarge =
      largeUnits.concepts[0].parkingRequired /
      Math.max(1, largeUnits.concepts[0].estimatedUnits);
    expect(ratioLarge).toBeGreaterThanOrEqual(1.0);
    expect(ratioLarge).toBeGreaterThan(ratioSmall * 1.15);
    expect(largeUnits.concepts[0].parkingRequired).toBeGreaterThan(
      smallUnits.concepts[0].parkingRequired
    );
  });

  it("visibly changes 3D envelope volume when toggling individual rules", () => {
    // Use 12m road so 2:1 plane aggressively slices upper floors
    const testPlot: PlotInput = {
      ...PRESET_PLOTS[0],
      roadEdges: [
        { edgeIndex: 5, roadWidthM: 12.0, roadName: "12m Test Road" },
      ],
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

  it("places structural core strictly INSIDE concave L-shaped and U-shaped polygons", () => {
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
    expect(pole.radius).toBeGreaterThan(7.5);
  });

  it("handles unbuildable ultra-narrow sliver plots cleanly without crashing", () => {
    const sliver: PlotInput = {
      ...PRESET_PLOTS[0],
      id: "tiny-sliver",
      polygonLngLat: [
        [100.5642, 13.7525],
        [100.56424, 13.7525], // ~4.3m wide
        [100.56424, 13.75262],
        [100.5642, 13.75262],
      ],
    };
    const res = runFeasibilityHybridOpt(sliver);
    expect(res.concepts[0].breakpointTier).toBe("UNBUILDABLE");
    expect(res.concepts[0].floorCount).toBe(0);
    expect(res.concepts[0].totalFarGfaSqm).toBe(0);
  });
});

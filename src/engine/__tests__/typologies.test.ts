import { describe, expect, it } from "vitest";
import { PRESET_PLOTS, METROPOLITAN_BANGKOK_SITES } from "../presets";
import { runFeasibilityHybridOpt } from "../pipelines";
import { pointInPolygon, edgeInwardNormal } from "../geo";
import { zoneClauseUrl } from "../residential-typologies";
import type { PlotInput, Vec2 } from "../types";

const base = PRESET_PLOTS[0];
const sq = (lng: number, lat: number, dLng: number, dLat: number): [number, number][] => [
  [lng, lat],
  [lng + dLng, lat],
  [lng + dLng, lat + dLat],
  [lng, lat + dLat],
];
const probe = (over: Partial<PlotInput>): PlotInput => ({ ...base, ...over });

function rectCorners(center: Vec2, angle: number, w: number, d: number): Vec2[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([su, sv]) => {
    const u = (su * w) / 2;
    const v = (sv * d) / 2;
    return [center[0] + u * c - v * s, center[1] + u * s + v * c] as Vec2;
  });
}

describe("8-typology legal feasibility gate", () => {
  it("blocks every tower on a 12 m-capped coastal ก.3 lot with cited B.E. 2556 and MR 33 clauses, but allows houses", () => {
    const res = runFeasibilityHybridOpt(
      probe({ id: "coast-k3", zoneCode: "ก.3", polygonLngLat: sq(100.43, 13.52, 0.0005, 0.0004), roadEdges: [{ edgeIndex: 0, roadWidthM: 8, roadName: "Coast soi" }] })
    );
    const byId = Object.fromEntries(res.typologies.map((t) => [t.id, t]));
    for (const id of ["terraced_courtyard", "twin_skybridge"] as const) {
      expect(byId[id].feasible).toBe(false);
      const clauses = byId[id].blockers.map((b) => b.clause).join(" | ");
      expect(clauses).toContain("B.E. 2556 Cl. 28");
      expect(clauses).toContain("MR 33 Cl. 2");
      expect(byId[id].blockers.every((b) => b.kind === "LEGAL")).toBe(true);
      expect(byId[id].blockers.every((b) => b.url?.startsWith("https://www.bsa.or.th/"))).toBe(true);
    }
    // Apartment buildings are banned outright in ก.3
    expect(byId.garden_apartments.feasible).toBe(false);
    expect(byId.garden_apartments.blockers[0].reason).toMatch(/bans apartment/);
    // Detached houses remain legal and fully compliant
    for (const id of ["small_house", "large_house"] as const) {
      expect(byId[id].feasible).toBe(true);
      const c = res.concepts.find((x) => x.id === id)!;
      expect(c.compliant).toBe(true);
      expect(c.topHeightM).toBeLessThanOrEqual(12);
    }
    // The studio never shows a disabled typology as the active concept
    expect(res.concepts.every((c) => byId[c.id].feasible || c.id === "max_yield")).toBe(true);
  });

  it("disables all 8 typologies on military land and keeps a visible reason on each", () => {
    const res = runFeasibilityHybridOpt(
      probe({ id: "mil", zoneCode: "ทหาร", polygonLngLat: sq(100.55, 13.78, 0.0004, 0.0004), roadEdges: [{ edgeIndex: 0, roadWidthM: 12, roadName: "Mil" }] })
    );
    expect(res.typologies.filter((t) => t.feasible)).toHaveLength(0);
    for (const t of res.typologies) {
      expect(t.blockers.length).toBeGreaterThan(0);
      expect(t.blockers[0].clause).toBe("B.E. 2556 Cl. 3");
    }
  });

  it("applies the ย.2 apartment rule (≥16 m road) and the ศ.1 1,000 m² apartment cap", () => {
    const y2 = runFeasibilityHybridOpt(
      probe({ id: "y2", zoneCode: "ย.2", polygonLngLat: sq(100.62, 13.86, 0.0005, 0.0004), roadEdges: [{ edgeIndex: 0, roadWidthM: 6, roadName: "Soi" }] })
    );
    const apt = y2.typologies.find((t) => t.id === "garden_apartments")!;
    expect(apt.feasible).toBe(false);
    expect(apt.blockers.some((b) => b.clause === "B.E. 2556 Cl. 9" && /16 m road/.test(b.reason))).toBe(true);

    const s1 = runFeasibilityHybridOpt(
      probe({ id: "s1", zoneCode: "ศ.1", polygonLngLat: sq(100.4935, 13.752, 0.0004, 0.0004), roadEdges: [{ edgeIndex: 0, roadWidthM: 10, roadName: "Old town" }] })
    );
    for (const c of s1.concepts) {
      if (c.family === "apartment" || c.family === "midrise" || c.family === "tower" || !c.family) {
        const row = c.checklist.find((k) => k.id === "zone-use");
        expect(row).toBeDefined();
        expect(c.totalFarGfaSqm).toBeLessThanOrEqual(1000.5);
        expect(row!.status).toBe("PASS");
      }
    }
  });

  it("requires 1 rai for the estate mansion and builds it on the superblock", () => {
    const small = runFeasibilityHybridOpt(PRESET_PLOTS[0]);
    const m = small.typologies.find((t) => t.id === "estate_mansion")!;
    expect(m.feasible).toBe(false);
    expect(m.blockers[0].kind).toBe("SITE");
    const big = runFeasibilityHybridOpt(PRESET_PLOTS.find((p) => p.id === "taopoon-superblock-1601")!);
    const mansion = big.concepts.find((c) => c.id === "estate_mansion")!;
    expect(mansion).toBeDefined();
    expect(mansion.roofs!.length).toBeGreaterThanOrEqual(2);
    expect(mansion.siteFeatures!.some((f) => f.kind === "pool")).toBe(true);
    expect(mansion.siteFeatures!.some((f) => f.kind === "sala")).toBe(true);
  });

  it("builds deep-linkable zone clause URLs for every modelled B.E. 2556 zone", () => {
    for (const z of ["ย.1", "ย.10", "พ.3", "พ.5", "ก.3", "ศ.2", "อ.3"]) {
      const url = zoneClauseUrl(z);
      expect(url.startsWith("https://www.bsa.or.th/")).toBe(true);
      expect(url).not.toMatch(/\s/);
    }
    expect(decodeURI(zoneClauseUrl("อ.3"))).toContain("ข้อ-๒๕-ที่ดินประเภท-อ-3");
    expect(decodeURI(zoneClauseUrl("ก.3"))).toContain("ข้อ-๒๘-ที่ดินประเภท-ก-๓");
  });
});

describe("Residential typology geometry (05–08)", () => {
  const sites: PlotInput[] = [...PRESET_PLOTS, ...METROPOLITAN_BANGKOK_SITES];

  it("keeps every roof (walls + eaves) inside the legal setback polygon and every ridge under the 2:1 plane", () => {
    let checkedRoofs = 0;
    for (const site of sites) {
      const res = runFeasibilityHybridOpt(site);
      const buildable = res.envelope.groundBuildablePolygons;
      const n = res.plotLocal.length;
      for (const c of res.concepts) {
        for (const r of c.roofs ?? []) {
          checkedRoofs++;
          for (const p of rectCorners(r.center, r.angleRad, r.widthM, r.depthM)) {
            // Small inward nudge so corners lying exactly on the boundary count as inside
            const cx = r.center[0] + (p[0] - r.center[0]) * 0.999;
            const cy = r.center[1] + (p[1] - r.center[1]) * 0.999;
            expect(buildable.some((ring) => pointInPolygon([cx, cy], ring))).toBe(true);
            const maxW = Math.max(...site.roadEdges.map((x) => x.roadWidthM));
            const governing = site.ruleToggles.skyExposure2to1
              ? site.roadEdges.filter((x) => x.roadWidthM >= maxW - 0.1)
              : [];
            for (const re of governing) {
              const idx = ((re.edgeIndex % n) + n) % n;
              const a = res.plotLocal[idx];
              const b = res.plotLocal[(idx + 1) % n];
              const [ix, iy] = edgeInwardNormal(a, b);
              const cap = 2 * ((p[0] - a[0]) * ix + (p[1] - a[1]) * iy + re.roadWidthM);
              expect(r.ridgeZ).toBeLessThanOrEqual(cap + 1e-3);
            }
          }
          expect(r.ridgeZ).toBeLessThanOrEqual(res.envelope.maxEnvelopeHeightM + 1e-3);
          expect(r.ridgeZ).toBeGreaterThan(r.eaveZ);
        }
      }
    }
    expect(checkedRoofs).toBeGreaterThan(20);
  });

  it("never overlaps two wings on one floor, so the floor-area sum is exact", () => {
    for (const site of sites) {
      const res = runFeasibilityHybridOpt(site);
      for (const c of res.concepts.filter((x) => x.roofs)) {
        const sum = c.floors.reduce((a, f) => a + f.areaSqm, 0);
        expect(Math.abs(sum - c.totalFarGfaSqm)).toBeLessThan(0.2);
        expect(c.openSpacePctOfPlot).toBeGreaterThanOrEqual(30);
        expect(c.failCount).toBe(0);
      }
    }
  });
});

import { PRESET_PLOTS, METROPOLITAN_BANGKOK_SITES } from "../src/engine/presets";
import { runFeasibilityHybridOpt } from "../src/engine/pipelines";
import type { PlotInput } from "../src/engine/types";

const sites: PlotInput[] = [...PRESET_PLOTS, ...METROPOLITAN_BANGKOK_SITES];
// Synthetic probes: coastal ก.3 Bang Khun Thian lot, heritage ศ.1, large ย.3 estate, military
const base = PRESET_PLOTS[0];
const sq = (lng: number, lat: number, dLng: number, dLat: number): [number, number][] => [
  [lng, lat], [lng + dLng, lat], [lng + dLng, lat + dLat], [lng, lat + dLat],
];
sites.push({ ...base, id: "probe-coast-k3", zoneCode: "ก.3", polygonLngLat: sq(100.43, 13.52, 0.0005, 0.0004), roadEdges: [{ edgeIndex: 0, roadWidthM: 8, roadName: "Coast soi" }] });
sites.push({ ...base, id: "probe-heritage-s1", zoneCode: "ศ.1", polygonLngLat: sq(100.4935, 13.752, 0.0003, 0.0003), roadEdges: [{ edgeIndex: 0, roadWidthM: 10, roadName: "Old town" }] });
sites.push({ ...base, id: "probe-estate-y3", zoneCode: "ย.3", polygonLngLat: sq(100.62, 13.86, 0.0006, 0.0005), roadEdges: [{ edgeIndex: 0, roadWidthM: 12, roadName: "Estate rd" }] });
sites.push({ ...base, id: "probe-small-y2", zoneCode: "ย.2", polygonLngLat: sq(100.62, 13.86, 0.00016, 0.00022), roadEdges: [{ edgeIndex: 0, roadWidthM: 6, roadName: "Soi" }] });
sites.push({ ...base, id: "probe-military", zoneCode: "ทหาร", polygonLngLat: sq(100.55, 13.78, 0.0004, 0.0004), roadEdges: [{ edgeIndex: 0, roadWidthM: 12, roadName: "Mil" }] });

for (const s of sites) {
  const t0 = performance.now();
  const r = runFeasibilityHybridOpt(s);
  const ms = (performance.now() - t0).toFixed(0);
  console.log(`\n== ${s.id} zone=${s.zoneCode} area=${Math.round(r.rules.plotAreaSqm)} road=${r.rules.primaryRoadWidthM} hmax=${r.rules.maxHeightByLawM} env=${r.envelope.maxEnvelopeHeightM.toFixed(1)} (${ms} ms)`);
  for (const t of r.typologies) {
    const c = r.concepts.find((x) => x.id === t.id);
    const info = c
      ? `${c.floorCount}F top=${c.topHeightM}m GFA=${Math.round(c.totalFarGfaSqm)} FAR=${c.achievedFar} open=${c.openSpacePctOfPlot}% units=${c.estimatedUnits} park=${c.parkingProvided}/${c.parkingRequired} fail=${c.failCount}${c.failCount ? " [" + c.checklist.filter((k) => k.status === "FAIL").map((k) => k.id).join(",") + "]" : ""}`
      : "";
    console.log(`  ${t.number} ${t.feasible ? "OK " : "-- "} ${t.shortName.padEnd(12)} ${info}${t.blockers.map((b) => ` | ${b.kind} ${b.clause}: ${b.reason}`).join("")}`);
  }
}

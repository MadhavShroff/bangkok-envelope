/**
 * Residential & estate typologies (05–08) and the 8-typology legal feasibility gate.
 *
 * Every typology here is composed of ORIENTED RECTANGULAR WINGS fitted strictly inside the legal
 * ground-buildable polygon (MR 55 Cl. 41 / Cl. 50 setbacks already applied by the envelope solver).
 * The OUTER roof rectangle (walls + eave overhang) is what is fitted, so no eave ever crosses the
 * red setback line. Roof ridges are capped by the zone height cap, the 3D envelope ceiling and the
 * MR 55 Cl. 44 2:1 sky-exposure plane measured at every roof corner.
 */
import type {
  ConceptDesign,
  ConceptFamily,
  ConceptStrategy,
  EnvelopeMeshData,
  FloorSlice,
  PlotInput,
  RoofSpec,
  RuleEvaluation,
  SiteFeature,
  TypologyBlocker,
  TypologyOption,
  Vec2,
} from "./types";
import { ZONE_STANDARDS, buildComplianceChecklist, computeRequiredParking } from "./bangkok-rules";
import { edgeInwardNormal, pointInPolygon, poleOfInaccessibility, polygonArea } from "./geo";
import { computeOrientedBounds } from "./polygon-ops";

// ---------------------------------------------------------------------------------------------
// Legal sources. Texts read 2026-12-04 on the Building Inspectors Association (BSA) mirror,
// because the official hosts (ratchakitcha / bangkok.go.th) are behind a bot challenge.
// Every URL below returned HTTP 200 when it was checked.
// ---------------------------------------------------------------------------------------------

export interface LegalSource {
  title: string;
  url?: string;
}

const BSA = "https://www.bsa.or.th/กฎหมาย/";
const BKK56_SLUG = "กฎกระทรวง-ให้ใช้บังคับผังเมืองรวมกรุงเทพมหานคร-พศ-๒๕๕๖";

export const LEGAL_SOURCES = {
  bmaPlan2556: {
    title: "Bangkok Comprehensive Plan B.E. 2556 (text via BSA mirror)",
    url: encodeURI(`${BSA}${BKK56_SLUG}.html`),
  },
  mr33: {
    title: "Ministerial Regulation No. 33 B.E. 2535 (text via BSA mirror)",
    url: encodeURI(`${BSA}กฎกระทรวง-ฉบับที่-33-พศ-2535.html`),
  },
  mr55: {
    title: "Ministerial Regulation No. 55 B.E. 2543 (text via BSA mirror)",
    url: encodeURI(`${BSA}กฎกระทรวง-ฉบับที่-55-พศ-2543.html`),
  },
  bca2522: {
    title: "Building Control Act B.E. 2522 (text via BSA mirror)",
    url: encodeURI(`${BSA}พระราชบัญญัติ-ควบคุมอาคาร-พศ-2522.html`),
  },
  parking2544: {
    title: "BMA Building Control Ordinance B.E. 2544, Cl. 83–84 (text via BSA mirror)",
    url: encodeURI(`${BSA}ข้อบัญญัติกรุงเทพมหานคร-เรื่องควบคุมอาคาร-พศ-2544.html`),
  },
} satisfies Record<string, LegalSource>;

export type LegalSourceKey = keyof typeof LEGAL_SOURCES;

/** B.E. 2556 per-zone clause numbers (verified on the clause texts). */
const ZONE_CLAUSE_NO: Record<string, number> = {
  "ย.1": 8, "ย.2": 9, "ย.3": 10, "ย.4": 11, "ย.5": 12, "ย.6": 13, "ย.7": 14, "ย.8": 15, "ย.9": 16, "ย.10": 17,
  "พ.1": 18, "พ.2": 19, "พ.3": 20, "พ.4": 21, "พ.5": 22,
  "อ.1": 23, "อ.2": 24, "อ.3": 25,
  "ก.1": 26, "ก.2": 27, "ก.3": 28, "ก.4": 29, "ก.5": 30,
  "ศ.1": 31, "ศ.2": 32,
};

const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";
const thaiNum = (n: number) => String(n).split("").map((d) => THAI_DIGITS[Number(d)]).join("");

/** Deep link to the exact B.E. 2556 zone clause page (all 25 pages checked: HTTP 200). */
export function zoneClauseUrl(zone: string): string {
  const no = ZONE_CLAUSE_NO[zone];
  if (!no) return LEGAL_SOURCES.bmaPlan2556.url;
  const [letter, num] = zone.split(".");
  // The mirror spells อ.3 with an Arabic digit; every other zone uses Thai digits.
  const zoneSlug = zone === "อ.3" ? "อ-3" : `${letter}-${thaiNum(Number(num))}`;
  return encodeURI(`${BSA}${BKK56_SLUG}-ข้อ-${thaiNum(no)}-ที่ดินประเภท-${zoneSlug}.html`);
}

function blocker(
  kind: TypologyBlocker["kind"],
  clause: string,
  reason: string,
  source: LegalSourceKey,
  url?: string
): TypologyBlocker {
  return {
    kind,
    clause,
    reason,
    sourceTitle: LEGAL_SOURCES[source].title,
    url: url ?? LEGAL_SOURCES[source].url,
  };
}

function zoneBlocker(zone: string, clause: string, reason: string): TypologyBlocker {
  return blocker("LEGAL", clause, reason, "bmaPlan2556", zoneClauseUrl(zone));
}

/**
 * B.E. 2556 floor-area limits for อาคารอยู่อาศัยรวม (apartment / condominium buildings).
 * Returns the allowed total floor area in m² (0 = banned, Infinity = no zone limit).
 * Road tests follow Cl. 36 (road width AND matching frontage); station = within 500 m (Cl. 37).
 */
export function collectiveResidentialCap(
  zone: string,
  rules: RuleEvaluation
): { capSqm: number; reason: string } {
  const station = rules.withinTransit500m;
  const roadOk = (w: number) =>
    rules.primaryRoadWidthM >= w && rules.frontageWidthM >= Math.max(12, w <= 12 ? 12 : w);
  const via = (w: number) => (station ? "a mass-transit station within 500 m" : `a ≥${w} m road with matching frontage`);
  switch (zone) {
    case "ย.1":
    case "ก.1":
    case "ก.2":
    case "ก.3":
    case "ก.4":
      return { capSqm: 0, reason: `Zone ${zone} bans apartment and condominium buildings outright.` };
    case "ก.5":
      return { capSqm: 0, reason: "Zone ก.5 allows apartment buildings only up to 1,000 m² and only within 500 m of a university." };
    case "ย.2":
      return roadOk(16)
        ? { capSqm: 1000, reason: "Zone ย.2 allows apartment buildings only up to 1,000 m² on a ≥16 m road." }
        : { capSqm: 0, reason: `Zone ย.2 allows apartment buildings only on a ≥16 m road with 16 m frontage; this road is ${rules.primaryRoadWidthM.toFixed(1)} m.` };
    case "ย.3":
      return station || roadOk(30)
        ? { capSqm: 10000, reason: `Zone ย.3 caps apartment buildings at 10,000 m² (needs ${via(30)}).` }
        : { capSqm: 1000, reason: "Zone ย.3 caps apartment buildings at 1,000 m² without a ≥30 m road or a station within 500 m." };
    case "ย.4":
      return station || roadOk(10)
        ? { capSqm: 10000, reason: `Zone ย.4 caps apartment buildings at 10,000 m² (needs ${via(10)}).` }
        : { capSqm: 2000, reason: "Zone ย.4 caps apartment buildings at 2,000 m² without a ≥10 m road or a station within 500 m." };
    case "ย.5":
    case "ย.6":
    case "ย.7":
      return station || roadOk(30)
        ? { capSqm: Infinity, reason: "" }
        : { capSqm: 10000, reason: `Zone ${zone} caps apartment buildings at 10,000 m² without a ≥30 m road or a station within 500 m.` };
    case "พ.1":
      return { capSqm: 5000, reason: "Zone พ.1 bans apartment buildings over 5,000 m²." };
    case "พ.2":
    case "พ.3":
      if (station || roadOk(30)) return { capSqm: Infinity, reason: "" };
      return roadOk(16)
        ? { capSqm: 10000, reason: `Zone ${zone} caps apartment buildings at 10,000 m² without a ≥30 m road or a station within 500 m.` }
        : { capSqm: 5000, reason: `Zone ${zone} caps apartment buildings at 5,000 m² without a ≥16 m road or a station within 500 m.` };
    case "อ.1":
    case "อ.2":
      return { capSqm: 2000, reason: `Zone ${zone} bans apartment buildings over 2,000 m².` };
    case "อ.3":
    case "ศ.1":
    case "ศ.2":
      return { capSqm: 1000, reason: `Zone ${zone} bans apartment buildings over 1,000 m².` };
    default:
      return { capSqm: Infinity, reason: "" };
  }
}

export function isCollectiveResidential(input: PlotInput): boolean {
  return input.buildingType === "condo" || input.buildingType === "mixed_use";
}

// ---------------------------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------------------------

export interface TypologyCatalogEntry {
  id: ConceptStrategy;
  number: string;
  name: string;
  shortName: string;
  family: ConceptFamily;
  description: string;
}

export const TYPOLOGY_CATALOG: readonly TypologyCatalogEntry[] = [
  {
    id: "max_yield",
    number: "01",
    name: "MAX-YIELD TOWER",
    shortName: "MAX YIELD",
    family: "tower",
    description: "Parking podium + slender tower pushing FAR and the 2:1 envelope.",
  },
  {
    id: "terraced_courtyard",
    number: "02",
    name: "PIXELATED SKY-TERRACE",
    shortName: "SKY TERRACE",
    family: "tower",
    description: "High-rise with shifting cantilevered corner sky-gardens.",
  },
  {
    id: "twin_skybridge",
    number: "03",
    name: "TWIN-WING SKYBRIDGE",
    shortName: "TWIN WING",
    family: "tower",
    description: "Two cross-ventilated high-rise wings linked by a skybridge.",
  },
  {
    id: "sub_threshold",
    number: "04",
    name: "COURTYARD ATRIUM (<23M)",
    shortName: "COURTYARD",
    family: "midrise",
    description: "Carved U-shaped garden courtyard staying below 23 m.",
  },
  {
    id: "small_house",
    number: "05",
    name: "SMALL HOUSE",
    shortName: "SMALL HOUSE",
    family: "house",
    description: "Two-storey tropical detached house with hip roof, carport and garden.",
  },
  {
    id: "large_house",
    number: "06",
    name: "LARGE FAMILY HOUSE",
    shortName: "LARGE HOUSE",
    family: "house",
    description: "L-plan two-storey family house around a pool garden.",
  },
  {
    id: "estate_mansion",
    number: "07",
    name: "ESTATE MANSION",
    shortName: "MANSION",
    family: "estate",
    description: "Grand hall with flanking wings, long pool and a Thai sala pavilion.",
  },
  {
    id: "garden_apartments",
    number: "08",
    name: "GARDEN APARTMENTS",
    shortName: "APARTMENTS",
    family: "apartment",
    description: "Walk-up residential blocks below 23 m framing shared gardens.",
  },
];

/** Design-program minimums (these are SITE thresholds, never presented as statute). */
export const TYPOLOGY_PROGRAM_MIN = {
  small_house: { footprintSqm: 55, minHeightM: 3.6 },
  large_house: { footprintSqm: 150, minHeightM: 7.0 },
  estate_mansion: { plotSqm: 1600, footprintSqm: 420, minHeightM: 8.0 },
  garden_apartments: { plotSqm: 700, footprintSqm: 150, minHeightM: 10.0 },
} as const;

// ---------------------------------------------------------------------------------------------
// Oriented-rectangle geometry helpers
// ---------------------------------------------------------------------------------------------

interface Frame {
  angle: number;
  cos: number;
  sin: number;
  /** Interior side relative to the primary road (+1 means interior is +V). */
  inward: 1 | -1;
}

interface RectUV {
  cu: number;
  cv: number;
  w: number; // along U
  d: number; // along V
}

function toWorld(f: Frame, u: number, v: number): Vec2 {
  return [u * f.cos - v * f.sin, u * f.sin + v * f.cos];
}

function toUV(f: Frame, p: Vec2): [number, number] {
  return [p[0] * f.cos + p[1] * f.sin, -p[0] * f.sin + p[1] * f.cos];
}

function rectRing(f: Frame, r: RectUV): Vec2[] {
  const hw = r.w / 2;
  const hd = r.d / 2;
  return [
    toWorld(f, r.cu - hw, r.cv - hd),
    toWorld(f, r.cu + hw, r.cv - hd),
    toWorld(f, r.cu + hw, r.cv + hd),
    toWorld(f, r.cu - hw, r.cv + hd),
  ];
}

function insetRect(r: RectUV, m: number): RectUV {
  return { cu: r.cu, cv: r.cv, w: Math.max(0.5, r.w - 2 * m), d: Math.max(0.5, r.d - 2 * m) };
}

/** True when the whole rectangle lies inside `ring` (corners, edge samples, no ring vertex inside). */
function rectInsideRing(f: Frame, r: RectUV, ring: Vec2[]): boolean {
  const pts = rectRing(f, r);
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    for (let s = 0; s < 6; s++) {
      const t = s / 6;
      if (!pointInPolygon([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ring)) return false;
    }
  }
  const shrunk = rectRing(f, insetRect(r, 0.02));
  for (const v of ring) {
    if (pointInPolygon(v, shrunk)) return false;
  }
  return true;
}

function rectsOverlap(a: RectUV, b: RectUV, gap = 0): boolean {
  return (
    Math.abs(a.cu - b.cu) < (a.w + b.w) / 2 + gap - 1e-6 &&
    Math.abs(a.cv - b.cv) < (a.d + b.d) / 2 + gap - 1e-6
  );
}

/**
 * Fits a rectangle of preferred size inside `ring`, shrinking toward a minimum size and sliding
 * toward the pole of inaccessibility. Returns null when even the minimum cannot fit.
 */
function fitRect(
  f: Frame,
  ring: Vec2[],
  pref: RectUV,
  minW: number,
  minD: number,
  poleUV: [number, number]
): RectUV | null {
  for (let s = 1; s >= 0.3; s -= 0.05) {
    const w = Math.max(minW, pref.w * s);
    const d = Math.max(minD, pref.d * s);
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      const cand: RectUV = {
        cu: pref.cu + (poleUV[0] - pref.cu) * t,
        cv: pref.cv + (poleUV[1] - pref.cv) * t,
        w,
        d,
      };
      if (rectInsideRing(f, cand, ring)) return cand;
    }
    if (w <= minW && d <= minD) break;
  }
  return null;
}

/** Highest Z allowed at a world point by the 2:1 sky-exposure plane(s) of the governing road(s). */
function skyCapAt(input: PlotInput, plotLocalCCW: Vec2[], pt: Vec2): number {
  if (!input.ruleToggles.skyExposure2to1 || input.roadEdges.length === 0) return Infinity;
  const n = plotLocalCCW.length;
  let maxW = 0;
  for (const re of input.roadEdges) maxW = Math.max(maxW, re.roadWidthM);
  let cap = Infinity;
  for (const re of input.roadEdges) {
    if (re.roadWidthM < maxW - 0.1) continue;
    const idx = ((re.edgeIndex % n) + n) % n;
    const a = plotLocalCCW[idx];
    const b = plotLocalCCW[(idx + 1) % n];
    const [inX, inY] = edgeInwardNormal(a, b);
    const d = (pt[0] - a[0]) * inX + (pt[1] - a[1]) * inY + re.roadWidthM;
    cap = Math.min(cap, 2 * d);
  }
  return cap;
}

/** March from a point along a direction until it leaves the plot polygon. */
function distanceToPlotEdge(plot: Vec2[], from: Vec2, dir: Vec2, maxD = 80): number {
  let d = 0;
  while (d < maxD) {
    const nd = d + 0.25;
    if (!pointInPolygon([from[0] + dir[0] * nd, from[1] + dir[1] * nd], plot)) break;
    d = nd;
  }
  return d;
}

// ---------------------------------------------------------------------------------------------
// Typology synthesis
// ---------------------------------------------------------------------------------------------

interface Wing {
  outer: RectUV; // roof footprint (walls + overhang)
  storeys: number;
  roofStyle: RoofSpec["style"];
  tone: RoofSpec["tone"];
  pitchDeg: number;
  overhangM: number;
  program: FloorSlice["program"];
}

interface ResidentialContext {
  input: PlotInput;
  plotLocalCCW: Vec2[];
  rules: RuleEvaluation;
  envelope: EnvelopeMeshData;
  principalAngleRad: number;
}

interface SynthesisResult {
  concept: ConceptDesign | null;
  siteBlocker?: TypologyBlocker;
}

function largestRing(polys: Vec2[][]): Vec2[] | null {
  let best: Vec2[] | null = null;
  let bestA = 0;
  for (const r of polys) {
    const a = polygonArea(r);
    if (a > bestA) {
      bestA = a;
      best = r;
    }
  }
  return best;
}

function makeFrame(ctx: ResidentialContext): Frame {
  const angle = ctx.principalAngleRad;
  const f: Frame = { angle, cos: Math.cos(angle), sin: Math.sin(angle), inward: 1 };
  // Interior side: the plot centroid relative to the road edge midpoint, in V.
  const roadIdx = ctx.input.roadEdges[0]?.edgeIndex ?? 0;
  const n = ctx.plotLocalCCW.length;
  const a = ctx.plotLocalCCW[((roadIdx % n) + n) % n];
  const b = ctx.plotLocalCCW[(((roadIdx % n) + n) % n + 1) % n];
  let cx = 0;
  let cy = 0;
  for (const p of ctx.plotLocalCCW) {
    cx += p[0];
    cy += p[1];
  }
  cx /= n;
  cy /= n;
  const [, vRoad] = toUV(f, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  const [, vC] = toUV(f, [cx, cy]);
  f.inward = vC >= vRoad ? 1 : -1;
  return f;
}

const FLOOR_H: Record<ConceptStrategy, { ground: number; upper: number }> = {
  max_yield: { ground: 4.2, upper: 3.0 },
  terraced_courtyard: { ground: 4.2, upper: 3.0 },
  twin_skybridge: { ground: 4.2, upper: 3.0 },
  sub_threshold: { ground: 4.2, upper: 3.0 },
  small_house: { ground: 3.3, upper: 3.1 },
  large_house: { ground: 3.5, upper: 3.3 },
  estate_mansion: { ground: 4.2, upper: 3.8 },
  garden_apartments: { ground: 3.2, upper: 3.0 },
};

function heightCeiling(ctx: ResidentialContext): number {
  const env = ctx.envelope.maxEnvelopeHeightM > 0 ? ctx.envelope.maxEnvelopeHeightM : Infinity;
  return Math.min(ctx.rules.maxHeightByLawM, env, 22.9);
}

/** Builds floors, roofs and metrics for a set of non-overlapping wings and finalizes the concept. */
function assembleConcept(
  ctx: ResidentialContext,
  f: Frame,
  id: ConceptStrategy,
  name: string,
  tagline: string,
  family: ConceptFamily,
  wings: Wing[],
  siteFeatures: SiteFeature[],
  opts: {
    parkingProvided: number;
    parkingOnGround?: boolean;
    units: number;
    boundaryWall: boolean;
    breakpointReason: string;
  }
): ConceptDesign {
  const { input, plotLocalCCW, rules } = ctx;
  const fh = FLOOR_H[id];
  const ceiling = heightCeiling(ctx);
  const maxStoreys = wings.reduce((m, w) => Math.max(m, w.storeys), 0);

  // Floors: level k contains every wing with storeys > k.
  const floors: FloorSlice[] = [];
  let z = 0;
  for (let k = 0; k < maxStoreys; k++) {
    const h = k === 0 ? fh.ground : fh.upper;
    const polys: Vec2[][] = [];
    let area = 0;
    let program: FloorSlice["program"] = "residential";
    for (const w of wings) {
      if (w.storeys > k) {
        const walls = insetRect(w.outer, w.overhangM);
        polys.push(rectRing(f, walls));
        area += walls.w * walls.d;
        if (k === 0 && w.program === "parking_podium") program = "parking_podium";
      }
    }
    floors.push({
      floorIndex: k,
      elevationM: Number(z.toFixed(3)),
      topElevationM: Number((z + h).toFixed(3)),
      floorHeightM: h,
      program: k === 0 && opts.parkingOnGround ? "parking_podium" : program,
      polygons: polys,
      areaSqm: area,
      effectiveSetbackM: rules.setbacks.frontM,
      clippedBy2to1: false,
    });
    z += h;
  }

  // Roofs: ridge capped by zone/envelope ceiling and the 2:1 plane at every outer roof corner.
  const roofs: RoofSpec[] = [];
  let topHeightM = 0;
  for (const w of wings) {
    let eaveZ = 0;
    for (let k = 0; k < w.storeys; k++) eaveZ += k === 0 ? fh.ground : fh.upper;
    const walls = insetRect(w.outer, w.overhangM);
    const halfSpan = Math.min(walls.w, walls.d) / 2;
    let rise =
      w.roofStyle === "flat" ? 0.9 : halfSpan * Math.tan((w.pitchDeg * Math.PI) / 180);
    let cap = ceiling;
    for (const c of rectRing(f, w.outer)) cap = Math.min(cap, skyCapAt(input, plotLocalCCW, c));
    rise = Math.max(0.4, Math.min(rise, cap - eaveZ - 0.05));
    const ridgeZ = Number((eaveZ + rise).toFixed(2));
    topHeightM = Math.max(topHeightM, ridgeZ);
    roofs.push({
      center: toWorld(f, w.outer.cu, w.outer.cv),
      angleRad: f.angle,
      widthM: w.outer.w,
      depthM: w.outer.d,
      overhangM: w.overhangM,
      eaveZ: Number(eaveZ.toFixed(2)),
      ridgeZ,
      style: w.roofStyle,
      tone: w.tone,
    });
  }

  let totalFarGfaSqm = 0;
  let footprintSqm = 0;
  for (const fl of floors) {
    totalFarGfaSqm += fl.areaSqm;
    footprintSqm = Math.max(footprintSqm, fl.areaSqm);
  }
  // Site coverage counts the whole roofed ground footprint (wings + covered outbuildings).
  let coveredOutbuildings = 0;
  for (const sf of siteFeatures) {
    if (sf.kind === "sala" || sf.kind === "carport") coveredOutbuildings += sf.widthM * sf.depthM;
  }
  const groundCover = footprintSqm + coveredOutbuildings;
  const openSpaceSqm = Math.max(0, rules.plotAreaSqm - groundCover);
  let hardscape = 0;
  for (const sf of siteFeatures) {
    if (sf.kind === "pool" || sf.kind === "deck" || sf.kind === "driveway" || sf.kind === "terrace") {
      hardscape += sf.widthM * sf.depthM;
    }
  }
  const permeableSoilSqm = Math.max(0, openSpaceSqm - hardscape);
  const roofDeckHeightM = floors.length > 0 ? floors[floors.length - 1].topElevationM : 0;
  const achievedFar = rules.plotAreaSqm > 0 ? totalFarGfaSqm / rules.plotAreaSqm : 0;
  const achievedOsrPct = totalFarGfaSqm > 0 ? (openSpaceSqm / totalFarGfaSqm) * 100 : 100;
  const isHighRise = roofDeckHeightM >= 23;
  const isExtraLarge = totalFarGfaSqm >= 10000;

  // 2:1 check uses each wing's ridge at its outer corners (conservative).
  let skyViolationM = 0;
  roofs.forEach((r, i) => {
    for (const c of rectRing(f, wings[i].outer)) {
      skyViolationM = Math.max(skyViolationM, r.ridgeZ - skyCapAt(input, plotLocalCCW, c));
    }
  });
  skyViolationM = Math.max(0, skyViolationM);

  const isDwelling = family === "house" || family === "estate";
  const residentialInput: PlotInput = { ...input, buildingType: "condo" };
  const netUsableSqm = totalFarGfaSqm * (isDwelling ? 0.9 : 0.8);
  const parking = isDwelling
    ? { required: 0, formula: "Detached dwelling" }
    : computeRequiredParking({
        buildingType: "condo",
        totalGfaSqm: totalFarGfaSqm,
        netUsableSqm,
        estimatedUnits: opts.units,
        avgUnitSizeSqm: input.avgUnitSizeSqm,
        roofDeckHeightM,
      });

  const check = buildComplianceChecklist(residentialInput, rules, {
    totalFarGfaSqm,
    footprintSqm: groundCover,
    openSpaceSqm,
    permeableSoilSqm,
    roofDeckHeightM,
    topHeightM,
    achievedFar,
    achievedOsrPct,
    estimatedUnits: opts.units,
    parkingRequired: parking.required,
    parkingProvided: opts.parkingProvided,
    isHighRise,
    isExtraLarge,
    skyExposureViolationM: skyViolationM,
    floorAreaSumMatches: true,
  });

  // Typology-specific clause corrections (dwellings are not condominiums).
  const checklist = check.checklist.map((c) => {
    if (c.id === "f2f") {
      return {
        ...c,
        actual: `Ground ${fh.ground.toFixed(2)}m · Upper ${fh.upper.toFixed(2)}m`,
        status: fh.upper >= rules.minFloorToFloorM ? ("PASS" as const) : ("FAIL" as const),
      };
    }
    if (isDwelling && c.id === "parking") {
      return {
        ...c,
        label: "Car Parking (Detached Dwelling)",
        required: "No statutory minimum for a single detached dwelling",
        actual: `${opts.parkingProvided} covered stalls provided`,
        status: "INFO" as const,
        detail: "The BMA parking ordinance lists building classes such as condominiums, offices and hotels; a single family dwelling is not one of them.",
      };
    }
    if (isDwelling && c.id === "eia") {
      return {
        ...c,
        required: "Applies to residential-collective and condominium projects",
        actual: "NO EIA REQUIRED (single dwelling)",
        status: "PASS" as const,
      };
    }
    if (isDwelling && c.id === "bma-open-space") {
      return { ...c, clause: "MR 55 Cl. 33", detail: "Residential buildings keep at least 30% of the plot as open space." };
    }
    return c;
  });
  const passCount = checklist.filter((c) => c.status === "PASS").length;
  const failCount = checklist.filter((c) => c.status === "FAIL").length;
  const warningCount = checklist.filter((c) => c.status === "TRIGGERED").length;
  const eiaRequired = isDwelling ? false : check.eiaRequired;

  const mainWing = wings[0];
  const coreCenter = toWorld(f, mainWing.outer.cu, mainWing.outer.cv);

  return {
    id,
    name,
    tagline,
    family,
    roofs,
    siteFeatures,
    boundaryWall: opts.boundaryWall,
    breakpointTier: family === "apartment" ? "LOW_RISE_8F" : "BOUTIQUE_WALKUP",
    breakpointReason: opts.breakpointReason,
    floors,
    floorCount: floors.length,
    podiumFloors: opts.parkingOnGround ? 1 : 0,
    towerFloors: Math.max(0, floors.length - (opts.parkingOnGround ? 1 : 0)),
    basements: [],
    basementDepthM: 0,
    basementStalls: 0,
    basementSetbackBasis: "No basement (shallow-foundation low-rise on Bangkok soft clay)",
    roofDeckHeightM: Number(roofDeckHeightM.toFixed(2)),
    topHeightM: Number(topHeightM.toFixed(2)),
    footprintSqm: Number(groundCover.toFixed(1)),
    siteCoveragePct: Number(((groundCover / Math.max(1, rules.plotAreaSqm)) * 100).toFixed(1)),
    totalFarGfaSqm: Number(totalFarGfaSqm.toFixed(1)),
    parkingGfaSqm: opts.parkingOnGround ? Number((floors[0]?.areaSqm ?? 0).toFixed(1)) : 0,
    netUsableSqm: Number(netUsableSqm.toFixed(1)),
    achievedFar: Number(achievedFar.toFixed(2)),
    openSpaceSqm: Number(openSpaceSqm.toFixed(1)),
    openSpacePctOfPlot: Number(((openSpaceSqm / Math.max(1, rules.plotAreaSqm)) * 100).toFixed(1)),
    achievedOsrPct: Number(achievedOsrPct.toFixed(2)),
    permeableSoilSqm: Number(permeableSoilSqm.toFixed(1)),
    estimatedUnits: opts.units,
    parkingRequired: parking.required,
    parkingProvided: opts.parkingProvided,
    isHighRise,
    isExtraLarge,
    eiaRequired,
    eiaReason: eiaRequired ? check.eiaReason : "Below NEQA EIA thresholds",
    coreCenter,
    principalAngleRad: f.angle,
    checklist,
    passCount,
    failCount,
    warningCount,
    compliant: failCount === 0,
  };
}

/** Plot fraction allowed as roofed ground cover: MR 55 Cl. 33 (30% open) and zone OSR at GFA. */
function maxGroundCover(rules: RuleEvaluation, gfaGuess: number): number {
  const osrNeed = gfaGuess * (rules.osrPct / 100);
  const openNeed = Math.max(rules.plotAreaSqm * 0.3, osrNeed, rules.minOpenSpaceByBmaSqm);
  return Math.max(0, rules.plotAreaSqm - openNeed - 1);
}

function siteBlocker(clause: string, reason: string): TypologyBlocker {
  return blocker("SITE", clause, reason, "mr55");
}

/** A design-program threshold: shown as SITE with no statute link, so it is never mistaken for law. */
function programBlocker(clause: string, reason: string): TypologyBlocker {
  return { kind: "SITE", clause, reason, sourceTitle: "Design program threshold (not a statute)" };
}

/**
 * Scored grid search for an oriented rectangle inside `region` that clears `avoid` by `gap`.
 * Lower score wins. Tries both orientations of the w × d footprint.
 */
function placeRect(
  f: Frame,
  region: Vec2[],
  w: number,
  d: number,
  avoid: RectUV[],
  gap: number,
  score: (cu: number, cv: number) => number,
  step = 0.8
): RectUV | null {
  const b = computeOrientedBounds([region], f.angle);
  let best: RectUV | null = null;
  let bestS = Infinity;
  for (const [rw, rd] of w === d ? [[w, d]] : [[w, d], [d, w]]) {
    for (let cu = b.minU + rw / 2; cu <= b.maxU - rw / 2 + 1e-6; cu += step) {
      for (let cv = b.minV + rd / 2; cv <= b.maxV - rd / 2 + 1e-6; cv += step) {
        const s = score(cu, cv) + (rw === w ? 0 : 0.5);
        if (s >= bestS) continue;
        const r: RectUV = { cu, cv, w: rw, d: rd };
        if (avoid.some((a) => rectsOverlap(a, r, gap))) continue;
        if (!rectInsideRing(f, r, region)) continue;
        best = r;
        bestS = s;
      }
    }
  }
  return best;
}

const feat = (f: Frame, kind: SiteFeature["kind"], r: RectUV, heightM?: number): SiteFeature => ({
  kind,
  center: toWorld(f, r.cu, r.cv),
  angleRad: f.angle,
  widthM: r.w,
  depthM: r.d,
  heightM,
});

/** Carport (inside setbacks) close to the road and the house, plus a driveway to the plot edge. */
function placeCarportAndDrive(
  ctx: ResidentialContext,
  ring: Vec2[],
  f: Frame,
  house: RectUV,
  avoid: RectUV[],
  size: [number, number],
  driveW: number,
  features: SiteFeature[],
  height: number
): RectUV | null {
  const cp = placeRect(f, ring, size[0], size[1], avoid, 0.5, (cu, cv) => {
    const front = f.inward * cv; // smaller = closer to the road
    const dist = Math.hypot(cu - house.cu, cv - house.cv);
    return front * 1.2 + dist * 0.6;
  });
  if (!cp) return null;
  features.push(feat(f, "carport", cp, height));
  const front = toWorld(f, cp.cu, cp.cv - (f.inward * cp.d) / 2);
  const len = distanceToPlotEdge(ctx.plotLocalCCW, front, toWorld(f, 0, -f.inward));
  if (len > 0.5) {
    features.push(feat(f, "driveway", { cu: cp.cu, cv: cp.cv - f.inward * (cp.d / 2 + len / 2), w: driveW, d: len }));
  }
  return cp;
}

function synthSmallHouse(ctx: ResidentialContext, ring: Vec2[], f: Frame, pole: [number, number], b: ReturnType<typeof computeOrientedBounds>): SynthesisResult {
  const ceiling = heightCeiling(ctx);
  const storeys = ceiling >= 3.3 + 3.1 + 1.2 ? 2 : 1;
  const prefW = Math.min(13.5, b.spanU * 0.7);
  const prefD = Math.min(10.5, b.spanV * 0.62);
  // Push the house toward the rear to leave a front garden + driveway.
  const rearCv = (b.minV + b.maxV) / 2 + f.inward * b.spanV * 0.1;
  const main = fitRect(f, ring, { cu: (b.minU + b.maxU) / 2 - b.spanU * 0.08, cv: rearCv, w: prefW, d: prefD }, 7.6, 7.2, pole);
  if (!main) {
    return {
      concept: null,
      siteBlocker: siteBlocker(
        "MR 55 Cl. 41 & 50",
        `Front and side setbacks leave ${Math.round(ctx.envelope.groundBuildableAreaSqm)} m² buildable; a detached house needs a clear 7.6 × 7.2 m roofed footprint.`
      ),
    };
  }
  const wings: Wing[] = [
    { outer: main, storeys, roofStyle: "hip", tone: "terracotta", pitchDeg: 30, overhangM: 0.9, program: "residential" },
  ];
  // Single-storey living/kitchen wing, touching the main wing, set back to form an L.
  for (const side of [Math.sign(pole[0] - main.cu) || 1, -(Math.sign(pole[0] - main.cu) || 1)]) {
    const annex: RectUV = { cu: main.cu + side * (main.w / 2 + 3.2), cv: main.cv + f.inward * main.d * 0.15, w: 6.4, d: 6.0 };
    if (rectInsideRing(f, annex, ring) && !rectsOverlap(annex, main)) {
      wings.push({ outer: annex, storeys: 1, roofStyle: "hip", tone: "terracotta", pitchDeg: 28, overhangM: 0.8, program: "residential" });
      break;
    }
  }
  const area = (w: Wing) => insetRect(w.outer, w.overhangM).w * insetRect(w.outer, w.overhangM).d;
  if (wings.reduce((s, w) => s + area(w), 0) > maxGroundCover(ctx.rules, area(wings[0]) * storeys)) {
    wings.splice(1);
  }

  const features: SiteFeature[] = [];
  const taken = wings.map((w) => w.outer);
  const cp = placeCarportAndDrive(ctx, ring, f, main, taken, [5.6, 5.8], 3.4, features, 2.6);
  if (cp) taken.push(cp);
  const terrace = placeRect(f, ctx.plotLocalCCW, Math.min(7, main.w * 0.6), 3.0, taken, 0, (cu, cv) =>
    Math.hypot(cu - main.cu, cv - (main.cv + f.inward * (main.d / 2 + 1.5)))
  );
  if (terrace) features.push(feat(f, "terrace", terrace));

  return {
    concept: assembleConcept(ctx, f, "small_house", "05 / SMALL HOUSE", "Two-storey tropical detached house: deep hip-roof eaves, carport and a shaded garden terrace", "house", wings, features, {
      parkingProvided: cp ? 2 : 0,
      units: 1,
      boundaryWall: true,
      breakpointReason: `Detached dwelling (${storeys} storeys) fitted inside MR 55 Cl. 41/50 setbacks with ≥30% open space (MR 55 Cl. 33).`,
    }),
  };
}

function synthLargeHouse(ctx: ResidentialContext, ring: Vec2[], f: Frame, pole: [number, number], b: ReturnType<typeof computeOrientedBounds>): SynthesisResult {
  const ceiling = heightCeiling(ctx);
  if (ceiling < TYPOLOGY_PROGRAM_MIN.large_house.minHeightM + 1.2) {
    return { concept: null, siteBlocker: siteBlocker("Height cap", `Legal height ceiling ${ceiling.toFixed(1)} m cannot hold two storeys plus a pitched roof.`) };
  }
  const main = fitRect(
    f,
    ring,
    { cu: (b.minU + b.maxU) / 2 - b.spanU * 0.12, cv: (b.minV + b.maxV) / 2 + f.inward * b.spanV * 0.14, w: Math.min(19, b.spanU * 0.62), d: Math.min(12.5, b.spanV * 0.42) },
    12.5,
    9.6,
    pole
  );
  if (!main) {
    return {
      concept: null,
      siteBlocker: siteBlocker(
        "MR 55 Cl. 41 & 50",
        `Setbacks leave ${Math.round(ctx.envelope.groundBuildableAreaSqm)} m² buildable; a large house needs a clear 12.5 × 9.6 m main wing.`
      ),
    };
  }
  const wings: Wing[] = [
    { outer: main, storeys: 2, roofStyle: "hip", tone: "charcoal", pitchDeg: 27, overhangM: 1.1, program: "residential" },
  ];
  // Perpendicular wing flush with one end of the main wing -> L-plan (front first, then rear).
  const pref = Math.sign((b.minU + b.maxU) / 2 - main.cu) || 1;
  let placedWing = false;
  for (const dir of [-1, 1]) {
    for (const side of [pref, -pref]) {
      for (const len of [12, 10, 8]) {
        const wing: RectUV = { cu: main.cu + side * (main.w / 2 - 4.4), cv: main.cv + dir * f.inward * (main.d / 2 + len / 2), w: 8.8, d: len };
        if (rectInsideRing(f, wing, ring) && !rectsOverlap(wing, main)) {
          wings.push({ outer: wing, storeys: 2, roofStyle: "hip", tone: "charcoal", pitchDeg: 27, overhangM: 1.0, program: "residential" });
          placedWing = true;
          break;
        }
      }
      if (placedWing) break;
    }
    if (placedWing) break;
  }
  const area = (w: Wing) => insetRect(w.outer, w.overhangM).w * insetRect(w.outer, w.overhangM).d;
  let footprint = wings.reduce((s, w) => s + area(w), 0);
  if (footprint > maxGroundCover(ctx.rules, footprint * 2) && wings.length > 1) {
    wings.splice(1);
    footprint = area(wings[0]);
  }
  if (footprint < TYPOLOGY_PROGRAM_MIN.large_house.footprintSqm) {
    return { concept: null, siteBlocker: siteBlocker("MR 55 Cl. 33", `Only ${Math.round(footprint)} m² footprint fits with ≥30% open space; a large house needs ≥ ${TYPOLOGY_PROGRAM_MIN.large_house.footprintSqm} m².`) };
  }

  const features: SiteFeature[] = [];
  const taken = wings.map((w) => w.outer);
  const cp = placeCarportAndDrive(ctx, ring, f, main, taken, [6.0, 6.2], 4.2, features, 2.7);
  if (cp) taken.push(cp);
  // Pool garden: inside setbacks, hugging the house on the garden side.
  for (const [pw, pd] of [[10.5, 4.2], [8, 3.6], [6, 3.2]]) {
    const deck = placeRect(f, ring, pw + 3.2, pd + 3.0, taken, 0.6, (cu, cv) => {
      const garden = -f.inward * cv * 0.15; // slight preference for the private rear
      return Math.hypot(cu - main.cu, cv - main.cv) + garden;
    });
    if (deck) {
      features.push(feat(f, "deck", deck));
      const along = deck.w >= deck.d;
      features.push(feat(f, "pool", { cu: deck.cu, cv: deck.cv, w: along ? pw : pd, d: along ? pd : pw }));
      taken.push(deck);
      break;
    }
  }
  const terrace = placeRect(f, ctx.plotLocalCCW, Math.min(9, main.w * 0.55), 3.4, taken, 0, (cu, cv) =>
    Math.hypot(cu - main.cu, cv - (main.cv + f.inward * (main.d / 2 + 1.7)))
  );
  if (terrace) features.push(feat(f, "terrace", terrace));

  return {
    concept: assembleConcept(ctx, f, "large_house", "06 / LARGE FAMILY HOUSE", "L-plan two-storey family house wrapping a pool garden, with deep charcoal hip roofs", "house", wings, features, {
      parkingProvided: cp ? 2 : 0,
      units: 1,
      boundaryWall: true,
      breakpointReason: "Two-storey L-plan dwelling; side walls ≥2 m from boundaries below 9 m height (MR 55 Cl. 50).",
    }),
  };
}

function synthMansion(ctx: ResidentialContext, ring: Vec2[], f: Frame, pole: [number, number], b: ReturnType<typeof computeOrientedBounds>): SynthesisResult {
  const { rules } = ctx;
  if (rules.plotAreaSqm < TYPOLOGY_PROGRAM_MIN.estate_mansion.plotSqm) {
    return {
      concept: null,
      siteBlocker: programBlocker(
        "Estate program",
        `An estate needs at least 1 rai (1,600 m²) of land; this plot is ${Math.round(rules.plotAreaSqm).toLocaleString("en-US")} m².`
      ),
    };
  }
  const ceiling = heightCeiling(ctx);
  if (ceiling < TYPOLOGY_PROGRAM_MIN.estate_mansion.minHeightM + 1.5) {
    return { concept: null, siteBlocker: siteBlocker("Height cap", `Legal height ceiling ${ceiling.toFixed(1)} m cannot hold a two-storey grand hall with its roof.`) };
  }
  const hallPref: RectUV = { cu: (b.minU + b.maxU) / 2, cv: (b.minV + b.maxV) / 2, w: Math.min(26, b.spanU * 0.42), d: Math.min(16, b.spanV * 0.34) };
  const hall = fitRect(f, ring, hallPref, 16, 11, pole);
  if (!hall) {
    return { concept: null, siteBlocker: siteBlocker("MR 55 Cl. 41 & 50", "Setbacks leave no clear 16 × 11 m area for the main hall.") };
  }
  const wings: Wing[] = [
    { outer: hall, storeys: 2, roofStyle: "hip", tone: "slate", pitchDeg: 34, overhangM: 1.3, program: "residential" },
  ];
  // Flanking wings: symmetric pair first; shrink before giving up on either side.
  for (const scale of [1, 0.8, 0.65]) {
    const wingW = Math.min(13, hall.w * 0.5) * scale;
    const wingD = Math.min(10.5, hall.d * 0.7) * scale;
    const pair = [-1, 1].map((s) => ({
      cu: hall.cu + s * (hall.w / 2 + wingW / 2),
      cv: hall.cv - f.inward * (hall.d / 2 - wingD / 2) - f.inward * 1.6 * scale,
      w: wingW,
      d: wingD,
    }));
    const ok = pair.filter((w) => rectInsideRing(f, w, ring) && !wings.some((x) => rectsOverlap(x.outer, w)));
    if (ok.length === 2 || (scale === 0.65 && ok.length === 1)) {
      for (const w of ok) wings.push({ outer: w, storeys: 2, roofStyle: "hip", tone: "slate", pitchDeg: 32, overhangM: 1.1, program: "residential" });
      break;
    }
  }

  const features: SiteFeature[] = [];
  const taken = wings.map((w) => w.outer);
  // Long reflecting pool + deck, as close behind the hall's centre line as the plot allows.
  let deckRect: RectUV | null = null;
  for (const len of [Math.min(22, hall.w * 0.85), 16, 12]) {
    const deck = placeRect(f, ring, len + 4.4, 9.0, taken, 1.2, (cu, cv) =>
      Math.abs(cu - hall.cu) * 1.4 + Math.abs(cv - (hall.cv + f.inward * (hall.d / 2 + 6))) * 0.8
    );
    if (deck) {
      deckRect = deck;
      features.push(feat(f, "deck", deck));
      const along = deck.w >= deck.d;
      features.push(feat(f, "pool", { cu: deck.cu, cv: deck.cv, w: along ? len : 4.8, d: along ? 4.8 : len }));
      taken.push(deck);
      break;
    }
  }
  // Thai sala pavilion beside the pool deck.
  if (deckRect) {
    const dk = deckRect;
    for (const size of [6, 5, 4.2]) {
      const sala = placeRect(f, ring, size, size, taken, 0.4, (cu, cv) => {
        const dx = Math.max(0, Math.abs(cu - dk.cu) - dk.w / 2);
        const dy = Math.max(0, Math.abs(cv - dk.cv) - dk.d / 2);
        return Math.hypot(dx, dy);
      });
      if (sala) {
        features.push(feat(f, "sala", sala, Math.min(6.4, ceiling - 0.2)));
        taken.push(sala);
        break;
      }
    }
  }
  // Forecourt between the hall and the road, then the entry drive.
  let parking = 0;
  const fore = placeRect(f, ctx.plotLocalCCW, Math.min(18, hall.w * 0.7), 8.5, taken, 0.8, (cu, cv) =>
    Math.abs(cu - hall.cu) * 1.2 + Math.abs(cv - (hall.cv - f.inward * (hall.d / 2 + 5.5)))
  );
  if (fore) {
    features.push(feat(f, "driveway", fore));
    taken.push(fore);
    const front = toWorld(f, fore.cu, fore.cv - (f.inward * fore.d) / 2);
    const len = distanceToPlotEdge(ctx.plotLocalCCW, front, toWorld(f, 0, -f.inward));
    if (len > 0.5) features.push(feat(f, "driveway", { cu: fore.cu, cv: fore.cv - f.inward * (fore.d / 2 + len / 2), w: 5.0, d: len }));
    parking += 4;
  }
  const garage = placeRect(f, ring, 9.5, 6.4, taken, 0.8, (cu, cv) => f.inward * cv + Math.abs(cu - hall.cu) * 0.3);
  if (garage) {
    features.push(feat(f, "carport", garage, 2.8));
    parking += 3;
  }

  return {
    concept: assembleConcept(ctx, f, "estate_mansion", "07 / ESTATE MANSION", "Symmetrical grand hall with flanking wings, a long reflecting pool and a Thai sala pavilion", "estate", wings, features, {
      parkingProvided: parking,
      units: 1,
      boundaryWall: true,
      breakpointReason: `Estate dwelling on ${(rules.plotAreaSqm / 1600).toFixed(2)} rai; ≥30% open space (MR 55 Cl. 33) kept as lawn, pool garden and permeable soil.`,
    }),
  };
}

function synthApartments(ctx: ResidentialContext, ring: Vec2[], f: Frame, _pole: [number, number], b: ReturnType<typeof computeOrientedBounds>): SynthesisResult {
  const { rules, input } = ctx;
  const fh = FLOOR_H.garden_apartments;
  const ceiling = heightCeiling(ctx);
  const storeysByHeight = Math.floor((ceiling - 1.0 - fh.ground) / fh.upper) + 1;
  const maxStoreys = Math.min(6, storeysByHeight);
  if (maxStoreys < 3) {
    return { concept: null, siteBlocker: siteBlocker("Height cap", `Legal height ceiling ${ceiling.toFixed(1)} m allows fewer than 3 storeys of walk-up apartments.`) };
  }
  const blockD = 12.4;
  const gap = Math.max(12, blockD);
  const rows = Math.max(1, Math.min(3, Math.floor((b.spanV + gap) / (blockD + gap))));
  const rects: RectUV[] = [];
  const totalV = rows * blockD + (rows - 1) * gap;
  const v0 = (b.minV + b.maxV) / 2 - totalV / 2 + blockD / 2;
  for (let r = 0; r < rows; r++) {
    const cv = v0 + r * (blockD + gap);
    const segs = Math.max(1, Math.ceil(b.spanU / 44));
    const segW = (b.spanU - (segs - 1) * 7) / segs;
    for (let s = 0; s < segs; s++) {
      const cu = b.minU + s * (segW + 7) + segW / 2;
      const fit = fitRect(f, ring, { cu, cv, w: Math.min(42, segW), d: blockD }, 16, 10.5, [cu, cv]);
      if (fit && !rects.some((x) => rectsOverlap(x, fit, 6))) rects.push(fit);
    }
  }
  if (rects.length === 0) {
    return { concept: null, siteBlocker: siteBlocker("MR 55 Cl. 41 & 50", `Setbacks leave ${Math.round(ctx.envelope.groundBuildableAreaSqm)} m²; an apartment block needs a clear 16 × 10.5 m footprint.`) };
  }

  const footprintOf = (rs: RectUV[]) => rs.reduce((s, r) => s + insetRect(r, 0.5).w * insetRect(r, 0.5).d, 0);
  // Search storeys (high -> low) and block count for the best compliant yield.
  let best: { rs: RectUV[]; storeys: number; units: number; parking: number; gfa: number } | null = null;
  const avgUnit = Math.max(30, input.avgUnitSizeSqm);
  for (let storeys = maxStoreys; storeys >= 3 && !best; storeys--) {
    const rs = [...rects];
    while (rs.length > 0) {
      const fp = footprintOf(rs);
      const gfa = fp * storeys;
      const cover = maxGroundCover(rules, gfa);
      const farCap = Math.min(rules.maxFarGfaSqm, rules.maxGfaByRoadCapSqm, 9950);
      if (fp <= cover && gfa <= farCap) {
        // Ground floor = open pilotis parking (counted in FAR, Bangkok practice).
        const resGfa = fp * (storeys - 1);
        const units = Math.max(1, Math.floor((resGfa * 0.8) / avgUnit));
        const podiumStalls = Math.floor((fp * 0.82) / 28);
        const req = computeRequiredParking({ buildingType: "condo", totalGfaSqm: gfa, netUsableSqm: resGfa * 0.8, estimatedUnits: units, avgUnitSizeSqm: input.avgUnitSizeSqm, roofDeckHeightM: fh.ground + (storeys - 1) * fh.upper }).required;
        const surface = Math.min(24, Math.floor((rules.plotAreaSqm - fp) * 0.12 / 25));
        if (podiumStalls + surface >= req) {
          best = { rs: [...rs], storeys, units, parking: podiumStalls + surface, gfa };
        }
        break;
      }
      rs.pop();
    }
  }
  if (!best || footprintOf(best.rs) < TYPOLOGY_PROGRAM_MIN.garden_apartments.footprintSqm) {
    return {
      concept: null,
      siteBlocker: siteBlocker(
        "MR 55 Cl. 33 / BMA 2544 parking",
        "No block layout meets ≥30% open space, the zone FAR/OSR and on-site parking together on this plot."
      ),
    };
  }

  const wings: Wing[] = best.rs.map((r) => ({ outer: r, storeys: best!.storeys, roofStyle: "flat", tone: "concrete", pitchDeg: 0, overhangM: 0.5, program: "parking_podium" }));
  const features: SiteFeature[] = [];
  // Shared garden + lap pool between rows.
  if (best.rs.length >= 2) {
    const a = best.rs[0];
    const c = best.rs.find((r) => Math.abs(r.cv - a.cv) > 1) ?? null;
    if (c) {
      const midV = (a.cv + c.cv) / 2;
      const pool: RectUV = { cu: (b.minU + b.maxU) / 2, cv: midV, w: Math.min(16, b.spanU * 0.4), d: 4.2 };
      const deck: RectUV = { ...pool, w: pool.w + 3.4, d: pool.d + 3.2 };
      if (rectInsideRing(f, deck, ctx.plotLocalCCW) && !best.rs.some((r) => rectsOverlap(r, deck))) {
        features.push({ kind: "deck", center: toWorld(f, deck.cu, deck.cv), angleRad: f.angle, widthM: deck.w, depthM: deck.d });
        features.push({ kind: "pool", center: toWorld(f, pool.cu, pool.cv), angleRad: f.angle, widthM: pool.w, depthM: pool.d });
      }
    }
  }
  // Entry drive from the road.
  const first = best.rs.reduce((m, r) => (f.inward * r.cv < f.inward * m.cv ? r : m), best.rs[0]);
  const entry = toWorld(f, first.cu, first.cv - f.inward * first.d / 2);
  const len = distanceToPlotEdge(ctx.plotLocalCCW, entry, toWorld(f, 0, -f.inward));
  if (len > 0.5) {
    features.push({ kind: "driveway", center: toWorld(f, first.cu, first.cv - f.inward * (first.d / 2 + len / 2)), angleRad: f.angle, widthM: 6.0, depthM: len });
  }

  return {
    concept: assembleConcept(ctx, f, "garden_apartments", "08 / GARDEN APARTMENTS", `${best.rs.length} walk-up block${best.rs.length > 1 ? "s" : ""} of ${best.storeys} storeys over pilotis parking, framing a shared pool garden`, "apartment", wings, features, {
      parkingProvided: best.parking,
      parkingOnGround: true,
      units: best.units,
      boundaryWall: false,
      breakpointReason: `Residential-collective walk-up below 23 m and below 10,000 m² (outside MR 33 high-rise / extra-large rules).`,
    }),
  };
}

export function synthesizeResidentialTypology(
  id: "small_house" | "large_house" | "estate_mansion" | "garden_apartments",
  ctx: ResidentialContext
): SynthesisResult {
  const ring = largestRing(ctx.envelope.groundBuildablePolygons);
  if (!ring || ring.length < 3) {
    return { concept: null, siteBlocker: siteBlocker("MR 55 Cl. 41 & 50", "Setbacks leave no buildable ground on this plot.") };
  }
  const f = makeFrame(ctx);
  const b = computeOrientedBounds([ring], f.angle);
  const poleW = poleOfInaccessibility(ring, 0.4).center;
  const pole = toUV(f, poleW);
  if (id === "small_house") return synthSmallHouse(ctx, ring, f, pole, b);
  if (id === "large_house") return synthLargeHouse(ctx, ring, f, pole, b);
  if (id === "estate_mansion") return synthMansion(ctx, ring, f, pole, b);
  return synthApartments(ctx, ring, f, pole, b);
}

// ---------------------------------------------------------------------------------------------
// Legal feasibility gate (statute-level blockers, evaluated before any geometry)
// ---------------------------------------------------------------------------------------------

/** Zones where the B.E. 2556 plan gives no private building right. */
const NO_PRIVATE_DEVELOPMENT = new Set(["ส.", "ทหาร", "ขาว"]);

export function evaluateLegalBlockers(
  id: ConceptStrategy,
  input: PlotInput,
  rules: RuleEvaluation
): TypologyBlocker[] {
  const out: TypologyBlocker[] = [];
  const zone = input.zoneCode;
  const zoneClause = rules.zoneClause || "B.E. 2556";
  const entry = TYPOLOGY_CATALOG.find((t) => t.id === id)!;

  if (NO_PRIVATE_DEVELOPMENT.has(zone) || rules.baseFar <= 0) {
    const reason =
      ZONE_STANDARDS[zone]?.restrictedReason ?? `Zone ${zone} gives no private building right.`;
    out.push(zoneBlocker(zone, zoneClause, reason));
    return out;
  }

  const zoneCap = ZONE_STANDARDS[zone]?.maxHeightCapM;
  const capClause = /^[ยก]\./.test(zone) ? `${zoneClause} ¶3(4)` : zoneClause;

  if (entry.family === "tower" && id !== "max_yield") {
    if (typeof zoneCap === "number" && zoneCap < 23) {
      out.push(
        zoneBlocker(
          zone,
          capClause,
          `Zone ${zone} caps building height at ${zoneCap.toFixed(0)} m, below the 23 m high-rise threshold.`
        )
      );
    }
    if (input.ruleToggles.roadWidthHeightGate) {
      if (rules.primaryRoadWidthM < 10) {
        out.push(
          blocker(
            "LEGAL",
            "MR 33 Cl. 2",
            `Fronting road is ${rules.primaryRoadWidthM.toFixed(1)} m wide; a high-rise needs a public road at least 10 m wide.`,
            "mr33"
          )
        );
      } else if (rules.frontageWidthM < 12) {
        out.push(
          blocker(
            "LEGAL",
            "MR 33 Cl. 2",
            `Road frontage is ${rules.frontageWidthM.toFixed(1)} m; a high-rise needs at least 12 m of frontage on that road.`,
            "mr33"
          )
        );
      }
    }
    if (out.length === 0 && !rules.highRiseAllowed) {
      out.push(
        blocker("LEGAL", "MR 33 Cl. 2", rules.highRiseBlockReason ?? "High-rise construction is not permitted on this plot.", "mr33")
      );
    }
  }

  // Apartment / condominium buildings (อาคารอยู่อาศัยรวม): zone bans and floor-area caps.
  const isCollective =
    entry.family === "apartment" || ((entry.family === "tower" || entry.family === "midrise") && isCollectiveResidential(input));
  if (isCollective) {
    const cap = collectiveResidentialCap(zone, rules);
    if (cap.capSqm === 0) {
      out.push(zoneBlocker(zone, zoneClause, cap.reason));
    } else if (entry.family === "tower" && id !== "max_yield" && cap.capSqm < 5000) {
      out.push(
        zoneBlocker(zone, zoneClause, `${cap.reason} That is too small for a high-rise residential tower.`)
      );
    }
  }

  if (entry.family === "apartment" && typeof zoneCap === "number" && zoneCap < TYPOLOGY_PROGRAM_MIN.garden_apartments.minHeightM) {
    out.push(
      zoneBlocker(
        zone,
        capClause,
        `Zone ${zone} caps height at ${zoneCap.toFixed(0)} m; three walk-up storeys need at least ${TYPOLOGY_PROGRAM_MIN.garden_apartments.minHeightM} m.`
      )
    );
  }
  return out;
}

/** Adds the B.E. 2556 apartment floor-area row to a collective-residential concept's checklist. */
export function withCollectiveCapCheck(
  concept: ConceptDesign,
  input: PlotInput,
  rules: RuleEvaluation
): ConceptDesign {
  const cap = collectiveResidentialCap(input.zoneCode, rules);
  const ok = concept.totalFarGfaSqm <= cap.capSqm + 0.5;
  const row = {
    id: "zone-use",
    category: "ZONING" as const,
    clause: rules.zoneClause || "B.E. 2556",
    label: "Apartment-Building Floor-Area Limit",
    required: Number.isFinite(cap.capSqm)
      ? `≤ ${Math.round(cap.capSqm).toLocaleString("en-US")} m² total floor area`
      : "No floor-area limit for apartment buildings on this plot",
    actual: `${Math.round(concept.totalFarGfaSqm).toLocaleString("en-US")} m²`,
    status: ok ? ("PASS" as const) : ("FAIL" as const),
    detail: cap.reason || "B.E. 2556 sets no apartment floor-area cap here.",
  };
  const checklist = [row, ...concept.checklist.filter((c) => c.id !== "zone-use")];
  const failCount = checklist.filter((c) => c.status === "FAIL").length;
  return {
    ...concept,
    checklist,
    passCount: checklist.filter((c) => c.status === "PASS").length,
    failCount,
    compliant: failCount === 0,
  };
}

export function buildTypologyOptions(
  input: PlotInput,
  rules: RuleEvaluation,
  generated: Map<ConceptStrategy, ConceptDesign | null>,
  siteBlockers: Map<ConceptStrategy, TypologyBlocker | undefined>
): TypologyOption[] {
  return TYPOLOGY_CATALOG.map((t) => {
    const legal = evaluateLegalBlockers(t.id, input, rules);
    const site = siteBlockers.get(t.id);
    const blockers = [...legal, ...(site ? [site] : [])];
    const concept = generated.get(t.id) ?? null;
    return {
      id: t.id,
      number: t.number,
      name: t.name,
      shortName: t.shortName,
      family: t.family,
      description: t.description,
      feasible: blockers.length === 0 && concept !== null,
      blockers,
    };
  });
}

export type { ResidentialContext };

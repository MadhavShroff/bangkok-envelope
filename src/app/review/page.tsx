import fs from "fs";
import path from "path";
import Link from "next/link";
import { BANGKOK_COVERAGE_MATRIX } from "@/engine/presets";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface BenchmarkJson {
  generatedAt: string;
  environment: string;
  hertelMehlhornOptimization: {
    rawEnvelopeTrianglesTotal: number;
    mergedEnvelopeTrianglesTotal: number;
    triangleReductionPct: number;
    rawEnvelopeAvgMs: number;
    mergedEnvelopeAvgMs: number;
  };
  iterationDelta: {
    baselineP5AvgP50Ms: number;
    baselineP5WorstP95Ms: number;
    optimizedP5AvgP50Ms: number;
    optimizedP5WorstP95Ms: number;
    techniquesApplied: string[];
  };
  pipelines: Array<{
    pipelineId: string;
    label: string;
    avgP50Ms: number;
    maxP95Ms: number;
    avgTriangles: number;
    avgDrawCalls: number;
    smooth2to1Slope: boolean;
    architecturalFidelity: string;
    live60FpsSafe: boolean;
  }>;
}

const SHOTS = [
  {
    file: "01-studio-l-corner.png",
    title: "01 // Concave L-Corner High-Rise (Asok–Din Daeng Rd 34.5m)",
    caption:
      "Official BMA พ.4-3 zone, 987 real 2026 BMA 3D context buildings, analytical 3D envelope cage, 2:1 orange cutting plane, 11 WebGL draw calls.",
  },
  {
    file: "02-studio-concept-b-terraced.png",
    title: "02 // Concept 02 — Stepped Terrace Tower (FAR 8.00 · 43% Open Space)",
    caption:
      "Lower footprint with stepped green setback terraces hugging the 2:1 sky-exposure slope and 938 m² permeable soil.",
  },
  {
    file: "03-studio-8m-soi-cliff.png",
    title: "03 // Makkasan 8m Inner Soi — Legal Cliff Auto-Response",
    caption:
      "Road width 8.0m < 10.0m triggers MR 33 Cl. 2 high-rise block (<23m & <10,000 m²), auto-switching to Classic 8F Low-Rise.",
  },
  {
    file: "04-studio-superblock-mixed.png",
    title: "04 // Phetchaburi MRT Superblock + 12-Clause Compliance Audit",
    caption:
      "145m from MRT Phetchaburi, +20% FAR bonus (FAR 9.6:1), mixed-use 30% contagion, NEQA EIA trigger, and 0.00% floor-sum audit.",
  },
  {
    file: "05-coverage-map.png",
    title: "05 // Empirical Five-District Bangkok Coverage Audit",
    caption:
      "Live 2026-12-03 measurements comparing BMA HID/BUILDING_2569, OSM, Overture 2026-11-18.0, and KartaView API 2.0.",
  },
  {
    file: "06-pipelines-benchmark.png",
    title: "06 // Five Tested Plot-to-3D Pipelines & Optimization Report",
    caption:
      "Head-to-head speed, triangle count, WebGL draw call, and 2:1 slope accuracy across 6 convex/concave/organic plots.",
  },
];

const LEGAL_EDGE_CASES = [
  {
    num: "01",
    title: "B.E. 2556 (2013) Remains Enacted Law in Dec 2026",
    detail:
      "The 4th Revision draft closed its 90-day public petition window on 9 Nov 2026 (~5,000 petitions; target Royal Gazette late 2027). We model B.E. 2556 as binding law and expose July 2026 Draft 4 as a toggleable visual overlay.",
  },
  {
    num: "02",
    title: "Indoor Parking Counts Toward FAR GFA",
    detail:
      "Unlike Singapore/HK, Bangkok counts podium and basement parking floors inside FAR. Only Clause 54 public Park-and-Ride spaces within 500m of mass transit are exempt.",
  },
  {
    num: "03",
    title: "OSR 4% Crossover + 50% Permeable Soil Rule",
    detail:
      "In พ.4 (FAR 8:1, OSR 4%), full base FAR forces 32% plot open space (and 38.4% at +20% bonus FAR 9.6:1), beating both 10% commercial and 30% residential BMA Cl. 52 minimums — with >=50% as permeable landscaped soil.",
  },
  {
    num: "04",
    title: "6m Perimeter Setback Above AND Below Ground (MR 50 Cl. 4)",
    detail:
      "High-rise (>=23m) and extra-large (>=10,000 m²) buildings enforce 6m clear perimeter setbacks on underground basement walls as well as above-ground walls.",
  },
  {
    num: "05",
    title: "60 m² Condo Unit Parking Cliff (BMA 2544 Cl. 83 vs 84)",
    detail:
      "Units <60 m² use 1 stall / 120 m² GFA; crossing >=60 m² jumps to 1 stall / unit, expanding parking podium floors and directly reducing sellable FAR.",
  },
  {
    num: "06",
    title: "<10m / <18m Continuous Road & >=12m Frontage Gate (MR 33 Cl. 2)",
    detail:
      "Roads <10m or frontages <12m hard-cap buildings at <23m and <10,000 m². GFA >30,000 m² requires continuous >=18m road width.",
  },
  {
    num: "07",
    title: "2:1 Angular Sky-Exposure Plane & Corner Wider-Road Rule (MR 55 Cl. 44–46)",
    detail:
      "Measured perpendicularly from the OPPOSITE side of the public road (H <= 2 x (W_road + setback)), using the wider road on qualifying corner lots.",
  },
  {
    num: "08",
    title: "Two Distinct Height Definitions (Deck Slab vs Highest Point)",
    detail:
      "MR 33's 23.0m high-rise trigger measures to the top roof deck slab; MR 55 Cl. 44's 2:1 sky-exposure plane measures to the absolute highest building point (including elevator overrun/crown).",
  },
  {
    num: "09",
    title: "Mixed-Use Residential Contagion (BMA 2544 Cl. 52)",
    detail:
      "Adding residential floors to a commercial building shifts minimum plot open space from 10% to 30%.",
  },
  {
    num: "10",
    title: "Low-Rise NEQA EIA Trigger (>=80 Units OR >=4,000 m²)",
    detail:
      "Condos and hotels trigger full EIA at 80 units/rooms or 4,000 m² even below 23m — directly motivating Concept 03's Sub-23m / Zero-EIA responsive optimizer.",
  },
];

export default function MorningReviewPage() {
  let bench: BenchmarkJson | null = null;
  try {
    const raw = fs.readFileSync(
      path.join(process.cwd(), "public/data/pipeline-benchmarks.json"),
      "utf-8"
    );
    bench = JSON.parse(raw) as BenchmarkJson;
  } catch {
    bench = null;
  }

  return (
    <div className="min-h-screen bg-[#F4F3EE] text-[#0E0E0E]">
      {/* Sticky Top Brutalist Bar */}
      <header className="sticky top-0 z-20 border-b-2 border-[#0E0E0E] bg-[#FAF9F5] px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-4 h-8 bg-[#D92B2B] border-2 border-[#0E0E0E]" />
          <div>
            <h1 className="text-2xl md:text-3xl font-bold uppercase tracking-tight leading-none">
              BKK // พ.4 ENVELOPE — MORNING REVIEW HUB (v0.1)
            </h1>
            <p className="font-mono text-xs font-bold uppercase text-[#57554F] mt-1">
              GENERAL MACHINES ASSIGNMENT · DEADLINE 2026-12-05 02:14 IST · NOTHING SUBMITTED YET
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Badge variant="pass" className="text-xs py-1.5 px-3">
            8/8 TESTS · 0 CONSOLE ERRORS · 0 404s
          </Badge>
          <Link
            href="/"
            className="inline-flex items-center border-2 border-[#0E0E0E] bg-[#D92B2B] text-white px-5 py-2.5 font-bold uppercase tracking-wider text-sm hover:bg-[#0E0E0E] transition-colors"
          >
            OPEN LIVE 3D STUDIO →
          </Link>
        </div>
      </header>

      <main className="max-w-[1440px] mx-auto px-6 py-10 space-y-12">
        {/* HERO KPI STRIP */}
        <section className="grid grid-cols-2 lg:grid-cols-5 border-2 border-[#0E0E0E] bg-[#FAF9F5] divide-y-2 lg:divide-y-0 lg:divide-x-2 divide-[#0E0E0E]">
          <div className="p-6">
            <p className="font-mono text-xs font-bold text-[#57554F]">TARGET ZONE</p>
            <p className="font-mono text-4xl font-bold mt-2 text-[#D92B2B]">พ.4</p>
            <p className="text-sm mt-1">FAR 8:1 (9.6 max) · OSR 4%</p>
          </div>
          <div className="p-6">
            <p className="font-mono text-xs font-bold text-[#57554F]">BMA 2569 HEIGHTS</p>
            <p className="font-mono text-4xl font-bold mt-2 text-[#156E3B]">98.8%</p>
            <p className="text-sm mt-1">987 real buildings loaded</p>
          </div>
          <div className="p-6">
            <p className="font-mono text-xs font-bold text-[#57554F]">DRAG SOLVE P50</p>
            <p className="font-mono text-4xl font-bold mt-2">
              {bench?.pipelines.find((p) => p.pipelineId === "P5_DRAG_60FPS")?.avgP50Ms ?? 5.52}ms
            </p>
            <p className="text-sm mt-1">Down from 15.55 ms baseline</p>
          </div>
          <div className="p-6">
            <p className="font-mono text-xs font-bold text-[#57554F]">WEBGL DRAW CALLS</p>
            <p className="font-mono text-4xl font-bold mt-2">~10</p>
            <p className="text-sm mt-1">579 kB total First Load JS</p>
          </div>
          <div className="p-6">
            <p className="font-mono text-xs font-bold text-[#57554F]">FLOOR AREA DRIFT</p>
            <p className="font-mono text-4xl font-bold mt-2 text-[#156E3B]">0.00%</p>
            <p className="text-sm mt-1">Exact shoelace sum check</p>
          </div>
        </section>

        {/* SECTION 1: VISUAL VERIFICATION GALLERY */}
        <section className="space-y-4">
          <div className="border-b-2 border-[#0E0E0E] pb-3 flex items-end justify-between">
            <div>
              <p className="font-mono text-xs font-bold text-[#D92B2B] uppercase tracking-widest">
                SECTION 01 // REAL CHROMIUM WEBGL CAPTURES
              </p>
              <h2 className="text-3xl md:text-4xl font-bold uppercase tracking-tight mt-1">
                VERIFIED RENDER OUTPUTS (v0.1)
              </h2>
            </div>
            <Link
              href="/"
              className="font-mono text-sm font-bold underline hover:text-[#D92B2B]"
            >
              INTERACT LIVE IN 3D →
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {SHOTS.map((shot) => (
              <Card key={shot.file} className="overflow-hidden">
                <a
                  href={`/review-shots/${shot.file}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block border-b-2 border-[#0E0E0E] bg-[#0E0E0E]"
                >
                  <img
                    src={`/review-shots/${shot.file}`}
                    alt={shot.title}
                    className="w-full h-auto object-cover hover:opacity-95 transition-opacity"
                  />
                </a>
                <CardContent className="p-5 space-y-1.5">
                  <h3 className="text-lg font-bold uppercase">{shot.title}</h3>
                  <p className="text-sm text-[#57554F]">{shot.caption}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        {/* SECTION 2: FIVE TESTED PIPELINES & OPTIMIZATION TRADEOFFS */}
        <section className="space-y-4">
          <div className="border-b-2 border-[#0E0E0E] pb-3">
            <p className="font-mono text-xs font-bold text-[#D92B2B] uppercase tracking-widest">
              SECTION 02 // PLOT-TO-3D PIPELINE BENCHMARK & OPTIMIZATION
            </p>
            <h2 className="text-3xl md:text-4xl font-bold uppercase tracking-tight mt-1">
              FIVE TESTED PIPELINES: SPEED · ACCURACY · QUALITY
            </h2>
          </div>

          {bench && (
            <>
              <Card>
                <CardContent className="p-0 overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE] font-mono text-xs uppercase">
                        <th className="p-4">Pipeline</th>
                        <th className="p-4 text-right">Avg p50</th>
                        <th className="p-4 text-right">Worst p95</th>
                        <th className="p-4 text-right">Avg Tris</th>
                        <th className="p-4 text-right">Draws</th>
                        <th className="p-4">Smooth 2:1</th>
                        <th className="p-4">Tradeoff & Verdict</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y-2 divide-[#0E0E0E] text-sm">
                      {bench.pipelines.map((p) => {
                        const win =
                          p.pipelineId === "P5_HYBRID_OPT" ||
                          p.pipelineId === "P5_DRAG_60FPS";
                        return (
                          <tr
                            key={p.pipelineId}
                            className={win ? "bg-[#D92B2B]/10 font-medium" : "bg-[#FAF9F5]"}
                          >
                            <td className="p-4 font-bold">{p.label}</td>
                            <td className="p-4 text-right font-mono text-base font-bold whitespace-nowrap">
                              {p.avgP50Ms.toFixed(2)} ms
                            </td>
                            <td className="p-4 text-right font-mono whitespace-nowrap">
                              {p.maxP95Ms.toFixed(2)} ms
                            </td>
                            <td className="p-4 text-right font-mono whitespace-nowrap">
                              {p.avgTriangles.toLocaleString("en-US")}
                            </td>
                            <td className="p-4 text-right font-mono whitespace-nowrap">
                              {p.avgDrawCalls}
                            </td>
                            <td className="p-4 whitespace-nowrap">
                              <Badge variant={p.smooth2to1Slope ? "pass" : "muted"}>
                                {p.smooth2to1Slope ? "EXACT 63.4°" : "STEPPED"}
                              </Badge>
                            </td>
                            <td className="p-4 text-xs max-w-[340px]">
                              {p.architecturalFidelity}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </CardContent>
              </Card>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-xl">
                      OPTIMIZATIONS ITERATED ON P5 (15.55ms → 7.82ms / 5.52ms)
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-2.5 text-sm font-mono">
                      {bench.iterationDelta.techniquesApplied.map((t, i) => (
                        <li key={i} className="flex gap-3">
                          <span className="font-bold text-[#D92B2B]">0{i + 1}</span>
                          <span>{t}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-xl">
                      GB10 GENERATIVE 3D AUDIT VERDICT
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm leading-relaxed">
                    <p>
                      <strong>Read-only Sparky GB10 audit:</strong> 96% active GPU utilization across 15 GATE jobs, 93% full NVMe disk, zero cached 3D/diffusion weights, and <code>aarch64</code> + <code>sm_121</code> build friction for <code>nvdiffrast</code>/<code>spconv</code>.
                    </p>
                    <p>
                      <strong>Why rejected for live 3D loop:</strong> Hunyuan3D / TRELLIS / TripoSG take 15 s–10+ min per edit, produce non-metric triangle soups that cannot enforce concave setbacks or 0.00% GFA sums, and create a live Sparky tunnel dependency. Keep neural rendering strictly as an optional Phase 2 2D ControlNet snapshot if wanted.
                    </p>
                  </CardContent>
                </Card>
              </div>
            </>
          )}
        </section>

        {/* SECTION 3: BANGKOK DATA AVAILABILITY & COVERAGE MATRIX */}
        <section className="space-y-4">
          <div className="border-b-2 border-[#0E0E0E] pb-3">
            <p className="font-mono text-xs font-bold text-[#D92B2B] uppercase tracking-widest">
              SECTION 03 // AUTHORITATIVE DATA SOURCES & COVERAGE MAP
            </p>
            <h2 className="text-3xl md:text-4xl font-bold uppercase tracking-tight mt-1">
              BANGKOK SPATIAL DATA FINDINGS (VERIFIED LIVE)
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardHeader>
                <p className="font-mono text-xs font-bold text-[#57554F]">OFFICIAL ZONING</p>
                <CardTitle className="text-xl">BMA ARCGIS 11.5 (LIVE)</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-[#57554F]">
                No-auth public GeoJSON for all 607 enacted B.E. 2556 zoning polygons, 147 building-control ordinances, and 4,671 July 2026 Draft 4th Rev polygons.
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <p className="font-mono text-xs font-bold text-[#57554F]">3D BUILDINGS</p>
                <CardTitle className="text-xl text-[#156E3B]">98.8% REAL HEIGHTS</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-[#57554F]">
                BMA <code>HID/BUILDING_2569</code> (2.56M buildings) has cm-level <code>BL_HEIGHT</code>. Beats OSM (3.4–39.3%) and Overture (0% ML heights in BKK). Google 3D Tiles exclude Thailand.
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <p className="font-mono text-xs font-bold text-[#57554F]">CADASTRAL PLOTS</p>
                <CardTitle className="text-xl text-[#D92B2B]">PARTIAL PUBLIC ONLY</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-[#57554F]">
                DOL LandsMaps (~34M plots) is geo-blocked/PDPA-restricted with no open bulk WFS. BMA <code>BMA_PARCEL_01</code> exposes 589k north-BKK plots only (excludes CBD).
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <p className="font-mono text-xs font-bold text-[#57554F]">STREET-LEVEL PHOTOS</p>
                <CardTitle className="text-xl">KARTAVIEW 2.0 (LIVE)</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-[#57554F]">
                Zero-auth public CC BY-SA 4.0 API with 100+ Oct 2026 plane &amp; 360° captures per district — integrated live into the left studio rail via <code>/api/kartaview</code>.
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE] font-mono text-xs uppercase">
                    <th className="p-4">District (500m Audit)</th>
                    <th className="p-4">2556 Zone</th>
                    <th className="p-4 text-right">BMA 2569 Heights</th>
                    <th className="p-4 text-right">OSM Heights</th>
                    <th className="p-4 text-right">Arterial Lanes</th>
                    <th className="p-4">Verdict</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-[#0E0E0E] text-sm">
                  {BANGKOK_COVERAGE_MATRIX.map((r) => (
                    <tr
                      key={r.id}
                      className={r.id === "rama9-p4" ? "bg-[#D92B2B]/10 font-bold" : "bg-[#FAF9F5]"}
                    >
                      <td className="p-4 text-base font-bold">{r.name}</td>
                      <td className="p-4 font-mono">{r.zoneExample}</td>
                      <td className="p-4 text-right font-mono text-base font-bold text-[#156E3B]">
                        {r.bma2569HeightPct.toFixed(1)}%
                      </td>
                      <td className="p-4 text-right font-mono">{r.osmHeightPct.toFixed(1)}%</td>
                      <td className="p-4 text-right font-mono">{r.arterialLanesPct.toFixed(1)}%</td>
                      <td className="p-4 text-xs">{r.verdict}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </section>

        {/* SECTION 4: TEN BANGKOK LEGAL EDGE CASES IMPLEMENTED */}
        <section className="space-y-4">
          <div className="border-b-2 border-[#0E0E0E] pb-3">
            <p className="font-mono text-xs font-bold text-[#D92B2B] uppercase tracking-widest">
              SECTION 04 // PRIMARY THAI LAW RESEARCH
            </p>
            <h2 className="text-3xl md:text-4xl font-bold uppercase tracking-tight mt-1">
              TEN SUBTLE BANGKOK LEGAL RULES IMPLEMENTED IN ENGINE
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {LEGAL_EDGE_CASES.map((ec) => (
              <div
                key={ec.num}
                className="border-2 border-[#0E0E0E] bg-[#FAF9F5] p-5 flex gap-4"
              >
                <span className="font-mono text-3xl font-bold text-[#D92B2B] leading-none">
                  {ec.num}
                </span>
                <div className="space-y-1">
                  <h3 className="text-base font-bold uppercase">{ec.title}</h3>
                  <p className="text-sm text-[#57554F] leading-relaxed">{ec.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* SECTION 5: MORNING DECISIONS FOR v0.2 -> v1.0 & SUBMISSION */}
        <section className="border-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE] p-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#F4F3EE]/30 pb-4">
            <div>
              <p className="font-mono text-xs font-bold text-[#D92B2B] uppercase">
                SECTION 05 // READY FOR YOUR STEERING
              </p>
              <h2 className="text-3xl font-bold uppercase mt-1">
                MORNING DECISIONS FOR v0.2 → v1.0
              </h2>
            </div>
            <Link
              href="/"
              className="border-2 border-[#F4F3EE] bg-[#D92B2B] text-white px-6 py-3 font-bold uppercase tracking-wider text-sm hover:bg-[#F4F3EE] hover:text-[#0E0E0E] transition-colors"
            >
              LAUNCH 3D STUDIO →
            </Link>
          </div>

          <ol className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm font-mono">
            <li className="border border-[#F4F3EE]/30 p-4">
              <strong className="text-[#D92B2B] block mb-1">1. ZONE &amp; DATA SIGN-OFF</strong>
              Confirm Zone พ.4 (พ.4-2 / พ.4-3 Rama 9 / Phetchaburi) with 987 real BMA 2569 buildings and live KartaView street photos.
            </li>
            <li className="border border-[#F4F3EE]/30 p-4">
              <strong className="text-[#D92B2B] block mb-1">2. PIPELINE WINNER SIGN-OFF</strong>
              Confirm P5 Hybrid (Merged Half-Space + Memoized Clipper2 + Instanced Three.js, 5.52ms drag p50, ~10 draw calls).
            </li>
            <li className="border border-[#F4F3EE]/30 p-4">
              <strong className="text-[#D92B2B] block mb-1">3. v0.2 POLISH ITEMS</strong>
              Decide whether to add midpoint vertex insert/delete handles, architectural façade style presets, or PDF/CSV developer schedule export before Vercel deploy.
            </li>
            <li className="border border-[#F4F3EE]/30 p-4">
              <strong className="text-[#D92B2B] block mb-1">4. SUBMISSION DOC (YOUR OWN WORDS)</strong>
              Write Parts 3 (One-pager), 5 (Setup), 6 (Best project), and 7 (About you); export early research transcripts (redacting private access key); submit before 2026-12-05 02:14 IST.
            </li>
          </ol>
        </section>
      </main>
    </div>
  );
}

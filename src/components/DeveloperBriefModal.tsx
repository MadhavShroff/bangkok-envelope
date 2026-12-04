"use client";

import React, { useEffect } from "react";
import type { ConceptDesign, FeasibilityResult, PlotInput } from "@/engine/types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Download, Printer, X } from "lucide-react";

interface DeveloperBriefModalProps {
  plot: PlotInput;
  result: FeasibilityResult;
  activeConcept: ConceptDesign;
  onSelectConcept: (idx: number) => void;
  onClose: () => void;
}

// Indicative Q4 2026 Bangkok district benchmarks (THB / sqm) calibrated by B.E. 2556 zone tier
function getDistrictBenchmark(plot: PlotInput): {
  label: string;
  condoThb: number;
  hotelThb: number;
  officeThb: number;
  mixedThb: number;
} {
  if (plot.zoneCode === "พ.5") {
    return {
      label: "CORE CBD (SILOM / ASOKE)",
      condoThb: 265_000,
      hotelThb: 210_000,
      officeThb: 195_000,
      mixedThb: 235_000,
    };
  }
  if (plot.zoneCode === "พ.4" || plot.zoneCode === "ย.10") {
    return {
      label: "CBD SUB-CENTER (พ.4 / ย.10)",
      condoThb: 185_000,
      hotelThb: 160_000,
      officeThb: 148_000,
      mixedThb: 170_000,
    };
  }
  if (plot.zoneCode === "พ.3" || plot.zoneCode === "พ.2" || plot.zoneCode === "ย.9") {
    return {
      label: "TAO POON / TRANSIT CORRIDOR",
      condoThb: 128_000,
      hotelThb: 118_000,
      officeThb: 110_000,
      mixedThb: 124_000,
    };
  }
  return {
    label: "OUTER BANGKOK CORRIDOR",
    condoThb: 98_000,
    hotelThb: 92_000,
    officeThb: 88_000,
    mixedThb: 95_000,
  };
}

function computeProForma(plot: PlotInput, c: ConceptDesign) {
  // Detached dwellings sell (almost) their whole floor area; towers sell net of cores/corridors.
  const isDwelling = c.family === "house" || c.family === "estate";
  const sellableRatio = isDwelling ? 0.95 : plot.buildingType === "office" ? 0.82 : 0.78;
  const sellableNlaSqm = c.netUsableSqm * sellableRatio;
  const bench = getDistrictBenchmark(plot);

  const pricePerSqmThb =
    plot.buildingType === "condo" || isDwelling
      ? bench.condoThb
      : plot.buildingType === "hotel"
        ? bench.hotelThb
        : plot.buildingType === "office"
          ? bench.officeThb
          : bench.mixedThb;

  const aboveCostPerSqm = c.isHighRise ? 33_500 : isDwelling ? 21_000 : 24_500;
  const basementGfa = c.basements.reduce((s, b) => s + b.areaSqm, 0);
  const basementCostPerSqm = 38_000; // Bangkok soft-clay diaphragm wall excavation

  const gdvThbM = (sellableNlaSqm * pricePerSqmThb) / 1_000_000;
  const buildCostThbM =
    (c.totalFarGfaSqm * aboveCostPerSqm + basementGfa * basementCostPerSqm) / 1_000_000;
  const softAndFinanceM = buildCostThbM * 0.16;
  const netDevValueM = gdvThbM - buildCostThbM - softAndFinanceM;
  const grossMarginPct = gdvThbM > 0 ? (netDevValueM / gdvThbM) * 100 : 0;

  return {
    sellableNlaSqm,
    gdvThbM,
    buildCostThbM,
    netDevValueM,
    grossMarginPct,
    pricePerSqmThb,
    eiaMonths: c.eiaRequired ? "9–12 mo" : "0 mo (Fast)",
  };
}

export function DeveloperBriefModal({
  plot,
  result,
  activeConcept,
  onSelectConcept,
  onClose,
}: DeveloperBriefModalProps) {
  const { rules, concepts } = result;
  const bench = getDistrictBenchmark(plot);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleExportJson = () => {
    const payload = {
      generatedAt: new Date().toISOString(),
      tool: "BKK // พ.3-6 Envelope Studio",
      datum: "WGS 84 / Anchored UTM Zone 47N (EPSG:32647)",
      site: {
        name: plot.name,
        subzone: rules.subzone,
        lawRegime: rules.lawRegimeLabel,
        parcelMeta: plot.parcelMeta ?? null,
        plotAreaSqm: rules.plotAreaSqm,
        frontageWidthM: rules.frontageWidthM,
        primaryRoadName: rules.primaryRoadName,
        primaryRoadWidthM: rules.primaryRoadWidthM,
        transitDistanceM: plot.transitDistanceM,
      },
      statutoryLimits: {
        baseFar: rules.baseFar,
        effectiveFar: rules.effectiveFar,
        osrPct: rules.osrPct,
        highRiseAllowed: rules.highRiseAllowed,
        maxHeightByLawM: rules.maxHeightByLawM,
        setbacks: rules.setbacks,
      },
      concepts: concepts.map((c) => ({
        id: c.id,
        name: c.name,
        compliant: c.compliant,
        achievedFar: c.achievedFar,
        totalFarGfaSqm: c.totalFarGfaSqm,
        roofDeckHeightM: c.roofDeckHeightM,
        floorCount: c.floorCount,
        basements: c.basements.map((b) => ({
          label: b.label,
          depthM: b.bottomElevationM,
          areaSqm: b.areaSqm,
          stalls: b.stallsProvided,
        })),
        estimatedUnits: c.estimatedUnits,
        parkingRequired: c.parkingRequired,
        parkingProvided: c.parkingProvided,
        eiaRequired: c.eiaRequired,
        proFormaThbM: computeProForma(plot, c),
        checklist: c.checklist,
      })),
    };

    const safeId = plot.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "site";
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bkk-feasibility-${safeId}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Scale exact 2D Architectural Section SVG (Road + 2:1 Sky Plane + Tower + Underground B1-B3!)
  const roadW = Math.min(36, Math.max(4, rules.primaryRoadWidthM));
  const setbackM = activeConcept.isHighRise
    ? rules.setbacks.highRisePerimeterM
    : rules.setbacks.frontM;
  const plotDepthM = Math.max(24, Math.sqrt(rules.plotAreaSqm));
  const maxZ = Math.max(36, activeConcept.topHeightM + 12);
  const minZ = -Math.max(12, activeConcept.basementDepthM + 4);

  const svgW = 680;
  const svgH = 270;
  const padL = 42;
  const padR = 24;
  const padT = 22;
  const padB = 26;
  const worldW = roadW + plotDepthM + 10;
  const worldH = maxZ - minZ;
  const sx = (x: number) => padL + (x / worldW) * (svgW - padL - padR);
  const sy = (z: number) => padT + ((maxZ - z) / worldH) * (svgH - padT - padB);

  // Opposite road edge at x = 0, plot front edge at x = roadW
  const skyX2 = roadW + plotDepthM;
  const skyZ2 = Math.min(maxZ, 2 * skyX2);
  const bldgLeft = roadW + setbackM;
  const bldgRight = Math.max(bldgLeft + 10, roadW + plotDepthM - setbackM);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0E0E0E]/75 flex items-center justify-center p-4 md:p-8"
      data-testid="developer-brief-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Developer Feasibility Brief"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#FAF9F5] border-2 border-[#0E0E0E] shadow-[8px_8px_0px_#0E0E0E] max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="border-b-2 border-[#0E0E0E] px-6 py-4 bg-[#0E0E0E] text-[#FAF9F5] flex items-center justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] font-bold text-[#D92B2B] uppercase tracking-widest">
              DEVELOPER FEASIBILITY BRIEF &amp; 2D ARCHITECTURAL SECTION
            </p>
            <h2 className="text-xl md:text-2xl font-bold uppercase tracking-tight">
              {plot.name} · {rules.subzone} ({Math.round(rules.plotAreaSqm).toLocaleString("en-US")} m²)
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" className="bg-[#FAF9F5] text-[#0E0E0E]" onClick={handleExportJson}>
              <Download className="w-3.5 h-3.5" /> EXPORT JSON
            </Button>
            <Button size="sm" variant="accent" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5" /> PRINT / PDF
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="bg-[#FAF9F5] text-[#0E0E0E] px-2"
              onClick={onClose}
              data-testid="close-brief-modal-btn"
              aria-label="Close feasibility brief"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          {/* 1. Side-by-Side Pro-Forma Table for every feasible concept */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold uppercase tracking-wider">
                01 // SIDE-BY-SIDE 4-CONCEPT FINANCIAL PRO-FORMA (INDICATIVE Q4 2026 {bench.label} COMPS)
              </h3>
              <Badge variant="outline" className="font-mono text-[10px]">
                ฿{Math.round(bench.condoThb / 1000)}K/M² BENCHMARK · SOFT-CLAY BASEMENT MODEL
              </Badge>
            </div>
            <div className="border-2 border-[#0E0E0E] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#0E0E0E] text-[#FAF9F5] font-mono uppercase">
                    <th className="p-3">Concept Design</th>
                    <th className="p-3 text-right">FAR / GFA</th>
                    <th className="p-3 text-right">Height / Basements</th>
                    <th className="p-3 text-right">Units / Stalls</th>
                    <th className="p-3 text-right">Est. GDV (฿M)</th>
                    <th className="p-3 text-right">Est. Cost (฿M)</th>
                    <th className="p-3 text-right">Margin</th>
                    <th className="p-3">EIA Delay</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-[#0E0E0E] font-mono">
                  {concepts.map((c, idx) => {
                    const pf = computeProForma(plot, c);
                    const isActive = c.id === activeConcept.id;
                    return (
                      <tr
                        key={c.id}
                        onClick={() => onSelectConcept(idx)}
                        className={`cursor-pointer transition-colors ${
                          isActive ? "bg-[#D92B2B]/12 font-bold" : "bg-[#FAF9F5] hover:bg-[#E7E5DD]"
                        }`}
                      >
                        <td className="p-3 font-sans font-bold uppercase">{c.name}</td>
                        <td className="p-3 text-right">
                          {c.achievedFar.toFixed(2)} · {Math.round(c.totalFarGfaSqm).toLocaleString("en-US")} m²
                        </td>
                        <td className="p-3 text-right">
                          {c.roofDeckHeightM.toFixed(1)}m · {c.basements.length}B (-{c.basementDepthM}m)
                        </td>
                        <td className="p-3 text-right">
                          {c.estimatedUnits || "—"}u · {c.parkingProvided}p ({c.basementStalls}u/g)
                        </td>
                        <td className="p-3 text-right font-bold">
                          ฿{pf.gdvThbM.toFixed(0)}M
                        </td>
                        <td className="p-3 text-right">฿{pf.buildCostThbM.toFixed(0)}M</td>
                        <td className="p-3 text-right text-[#156E3B] font-bold">
                          {pf.grossMarginPct.toFixed(1)}%
                        </td>
                        <td className="p-3">
                          <Badge variant={c.eiaRequired ? "warn" : "pass"} className="text-[10px]">
                            {pf.eiaMonths}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. Exact 2D Architectural Section & Underground Excavation Cutaway */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold uppercase tracking-wider">
                02 // 2D SECTION CUT: 2:1 SKY PLANE (MR 55 CL. 44) + BELOW-GROUND SETBACK (MR 50 CL. 4)
              </h3>
              <span className="font-mono text-[11px] text-[#57554F]">
                ACTIVE: {activeConcept.name}
              </span>
            </div>
            <div className="border-2 border-[#0E0E0E] bg-[#F4F3EE] p-4">
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-auto font-mono">
                {/* Underground Bangkok soft marine clay fill */}
                <rect
                  x={padL}
                  y={sy(0)}
                  width={svgW - padL - padR}
                  height={sy(minZ) - sy(0)}
                  fill="#DFDDD4"
                />
                {/* Ground line z = 0 */}
                <line
                  x1={padL}
                  y1={sy(0)}
                  x2={svgW - padR}
                  y2={sy(0)}
                  stroke="#0E0E0E"
                  strokeWidth="2"
                />
                {/* Public Road ROW */}
                <rect
                  x={sx(0)}
                  y={sy(0) - 4}
                  width={sx(roadW) - sx(0)}
                  height={4}
                  fill="#FF6B00"
                />
                <text x={sx(roadW * 0.5)} y={sy(0) + 14} textAnchor="middle" fontSize="9" fill="#0E0E0E" fontWeight="bold">
                  ROAD ROW {roadW.toFixed(1)}m
                </text>

                {/* Plot boundary lines */}
                <line x1={sx(roadW)} y1={padT} x2={sx(roadW)} y2={sy(minZ)} stroke="#D92B2B" strokeWidth="1.5" strokeDasharray="4 3" />
                <line x1={sx(roadW + plotDepthM)} y1={padT} x2={sx(roadW + plotDepthM)} y2={sy(minZ)} stroke="#D92B2B" strokeWidth="1.5" strokeDasharray="4 3" />

                {/* 2:1 63.4° Sky-Exposure Cutting Plane from Opposite Road Curb */}
                <line
                  x1={sx(0)}
                  y1={sy(0)}
                  x2={sx(skyX2)}
                  y2={sy(skyZ2)}
                  stroke="#FF6B00"
                  strokeWidth="2"
                  strokeDasharray="6 3"
                />
                <text x={sx(roadW * 0.65)} y={sy(Math.min(maxZ - 4, roadW * 1.6))} fontSize="9" fill="#FF6B00" fontWeight="bold">
                  2:1 SKY PLANE (63.4°)
                </text>

                {/* Above-ground building massing */}
                <rect
                  x={sx(bldgLeft)}
                  y={sy(activeConcept.roofDeckHeightM)}
                  width={Math.max(12, sx(bldgRight) - sx(bldgLeft))}
                  height={sy(0) - sy(activeConcept.roofDeckHeightM)}
                  fill="#26282C"
                  fillOpacity="0.88"
                  stroke="#0E0E0E"
                  strokeWidth="1.5"
                />
                <text
                  x={sx((bldgLeft + bldgRight) * 0.5)}
                  y={sy(activeConcept.roofDeckHeightM) - 5}
                  textAnchor="middle"
                  fontSize="9"
                  fill="#0E0E0E"
                  fontWeight="bold"
                >
                  ROOF DECK +{activeConcept.roofDeckHeightM.toFixed(1)}m ({activeConcept.floorCount}F)
                </text>

                {/* Underground Basements B1-B3 strictly inside below-ground setback */}
                {activeConcept.basements.map((bl) => (
                  <g key={bl.label}>
                    <rect
                      x={sx(bldgLeft)}
                      y={sy(bl.topElevationM)}
                      width={Math.max(12, sx(bldgRight) - sx(bldgLeft))}
                      height={Math.max(6, sy(bl.bottomElevationM) - sy(bl.topElevationM))}
                      fill="#1E4A66"
                      fillOpacity="0.65"
                      stroke="#00C8FF"
                      strokeWidth="1.5"
                    />
                    <text
                      x={sx((bldgLeft + bldgRight) * 0.5)}
                      y={sy((bl.topElevationM + bl.bottomElevationM) * 0.5) + 3}
                      textAnchor="middle"
                      fontSize="8.5"
                      fill="#FFFFFF"
                      fontWeight="bold"
                    >
                      {bl.label} ({bl.stallsProvided} stalls)
                    </text>
                  </g>
                ))}
                {activeConcept.basementDepthM > 0 && (
                  <text
                    x={sx(bldgRight) + 6}
                    y={sy(-activeConcept.basementDepthM * 0.5)}
                    fontSize="8.5"
                    fill="#1E4A66"
                    fontWeight="bold"
                  >
                    -{activeConcept.basementDepthM.toFixed(1)}m ({setbackM}m SETBACK)
                  </text>
                )}

                {/* Elevation axis ticks */}
                <text x={padL - 5} y={sy(0) + 3} textAnchor="end" fontSize="9" fill="#0E0E0E">0m</text>
                <text x={padL - 5} y={sy(23) + 3} textAnchor="end" fontSize="9" fill="#D92B2B">23m</text>
                <text x={padL - 5} y={sy(maxZ - 2) + 3} textAnchor="end" fontSize="9" fill="#57554F">{Math.round(maxZ)}m</text>
              </svg>
              <p className="font-mono text-[10px] text-[#57554F] mt-2">
                UNDERGROUND RULE: {activeConcept.basementSetbackBasis} · Note: Indoor basement &amp; podium parking floors count toward FAR under B.E. 2556.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

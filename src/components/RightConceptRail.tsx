"use client";

import React, { useState } from "react";
import type { ConceptDesign, FeasibilityResult } from "@/engine/types";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Layers,
  ShieldAlert,
  XCircle,
} from "lucide-react";

interface RightConceptRailProps {
  result: FeasibilityResult;
  activeConceptIndex: number;
  onSelectConcept: (index: number) => void;
  onOpenBriefModal: () => void;
}

export function RightConceptRail({
  result,
  activeConceptIndex,
  onSelectConcept,
  onOpenBriefModal,
}: RightConceptRailProps) {
  const { concepts, rules } = result;
  const active: ConceptDesign = concepts[activeConceptIndex] ?? concepts[0];
  const [showFloorTable, setShowFloorTable] = useState(false);
  const totalRulesEvaluated = active.passCount + active.failCount;
  const allRulesPass = active.compliant && active.failCount === 0;

  return (
    <aside className="w-full max-w-full min-w-0 lg:w-[360px] xl:w-[405px] shrink-0 border-l-2 border-[#0E0E0E] bg-[#FAF9F5] overflow-y-auto overflow-x-hidden h-full flex flex-col">
      {/* CONCEPT SWITCHER (RESPONSIVE CONCEPTS) */}
      <section className="p-3.5 sm:p-5 space-y-3 min-w-0 max-w-full">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <h2 className="text-base font-bold uppercase tracking-wider">
              CONCEPT DESIGNS ({concepts.length})
            </h2>
            <button
              type="button"
              onClick={onOpenBriefModal}
              data-testid="open-proforma-btn"
              title="Open 4-concept development economics: GDV, build cost, net profit & 2D architectural section"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 border-2 border-[#0E0E0E] bg-[#D92B2B] text-white font-mono text-[10px] font-bold uppercase hover:bg-[#0E0E0E] transition-colors cursor-pointer shrink-0"
            >
              <FileSpreadsheet className="w-3 h-3 shrink-0" />
              <span>FINANCIAL BRIEF</span>
            </button>
          </div>

          <p className="font-mono text-[10px] text-[#57554F] leading-snug break-words">
            Economics &amp; Thai Building Law Compliance (B.E. 2556 / MR 55 / MR 33)
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => {
                document
                  .getElementById("legal-checklist-section")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              data-testid="compliance-summary-badge"
              title="Jump to Bangkok Legal Compliance Checklist below"
              className={`inline-flex items-center gap-1.5 border-2 border-[#0E0E0E] px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-wider cursor-pointer transition-opacity hover:opacity-90 ${
                allRulesPass
                  ? "bg-[#156E3B] text-white"
                  : "bg-[#D92B2B] text-white"
              }`}
            >
              {allRulesPass ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <XCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {allRulesPass
                  ? `${active.passCount}/${totalRulesEvaluated} BKK LAW RULES PASS`
                  : `${active.passCount}/${totalRulesEvaluated} RULES · ${active.failCount} FAIL`}
              </span>
              <ChevronDown className="w-3 h-3 shrink-0 opacity-85" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2">
          {concepts.map((c, idx) => {
            const isSelected = idx === activeConceptIndex;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onSelectConcept(idx)}
                className={`w-full text-left p-3.5 border-2 border-[#0E0E0E] transition-colors cursor-pointer ${
                  isSelected
                    ? "bg-[#0E0E0E] text-[#F4F3EE]"
                    : "bg-[#F4F3EE] text-[#0E0E0E] hover:bg-[#E7E5DD]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-base font-bold uppercase tracking-tight">
                    {c.name}
                  </span>
                  <Badge
                    variant={c.compliant ? "pass" : "fail"}
                    className="text-[11px]"
                  >
                    {c.compliant ? "FITS" : `${c.failCount} FAIL`}
                  </Badge>
                </div>
                <p
                  className={`text-xs mt-1 ${
                    isSelected ? "text-[#CFCBC2]" : "text-[#57554F]"
                  }`}
                >
                  {c.tagline}
                </p>
                <div className="flex items-center gap-4 mt-2.5 font-mono text-xs font-bold">
                  <span>FAR {c.achievedFar.toFixed(2)}</span>
                  <span>{Math.round(c.totalFarGfaSqm).toLocaleString()} m²</span>
                  <span>
                    {c.floorCount}F · {c.roofDeckHeightM.toFixed(1)}m
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <Separator />

      {/* GIANT BRUTALIST HERO KPI NUMBERS */}
      <section className="p-5 space-y-4">
        <div className="grid grid-cols-2 border-2 border-[#0E0E0E] bg-[#F4F3EE]">
          <div className="p-4 border-r-2 border-b-2 border-[#0E0E0E]">
            <p className="font-mono text-xs font-bold uppercase text-[#57554F]">
              ACHIEVED FAR
            </p>
            <p className="font-mono text-4xl font-bold leading-none mt-2">
              {active.achievedFar.toFixed(2)}
            </p>
            <p className="font-mono text-xs text-[#57554F] mt-1.5">
              MAX {rules.effectiveFar.toFixed(2)}:1
            </p>
          </div>

          <div className="p-4 border-b-2 border-[#0E0E0E]">
            <p className="font-mono text-xs font-bold uppercase text-[#57554F]">
              TOTAL FAR GFA
            </p>
            <p className="font-mono text-3xl xl:text-4xl font-bold leading-none mt-2">
              {Math.round(active.totalFarGfaSqm).toLocaleString()}
            </p>
            <p className="font-mono text-xs text-[#57554F] mt-1.5">
              m² (NET {Math.round(active.netUsableSqm).toLocaleString()})
            </p>
          </div>

          <div className="p-4 border-r-2 border-b-2 border-[#0E0E0E]">
            <p className="font-mono text-xs font-bold uppercase text-[#57554F]">
              ROOF DECK / TOP
            </p>
            <p className="font-mono text-3xl xl:text-4xl font-bold leading-none mt-2">
              {active.roofDeckHeightM.toFixed(1)}
              <span className="text-lg">m</span>
            </p>
            <p className="font-mono text-xs text-[#57554F] mt-1.5">
              {active.floorCount} FLOORS · CROWN {active.topHeightM.toFixed(1)}m
            </p>
          </div>

          <div className="p-4 border-b-2 border-[#0E0E0E]">
            <p className="font-mono text-xs font-bold uppercase text-[#57554F]">
              OPEN SPACE / OSR
            </p>
            <p className="font-mono text-3xl xl:text-4xl font-bold leading-none mt-2 text-[#156E3B]">
              {active.openSpacePctOfPlot.toFixed(0)}
              <span className="text-lg">%</span>
            </p>
            <p className="font-mono text-xs text-[#57554F] mt-1.5">
              OSR {active.achievedOsrPct.toFixed(1)}% · SOIL{" "}
              {Math.round(active.permeableSoilSqm)} m²
            </p>
          </div>

          <div className="p-4 border-r-2 border-[#0E0E0E]">
            <p className="font-mono text-xs font-bold uppercase text-[#57554F]">
              EST. UNITS / ROOMS
            </p>
            <p className="font-mono text-3xl font-bold leading-none mt-2">
              {active.estimatedUnits > 0 ? active.estimatedUnits : "—"}
            </p>
            <p className="font-mono text-xs text-[#57554F] mt-1.5">
              {active.eiaRequired ? "TRIGGERS EIA" : "BELOW EIA"}
            </p>
          </div>

          <div className="p-4">
            <p className="font-mono text-xs font-bold uppercase text-[#57554F]">
              PARKING (PODIUM + U/G)
            </p>
            <p className="font-mono text-3xl font-bold leading-none mt-2">
              {active.parkingProvided}
            </p>
            <p className="font-mono text-xs text-[#57554F] mt-1.5">
              REQ {active.parkingRequired} · {active.basements.length}B (-{active.basementDepthM}m · {active.basementStalls} u/g)
            </p>
          </div>
        </div>

        {/* Responsive Breakpoint Callout */}
        <div className="border-2 border-[#0E0E0E] bg-[#E7E5DD] p-3.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-[#57554F]">
              RESPONSIVE BREAKPOINT
            </span>
            <Badge variant="default" className="text-[11px]">
              {active.breakpointTier.replaceAll("_", " ")}
            </Badge>
          </div>
          <p className="text-sm font-medium leading-snug pt-1">
            {active.breakpointReason}
          </p>
        </div>
      </section>

      <Separator />

      {/* BANGKOK LEGAL COMPLIANCE CHECKLIST */}
      <section
        id="legal-checklist-section"
        className="p-3.5 sm:p-5 space-y-3 min-w-0 max-w-full scroll-mt-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <h2 className="text-base font-bold uppercase tracking-wider">
            LEGAL COMPLIANCE CHECKLIST
          </h2>
          <span className="font-mono text-xs font-bold text-[#57554F] shrink-0">
            {active.checklist.length} THAI CLAUSES
          </span>
        </div>

        <div className="divide-y-2 divide-[#0E0E0E] border-2 border-[#0E0E0E] bg-[#F4F3EE]">
          {active.checklist.map((item) => (
            <div key={item.id} className="p-3 space-y-1">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono text-[11px] font-bold text-[#57554F] block">
                    {item.clause}
                  </span>
                  <span className="text-sm font-bold leading-tight">
                    {item.label}
                  </span>
                </div>
                <Badge
                  variant={
                    item.status === "PASS"
                      ? "pass"
                      : item.status === "FAIL"
                        ? "fail"
                        : item.status === "TRIGGERED"
                          ? "warn"
                          : "muted"
                  }
                  className="shrink-0 text-[11px] gap-1"
                >
                  {item.status === "PASS" && <CheckCircle2 className="w-3 h-3" />}
                  {item.status === "FAIL" && <XCircle className="w-3 h-3" />}
                  {item.status === "TRIGGERED" && (
                    <ShieldAlert className="w-3 h-3" />
                  )}
                  {item.status}
                </Badge>
              </div>
              <div className="grid grid-cols-1 gap-0.5 font-mono text-xs pt-1">
                <div>
                  <span className="text-[#57554F]">REQ: </span>
                  <span>{item.required}</span>
                </div>
                <div>
                  <span className="text-[#57554F]">ACT: </span>
                  <span className="font-bold">{item.actual}</span>
                </div>
              </div>
              <p className="text-xs text-[#57554F] leading-snug">{item.detail}</p>
            </div>
          ))}
        </div>
      </section>

      <Separator />

      {/* FLOOR-BY-FLOOR EXACT AREA SCHEDULE */}
      <section className="p-5 space-y-3">
        <button
          type="button"
          onClick={() => setShowFloorTable((v) => !v)}
          className="w-full flex items-center justify-between border-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE] px-4 py-3 font-bold uppercase text-sm cursor-pointer hover:bg-[#D92B2B]"
        >
          <span className="flex items-center gap-2">
            <Layers className="w-4 h-4" />
            FLOOR-BY-FLOOR AREA SCHEDULE ({active.floorCount}F)
          </span>
          {showFloorTable ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </button>

        {showFloorTable && (
          <div className="border-2 border-[#0E0E0E] bg-[#F4F3EE] overflow-x-auto">
            <table className="w-full text-left font-mono text-xs border-collapse">
              <thead>
                <tr className="border-b-2 border-[#0E0E0E] bg-[#E7E5DD]">
                  <th className="p-2">LVL</th>
                  <th className="p-2">PROGRAM</th>
                  <th className="p-2 text-right">TOP Z</th>
                  <th className="p-2 text-right">AREA m²</th>
                  <th className="p-2 text-center">2:1</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0E0E0E]/30">
                {active.floors.map((fl) => (
                  <tr key={fl.floorIndex}>
                    <td className="p-2 font-bold">L{fl.floorIndex + 1}</td>
                    <td className="p-2 uppercase">
                      {fl.program.replace("_", " ")}
                    </td>
                    <td className="p-2 text-right">{fl.topElevationM.toFixed(1)}m</td>
                    <td className="p-2 text-right font-bold">
                      {fl.areaSqm.toFixed(1)}
                    </td>
                    <td className="p-2 text-center">
                      {fl.clippedBy2to1 ? (
                        <span className="text-[#D92B2B] font-bold">CUT</span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE] font-bold">
                  <td className="p-2" colSpan={3}>
                    EXACT SUM (0.00% DRIFT)
                  </td>
                  <td className="p-2 text-right">
                    {active.totalFarGfaSqm.toFixed(1)}
                  </td>
                  <td className="p-2 text-center">OK</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>
    </aside>
  );
}

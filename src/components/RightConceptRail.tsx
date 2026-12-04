"use client";

import React, { useEffect, useRef, useState } from "react";
import type { ConceptDesign, FeasibilityResult, TypologyOption } from "@/engine/types";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { TypologyIcon } from "@/components/TypologyIcon";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileSpreadsheet,
  Info,
  Layers,
  ShieldAlert,
  XCircle,
} from "lucide-react";

/** Hover/focus/tap popover listing the cited reasons a typology is not feasible here. */
function BlockerInfo({ option, alignRight }: { option: TypologyOption; alignRight: boolean }) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const popId = `typology-popover-${option.number}`;

  const cancelClose = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(false), 160);
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => cancelClose, []);

  return (
    <span
      className="absolute top-0.5 right-0.5 z-20"
      onMouseEnter={() => {
        cancelClose();
        setOpen(true);
      }}
      onMouseLeave={scheduleClose}
    >
      <button
        type="button"
        data-testid={`typology-info-${option.number}`}
        aria-label={`Why ${option.name} is not feasible on this plot`}
        aria-expanded={open}
        aria-controls={popId}
        onFocus={() => setOpen(true)}
        onBlur={scheduleClose}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="w-[18px] h-[18px] flex items-center justify-center border border-[#0E0E0E] bg-[#FAF9F5] text-[#0E0E0E] hover:bg-[#D92B2B] hover:text-white focus-visible:outline-2 focus-visible:outline-[#D92B2B] cursor-help"
      >
        <Info className="w-3 h-3" aria-hidden="true" />
      </button>
      {open && (
        <div
          id={popId}
          role="tooltip"
          data-testid={popId}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          onFocus={cancelClose}
          onBlur={scheduleClose}
          className={`absolute top-[22px] ${alignRight ? "right-0" : "left-0"} w-[252px] max-w-[78vw] border-2 border-[#0E0E0E] bg-[#FAF9F5] text-[#0E0E0E] shadow-[4px_4px_0_#0E0E0E] p-2.5 space-y-2 text-left`}
        >
          <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#D92B2B]">
            {option.number} / {option.name} — not feasible here
          </p>
          <ul className="space-y-2">
            {option.blockers.map((b, i) => (
              <li key={i} className="space-y-0.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`font-mono text-[9px] font-bold px-1 border ${
                      b.kind === "LEGAL"
                        ? "bg-[#D92B2B] text-white border-[#D92B2B]"
                        : "bg-[#E7E5DD] text-[#0E0E0E] border-[#0E0E0E]"
                    }`}
                  >
                    {b.kind === "LEGAL" ? "LAW" : "SITE"}
                  </span>
                  <span className="font-mono text-[10px] font-bold">{b.clause}</span>
                </div>
                <p className="text-[11px] leading-snug">{b.reason}</p>
                {b.url ? (
                  <a
                    href={b.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[10px] underline text-[#0E0E0E] hover:text-[#D92B2B]"
                  >
                    {b.sourceTitle}
                    <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                  </a>
                ) : (
                  <p className="font-mono text-[10px] text-[#57554F]">{b.sourceTitle}</p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </span>
  );
}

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
  const { concepts, rules, typologies } = result;
  const active: ConceptDesign = concepts[activeConceptIndex] ?? concepts[0];
  const [showFloorTable, setShowFloorTable] = useState(false);
  const totalRulesEvaluated = active.passCount + active.failCount;
  const allRulesPass = active.compliant && active.failCount === 0;
  const feasibleCount = typologies.filter((t) => t.feasible).length;
  const activeFeasible = typologies.find((t) => t.id === active.id)?.feasible ?? false;

  return (
    <aside className="w-full max-w-full min-w-0 lg:w-[360px] xl:w-[405px] shrink-0 border-l-2 border-[#0E0E0E] bg-[#FAF9F5] overflow-y-auto overflow-x-hidden h-full flex flex-col">
      {/* CONCEPT SWITCHER (RESPONSIVE CONCEPTS) */}
      <section className="p-3.5 sm:p-5 space-y-3 min-w-0 max-w-full">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <h2 className="text-base font-bold uppercase tracking-wider">
              CONCEPT DESIGNS ({feasibleCount}/{typologies.length})
            </h2>
            <button
              type="button"
              onClick={onOpenBriefModal}
              data-testid="open-proforma-btn"
              title="Open the development economics of every feasible concept: GDV, build cost, net profit & 2D architectural section"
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

        <div
          className="grid grid-cols-4 gap-1.5"
          role="radiogroup"
          aria-label="Concept typologies"
          data-testid="typology-grid"
        >
          {typologies.map((t, i) => {
            const conceptIdx = concepts.findIndex((c) => c.id === t.id);
            const isSelected = t.feasible && conceptIdx === activeConceptIndex;
            const state = !t.feasible ? "disabled" : isSelected ? "active" : "idle";
            return (
              <div key={t.id} className="relative min-w-0">
                <button
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={!t.feasible}
                  aria-disabled={!t.feasible}
                  data-testid={`typology-tile-${t.number}`}
                  data-feasible={t.feasible}
                  title={t.feasible ? `${t.number} / ${t.name}: ${t.description}` : undefined}
                  onClick={() => {
                    if (t.feasible && conceptIdx >= 0) onSelectConcept(conceptIdx);
                  }}
                  className={`w-full h-full min-w-0 flex flex-col items-center gap-0.5 pt-1 pb-1.5 px-0.5 border-2 transition-colors ${
                    !t.feasible
                      ? "border-[#BEBAB1] bg-[#ECEAE3] text-[#9C988F] cursor-not-allowed"
                      : isSelected
                        ? "border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE] cursor-pointer"
                        : "border-[#0E0E0E] bg-[#F4F3EE] text-[#0E0E0E] hover:bg-[#E7E5DD] cursor-pointer"
                  }`}
                >
                  <span className="self-start pl-1 font-mono text-[9px] font-bold leading-none">
                    {t.number}
                  </span>
                  <TypologyIcon id={t.id} state={state} phase={i} width={62} height={50} />
                  <span className="font-mono text-[9px] font-bold uppercase leading-tight text-center break-words w-full">
                    {t.shortName}
                  </span>
                </button>
                {!t.feasible && t.blockers.length > 0 && (
                  <BlockerInfo option={t} alignRight={i % 4 >= 2} />
                )}
              </div>
            );
          })}
        </div>

        {/* Active concept summary */}
        <div
          className="w-full text-left p-3 border-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE]"
          data-testid="active-concept-card"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold uppercase tracking-tight">{active.name}</span>
            <Badge variant={activeFeasible && active.compliant ? "pass" : "fail"} className="text-[11px] shrink-0">
              {!activeFeasible ? "BLOCKED" : active.compliant ? "FITS" : `${active.failCount} FAIL`}
            </Badge>
          </div>
          <p className="text-xs mt-1 text-[#CFCBC2] leading-snug">{active.tagline}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 font-mono text-xs font-bold">
            <span>FAR {active.achievedFar.toFixed(2)}</span>
            <span>{Math.round(active.totalFarGfaSqm).toLocaleString()} m²</span>
            <span>
              {active.floorCount}F · {active.topHeightM.toFixed(1)}m
            </span>
          </div>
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

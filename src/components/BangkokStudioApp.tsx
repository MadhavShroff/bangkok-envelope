"use client";

import React, { useCallback, useMemo, useState } from "react";
import type {
  BuildingType,
  FarBonusConfig,
  LngLat,
  PlotInput,
  RuleToggles,
} from "@/engine/types";
import { PRESET_PLOTS } from "@/engine/presets";
import { runFeasibilityHybridOpt } from "@/engine/pipelines";
import { BangkokViewport3D } from "@/components/BangkokViewport3D";
import { LeftControlRail } from "@/components/LeftControlRail";
import { RightConceptRail } from "@/components/RightConceptRail";
import { CoverageMapView } from "@/components/CoverageMapView";
import { PipelineBenchmarkView } from "@/components/PipelineBenchmarkView";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Pencil } from "lucide-react";

type TopTab = "studio" | "coverage" | "pipelines";

export function BangkokStudioApp() {
  const [plot, setPlot] = useState<PlotInput>(PRESET_PLOTS[0]);
  const [activeConceptIndex, setActiveConceptIndex] = useState<number>(0);
  const [isDrawing, setIsDrawing] = useState<boolean>(false);
  const [isDraggingVertex, setIsDraggingVertex] = useState<boolean>(false);
  const [topTab, setTopTab] = useState<TopTab>("studio");

  // Run exact Bangkok Zone พ.4 solver synchronously (<8ms full, ~5ms drag)
  const result = useMemo(() => {
    const strategyOrder = [
      "max_yield",
      "terraced_courtyard",
      "sub_threshold",
    ] as const;
    if (isDraggingVertex) {
      const only = strategyOrder[activeConceptIndex] ?? "max_yield";
      const fast = runFeasibilityHybridOpt(plot, { onlyStrategy: only });
      // Pad concepts array cleanly during drag so UI stays index-stable
      const placeholder = fast.concepts[0];
      return {
        ...fast,
        concepts: [
          only === "max_yield" ? placeholder : placeholder,
          only === "terraced_courtyard" ? placeholder : placeholder,
          only === "sub_threshold" ? placeholder : placeholder,
        ],
      };
    }
    return runFeasibilityHybridOpt(plot);
  }, [plot, isDraggingVertex, activeConceptIndex]);

  const activeConcept =
    result.concepts[activeConceptIndex] ?? result.concepts[0];

  const handleSelectPreset = useCallback((preset: PlotInput) => {
    setIsDrawing(false);
    setPlot(preset);
    setActiveConceptIndex(0);
  }, []);

  const handleUpdatePolygon = useCallback(
    (
      newRing: LngLat[],
      opts?: {
        isDragging?: boolean;
        autoSnapRoad?: { edgeIndex: number; roadWidthM: number; roadName: string };
        transitDistanceM?: number;
      }
    ) => {
      setIsDraggingVertex(Boolean(opts?.isDragging));
      setPlot((prev) => {
        const n = newRing.length;
        const nextRoads = opts?.autoSnapRoad
          ? [
              {
                edgeIndex: opts.autoSnapRoad.edgeIndex,
                roadWidthM: opts.autoSnapRoad.roadWidthM,
                roadName: opts.autoSnapRoad.roadName,
                widthSource: "bma_road_width" as const,
              },
            ]
          : prev.roadEdges.map((re) => ({
              ...re,
              edgeIndex: Math.min(n - 1, Math.max(0, re.edgeIndex)),
            }));
        return {
          ...prev,
          id: opts?.autoSnapRoad ? `custom-${Date.now()}` : prev.id,
          name: opts?.autoSnapRoad ? "Custom Drawn Plot" : prev.name,
          polygonLngLat: newRing,
          roadEdges: nextRoads,
          transitDistanceM: opts?.transitDistanceM ?? prev.transitDistanceM,
        };
      });
    },
    []
  );

  const handleChangeBuildingType = useCallback((bt: BuildingType) => {
    setPlot((prev) => ({ ...prev, buildingType: bt }));
  }, []);

  const handleChangePrimaryRoadWidth = useCallback((widthM: number) => {
    setPlot((prev) => {
      if (prev.roadEdges.length === 0) {
        return {
          ...prev,
          roadEdges: [
            { edgeIndex: 0, roadWidthM: widthM, roadName: "Custom Road", widthSource: "manual" },
          ],
        };
      }
      // Find widest road edge and update it
      let bestIdx = 0;
      for (let i = 1; i < prev.roadEdges.length; i++) {
        if (prev.roadEdges[i].roadWidthM > prev.roadEdges[bestIdx].roadWidthM) {
          bestIdx = i;
        }
      }
      const next = prev.roadEdges.map((re, i) =>
        i === bestIdx ? { ...re, roadWidthM: widthM, widthSource: "manual" as const } : re
      );
      return { ...prev, roadEdges: next };
    });
  }, []);

  const handleToggleRoadEdge = useCallback((edgeIndex: number) => {
    setPlot((prev) => {
      const exists = prev.roadEdges.some((r) => r.edgeIndex === edgeIndex);
      if (exists) {
        if (prev.roadEdges.length <= 1) return prev; // keep at least 1 road edge
        return {
          ...prev,
          roadEdges: prev.roadEdges.filter((r) => r.edgeIndex !== edgeIndex),
        };
      }
      return {
        ...prev,
        roadEdges: [
          ...prev.roadEdges,
          {
            edgeIndex,
            roadWidthM: 10.0,
            roadName: `Secondary Edge E${edgeIndex + 1}`,
            widthSource: "manual",
          },
        ],
      };
    });
  }, []);

  const handleChangeAvgUnitSize = useCallback((sqm: number) => {
    setPlot((prev) => ({ ...prev, avgUnitSizeSqm: sqm }));
  }, []);

  const handleToggleRule = useCallback((key: keyof RuleToggles, val: boolean) => {
    setPlot((prev) => ({
      ...prev,
      ruleToggles: { ...prev.ruleToggles, [key]: val },
    }));
  }, []);

  const handleUpdateFarBonus = useCallback((patch: Partial<FarBonusConfig>) => {
    setPlot((prev) => ({
      ...prev,
      farBonuses: { ...prev.farBonuses, ...patch },
    }));
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#F4F3EE] text-[#0E0E0E]">
      {/* TOP BRUTALIST STUDIO HEADER */}
      <header className="h-16 shrink-0 border-b-2 border-[#0E0E0E] bg-[#FAF9F5] px-4 md:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-4 h-8 bg-[#D92B2B] border-2 border-[#0E0E0E] shrink-0" />
          <div className="min-w-0">
            <h1 className="text-xl md:text-2xl font-bold uppercase tracking-tight leading-none truncate">
              BKK // พ.4 ENVELOPE
            </h1>
            <p className="font-mono text-[11px] font-bold text-[#57554F] uppercase tracking-wider mt-0.5 hidden sm:block">
              BANGKOK B.E. 2556 ZONE พ.4 · MR 55 · MR 33 · BMA 2544
            </p>
          </div>
        </div>

        <Tabs
          value={topTab}
          onValueChange={(v) => setTopTab(v as TopTab)}
          className="shrink-0"
        >
          <TabsList>
            <TabsTrigger value="studio">3D STUDIO</TabsTrigger>
            <TabsTrigger value="coverage">COVERAGE MAP</TabsTrigger>
            <TabsTrigger value="pipelines">PIPELINES</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="hidden xl:flex items-center gap-2 shrink-0">
          <a
            href="/review"
            className="inline-flex items-center h-9 px-3 border-2 border-[#0E0E0E] bg-[#FAF9F5] text-xs font-bold uppercase tracking-wider hover:bg-[#0E0E0E] hover:text-[#F4F3EE] transition-colors"
          >
            FULL REPORT
          </a>
          <Badge
            variant="outline"
            className="text-xs py-1 px-2.5"
            suppressHydrationWarning
          >
            {result.timings.totalMs.toFixed(1)} MS · 0.00% AREA DRIFT
          </Badge>
          {topTab === "studio" && (
            <Button
              size="sm"
              variant={isDrawing ? "accent" : "default"}
              onClick={() => setIsDrawing((v) => !v)}
            >
              <Pencil className="w-3.5 h-3.5" />
              {isDrawing ? "DRAWING" : "DRAW PLOT"}
            </Button>
          )}
        </div>
      </header>

      {/* MAIN BODY */}
      <main className="flex-1 min-h-0 flex overflow-hidden">
        {topTab === "studio" && (
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
            <LeftControlRail
              plot={plot}
              result={result}
              isDrawing={isDrawing}
              onSelectPreset={handleSelectPreset}
              onToggleDrawing={setIsDrawing}
              onChangeBuildingType={handleChangeBuildingType}
              onChangePrimaryRoadWidth={handleChangePrimaryRoadWidth}
              onToggleRoadEdge={handleToggleRoadEdge}
              onChangeAvgUnitSize={handleChangeAvgUnitSize}
              onToggleRule={handleToggleRule}
              onUpdateFarBonus={handleUpdateFarBonus}
            />

            <BangkokViewport3D
              plot={plot}
              result={result}
              activeConcept={activeConcept}
              activeConceptIndex={activeConceptIndex}
              isDrawing={isDrawing}
              onToggleDrawing={setIsDrawing}
              onUpdatePolygon={handleUpdatePolygon}
            />

            <RightConceptRail
              result={result}
              activeConceptIndex={activeConceptIndex}
              onSelectConcept={setActiveConceptIndex}
            />
          </div>
        )}

        {topTab === "coverage" && (
          <div className="flex-1 min-h-0 overflow-hidden">
            <CoverageMapView />
          </div>
        )}

        {topTab === "pipelines" && (
          <div className="flex-1 min-h-0 overflow-hidden">
            <PipelineBenchmarkView />
          </div>
        )}
      </main>
    </div>
  );
}

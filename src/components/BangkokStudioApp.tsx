"use client";

import React, { useCallback, useMemo, useState } from "react";
import type {
  BuildingType,
  FarBonusConfig,
  LngLat,
  MaterialPalette,
  ParcelMeta,
  PlotInput,
  RuleToggles,
} from "@/engine/types";
import { PRESET_PLOTS } from "@/engine/presets";
import { runFeasibilityHybridOpt } from "@/engine/pipelines";
import { BangkokViewport3D } from "@/components/BangkokViewport3D";
import { IsolatedTurntable3D } from "@/components/IsolatedTurntable3D";
import { LeftControlRail } from "@/components/LeftControlRail";
import { RightConceptRail } from "@/components/RightConceptRail";
import { CoverageMapView } from "@/components/CoverageMapView";
import { PipelineBenchmarkView } from "@/components/PipelineBenchmarkView";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Pencil, RotateCw } from "lucide-react";

type TopTab = "studio" | "coverage" | "pipelines";

export function BangkokStudioApp() {
  const [plot, setPlot] = useState<PlotInput>(PRESET_PLOTS[0]);
  const [activeConceptIndex, setActiveConceptIndex] = useState<number>(0);
  const [isDrawing, setIsDrawing] = useState<boolean>(false);
  const [isDraggingVertex, setIsDraggingVertex] = useState<boolean>(false);
  const [topTab, setTopTab] = useState<TopTab>("studio");

  // v0.2 Beautification, Turntable & Draft 4 Sensitivity State
  const [palette, setPalette] = useState<MaterialPalette>("tropical_modern");
  const [hourOfDay, setHourOfDay] = useState<number>(14.5);
  const [showFoliage, setShowFoliage] = useState<boolean>(true);
  const [isTurntableMode, setIsTurntableMode] = useState<boolean>(false);

  // Run exact Bangkok Zone พ.3-6 solver synchronously (0.5-3ms on all real parcels!)
  const result = useMemo(() => {
    const strategyOrder = [
      "max_yield",
      "terraced_courtyard",
      "sub_threshold",
    ] as const;
    if (isDraggingVertex) {
      const only = strategyOrder[activeConceptIndex] ?? "max_yield";
      const fast = runFeasibilityHybridOpt(plot, { onlyStrategy: only });
      const placeholder = fast.concepts[0];
      return {
        ...fast,
        concepts: [placeholder, placeholder, placeholder],
      };
    }
    return runFeasibilityHybridOpt(plot);
  }, [plot, isDraggingVertex, activeConceptIndex]);

  const activeConcept =
    result.concepts[activeConceptIndex] ?? result.concepts[0];

  const handleSelectPreset = useCallback((preset: PlotInput) => {
    setIsDrawing(false);
    setPlot((prev) => ({ ...preset, draft4Preview: prev.draft4Preview }));
    setActiveConceptIndex(0);
  }, []);

  const handleSelectOfficialParcel = useCallback(
    (payload: {
      polygonLngLat: LngLat[];
      parcelMeta: ParcelMeta;
      inP36: boolean;
      autoSnapRoad: { edgeIndex: number; roadWidthM: number; roadName: string };
      transitDistanceM: number;
    }) => {
      setIsDrawing(false);
      setIsDraggingVertex(false);
      setPlot((prev) => ({
        ...prev,
        id: `parcel-${payload.parcelMeta.fid ?? Date.now()}`,
        name: `Chanote Parcel #${payload.parcelMeta.parcelNo || payload.parcelMeta.fid}`,
        subzone: payload.inP36 ? "พ.3-6" : "พ.3 (Adj.)",
        parcelMeta: payload.parcelMeta,
        polygonLngLat: payload.polygonLngLat,
        roadEdges: [
          {
            edgeIndex: payload.autoSnapRoad.edgeIndex,
            roadWidthM: payload.autoSnapRoad.roadWidthM,
            roadName: payload.autoSnapRoad.roadName,
            widthSource: "bma_road_width",
          },
        ],
        transitDistanceM: payload.transitDistanceM,
      }));
      setActiveConceptIndex(0);
    },
    []
  );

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
          parcelMeta: opts?.autoSnapRoad ? undefined : prev.parcelMeta,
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
        if (prev.roadEdges.length <= 1) return prev;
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

  const handleToggleDraft4 = useCallback(() => {
    setPlot((prev) => ({ ...prev, draft4Preview: !prev.draft4Preview }));
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#F4F3EE] text-[#0E0E0E]">
      {/* TOP BRUTALIST STUDIO HEADER */}
      <header className="h-16 shrink-0 border-b-2 border-[#0E0E0E] bg-[#FAF9F5] px-4 md:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-4 h-8 bg-[#D92B2B] border-2 border-[#0E0E0E] shrink-0" />
          <div className="min-w-0">
            <h1 className="text-xl md:text-2xl font-bold uppercase tracking-tight leading-none truncate">
              BKK // พ.3-6 ENVELOPE
            </h1>
            <p className="font-mono text-[11px] font-bold text-[#57554F] uppercase tracking-wider mt-0.5 hidden sm:block">
              {plot.draft4Preview
                ? "DRAFT 4 PREVIEW (พ.8-2 · FAR 10:1 · OSR 3.5%) · TAO POON UTM 47N"
                : "ENACTED B.E. 2556 ZONE พ.3-6 (FAR 7:1 · OSR 4.5%) · TAO POON UTM 47N"}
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
            <TabsTrigger value="coverage">DATA & DATES</TabsTrigger>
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
            {result.timings.totalMs.toFixed(1)} MS · EPSG:32647
          </Badge>
          {topTab === "studio" && (
            <>
              <Button
                size="sm"
                variant={isTurntableMode ? "accent" : "outline"}
                onClick={() => setIsTurntableMode((v) => !v)}
              >
                <RotateCw className="w-3.5 h-3.5" />
                {isTurntableMode ? "CITY MAP" : "TURNTABLE"}
              </Button>
              {!isTurntableMode && (
                <Button
                  size="sm"
                  variant={isDrawing ? "accent" : "default"}
                  onClick={() => setIsDrawing((v) => !v)}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {isDrawing ? "DRAWING" : "DRAW PLOT"}
                </Button>
              )}
            </>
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
              palette={palette}
              hourOfDay={hourOfDay}
              showFoliage={showFoliage}
              onSelectPreset={handleSelectPreset}
              onToggleDrawing={setIsDrawing}
              onChangeBuildingType={handleChangeBuildingType}
              onChangePrimaryRoadWidth={handleChangePrimaryRoadWidth}
              onToggleRoadEdge={handleToggleRoadEdge}
              onChangeAvgUnitSize={handleChangeAvgUnitSize}
              onToggleRule={handleToggleRule}
              onUpdateFarBonus={handleUpdateFarBonus}
              onToggleDraft4={handleToggleDraft4}
              onChangePalette={setPalette}
              onChangeHour={setHourOfDay}
              onToggleFoliage={() => setShowFoliage((v) => !v)}
            />

            {isTurntableMode ? (
              <IsolatedTurntable3D
                result={result}
                activeConcept={activeConcept}
                activeConceptIndex={activeConceptIndex}
                palette={palette}
                hourOfDay={hourOfDay}
                showFoliage={showFoliage}
                onChangePalette={setPalette}
                onChangeHour={setHourOfDay}
                onToggleFoliage={() => setShowFoliage((v) => !v)}
                onExitTurntable={() => setIsTurntableMode(false)}
              />
            ) : (
              <BangkokViewport3D
                plot={plot}
                result={result}
                activeConcept={activeConcept}
                activeConceptIndex={activeConceptIndex}
                palette={palette}
                hourOfDay={hourOfDay}
                showFoliage={showFoliage}
                showDraft4={Boolean(plot.draft4Preview)}
                isDrawing={isDrawing}
                onToggleDrawing={setIsDrawing}
                onToggleDraft4={handleToggleDraft4}
                onEnterTurntable={() => setIsTurntableMode(true)}
                onSelectOfficialParcel={handleSelectOfficialParcel}
                onUpdatePolygon={handleUpdatePolygon}
              />
            )}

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

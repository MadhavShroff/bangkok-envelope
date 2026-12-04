"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BuildingType,
  ConceptStrategy,
  FarBonusConfig,
  FeasibilityResult,
  LngLat,
  MaterialPalette,
  ParcelMeta,
  PlotInput,
  RuleToggles,
  ZoneCode,
} from "@/engine/types";
import { METROPOLITAN_BANGKOK_SITES, PRESET_PLOTS } from "@/engine/presets";
import { runFeasibilityHybridOpt } from "@/engine/pipelines";
import { BangkokViewport3D } from "@/components/BangkokViewport3D";
import { IsolatedTurntable3D } from "@/components/IsolatedTurntable3D";
import { DeveloperBriefModal } from "@/components/DeveloperBriefModal";
import { LeftControlRail } from "@/components/LeftControlRail";
import { RightConceptRail } from "@/components/RightConceptRail";
import { CoverageMapView } from "@/components/CoverageMapView";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Layers, Map as MapIcon, Pencil, SlidersHorizontal } from "lucide-react";

type TopTab = "studio" | "coverage";
type MobilePane = "map" | "controls" | "concepts";

export function BangkokStudioApp() {
  const [plot, setPlot] = useState<PlotInput>(PRESET_PLOTS[0]);
  const [activeConceptId, setActiveConceptId] = useState<ConceptStrategy>("max_yield");
  const [isDrawing, setIsDrawing] = useState<boolean>(false);
  const [isDraggingVertex, setIsDraggingVertex] = useState<boolean>(false);
  const [topTab, setTopTab] = useState<TopTab>("studio");
  const [mobilePane, setMobilePane] = useState<MobilePane>("map");

  // Beautification & Isolated 3D (with Turntable) state
  const [palette, setPalette] = useState<MaterialPalette>("tropical_modern");
  const [hourOfDay, setHourOfDay] = useState<number>(14.5);
  const [showFoliage, setShowFoliage] = useState<boolean>(true);
  const [isIsolated3D, setIsIsolated3D] = useState<boolean>(false);
  const [showBriefModal, setShowBriefModal] = useState<boolean>(false);

  // Cache last full concept + typology lists so a vertex drag only re-solves the active typology
  const lastFullRef = useRef<FeasibilityResult | null>(null);

  // Safety guard: always end drag mode on pointerup anywhere in window
  useEffect(() => {
    if (!isDraggingVertex) return;
    const onUp = () => setIsDraggingVertex(false);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("mouseup", onUp);
    };
  }, [isDraggingVertex]);

  // Run exact Bangkok zoning solver synchronously (pure useMemo; sync ref in useEffect)
  const result = useMemo(() => {
    const last = lastFullRef.current;
    if (isDraggingVertex && last && last.concepts.some((c) => c.id === activeConceptId)) {
      const fast = runFeasibilityHybridOpt(plot, { onlyStrategy: activeConceptId });
      const fresh = fast.concepts.find((c) => c.id === activeConceptId);
      return {
        ...fast,
        typologies: last.typologies,
        concepts: last.concepts.map((prev) =>
          prev.id === activeConceptId && fresh ? fresh : prev
        ),
      };
    }
    return runFeasibilityHybridOpt(plot);
  }, [plot, isDraggingVertex, activeConceptId]);

  useEffect(() => {
    if (!isDraggingVertex) {
      lastFullRef.current = result;
    }
  }, [isDraggingVertex, result]);

  // Active concept = the selected typology when it is feasible here, else the first feasible one.
  const feasibleIds = useMemo(
    () => new Set(result.typologies.filter((t) => t.feasible).map((t) => t.id)),
    [result.typologies]
  );
  const activeConceptIndex = useMemo(() => {
    const byId = result.concepts.findIndex((c) => c.id === activeConceptId);
    if (byId >= 0 && (feasibleIds.has(activeConceptId) || feasibleIds.size === 0)) return byId;
    const firstFeasible = result.concepts.findIndex((c) => feasibleIds.has(c.id));
    return firstFeasible >= 0 ? firstFeasible : 0;
  }, [result.concepts, activeConceptId, feasibleIds]);
  const setActiveConceptIndex = useCallback(
    (idx: number) => {
      const c = result.concepts[idx];
      if (c) setActiveConceptId(c.id);
    },
    [result.concepts]
  );

  const activeConcept =
    result.concepts[activeConceptIndex] ?? result.concepts[0];

  const handleSelectPreset = useCallback((preset: PlotInput) => {
    setIsDrawing(false);
    setIsDraggingVertex(false);
    setPlot((prev) => ({
      ...preset,
      draft4Preview: preset.zoneCode === "พ.3" ? prev.draft4Preview : false,
    }));
    setActiveConceptId("max_yield");
  }, []);

  const handleSelectOfficialParcel = useCallback(
    (payload: {
      polygonLngLat: LngLat[];
      parcelMeta: ParcelMeta;
      inP36: boolean;
      autoSnapRoad: {
        edgeIndex: number;
        roadWidthM: number;
        roadName: string;
        widthSource?: "bma_road_width" | "bma_surface_est" | "bma_lanes_est" | "bma_class_default" | "manual";
      };
      transitDistanceM: number;
    }) => {
      setIsDrawing(false);
      setIsDraggingVertex(false);
      setPlot((prev) => ({
        ...prev,
        id: `parcel-${payload.parcelMeta.fid ?? Date.now()}`,
        name: `Chanote Parcel #${payload.parcelMeta.parcelNo || payload.parcelMeta.fid}`,
        zoneCode: "พ.3",
        subzone: payload.inP36 ? "พ.3-6" : "พ.3 (Adj.)",
        parcelMeta: payload.parcelMeta,
        polygonLngLat: payload.polygonLngLat,
        roadEdges: [
          {
            edgeIndex: payload.autoSnapRoad.edgeIndex,
            roadWidthM: payload.autoSnapRoad.roadWidthM,
            roadName: payload.autoSnapRoad.roadName,
            widthSource: payload.autoSnapRoad.widthSource ?? "bma_road_width",
          },
        ],
        transitDistanceM: payload.transitDistanceM,
      }));
      setActiveConceptId("max_yield");
    },
    []
  );

  const handleSelectMetroDistrict = useCallback((districtKey: "taopoon" | "silom" | "asoke" | "bangna") => {
    setIsDrawing(false);
    setIsDraggingVertex(false);
    const target =
      districtKey === "taopoon"
        ? PRESET_PLOTS[0]
        : districtKey === "silom"
          ? METROPOLITAN_BANGKOK_SITES[0]
          : districtKey === "asoke"
            ? METROPOLITAN_BANGKOK_SITES[1]
            : METROPOLITAN_BANGKOK_SITES[2];
    setPlot((prev) => ({ ...target, draft4Preview: districtKey === "taopoon" ? prev.draft4Preview : false }));
    setActiveConceptId("max_yield");
  }, []);

  const handleUpdatePolygon = useCallback(
    (
      newRing: LngLat[],
      opts?: {
        isDragging?: boolean;
        autoSnapRoad?: {
          edgeIndex: number;
          roadWidthM: number;
          roadName: string;
          widthSource?: "bma_road_width" | "bma_surface_est" | "bma_lanes_est" | "bma_class_default" | "manual";
        };
        transitDistanceM?: number;
        detectedZone?: { zoneCode: ZoneCode; subzone: string };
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
                widthSource: opts.autoSnapRoad.widthSource ?? ("bma_road_width" as const),
              },
            ]
          : prev.roadEdges.map((re) => ({
              ...re,
              edgeIndex: Math.min(n - 1, Math.max(0, re.edgeIndex)),
            }));
        const nextZone = opts?.detectedZone?.zoneCode ?? prev.zoneCode;
        return {
          ...prev,
          id: opts?.autoSnapRoad ? `custom-${Date.now()}` : prev.id,
          name: opts?.autoSnapRoad
            ? opts.detectedZone
              ? `Custom Bangkok Plot (${opts.detectedZone.subzone})`
              : "Custom Drawn Plot"
            : prev.name,
          zoneCode: nextZone,
          subzone: opts?.detectedZone?.subzone ?? prev.subzone,
          draft4Preview: nextZone === "พ.3" ? prev.draft4Preview : false,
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
    setIsDraggingVertex(false);
    setPlot((prev) => ({ ...prev, buildingType: bt }));
  }, []);

  const handleChangePrimaryRoadWidth = useCallback((widthM: number) => {
    setIsDraggingVertex(false);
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
    setIsDraggingVertex(false);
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
    setIsDraggingVertex(false);
    setPlot((prev) => ({ ...prev, avgUnitSizeSqm: sqm }));
  }, []);

  const handleToggleRule = useCallback((key: keyof RuleToggles, val: boolean) => {
    setIsDraggingVertex(false);
    setPlot((prev) => ({
      ...prev,
      ruleToggles: { ...prev.ruleToggles, [key]: val },
    }));
  }, []);

  const handleUpdateFarBonus = useCallback((patch: Partial<FarBonusConfig>) => {
    setIsDraggingVertex(false);
    setPlot((prev) => ({
      ...prev,
      farBonuses: { ...prev.farBonuses, ...patch },
    }));
  }, []);

  const handleToggleDraft4 = useCallback(() => {
    setIsDraggingVertex(false);
    setPlot((prev) => ({ ...prev, draft4Preview: !prev.draft4Preview }));
  }, []);

  return (
    <div className="h-[100dvh] w-screen flex flex-col overflow-hidden bg-[#F4F3EE] text-[#0E0E0E]">
      {/* TOP BRUTALIST STUDIO HEADER (Compact h-12 on mobile, h-16 on desktop) */}
      <header className="h-12 lg:h-16 shrink-0 border-b-2 border-[#0E0E0E] bg-[#FAF9F5] px-3 md:px-6 flex items-center justify-between gap-2 md:gap-4">
        <div className="flex items-center gap-2 md:gap-3 min-w-0">
          <div className="w-3 h-6 lg:w-4 lg:h-8 bg-[#D92B2B] border-2 border-[#0E0E0E] shrink-0" />
          <div className="min-w-0">
            <h1 className="text-sm sm:text-lg lg:text-2xl font-bold uppercase tracking-tight leading-none truncate">
              BKK // พ.3-6 ENVELOPE
            </h1>
            <p className="font-mono text-[11px] font-bold text-[#57554F] uppercase tracking-wider mt-0.5 hidden lg:block">
              {plot.draft4Preview
                ? "DRAFT 4 PREVIEW (พ.8-2 · FAR 10:1 · OSR 3.5%) · METROPOLITAN BANGKOK UTM 47N"
                : `ENACTED B.E. 2556 ZONE ${result.rules.subzone} (FAR ${result.rules.baseFar}:1 · OSR ${result.rules.osrPct}%) · ALL-BANGKOK 3D LOD`}
            </p>
          </div>
        </div>

        <Tabs
          value={topTab}
          onValueChange={(v) => {
            if (v === "studio" || v === "coverage") setTopTab(v);
          }}
          className="shrink-0"
        >
          <TabsList className="h-8 lg:h-10">
            <TabsTrigger value="studio" className="text-[10px] lg:text-xs px-2 lg:px-3">
              3D STUDIO
            </TabsTrigger>
            <TabsTrigger value="coverage" className="text-[10px] lg:text-xs px-2 lg:px-3">
              DATA &amp; DATES
            </TabsTrigger>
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
          {topTab === "studio" && !isIsolated3D && (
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

      {/* MAIN BODY (Responsive 3-pane desktop / full-height tabbed mobile) */}
      <main className="flex-1 min-h-0 flex overflow-hidden">
        {topTab === "studio" && (
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            <div
              className={
                mobilePane === "controls"
                  ? "flex-1 min-h-0 flex lg:flex-none lg:h-full"
                  : "hidden lg:flex lg:h-full"
              }
            >
              <LeftControlRail
                plot={plot}
                result={result}
                isDrawing={isDrawing}
                palette={palette}
                hourOfDay={hourOfDay}
                showFoliage={showFoliage}
                onSelectPreset={(p) => {
                  handleSelectPreset(p);
                  setMobilePane("map");
                }}
                onToggleDrawing={(v) => {
                  setIsDrawing(v);
                  if (v) setMobilePane("map");
                }}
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
            </div>

            <div
              className={
                mobilePane === "map"
                  ? "flex-1 min-h-0 flex relative"
                  : "hidden lg:flex lg:flex-1 lg:min-h-0 relative"
              }
            >
              {/* Keep 3D City Map mounted when Isolated 3D is open so returning is instant (0ms, zero WebGL reload!) */}
              <div className={isIsolated3D ? "hidden" : "flex-1 min-h-0 flex relative"}>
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
                  onEnterTurntable={() => setIsIsolated3D(true)}
                  onSelectMetroDistrict={handleSelectMetroDistrict}
                  onSelectOfficialParcel={handleSelectOfficialParcel}
                  onUpdatePolygon={handleUpdatePolygon}
                />
              </div>
              {isIsolated3D && (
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
                  onExitTurntable={() => setIsIsolated3D(false)}
                />
              )}
            </div>

            <div
              className={
                mobilePane === "concepts"
                  ? "flex-1 min-h-0 flex lg:flex-none lg:h-full"
                  : "hidden lg:flex lg:h-full"
              }
            >
              <RightConceptRail
                result={result}
                activeConceptIndex={activeConceptIndex}
                onSelectConcept={(idx) => {
                  setIsDraggingVertex(false);
                  setActiveConceptIndex(idx);
                }}
                onOpenBriefModal={() => setShowBriefModal(true)}
              />
            </div>
          </div>
        )}

        {topTab === "coverage" && (
          <div className="flex-1 min-h-0 overflow-hidden">
            <CoverageMapView />
          </div>
        )}
      </main>

      {/* MOBILE BOTTOM WORKSPACE SWITCHER (< 1024px) */}
      {topTab === "studio" && (
        <nav
          className="lg:hidden h-12 shrink-0 border-t-2 border-[#0E0E0E] bg-[#FAF9F5] grid grid-cols-3 divide-x-2 divide-[#0E0E0E]"
          data-testid="mobile-pane-nav"
          aria-label="Mobile workspace tabs"
        >
          <button
            type="button"
            onClick={() => setMobilePane("map")}
            data-testid="mobile-tab-map"
            className={`font-mono text-[10px] font-bold uppercase flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              mobilePane === "map" ? "bg-[#0E0E0E] text-[#FAF9F5]" : "text-[#0E0E0E]"
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" /> 3D MAP
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("controls")}
            data-testid="mobile-tab-controls"
            className={`font-mono text-[10px] font-bold uppercase flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              mobilePane === "controls" ? "bg-[#0E0E0E] text-[#FAF9F5]" : "text-[#0E0E0E]"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" /> PLOT &amp; RULES
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("concepts")}
            data-testid="mobile-tab-concepts"
            className={`font-mono text-[10px] font-bold uppercase flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              mobilePane === "concepts" ? "bg-[#0E0E0E] text-[#FAF9F5]" : "text-[#0E0E0E]"
            }`}
          >
            <Layers className="w-3.5 h-3.5" /> CONCEPTS ({feasibleIds.size})
          </button>
        </nav>
      )}

      {showBriefModal && (
        <DeveloperBriefModal
          plot={plot}
          result={result}
          activeConcept={activeConcept}
          onSelectConcept={(idx) => {
            setIsDraggingVertex(false);
            setActiveConceptIndex(idx);
          }}
          onClose={() => setShowBriefModal(false)}
        />
      )}
    </div>
  );
}

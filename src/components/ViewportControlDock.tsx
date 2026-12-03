"use client";

import React, { useEffect, useState } from "react";
import { Slider } from "@/components/ui/slider";
import {
  ChevronDown,
  ChevronUp,
  Compass,
  EyeOff,
  HelpCircle,
  Layers,
  MousePointerClick,
  Pencil,
  PlusSquare,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { MapInteractionMode } from "@/components/BangkokViewport3D";
import type { LodMode, LodTier } from "@/engine/lod-system";
import { LOD_PROFILES } from "@/engine/lod-system";

export interface DockGroupVisibility {
  modes: boolean;
  layers3d: boolean;
  subsurface: boolean;
  camera: boolean;
}

const DEFAULT_GROUP_VIS: DockGroupVisibility = {
  modes: true,
  layers3d: true,
  subsurface: true,
  camera: true,
};

const STORAGE_KEY = "bkk_viewport_dock_vis_v1";

interface ViewportControlDockProps {
  interactionMode: MapInteractionMode;
  drawCount: number;
  hiddenBuildingCount: number;
  showEnvelope: boolean;
  showSkyPlane: boolean;
  showBuilding: boolean;
  hideAllContext: boolean;
  showInfra: boolean;
  showUndergroundRail: boolean;
  showBmaMapOverlay: boolean;
  showMetroZoning: boolean;
  showTerrain: boolean;
  showParcels: boolean;
  showLife: boolean;
  showDraft4: boolean;
  showSatellite: boolean;
  showHandles: boolean;
  mapOpacity: number;
  isTopDown: boolean;
  activeLodTier: LodTier;
  lodMode: LodMode;
  telemetryText: string;
  onSetMode: (mode: MapInteractionMode) => void;
  onFinishDrawing: () => void;
  onCancelDrawing: () => void;
  onRestoreHiddenBuildings: () => void;
  onEnterTurntable: () => void;
  onToggleEnvelope: () => void;
  onToggleSkyPlane: () => void;
  onToggleBuilding: () => void;
  onToggleAllContext: () => void;
  onToggleInfra: () => void;
  onToggleUndergroundRail: () => void;
  onToggleBmaMapOverlay: () => void;
  onToggleMetroZoning: () => void;
  onToggleTerrain: () => void;
  onToggleParcels: () => void;
  onToggleLife: () => void;
  onToggleDraft4: () => void;
  onToggleSatellite: () => void;
  onToggleHandles: () => void;
  onChangeMapOpacity: (val: number) => void;
  onToggleXray: () => void;
  onTogglePitch: () => void;
  onResetCamera: () => void;
  onChangeLodMode: (mode: LodMode) => void;
  onFlyMetroOverview: () => void;
  onSelectMetroDistrict: (district: "taopoon" | "silom" | "asoke" | "bangna") => void;
}

const CONTROL_LEGEND_ITEMS: Array<{ name: string; group: string; desc: string }> = [
  { name: "SELECT", group: "Mode", desc: "Click any of 2,833 BMA Chanote parcels to solve it." },
  { name: "MERGE+", group: "Mode", desc: "Click adjacent parcels (or Shift+Click) to union a superblock." },
  { name: "DRAW", group: "Mode", desc: "Click vertices on the map to sketch a custom plot polygon." },
  { name: "HIDE", group: "Mode", desc: "Click any building (or Alt+Click) to hide it cleanly." },
  { name: "ISOLATE 3D", group: "Action", desc: "Open the standalone 3D turntable viewer with section cut and underground plinth." },
  { name: "ENVELOPE", group: "3D", desc: "Toggle the red translucent Zone พ.3-6 legal setback & height wireframe." },
  { name: "2:1 PLANE", group: "3D", desc: "Toggle the orange MR 55 Clause 44 sky-exposure cutting plane." },
  { name: "CONCEPT", group: "3D", desc: "Show or hide the active architectural concept building massing." },
  { name: "CITY 3D", group: "3D", desc: "Toggle all 3,488 real BMA 2569 surrounding Bangkok buildings." },
  { name: "FLYOVERS", group: "Transit", desc: "Toggle 3D elevated MRT Blue (+14.5m), Purple (+21.5m), flyovers, and bus stops." },
  { name: "U/G RAIL", group: "Transit", desc: "Toggle 3D subterranean MRT Blue twin bored tunnels (-16.5m), Bang Sue station, subways, road tunnels, and culverts; auto-lowers map opacity." },
  { name: "LIFE", group: "Scene", desc: "Toggle animated Bangkok traffic (LHT), hovering EVE pedestrians on disjoint walkways, MRT trains, and birds." },
  { name: "PARCELS", group: "Map", desc: "Toggle official BMA_PARCEL_01 Chanote parcel boundaries." },
  { name: "HANDLES", group: "Edit", desc: "Show draggable corner vertices and + midpoint insert handles." },
  { name: "BMA MAP", group: "Map", desc: "Overlay official BMA CPUD_Basemap_2568 1:1000 city survey tiles aligned in EPSG:3857." },
  { name: "50-DIST ZONE", group: "Metro", desc: "Toggle all 607 enacted B.E. 2556 zoning polygons across all 50 Bangkok districts (1,568 km²)." },
  { name: "TERRAIN DEM", group: "Metro", desc: "Toggle 30m AWS Terrarium DEM terrain relief & hillshade across the Chao Phraya basin and outskirts." },
  { name: "LOD AUTO / L0-L2", group: "LOD", desc: "Unified 3-tier LOD synchronizing Buildings, Terrain, Transit, Zoning & Life across LOD 0 (All Bangkok), LOD 1 (District BMA 2569) & LOD 2 (0-220m Hero Ubershader)." },
  { name: "ALL BKK / CBD", group: "Metro", desc: "Fly instantly between Greater Bangkok macro skyline, Silom CBD (พ.5-6), Asoke (พ.5-3), Bang Na (ย.7-28), and Tao Poon (พ.3-6)." },
  { name: "DRAFT 4", group: "Policy", desc: "Preview Draft 4th Revision (2026) พ.8-2 upzone (FAR 10:1, OSR 3.5%)." },
  { name: "SAT", group: "Map", desc: "Toggle Esri 0.5m high-resolution aerial satellite imagery." },
  { name: "X-RAY / OPACITY", group: "Subsurface", desc: "Fade the map ground plane (18%–100%) to inspect B1–B3 parking and subterranean tunnels." },
  { name: "2D / 3D & RESET", group: "Camera", desc: "Switch between top-down orthographic plan view and 3D oblique orbit, or re-center on plot." },
];

const COLOR_LEGEND_ITEMS: Array<{ swatch: string; label: string; elev: string }> = [
  { swatch: "#D92B2B", label: "Legal Envelope & Zone พ.3-6 Boundary", elev: "Max Legal" },
  { swatch: "#FF6B00", label: "2:1 Sky Plane & Fronting Road Edge", elev: "Cl. 44 / 0m" },
  { swatch: "#00B4D8", label: "MR 50 Cl. 4 Below-Ground 6m Setback", elev: "-3.2m..-9.6m" },
  { swatch: "#6B4C8A", label: "MRT Purple Line Upper Viaduct", elev: "+21.5 m" },
  { swatch: "#3F618A", label: "MRT Blue Line Elevated Viaduct & Portal", elev: "+14.5m→0.5m" },
  { swatch: "#0080FF", label: "MRT Blue Line Bored Twin Tunnels & BL11 Box", elev: "-16.5 m" },
  { swatch: "#EA580C", label: "Subterranean Vehicle Service Tunnels", elev: "-4.2m..-5.5m" },
  { swatch: "#F59E0B", label: "Subterranean Pedestrian Subway Concourses", elev: "-5.0 m" },
  { swatch: "#0D9488", label: "Khlong Prapa / Bang Pho Canal Culverts", elev: "-3.2 m" },
  { swatch: "#4E7A5B", label: "Verified Disjoint Pedestrian Walkways (>=2.8m)", elev: "0.0 m" },
  { swatch: "#F4C542", label: "Official BMA Chanote Parcels (Zone พ.3-6)", elev: "0.0 m" },
];

export function ViewportControlDock({
  interactionMode,
  drawCount,
  hiddenBuildingCount,
  showEnvelope,
  showSkyPlane,
  showBuilding,
  hideAllContext,
  showInfra,
  showUndergroundRail,
  showBmaMapOverlay,
  showMetroZoning,
  showTerrain,
  showParcels,
  showLife,
  showDraft4,
  showSatellite,
  showHandles,
  mapOpacity,
  isTopDown,
  activeLodTier,
  lodMode,
  telemetryText,
  onSetMode,
  onFinishDrawing,
  onCancelDrawing,
  onRestoreHiddenBuildings,
  onEnterTurntable,
  onToggleEnvelope,
  onToggleSkyPlane,
  onToggleBuilding,
  onToggleAllContext,
  onToggleInfra,
  onToggleUndergroundRail,
  onToggleBmaMapOverlay,
  onToggleMetroZoning,
  onToggleTerrain,
  onToggleParcels,
  onToggleLife,
  onToggleDraft4,
  onToggleSatellite,
  onToggleHandles,
  onChangeMapOpacity,
  onToggleXray,
  onTogglePitch,
  onResetCamera,
  onChangeLodMode,
  onFlyMetroOverview,
  onSelectMetroDistrict,
}: ViewportControlDockProps) {
  // Default collapsed on <=1680px & mobile so 98%+ of the 3D Bangkok canvas stays unobstructed (Law of Prägnanz)
  const [dockExpanded, setDockExpanded] = useState<boolean>(false);
  const [showConfig, setShowConfig] = useState<boolean>(false);
  const [showLegend, setShowLegend] = useState<boolean>(false);
  const [groupVis, setGroupVis] = useState<DockGroupVisibility>(DEFAULT_GROUP_VIS);

  useEffect(() => {
    if (typeof window !== "undefined") {
      if (window.innerWidth >= 1680) {
        setDockExpanded(true);
      }
      try {
        const saved = window.localStorage.getItem(STORAGE_KEY);
        if (saved) {
          const parsed: unknown = JSON.parse(saved);
          if (parsed && typeof parsed === "object") {
            const p = parsed as Record<string, unknown>;
            setGroupVis({
              modes: typeof p.modes === "boolean" ? p.modes : DEFAULT_GROUP_VIS.modes,
              layers3d: typeof p.layers3d === "boolean" ? p.layers3d : DEFAULT_GROUP_VIS.layers3d,
              subsurface: typeof p.subsurface === "boolean" ? p.subsurface : DEFAULT_GROUP_VIS.subsurface,
              camera: typeof p.camera === "boolean" ? p.camera : DEFAULT_GROUP_VIS.camera,
            });
          }
        }
      } catch {
        // Ignore storage read errors
      }
    }
  }, []);

  useEffect(() => {
    if (!showLegend && !showConfig) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowLegend(false);
        setShowConfig(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showLegend, showConfig]);

  const toggleGroupVis = (key: keyof DockGroupVisibility) => {
    setDockExpanded(true);
    setGroupVis((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  };

  // Uniform chip button class (Law of Similarity: consistent height, text size, hover delta)
  const chipClass = (active: boolean, tone: "ink" | "accent" | "blue" = "ink") => {
    if (active) {
      if (tone === "accent") {
        return "h-6 px-1.5 border border-[#0E0E0E] bg-[#D92B2B] text-white font-mono text-[9.5px] font-bold uppercase tracking-tight transition-colors hover:bg-[#b51f1f] cursor-pointer flex items-center justify-center gap-1 truncate";
      }
      if (tone === "blue") {
        return "h-6 px-1.5 border border-[#0E0E0E] bg-[#0055CC] text-white font-mono text-[9.5px] font-bold uppercase tracking-tight transition-colors hover:bg-[#0041a3] cursor-pointer flex items-center justify-center gap-1 truncate";
      }
      return "h-6 px-1.5 border border-[#0E0E0E] bg-[#0E0E0E] text-[#FAF9F5] font-mono text-[9.5px] font-bold uppercase tracking-tight transition-colors hover:bg-[#2a2a2a] cursor-pointer flex items-center justify-center gap-1 truncate";
    }
    return "h-6 px-1.5 border border-[#0E0E0E]/60 bg-[#FAF9F5] text-[#0E0E0E] font-mono text-[9.5px] font-bold uppercase tracking-tight transition-colors hover:bg-[#E7E5DD] hover:border-[#0E0E0E] cursor-pointer flex items-center justify-center gap-1 truncate";
  };

  const visibleGroupCount =
    Number(groupVis.modes) +
    Number(groupVis.layers3d) +
    Number(groupVis.subsurface) +
    Number(groupVis.camera);
  const anyGroupVisible = visibleGroupCount > 0;

  return (
    <>
      {/* SINGLE UNIFIED CONTROL DOCK (Top-Right Common Region — Law of Prägnanz, Proximity & Similarity) */}
      <div
        className="absolute top-2.5 right-2.5 z-20 flex flex-col items-end gap-1.5 pointer-events-none max-w-[calc(100%-20px)]"
        data-testid="viewport-control-dock"
      >
        {/* Compact Primary Pill Bar (< 3% of viewport when collapsed!) */}
        <div className="pointer-events-auto flex items-center border-2 border-[#0E0E0E] bg-[#FAF9F5]/95 shadow-[3px_3px_0px_#0E0E0E]">
          <button
            type="button"
            onClick={() => setDockExpanded((v) => !v)}
            data-testid="dock-toggle-btn"
            aria-expanded={dockExpanded}
            title={dockExpanded ? "Hide map control panel" : "Show map control panel"}
            className="h-7 px-2 font-mono text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 text-[#0E0E0E] hover:bg-[#E7E5DD] transition-colors cursor-pointer border-r border-[#0E0E0E]"
          >
            <Layers className="w-3 h-3" />
            <span>TOOLS</span>
            <span
              className="px-1 bg-[#0E0E0E] text-[#FAF9F5] text-[8.5px] leading-tight"
              data-testid="lod-status-pill"
              title={`Active Unified LOD: ${LOD_PROFILES[activeLodTier].label}`}
            >
              L{activeLodTier}
            </span>
            {dockExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>

          <button
            type="button"
            onClick={onEnterTurntable}
            data-testid="enter-turntable-btn"
            title="Isolate active concept building in standalone 3D turntable view"
            className="h-7 px-2 bg-[#D92B2B] text-white font-mono text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 hover:bg-[#0E0E0E] transition-colors cursor-pointer border-r border-[#0E0E0E]"
          >
            <RotateCw className="w-3 h-3" />
            <span>ISOLATE 3D</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const nextOpen = !showConfig;
              setShowConfig(nextOpen);
              if (nextOpen) {
                setDockExpanded(true);
              }
              setShowLegend(false);
            }}
            data-testid="dock-config-btn"
            aria-label="Configure visible button groups"
            title="Configure which control groups appear on screen"
            className={`h-7 w-7 flex items-center justify-center transition-colors cursor-pointer border-r border-[#0E0E0E] ${
              showConfig ? "bg-[#0E0E0E] text-[#FAF9F5]" : "text-[#0E0E0E] hover:bg-[#E7E5DD]"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setShowLegend(true);
              setShowConfig(false);
            }}
            data-testid="legend-open-btn"
            aria-label="Open controls guide and 3D map legend"
            title="Controls guide, 3D color legend & shortcuts"
            className="h-7 w-7 flex items-center justify-center text-[#0E0E0E] hover:bg-[#0E0E0E] hover:text-[#FAF9F5] transition-colors cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Button Visibility Configurator Popover */}
        {showConfig && (
          <div
            className="pointer-events-auto w-[268px] max-w-full border-2 border-[#0E0E0E] bg-[#FAF9F5] p-2.5 shadow-[4px_4px_0px_#0E0E0E] space-y-2"
            data-testid="dock-config-popover"
          >
            <div className="flex items-center justify-between gap-1.5 border-b border-[#0E0E0E]/30 pb-1">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider">
                VISIBLE CONTROL GROUPS
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <span
                  data-testid="dock-vis-count-badge"
                  className={`px-1.5 py-0.5 font-mono text-[9px] font-bold leading-none border border-[#0E0E0E] ${
                    visibleGroupCount === 0
                      ? "bg-[#D92B2B] text-white"
                      : "bg-[#0E0E0E] text-[#FAF9F5]"
                  }`}
                >
                  {visibleGroupCount}/4 SHOWN
                </span>
                <button
                  type="button"
                  onClick={() => setShowConfig(false)}
                  className="p-0.5 hover:bg-[#E7E5DD] cursor-pointer"
                  aria-label="Close visibility settings"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
            {(
              [
                ["modes", "Interaction Modes (Select/Merge/Draw/Hide)"],
                ["layers3d", "3D & Transit Layers (Envelope/U/G Rail/Life)"],
                ["subsurface", "Map Overlays & X-Ray Opacity"],
                ["camera", "Camera Controls & Live Status"],
              ] as Array<[keyof DockGroupVisibility, string]>
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex items-center gap-2 font-mono text-[10px] cursor-pointer hover:bg-[#E7E5DD]/60 px-1 py-0.5"
              >
                <input
                  type="checkbox"
                  checked={groupVis[key]}
                  onChange={() => toggleGroupVis(key)}
                  data-testid={`dock-vis-toggle-${key}`}
                  className="accent-[#0E0E0E] w-3.5 h-3.5 cursor-pointer"
                />
                <span className="leading-tight">{label}</span>
              </label>
            ))}
          </div>
        )}

        {/* Active Drawing Banner (attached cleanly inside the same dock region) */}
        {interactionMode === "draw" && (
          <div
            className="pointer-events-auto w-[256px] border-2 border-[#0E0E0E] bg-[#D92B2B] text-white p-2 shadow-[3px_3px_0px_#0E0E0E] flex items-center justify-between gap-1.5 font-mono text-[10px] font-bold"
            data-testid="draw-mode-banner"
          >
            <span>DRAW PLOT ({drawCount} PTS)</span>
            <div className="flex items-center gap-1">
              {drawCount >= 3 && (
                <button
                  type="button"
                  onClick={onFinishDrawing}
                  className="h-6 px-2 border border-[#0E0E0E] bg-[#FAF9F5] text-[#0E0E0E] hover:bg-[#E7E5DD] cursor-pointer"
                >
                  FINISH
                </button>
              )}
              <button
                type="button"
                onClick={onCancelDrawing}
                className="h-6 w-6 flex items-center justify-center border border-white bg-[#0E0E0E] text-white hover:bg-[#2a2a2a] cursor-pointer"
                aria-label="Cancel drawing"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Restore Hidden Buildings Chip (only when user has hidden >= 1 building) */}
        {hiddenBuildingCount > 0 && (
          <button
            type="button"
            onClick={onRestoreHiddenBuildings}
            data-testid="restore-hidden-buildings"
            className="pointer-events-auto border-2 border-[#0E0E0E] bg-[#D92B2B] text-white px-2 py-1 font-mono text-[10px] font-bold hover:bg-[#0E0E0E] transition-colors cursor-pointer shadow-[2px_2px_0px_#0E0E0E]"
          >
            HIDDEN ({hiddenBuildingCount}) · RESTORE ALL
          </button>
        )}

        {/* UNIFIED COLLAPSIBLE CONTROL DRAWER */}
        {dockExpanded && (
          <div
            className="pointer-events-auto w-[232px] border-2 border-[#0E0E0E] bg-[#FAF9F5]/95 shadow-[4px_4px_0px_#0E0E0E] divide-y divide-[#0E0E0E]/25"
            data-testid="dock-panel"
          >
            {!anyGroupVisible && (
              <div
                className="p-2.5 font-mono text-[10px] text-[#57554F] leading-snug text-center"
                data-testid="dock-empty-state"
              >
                All control groups hidden — re-check above to show
              </div>
            )}
            {/* GROUP 1: INTERACTION MODES */}
            {groupVis.modes && (
              <div className="p-2 space-y-1" data-testid="dock-group-modes">
                <p className="font-mono text-[9px] font-bold uppercase tracking-widest text-[#57554F]">
                  MODE
                </p>
                <div className="grid grid-cols-4 gap-1">
                  <button
                    type="button"
                    onClick={() => onSetMode("select")}
                    title="Click any official BMA parcel to select it"
                    data-testid="mode-select-btn"
                    className={chipClass(interactionMode === "select")}
                  >
                    <MousePointerClick className="w-2.5 h-2.5 shrink-0" />
                    <span>SEL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetMode(interactionMode === "assemble" ? "select" : "assemble")}
                    title="Click adjacent Chanote parcels to merge into a superblock"
                    data-testid="assemble-parcel-mode-btn"
                    className={
                      interactionMode === "assemble"
                        ? "h-6 px-1 border border-[#0E0E0E] bg-[#156E3B] text-white font-mono text-[9.5px] font-bold uppercase flex items-center justify-center gap-0.5 cursor-pointer"
                        : chipClass(false)
                    }
                  >
                    <PlusSquare className="w-2.5 h-2.5 shrink-0" />
                    <span>MRG+</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetMode("draw")}
                    title="Sketch a custom plot polygon on the map"
                    data-testid="mode-draw-btn"
                    className={chipClass(interactionMode === "draw", "accent")}
                  >
                    <Pencil className="w-2.5 h-2.5 shrink-0" />
                    <span>DRAW</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSetMode(interactionMode === "hide_building" ? "select" : "hide_building")
                    }
                    title="Click any surrounding building to hide it individually"
                    data-testid="mode-hide-btn"
                    className={chipClass(interactionMode === "hide_building", "accent")}
                  >
                    <EyeOff className="w-2.5 h-2.5 shrink-0" />
                    <span>HIDE</span>
                  </button>
                </div>
              </div>
            )}

            {/* GROUP 2: 3D & TRANSIT LAYERS */}
            {groupVis.layers3d && (
              <div className="p-2 space-y-1" data-testid="dock-group-layers3d">
                <p className="font-mono text-[9px] font-bold uppercase tracking-widest text-[#57554F]">
                  3D &amp; TRANSIT LAYERS
                </p>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={onToggleEnvelope}
                    title="Toggle legal setback & height envelope wireframe"
                    data-testid="toggle-envelope-btn"
                    className={chipClass(showEnvelope)}
                  >
                    ENVELOPE
                  </button>
                  <button
                    type="button"
                    onClick={onToggleSkyPlane}
                    title="Toggle MR 55 Cl. 44 2:1 sky-exposure plane"
                    data-testid="toggle-skyplane-btn"
                    className={chipClass(showSkyPlane)}
                  >
                    2:1 PLANE
                  </button>
                  <button
                    type="button"
                    onClick={onToggleBuilding}
                    title="Toggle active concept building massing"
                    data-testid="toggle-concept-btn"
                    className={chipClass(showBuilding)}
                  >
                    CONCEPT
                  </button>
                  <button
                    type="button"
                    onClick={onToggleAllContext}
                    title="Toggle all 3,488 real BMA 2569 surrounding buildings"
                    data-testid="toggle-all-context-btn"
                    className={chipClass(!hideAllContext)}
                  >
                    CITY 3D
                  </button>
                  <button
                    type="button"
                    onClick={onToggleInfra}
                    title="Toggle elevated MRT Blue/Purple viaducts, flyovers & bus stops"
                    data-testid="toggle-flyovers-btn"
                    className={chipClass(showInfra)}
                  >
                    FLYOVERS
                  </button>
                  <button
                    type="button"
                    onClick={onToggleUndergroundRail}
                    title="Toggle 3D subterranean MRT Blue tunnels (-16.5m), road tunnels & subways"
                    data-testid="toggle-underground-rail-btn"
                    className={chipClass(showUndergroundRail, "blue")}
                  >
                    U/G RAIL
                  </button>
                  <button
                    type="button"
                    onClick={onToggleLife}
                    title="Toggle animated traffic, EVE pedestrians, MRT trains & birds"
                    data-testid="toggle-life-btn"
                    className={chipClass(showLife)}
                  >
                    LIFE
                  </button>
                  <button
                    type="button"
                    onClick={onToggleParcels}
                    title="Toggle official BMA Chanote parcel lines"
                    data-testid="toggle-parcels-btn"
                    className={chipClass(showParcels)}
                  >
                    PARCELS
                  </button>
                  <button
                    type="button"
                    onClick={onToggleHandles}
                    title="Show or hide draggable plot vertex handles"
                    data-testid="toggle-handles-btn"
                    className={chipClass(showHandles)}
                  >
                    HANDLES
                  </button>
                </div>
              </div>
            )}

            {/* GROUP 3: BASEMAP OVERLAYS & SUBSURFACE X-RAY */}
            {groupVis.subsurface && (
              <div className="p-2 space-y-1.5" data-testid="dock-group-subsurface">
                <p className="font-mono text-[9px] font-bold uppercase tracking-widest text-[#57554F]">
                  MAP OVERLAYS &amp; X-RAY
                </p>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={onToggleBmaMapOverlay}
                    title="Overlay official BMA CPUD_Basemap_2568 1:1000 city map"
                    data-testid="toggle-bma-map-btn"
                    className={chipClass(showBmaMapOverlay, "blue")}
                  >
                    BMA MAP
                  </button>
                  <button
                    type="button"
                    onClick={onToggleMetroZoning}
                    title="Toggle all 607 BMA B.E. 2556 zoning polygons across 50 Bangkok districts"
                    data-testid="toggle-metro-zoning-btn"
                    className={chipClass(showMetroZoning)}
                  >
                    ZONING
                  </button>
                  <button
                    type="button"
                    onClick={onToggleTerrain}
                    title="Toggle 30m AWS Terrarium DEM terrain & Chao Phraya basin relief"
                    data-testid="toggle-terrain-btn"
                    className={chipClass(showTerrain)}
                  >
                    TERRAIN
                  </button>
                  <button
                    type="button"
                    onClick={onToggleDraft4}
                    title="Toggle Draft 4th Revision (2026) พ.8-2 zoning overlay"
                    data-testid="toggle-draft4-btn"
                    className={chipClass(showDraft4)}
                  >
                    DRAFT 4
                  </button>
                  <button
                    type="button"
                    onClick={onToggleSatellite}
                    title="Toggle Esri 0.5m aerial satellite imagery"
                    data-testid="toggle-sat-btn"
                    className={chipClass(showSatellite)}
                  >
                    SAT
                  </button>
                  <button
                    type="button"
                    onClick={onFlyMetroOverview}
                    title="Zoom out to full Greater Bangkok & outskirts metropolitan 3D skyline (LOD 0)"
                    data-testid="fly-all-bangkok-btn"
                    className={chipClass(activeLodTier === 0, "blue")}
                  >
                    ALL BKK
                  </button>
                </div>
                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={onToggleXray}
                    data-testid="underground-xray-btn"
                    title="Toggle ground X-Ray opacity to view B1-B3 parking & underground tunnels"
                    className={`${chipClass(mapOpacity < 0.7, "accent")} shrink-0 px-2`}
                  >
                    X-RAY
                  </button>
                  <div className="flex-1 px-1">
                    <Slider
                      min={0.18}
                      max={1.0}
                      step={0.04}
                      value={[mapOpacity]}
                      onValueChange={([v]) => onChangeMapOpacity(v)}
                    />
                  </div>
                  <span
                    className="font-mono text-[9.5px] font-bold text-[#0E0E0E] w-7 text-right tabular-nums"
                    data-testid="map-opacity-readout"
                  >
                    {Math.round(mapOpacity * 100)}%
                  </span>
                </div>
              </div>
            )}

            {/* GROUP 4: UNIFIED 3-TIER LOD, BANGKOK DISTRICTS & CAMERA */}
            {groupVis.camera && (
              <div className="p-2 space-y-1.5" data-testid="dock-group-camera">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-[9px] font-bold uppercase tracking-widest text-[#57554F]">
                    UNIFIED LOD
                  </span>
                  <span className="font-mono text-[8.5px] font-bold text-[#0055CC] truncate">
                    {LOD_PROFILES[activeLodTier].code} · {activeLodTier === 0 ? "METRO" : activeLodTier === 1 ? "DISTRICT" : "HERO"}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {(["auto", 0, 1, 2] as LodMode[]).map((m) => (
                    <button
                      key={String(m)}
                      type="button"
                      onClick={() => onChangeLodMode(m)}
                      data-testid={`lod-mode-${m}`}
                      title={
                        m === "auto"
                          ? "Automatic zoom-driven 3-tier LOD across all 5 asset classes"
                          : `Lock all 5 asset classes to ${LOD_PROFILES[m].label}`
                      }
                      className={chipClass(lodMode === m, m === "auto" ? "ink" : "blue")}
                    >
                      {m === "auto" ? "AUTO" : `L${m}`}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  <button
                    type="button"
                    onClick={() => onSelectMetroDistrict("taopoon")}
                    data-testid="jump-taopoon-btn"
                    className={chipClass(false)}
                    title="Jump to Tao Poon พ.3-6 Hero Parcel"
                  >
                    TAOPN
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectMetroDistrict("silom")}
                    data-testid="jump-silom-btn"
                    className={chipClass(false)}
                    title="Jump to Silom / Chong Nonsi CBD (พ.5-6 FAR 10:1)"
                  >
                    SILOM
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectMetroDistrict("asoke")}
                    data-testid="jump-asoke-btn"
                    className={chipClass(false)}
                    title="Jump to Asoke / Sukhumvit CBD (พ.5-3 FAR 10:1)"
                  >
                    ASOKE
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectMetroDistrict("bangna")}
                    data-testid="jump-bangna-btn"
                    className={chipClass(false)}
                    title="Jump to Bang Na Outer Corridor (ย.7-28 FAR 5:1)"
                  >
                    BANGNA
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={onTogglePitch}
                    title="Switch between top-down 2D plan view and 3D oblique view"
                    data-testid="toggle-pitch-btn"
                    className={chipClass(isTopDown)}
                  >
                    <Compass className="w-2.5 h-2.5 shrink-0" />
                    <span>{isTopDown ? "3D VIEW" : "TOP 2D"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onResetCamera}
                    title="Re-center 3D camera on the active site"
                    data-testid="reset-camera-btn"
                    className={chipClass(false)}
                  >
                    <RotateCcw className="w-2.5 h-2.5 shrink-0" />
                    <span>RESET VIEW</span>
                  </button>
                </div>
                <p
                  className="font-mono text-[9px] text-[#57554F] tracking-tight truncate"
                  suppressHydrationWarning
                >
                  {telemetryText}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* CONTROLS GUIDE & 3D MAP LEGEND MODAL (?) */}
      {showLegend && (
        <div
          className="fixed inset-0 z-50 bg-[#0E0E0E]/65 flex items-center justify-center p-3 md:p-6"
          onClick={() => setShowLegend(false)}
          data-testid="viewport-legend-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Controls Guide and 3D Map Legend"
        >
          <div
            className="w-full max-w-3xl max-h-[88vh] border-2 border-[#0E0E0E] bg-[#FAF9F5] shadow-[6px_6px_0px_#0E0E0E] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#FAF9F5] flex items-center justify-between gap-2">
              <div>
                <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-[#D92B2B]">
                  BKK // พ.3-6 VIEWPORT GUIDE
                </p>
                <h2 className="text-base md:text-lg font-bold uppercase tracking-tight">
                  CONTROLS LEGEND, 3D COLOR KEY &amp; SHORTCUTS
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowLegend(false)}
                data-testid="legend-close-btn"
                aria-label="Close legend"
                className="h-7 w-7 border border-[#FAF9F5] flex items-center justify-center hover:bg-[#D92B2B] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-5">
              {/* 3D Color & Elevation Key */}
              <section className="space-y-2">
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider border-b border-[#0E0E0E] pb-1">
                  01 // 3D COLOR &amp; ELEVATION KEY (EPSG:32647 UTM 47N)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {COLOR_LEGEND_ITEMS.map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-2 border border-[#0E0E0E]/30 bg-[#F4F3EE] px-2 py-1.5 font-mono text-[10px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3.5 h-3.5 border border-[#0E0E0E] shrink-0"
                          style={{ backgroundColor: item.swatch }}
                        />
                        <span className="font-bold text-[#0E0E0E] truncate">{item.label}</span>
                      </div>
                      <span className="text-[#57554F] shrink-0">{item.elev}</span>
                    </div>
                  ))}
                </div>
              </section>

              {/* Every Button Explained */}
              <section className="space-y-2">
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider border-b border-[#0E0E0E] pb-1">
                  02 // WHAT EACH BUTTON DOES
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {CONTROL_LEGEND_ITEMS.map((c) => (
                    <div
                      key={c.name}
                      className="border border-[#0E0E0E]/30 bg-[#FAF9F5] px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] font-bold bg-[#0E0E0E] text-[#FAF9F5] px-1.5 py-0.5">
                          {c.name}
                        </span>
                        <span className="font-mono text-[9px] uppercase text-[#57554F]">
                          {c.group}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#0E0E0E] mt-1 leading-snug">{c.desc}</p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Desktop Hover & Mouse Shortcuts + Attribution */}
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="border-2 border-[#0E0E0E] bg-[#F4F3EE] p-3 space-y-1 font-mono text-[10px]">
                  <p className="font-bold uppercase text-[#D92B2B]">DESKTOP SHORTCUTS</p>
                  <p>
                    <strong>Hover parcel / building</strong> — Live Chanote #, height &amp; storeys
                  </p>
                  <p>
                    <strong>Drag corner handle</strong> — Live 3D envelope &amp; concept solve
                  </p>
                  <p>
                    <strong>Click + midpoint</strong> — Insert new vertex on plot edge
                  </p>
                  <p>
                    <strong>Right-click handle</strong> — Delete vertex (keeps &ge; 3)
                  </p>
                  <p>
                    <strong>Shift + Click parcel</strong> — Assemble adjacent Chanote plots
                  </p>
                  <p>
                    <strong>Alt + Click building</strong> — Hide any surrounding building
                  </p>
                </div>
                <div className="border-2 border-[#0E0E0E] bg-[#F4F3EE] p-3 space-y-1 font-mono text-[10px]">
                  <p className="font-bold uppercase text-[#0E0E0E]">DATA ATTRIBUTION</p>
                  <p>
                    Cadastral Parcels, Heights &amp; 1:1000 Basemap: <strong>BMA CPUD (B.E. 2568–2569)</strong>
                  </p>
                  <p>
                    Transit Viaducts &amp; Subterranean Tunnels: <strong>OpenStreetMap (ODbL) &amp; MRTA</strong>
                  </p>
                  <p>
                    Basemap Tiles: <strong>OpenFreeMap / OpenMapTiles</strong> · Aerial: <strong>Esri</strong>
                  </p>
                  <p className="text-[#57554F]">
                    Use the <strong>⚙</strong> button next to <strong>?</strong> to show or hide control groups.
                  </p>
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

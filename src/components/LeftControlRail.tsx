"use client";

import React, { useEffect, useState } from "react";
import type {
  BuildingType,
  FarBonusConfig,
  FeasibilityResult,
  MaterialPalette,
  PlotInput,
  RuleToggles,
} from "@/engine/types";
import { METROPOLITAN_BANGKOK_SITES, PRESET_PLOTS } from "@/engine/presets";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import {
  AlertTriangle,
  Building2,
  Calendar,
  Camera,
  ExternalLink,
  FileCheck2,
  MapPin,
  Palette,
  Pencil,
  Route,
  Sun,
  Train,
  Trees,
} from "lucide-react";
import { googleMapsUrlForPlot } from "@/engine/gmaps";

interface KartaViewPhoto {
  id: string;
  shotDate: string;
  imageUrl: string;
  thumbUrl: string;
  projection: string;
}

interface DatasetProvenance {
  extractedAt: string;
  heroZone: string;
  datum: string;
  datasets: Array<{
    layer: string;
    source: string;
    datasetDate: string;
    authority: string;
  }>;
}

interface LeftControlRailProps {
  plot: PlotInput;
  result: FeasibilityResult;
  isDrawing: boolean;
  palette: MaterialPalette;
  hourOfDay: number;
  showFoliage: boolean;
  onSelectPreset: (preset: PlotInput) => void;
  onToggleDrawing: (drawing: boolean) => void;
  onChangeBuildingType: (bt: BuildingType) => void;
  onChangePrimaryRoadWidth: (widthM: number) => void;
  onToggleRoadEdge: (edgeIndex: number) => void;
  onChangeAvgUnitSize: (sqm: number) => void;
  onToggleRule: (key: keyof RuleToggles, val: boolean) => void;
  onUpdateFarBonus: (patch: Partial<FarBonusConfig>) => void;
  onToggleDraft4: () => void;
  onChangePalette: (p: MaterialPalette) => void;
  onChangeHour: (h: number) => void;
  onToggleFoliage: () => void;
}

const BUILDING_TYPES: Array<{ id: BuildingType; label: string }> = [
  { id: "condo", label: "CONDO" },
  { id: "office", label: "OFFICE" },
  { id: "hotel", label: "HOTEL" },
  { id: "mixed_use", label: "MIXED-USE" },
];

const GREEN_TIERS: Array<{ id: FarBonusConfig["greenBuildingTier"]; label: string }> = [
  { id: "none", label: "0%" },
  { id: "certified", label: "+5%" },
  { id: "silver", label: "+10%" },
  { id: "gold", label: "+15%" },
  { id: "platinum", label: "+20%" },
];

function formatHour(h: number): string {
  const hr = Math.floor(h);
  const mn = Math.round((h - hr) * 60);
  return `${String(hr).padStart(2, "0")}:${String(mn).padStart(2, "0")}`;
}

function formatShortDatasetDate(raw: string): string {
  const trimmed = raw.trim();

  // Leading ISO date like "2026-01-20 (Last ArcGIS edit)" -> "2026-01-20"
  const isoStart = trimmed.match(/^(\d{4}-\d{2}-\d{2})\b/);
  if (isoStart) {
    return isoStart[1];
  }

  // "Through 2026-07-31 (Tao Poon) / 2026-10-19 (CBD)" -> "Thru 2026-10-19"
  const isoMatches = trimmed.match(/\d{4}-\d{2}-\d{2}/g);
  if (isoMatches && isoMatches.length > 0) {
    return `Thru ${isoMatches[isoMatches.length - 1]}`;
  }

  // Year range like "2025–2026 (Live city-wide coverage)" -> "2025–2026"
  const yearRange = trimmed.match(/^(\d{4}[–-]\d{4})\b/);
  if (yearRange) {
    return yearRange[1];
  }

  // Year + Buddhist Era year like "2026 (B.E. 2569 survey, 99.1% ...)" -> "2026 · B.E. 2569"
  const yearWithBe = trimmed.match(/^(\d{4})\b.*?(B\.E\.\s*\d{4})/i);
  if (yearWithBe) {
    return `${yearWithBe[1]} · ${yearWithBe[2].replace(/\s+/g, " ")}`;
  }

  return trimmed.replace(/\s*\([^)]*\)/g, "").trim();
}

export function LeftControlRail({
  plot,
  result,
  isDrawing,
  palette,
  hourOfDay,
  showFoliage,
  onSelectPreset,
  onToggleDrawing,
  onChangeBuildingType,
  onChangePrimaryRoadWidth,
  onToggleRoadEdge,
  onChangeAvgUnitSize,
  onToggleRule,
  onUpdateFarBonus,
  onToggleDraft4,
  onChangePalette,
  onChangeHour,
  onToggleFoliage,
}: LeftControlRailProps) {
  const { rules } = result;
  const [streetPhotos, setStreetPhotos] = useState<KartaViewPhoto[]>([]);
  const [photosLoading, setPhotosLoading] = useState(false);
  const [photosError, setPhotosError] = useState<string | null>(null);
  const [provenance, setProvenance] = useState<DatasetProvenance | null>(null);
  const [provenanceError, setProvenanceError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/data/dataset-provenance.json", { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d) => {
        if (!controller.signal.aborted) {
          setProvenance(d as DatasetProvenance);
          setProvenanceError(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setProvenanceError("Dataset timestamps temporarily unavailable.");
        }
      });
    return () => controller.abort();
  }, []);

  // Fetch live zero-auth KartaView street photos around active plot centroid
  const photoLngKey = result.originLngLat[0].toFixed(3);
  const photoLatKey = result.originLngLat[1].toFixed(3);
  useEffect(() => {
    const controller = new AbortController();
    setPhotosLoading(true);
    setPhotosError(null);
    fetch(`/api/kartaview?lat=${photoLatKey}&lng=${photoLngKey}`, {
      signal: controller.signal,
      credentials: "same-origin",
    })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: { photos?: KartaViewPhoto[]; error?: string }) => {
        if (!controller.signal.aborted) {
          setStreetPhotos(Array.isArray(d.photos) ? d.photos.slice(0, 4) : []);
          if (d.error) setPhotosError(d.error);
          setPhotosLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setStreetPhotos([]);
          setPhotosError("Street imagery temporarily unavailable.");
          setPhotosLoading(false);
        }
      });
    return () => controller.abort();
  }, [plot.id, photoLngKey, photoLatKey]);

  const activeRoadIndices = new Set(plot.roadEdges.map((r) => r.edgeIndex));

  return (
    <aside className="w-full max-w-full min-w-0 lg:w-[340px] xl:w-[375px] shrink-0 border-r-2 border-[#0E0E0E] bg-[#FAF9F5] overflow-y-auto overflow-x-hidden h-full flex flex-col">
      {/* SECTION 01: REAL OFFICIAL BMA PARCELS & ZONE พ.3-6 */}
      <section className="p-3.5 sm:p-5 space-y-4 min-w-0 max-w-full">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <h2 className="text-base font-bold uppercase tracking-wider min-w-0 break-words">
            01 // PLOT & ZONE {rules.subzone}
          </h2>
          <Badge variant={plot.draft4Preview ? "default" : "fail"} className="text-xs shrink-0">
            FAR {rules.baseFar}:1 · OSR {rules.osrPct}%
          </Badge>
        </div>

        {/* Official Surveyed Chanote Parcel Deed Reference */}
        {plot.parcelMeta && plot.parcelMeta.isOfficialParcel && (
          <div className="border-2 border-[#0E0E0E] bg-[#E7E5DD] px-3 py-2 flex items-center justify-between gap-2 min-w-0 max-w-full">
            <div className="flex items-center gap-1.5 min-w-0">
              <FileCheck2 className="w-4 h-4 text-[#156E3B] shrink-0" />
              <span className="font-mono text-[11px] font-bold truncate">
                BMA PARCEL #{plot.parcelMeta.parcelNo} · LAND #{plot.parcelMeta.landNo}
              </span>
            </div>
            <Badge variant="pass" className="text-[10px] shrink-0">
              SURVEYED
            </Badge>
          </div>
        )}

        {/* Google Maps hand-off: pin is the plot's pole of inaccessibility (always inside the plot) */}
        {(() => {
          const g = googleMapsUrlForPlot(plot.polygonLngLat);
          return (
            <a
              href={g.url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="open-gmaps-link"
              data-lat={g.pin[1].toFixed(7)}
              data-lng={g.pin[0].toFixed(7)}
              data-parcel={plot.parcelMeta?.parcelNo ?? ""}
              title="Open this plot in Google Maps (pin placed at the plot's innermost point, WGS 84)"
              className="flex items-center justify-between gap-2 border-2 border-[#0E0E0E] bg-[#FAF9F5] px-3 py-2 min-w-0 hover:bg-[#0E0E0E] hover:text-[#FAF9F5] transition-colors group"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <MapPin className="w-4 h-4 shrink-0 text-[#D92B2B]" aria-hidden="true" />
                <span className="font-mono text-[11px] font-bold uppercase">Open in Google Maps</span>
              </span>
              <span className="font-mono text-[10px] text-[#57554F] group-hover:text-[#CFCBC2] shrink-0 flex items-center gap-1">
                {g.pin[1].toFixed(5)}, {g.pin[0].toFixed(5)}
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </span>
            </a>
          );
        })()}

        <div className="grid grid-cols-1 gap-2 min-w-0">
          {PRESET_PLOTS.map((p) => {
            const active = plot.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPreset(p)}
                className={`w-full max-w-full min-w-0 text-left px-3.5 py-2.5 border-2 border-[#0E0E0E] transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                  active
                    ? "bg-[#0E0E0E] text-[#F4F3EE]"
                    : "bg-[#F4F3EE] text-[#0E0E0E] hover:bg-[#E7E5DD]"
                }`}
              >
                <span className="font-bold text-sm uppercase tracking-tight min-w-0 break-words">
                  {p.name}
                </span>
                <span className="font-mono text-xs opacity-80 shrink-0">
                  {p.roadEdges[0]?.roadWidthM}m · {p.subzone}
                </span>
              </button>
            );
          })}
        </div>

        <div className="space-y-1.5 pt-1 min-w-0">
          <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#57554F] break-words">
            MAINLAND BANGKOK CBD &amp; OUTSKIRTS (50 DISTRICTS)
          </p>
          <div className="grid grid-cols-1 gap-1.5 min-w-0">
            {METROPOLITAN_BANGKOK_SITES.map((site) => {
              const active = plot.id === site.id;
              return (
                <button
                  key={site.id}
                  type="button"
                  onClick={() => onSelectPreset(site)}
                  data-testid={`preset-${site.id}`}
                  className={`w-full max-w-full min-w-0 text-left px-3 py-2 border-2 border-[#0E0E0E] transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                    active
                      ? "bg-[#D92B2B] text-white"
                      : "bg-[#FAF9F5] text-[#0E0E0E] hover:bg-[#E7E5DD]"
                  }`}
                >
                  <span className="font-bold text-xs uppercase tracking-tight min-w-0 truncate">
                    {site.name}
                  </span>
                  <span className="font-mono text-[11px] opacity-85 shrink-0">
                    {site.roadEdges[0]?.roadWidthM}m · {site.zoneCode}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <p className="font-mono text-[11px] text-[#57554F] break-words">
          CLICK ANY OF 2,833 SURVEYED PARCELS DIRECTLY ON THE MAP, OR SKETCH YOUR OWN:
        </p>

        <Button
          variant={isDrawing ? "accent" : "outline"}
          size="lg"
          className="w-full max-w-full text-xs sm:text-sm px-3 whitespace-normal text-center leading-tight h-auto min-h-12 py-2.5"
          onClick={() => onToggleDrawing(!isDrawing)}
        >
          <Pencil className="w-4 h-4 shrink-0" />
          <span>{isDrawing ? "DRAWING ACTIVE — CLICK MAP" : "DRAW CUSTOM POLYGON ON MAP"}</span>
        </Button>

        {/* Draft 4 (2026) Upzone Preview Toggle (Tao Poon พ.3-6 -> พ.8-2) */}
        <div className="flex items-center justify-between gap-3 border-2 border-[#0E0E0E] p-3 bg-[#F4F3EE] min-w-0 max-w-full">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase break-words">
              DRAFT 4 (2026) UPZONE PREVIEW
            </p>
            <p className="font-mono text-[10px] text-[#57554F] break-words">
              {plot.zoneCode === "พ.3"
                ? "Switch พ.3-6 (FAR 7:1) → Draft พ.8-2 (FAR 10:1 · OSR 3.5%)"
                : `Active site is ${rules.subzone} (${rules.zoneClause}); Draft 4 พ.8-2 preview applies to Tao Poon พ.3 plots`}
            </p>
          </div>
          <Switch
            disabled={plot.zoneCode !== "พ.3"}
            checked={Boolean(plot.draft4Preview) && plot.zoneCode === "พ.3"}
            onCheckedChange={onToggleDraft4}
            aria-label="Draft 4 Upzone Preview"
            className="shrink-0"
          />
        </div>

        {/* Bold Plot Telemetry */}
        <div className="grid grid-cols-3 border-2 border-[#0E0E0E] divide-x-2 divide-[#0E0E0E] bg-[#F4F3EE] min-w-0 max-w-full">
          <div className="p-2 sm:p-2.5 min-w-0">
            <p className="font-mono text-[10px] sm:text-[11px] font-bold text-[#57554F] truncate">
              PLOT AREA
            </p>
            <p className="font-mono text-lg xl:text-xl font-bold leading-tight mt-0.5 break-words">
              {Math.round(rules.plotAreaSqm).toLocaleString("en-US")}
              <span className="text-xs ml-0.5">m²</span>
            </p>
          </div>
          <div className="p-2 sm:p-2.5 min-w-0">
            <p className="font-mono text-[10px] sm:text-[11px] font-bold text-[#57554F] truncate">
              FRONTAGE
            </p>
            <p
              className={`font-mono text-lg xl:text-xl font-bold leading-tight mt-0.5 break-words ${
                rules.frontageWidthM < 12 ? "text-[#D92B2B]" : ""
              }`}
            >
              {rules.frontageWidthM.toFixed(1)}
              <span className="text-xs ml-0.5">m</span>
            </p>
          </div>
          <div className="p-2 sm:p-2.5 min-w-0">
            <p className="font-mono text-[10px] sm:text-[11px] font-bold text-[#57554F] truncate">
              NEAREST RAIL
            </p>
            <p className="font-mono text-lg xl:text-xl font-bold leading-tight mt-0.5 break-words">
              {plot.transitDistanceM}
              <span className="text-xs ml-0.5">m</span>
            </p>
          </div>
        </div>
      </section>

      <Separator />

      {/* SECTION 02: ARCHITECTURAL BEAUTIFICATION & LIGHTING */}
      <section className="p-3.5 sm:p-5 space-y-4 min-w-0 max-w-full">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <h2 className="text-base font-bold uppercase tracking-wider flex items-center gap-1.5 min-w-0">
            <Palette className="w-4 h-4 shrink-0" />
            <span className="break-words">02 // FACADE, SUN & FOLIAGE</span>
          </h2>
          <Badge variant="outline" className="text-[10px] shrink-0">
            0.05MS GPU
          </Badge>
        </div>

        {/* Material Palette */}
        <div className="grid grid-cols-3 gap-1.5 min-w-0">
          {(
            [
              ["tropical_modern", "TROPICAL"],
              ["brutalist_concrete", "BRUTALIST"],
              ["glass_tower", "GLASS"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangePalette(id)}
              className={`py-2 px-1 border-2 border-[#0E0E0E] font-mono text-xs font-bold cursor-pointer transition-colors min-w-0 truncate ${
                palette === id
                  ? "bg-[#0E0E0E] text-[#FAF9F5]"
                  : "bg-[#F4F3EE] text-[#0E0E0E] hover:bg-[#E7E5DD]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Time-of-Day Sun & Dusk Window Glow */}
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-xs font-bold min-w-0">
            <span className="flex items-center gap-1.5 min-w-0">
              <Sun className="w-3.5 h-3.5 shrink-0" /> BANGKOK SUN & DUSK
            </span>
            <span className="text-[#D92B2B] shrink-0">
              {formatHour(hourOfDay)} {hourOfDay >= 17.5 ? "· DUSK GLOW" : "· DAY"}
            </span>
          </div>
          <Slider
            min={7}
            max={20}
            step={0.25}
            value={[hourOfDay]}
            onValueChange={([v]) => onChangeHour(v)}
          />
          <div className="flex justify-between gap-1 font-mono text-[10px] text-[#57554F] min-w-0">
            <span>07:00 AM</span>
            <span>12:00 NOON</span>
            <span>17:30 GOLDEN</span>
            <span>20:00 DUSK</span>
          </div>
        </div>

        {/* Foliage + Rooftop Infinity Pool Switch */}
        <div className="flex items-center justify-between gap-3 pt-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Trees className="w-4 h-4 text-[#156E3B] shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold uppercase break-words">
                TROPICAL FOLIAGE & ROOFTOP POOL
              </p>
              <p className="font-mono text-[10px] text-[#57554F] break-words">
                Instanced trees on 50% soil + sky terraces
              </p>
            </div>
          </div>
          <Switch
            checked={showFoliage}
            onCheckedChange={onToggleFoliage}
            aria-label="Tropical Foliage and Pool"
            className="shrink-0"
          />
        </div>
      </section>

      <Separator />

      {/* SECTION 03: BUILDING TYPE & ROAD WIDTH */}
      <section className="p-3.5 sm:p-5 space-y-5 min-w-0 max-w-full">
        <div className="flex items-center gap-2 min-w-0">
          <Building2 className="w-4 h-4 shrink-0" />
          <h2 className="text-base font-bold uppercase tracking-wider break-words min-w-0">
            03 // BUILDING TYPE & ROAD
          </h2>
        </div>

        <div className="grid grid-cols-2 gap-2 min-w-0">
          {BUILDING_TYPES.map((bt) => {
            const active = plot.buildingType === bt.id;
            return (
              <Button
                key={bt.id}
                variant={active ? "default" : "outline"}
                size="default"
                className="text-sm min-w-0 px-2"
                onClick={() => onChangeBuildingType(bt.id)}
              >
                {bt.label}
              </Button>
            );
          })}
        </div>

        {/* Road Width Slider with Legal Cliff Markers */}
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-baseline justify-between gap-2 min-w-0">
            <label className="text-sm font-bold uppercase flex items-center gap-1.5 min-w-0">
              <Route className="w-4 h-4 shrink-0" /> ROAD ROW WIDTH
            </label>
            <span className="font-mono text-2xl font-bold text-[#D92B2B] shrink-0">
              {rules.primaryRoadWidthM.toFixed(1)} m
            </span>
          </div>
          <p className="font-mono text-xs text-[#57554F] truncate">
            {rules.primaryRoadName}
          </p>
          <Slider
            value={[rules.primaryRoadWidthM]}
            min={4}
            max={40}
            step={0.5}
            onValueChange={([v]) => onChangePrimaryRoadWidth(v)}
          />
          <div className="flex justify-between gap-1 font-mono text-[10px] sm:text-[11px] text-[#57554F] min-w-0">
            <span>4m</span>
            <span className={rules.primaryRoadWidthM < 10 ? "text-[#D92B2B] font-bold" : ""}>
              10m (HR CLIFF)
            </span>
            <span className={rules.primaryRoadWidthM >= 18 ? "text-[#156E3B] font-bold" : ""}>
              18m (&gt;30k m²)
            </span>
            <span>40m</span>
          </div>

          {!rules.highRiseAllowed && rules.highRiseBlockReason && (
            <div className="border-2 border-[#0E0E0E] bg-[#D92B2B] text-white p-2.5 text-xs font-mono font-bold flex gap-2 items-start min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="min-w-0 break-words">{rules.highRiseBlockReason}</span>
            </div>
          )}
        </div>

        {/* Polygon Road Frontage Edge Selector */}
        <div className="space-y-2 min-w-0">
          <p className="font-mono text-xs font-bold uppercase text-[#57554F] break-words">
            FRONTING ROAD EDGES (CLICK TO TOGGLE CORNER LOT)
          </p>
          <div className="flex flex-wrap gap-1.5 min-w-0">
            {plot.polygonLngLat.map((_, idx) => {
              const isRoad = activeRoadIndices.has(idx);
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onToggleRoadEdge(idx)}
                  className={`px-2.5 py-1 border-2 border-[#0E0E0E] font-mono text-xs font-bold cursor-pointer ${
                    isRoad
                      ? "bg-[#FF6B00] text-[#0E0E0E]"
                      : "bg-[#F4F3EE] text-[#57554F] hover:bg-[#E7E5DD]"
                  }`}
                >
                  E{idx + 1} {isRoad ? "ROAD" : ""}
                </button>
              );
            })}
          </div>
        </div>

        {/* Condo 60m² Parking Cliff Slider */}
        {(plot.buildingType === "condo" || plot.buildingType === "mixed_use") && (
          <div className="space-y-2 border-2 border-[#0E0E0E] p-3 bg-[#F4F3EE] min-w-0 max-w-full">
            <div className="flex flex-wrap items-baseline justify-between gap-2 min-w-0">
              <span className="font-mono text-xs font-bold uppercase min-w-0 break-words">
                AVG UNIT SIZE (60m² CLIFF)
              </span>
              <span
                className={`font-mono text-xl font-bold shrink-0 ${
                  rules.condoParkingCliffTriggered ? "text-[#D92B2B]" : ""
                }`}
              >
                {plot.avgUnitSizeSqm} m²
              </span>
            </div>
            <Slider
              value={[plot.avgUnitSizeSqm]}
              min={28}
              max={90}
              step={1}
              onValueChange={([v]) => onChangeAvgUnitSize(v)}
            />
            <p className="font-mono text-[11px] text-[#57554F] break-words">
              {rules.condoParkingCliffTriggered
                ? "CLIFF HIT (>=60m²): BMA 2544 Cl. 83(3) forces 1 car/unit (eats FAR!)."
                : "BELOW CLIFF (<60m²): Large Bldg floor 1 car / 120m² GFA."}
            </p>
          </div>
        )}
      </section>

      <Separator />

      {/* SECTION 04: ACTIVE STATUTORY RULES */}
      <section className="p-3.5 sm:p-5 space-y-3 min-w-0 max-w-full">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <h2 className="text-base font-bold uppercase tracking-wider min-w-0 break-words">
            04 // STATUTORY RULES
          </h2>
          <span className="font-mono text-[11px] text-[#57554F] shrink-0">LIVE TOGGLE</span>
        </div>

        {(
          [
            {
              key: "skyExposure2to1",
              title: "2:1 Sky-Exposure Plane",
              sub: "MR 55 Cl. 44 · H <= 2 × (W_road + setback)",
            },
            {
              key: "highRisePerimeter6m",
              title: "6m Fire Loop & Basement Setback",
              sub: "MR 33 Cl. 3 & 4 (MR 50 Cl. 4) >= 23m",
            },
            {
              key: "roadWidthHeightGate",
              title: "Road-Width Height Gate",
              sub: "MR 33 Cl. 2 · <10m soi caps at 22.9m",
            },
            {
              key: "frontSetback",
              title: `Front Road Setback (${rules.setbacks.frontM.toFixed(1)}m)`,
              sub: "MR 55 Cl. 41 / BMA 2544 Cl. 50",
            },
            {
              key: "sideRearSetback",
              title: "Side & Rear Setbacks (2m / 3m)",
              sub: "MR 55 Cl. 50 · Blank waiver stops at 15m",
            },
            {
              key: "farCap",
              title: `FAR Cap (${rules.effectiveFar.toFixed(2)}:1)`,
              sub: `${rules.zoneClause} + Cl. 57 (+20% max)`,
            },
            {
              key: "osrCap",
              title: `OSR ${rules.osrPct}% + 50% Soil`,
              sub: `${rules.zoneClause} · Scales with FAR GFA`,
            },
          ] as Array<{ key: keyof RuleToggles; title: string; sub: string }>
        ).map((item) => (
          <div
            key={item.key}
            className="flex items-center justify-between gap-3 py-1.5 border-b border-[#0E0E0E]/20 last:border-b-0 min-w-0"
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold leading-tight break-words">{item.title}</p>
              <p className="font-mono text-[11px] text-[#57554F] break-words">{item.sub}</p>
            </div>
            <Switch
              checked={plot.ruleToggles[item.key]}
              onCheckedChange={(v) => onToggleRule(item.key, v)}
              aria-label={item.title}
              className="shrink-0"
            />
          </div>
        ))}
      </section>

      <Separator />

      {/* SECTION 05: FAR BONUS LEVERS */}
      <section className="p-3.5 sm:p-5 space-y-4 min-w-0 max-w-full">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <h2 className="text-base font-bold uppercase tracking-wider min-w-0 break-words">
            05 // FAR BONUSES (CL. 52–57)
          </h2>
          <Badge variant={rules.appliedBonusPct > 0 ? "pass" : "outline"} className="shrink-0">
            +{rules.appliedBonusPct.toFixed(1)}% / 20% CAP
          </Badge>
        </div>

        <div className="space-y-2 min-w-0">
          <p className="font-mono text-xs font-bold uppercase text-[#57554F] break-words">
            CL. 56 GREEN BUILDING (TREES / LEED)
          </p>
          <div className="grid grid-cols-5 gap-1 min-w-0">
            {GREEN_TIERS.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => onUpdateFarBonus({ greenBuildingTier: g.id })}
                className={`py-1.5 px-1 border-2 border-[#0E0E0E] font-mono text-xs font-bold cursor-pointer min-w-0 ${
                  plot.farBonuses.greenBuildingTier === g.id
                    ? "bg-[#156E3B] text-white"
                    : "bg-[#F4F3EE] hover:bg-[#E7E5DD]"
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap justify-between gap-1 font-mono text-xs font-bold min-w-0">
            <span className="min-w-0 break-words">CL. 53 PUBLIC PLAZA (5x GFA)</span>
            <span className="shrink-0">{plot.farBonuses.publicPlazaSqm} m²</span>
          </div>
          <Slider
            value={[plot.farBonuses.publicPlazaSqm]}
            min={0}
            max={600}
            step={20}
            onValueChange={([v]) => onUpdateFarBonus({ publicPlazaSqm: v })}
          />
        </div>

        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap justify-between gap-1 font-mono text-xs font-bold items-center min-w-0">
            <span className="flex items-center gap-1 min-w-0">
              <Train className="w-3.5 h-3.5 shrink-0" />
              <span className="break-words">CL. 54 TRANSIT PARK-AND-RIDE</span>
            </span>
            <span className="shrink-0">
              {rules.withinTransit500m
                ? `${plot.farBonuses.publicParkingStalls} stalls`
                : ">500m LOCKED"}
            </span>
          </div>
          <Slider
            disabled={!rules.withinTransit500m}
            value={[plot.farBonuses.publicParkingStalls]}
            min={0}
            max={80}
            step={5}
            onValueChange={([v]) => onUpdateFarBonus({ publicParkingStalls: v })}
          />
        </div>

        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap justify-between gap-1 font-mono text-xs font-bold min-w-0">
            <span className="min-w-0 break-words">CL. 55 RAINWATER RETENTION</span>
            <span className="shrink-0">+{plot.farBonuses.rainwaterRetentionBonusPct}%</span>
          </div>
          <Slider
            value={[plot.farBonuses.rainwaterRetentionBonusPct]}
            min={0}
            max={20}
            step={1}
            onValueChange={([v]) => onUpdateFarBonus({ rainwaterRetentionBonusPct: v })}
          />
        </div>

        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap justify-between gap-1 font-mono text-xs font-bold min-w-0">
            <span className="min-w-0 break-words">CL. 52 AFFORDABLE HOUSING</span>
            <span className="shrink-0">+{plot.farBonuses.affordableHousingBonusPct}%</span>
          </div>
          <Slider
            value={[plot.farBonuses.affordableHousingBonusPct]}
            min={0}
            max={20}
            step={1}
            onValueChange={([v]) => onUpdateFarBonus({ affordableHousingBonusPct: v })}
          />
        </div>
      </section>

      <Separator />

      {/* SECTION 06: LIVE KARTAVIEW STREET-LEVEL IMAGERY */}
      <section className="p-3.5 sm:p-5 space-y-3 min-w-0 max-w-full">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <h2 className="text-base font-bold uppercase tracking-wider flex items-center gap-1.5 min-w-0">
            <Camera className="w-4 h-4 shrink-0" />
            <span className="break-words">06 // SITE STREET VIEW</span>
          </h2>
          <Badge variant="outline" className="text-[10px] shrink-0">
            KARTAVIEW CC-BY-SA
          </Badge>
        </div>

        {photosLoading ? (
          <p className="font-mono text-xs text-[#57554F] break-words">
            Querying live KartaView 2.0 captures near plot...
          </p>
        ) : streetPhotos.length > 0 ? (
          <div className="grid grid-cols-2 gap-2 min-w-0">
            {streetPhotos.map((ph) => (
              <a
                key={ph.id}
                href={ph.imageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group block border-2 border-[#0E0E0E] bg-[#0E0E0E] overflow-hidden min-w-0"
              >
                <img
                  src={ph.thumbUrl}
                  alt={`Bangkok street view ${ph.shotDate}`}
                  className="w-full h-24 object-cover group-hover:scale-105 transition-transform"
                  loading="lazy"
                />
                <div className="px-2 py-1 bg-[#0E0E0E] text-[#F4F3EE] font-mono text-[10px] flex justify-between gap-1 min-w-0">
                  <span className="truncate">{ph.shotDate || "2026"}</span>
                  <span className="shrink-0">{ph.projection}</span>
                </div>
              </a>
            ))}
          </div>
        ) : (
          <p className="font-mono text-xs text-[#57554F] break-words">
            {photosError ?? "No KartaView captures in 500m search radius."}
          </p>
        )}
      </section>

      <Separator />

      {/* SECTION 07: DATASET DATES & PROVENANCE (EXPLICIT FRESHNESS DISCLOSURE) */}
      <section
        className="p-3.5 sm:p-5 space-y-3 min-w-0 max-w-full"
        data-testid="dataset-provenance-section"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <h2 className="text-base font-bold uppercase tracking-wider flex items-center gap-1.5 min-w-0">
            <Calendar className="w-4 h-4 shrink-0" />
            <span className="break-words">07 // DATASET DATES</span>
          </h2>
          <Badge variant="pass" className="text-[10px] shrink-0">
            UTM 47N VERIFIED
          </Badge>
        </div>

        {provenance ? (
          <div className="divide-y divide-[#0E0E0E]/20 border-2 border-[#0E0E0E] bg-[#FAF9F5] min-w-0 max-w-full">
            {provenance.datasets.map((d) => (
              <div key={d.layer} className="px-3 py-2.5 flex flex-col gap-1 min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <span className="text-xs font-bold text-[#0E0E0E] leading-snug min-w-0 break-words">
                    {d.layer}
                  </span>
                  <span
                    className="text-[10px] font-mono font-bold text-[#D92B2B] whitespace-nowrap shrink-0 bg-[#F4F3EE] border border-[#0E0E0E]/25 px-1.5 py-0.5 leading-none"
                    title={d.datasetDate}
                  >
                    {formatShortDatasetDate(d.datasetDate)}
                  </span>
                </div>
                <p className="text-[11px] text-[#57554F] leading-snug break-words">
                  {d.authority}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="font-mono text-[11px] text-[#57554F] break-words">
            {provenanceError ?? "Loading dataset provenance timestamps..."}
          </p>
        )}
      </section>
    </aside>
  );
}

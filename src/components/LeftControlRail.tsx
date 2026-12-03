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
import { PRESET_PLOTS } from "@/engine/presets";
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
  FileCheck2,
  Palette,
  Pencil,
  Route,
  Sun,
  Train,
  Trees,
} from "lucide-react";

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
  const [provenance, setProvenance] = useState<DatasetProvenance | null>(null);

  useEffect(() => {
    fetch("/data/dataset-provenance.json")
      .then((r) => r.json())
      .then((d) => setProvenance(d))
      .catch(() => null);
  }, []);

  // Fetch live zero-auth KartaView street photos around active plot centroid
  useEffect(() => {
    let active = true;
    const [lng, lat] = result.originLngLat;
    setPhotosLoading(true);
    fetch(`/api/kartaview?lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}`)
      .then((r) => r.json())
      .then((d) => {
        if (active) {
          setStreetPhotos(Array.isArray(d.photos) ? d.photos.slice(0, 4) : []);
          setPhotosLoading(false);
        }
      })
      .catch(() => {
        if (active) setPhotosLoading(false);
      });
    return () => {
      active = false;
    };
  }, [plot.id, result.originLngLat[0].toFixed(3), result.originLngLat[1].toFixed(3)]);

  const activeRoadIndices = new Set(plot.roadEdges.map((r) => r.edgeIndex));

  return (
    <aside className="w-full lg:w-[390px] xl:w-[420px] shrink-0 border-r-2 border-[#0E0E0E] bg-[#FAF9F5] overflow-y-auto h-full flex flex-col">
      {/* SECTION 01: REAL OFFICIAL BMA PARCELS & ZONE พ.3-6 */}
      <section className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold uppercase tracking-wider">
            01 // PLOT & ZONE {rules.subzone}
          </h2>
          <Badge variant={plot.draft4Preview ? "default" : "fail"} className="text-xs">
            FAR {rules.baseFar}:1 · OSR {rules.osrPct}%
          </Badge>
        </div>

        {/* Official Surveyed Chanote Parcel Deed Reference */}
        {plot.parcelMeta && plot.parcelMeta.isOfficialParcel && (
          <div className="border-2 border-[#0E0E0E] bg-[#E7E5DD] px-3 py-2 flex items-center justify-between gap-2">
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

        <div className="grid grid-cols-1 gap-2">
          {PRESET_PLOTS.map((p) => {
            const active = plot.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPreset(p)}
                className={`w-full text-left px-3.5 py-2.5 border-2 border-[#0E0E0E] transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                  active
                    ? "bg-[#0E0E0E] text-[#F4F3EE]"
                    : "bg-[#F4F3EE] text-[#0E0E0E] hover:bg-[#E7E5DD]"
                }`}
              >
                <span className="font-bold text-sm uppercase tracking-tight">
                  {p.name}
                </span>
                <span className="font-mono text-xs opacity-80 shrink-0">
                  {p.roadEdges[0]?.roadWidthM}m · {p.subzone}
                </span>
              </button>
            );
          })}
        </div>

        <p className="font-mono text-[11px] text-[#57554F]">
          CLICK ANY OF 2,833 SURVEYED PARCELS DIRECTLY ON THE MAP, OR SKETCH YOUR OWN:
        </p>

        <Button
          variant={isDrawing ? "accent" : "outline"}
          size="lg"
          className="w-full text-sm"
          onClick={() => onToggleDrawing(!isDrawing)}
        >
          <Pencil className="w-4 h-4" />
          {isDrawing ? "DRAWING ACTIVE — CLICK MAP" : "DRAW CUSTOM POLYGON ON MAP"}
        </Button>

        {/* Draft 4 (2026) Upzone Preview Toggle */}
        <div className="flex items-center justify-between gap-3 border-2 border-[#0E0E0E] p-3 bg-[#F4F3EE]">
          <div>
            <p className="text-xs font-bold uppercase">
              DRAFT 4 (2026) UPZONE PREVIEW
            </p>
            <p className="font-mono text-[10px] text-[#57554F]">
              Switch พ.3-6 (FAR 7:1) → Draft พ.8-2 (FAR 10:1 · OSR 3.5%)
            </p>
          </div>
          <Switch
            checked={Boolean(plot.draft4Preview)}
            onCheckedChange={onToggleDraft4}
            aria-label="Draft 4 Upzone Preview"
          />
        </div>

        {/* Bold Plot Telemetry */}
        <div className="grid grid-cols-3 border-2 border-[#0E0E0E] divide-x-2 divide-[#0E0E0E] bg-[#F4F3EE]">
          <div className="p-2.5">
            <p className="font-mono text-[11px] font-bold text-[#57554F]">PLOT AREA</p>
            <p className="font-mono text-xl font-bold leading-tight mt-0.5">
              {Math.round(rules.plotAreaSqm).toLocaleString("en-US")}
              <span className="text-xs ml-0.5">m²</span>
            </p>
          </div>
          <div className="p-2.5">
            <p className="font-mono text-[11px] font-bold text-[#57554F]">FRONTAGE</p>
            <p
              className={`font-mono text-xl font-bold leading-tight mt-0.5 ${
                rules.frontageWidthM < 12 ? "text-[#D92B2B]" : ""
              }`}
            >
              {rules.frontageWidthM.toFixed(1)}
              <span className="text-xs ml-0.5">m</span>
            </p>
          </div>
          <div className="p-2.5">
            <p className="font-mono text-[11px] font-bold text-[#57554F]">MRT TAO POON</p>
            <p className="font-mono text-xl font-bold leading-tight mt-0.5">
              {plot.transitDistanceM}
              <span className="text-xs ml-0.5">m</span>
            </p>
          </div>
        </div>
      </section>

      <Separator />

      {/* SECTION 02: ARCHITECTURAL BEAUTIFICATION & LIGHTING */}
      <section className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold uppercase tracking-wider flex items-center gap-1.5">
            <Palette className="w-4 h-4" /> 02 // FACADE, SUN & FOLIAGE
          </h2>
          <Badge variant="outline" className="text-[10px]">
            0.05MS GPU
          </Badge>
        </div>

        {/* Material Palette */}
        <div className="grid grid-cols-3 gap-1.5">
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
              className={`py-2 border-2 border-[#0E0E0E] font-mono text-xs font-bold cursor-pointer transition-colors ${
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
        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-mono text-xs font-bold">
            <span className="flex items-center gap-1.5">
              <Sun className="w-3.5 h-3.5" /> BANGKOK SUN & DUSK
            </span>
            <span className="text-[#D92B2B]">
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
          <div className="flex justify-between font-mono text-[10px] text-[#57554F]">
            <span>07:00 AM</span>
            <span>12:00 NOON</span>
            <span>17:30 GOLDEN</span>
            <span>20:00 DUSK</span>
          </div>
        </div>

        {/* Foliage + Rooftop Infinity Pool Switch */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2">
            <Trees className="w-4 h-4 text-[#156E3B]" />
            <div>
              <p className="text-xs font-bold uppercase">
                TROPICAL FOLIAGE & ROOFTOP POOL
              </p>
              <p className="font-mono text-[10px] text-[#57554F]">
                Instanced trees on 50% soil + sky terraces
              </p>
            </div>
          </div>
          <Switch
            checked={showFoliage}
            onCheckedChange={onToggleFoliage}
            aria-label="Tropical Foliage and Pool"
          />
        </div>
      </section>

      <Separator />

      {/* SECTION 03: BUILDING TYPE & ROAD WIDTH */}
      <section className="p-5 space-y-5">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4" />
          <h2 className="text-base font-bold uppercase tracking-wider">
            03 // BUILDING TYPE & ROAD
          </h2>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {BUILDING_TYPES.map((bt) => {
            const active = plot.buildingType === bt.id;
            return (
              <Button
                key={bt.id}
                variant={active ? "default" : "outline"}
                size="default"
                className="text-sm"
                onClick={() => onChangeBuildingType(bt.id)}
              >
                {bt.label}
              </Button>
            );
          })}
        </div>

        {/* Road Width Slider with Legal Cliff Markers */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <label className="text-sm font-bold uppercase flex items-center gap-1.5">
              <Route className="w-4 h-4" /> ROAD ROW WIDTH
            </label>
            <span className="font-mono text-2xl font-bold text-[#D92B2B]">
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
          <div className="flex justify-between font-mono text-[11px] text-[#57554F]">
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
            <div className="border-2 border-[#0E0E0E] bg-[#D92B2B] text-white p-2.5 text-xs font-mono font-bold flex gap-2 items-start">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{rules.highRiseBlockReason}</span>
            </div>
          )}
        </div>

        {/* Polygon Road Frontage Edge Selector */}
        <div className="space-y-2">
          <p className="font-mono text-xs font-bold uppercase text-[#57554F]">
            FRONTING ROAD EDGES (CLICK TO TOGGLE CORNER LOT)
          </p>
          <div className="flex flex-wrap gap-1.5">
            {plot.polygonLngLat.slice(0, 12).map((_, idx) => {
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
          <div className="space-y-2 border-2 border-[#0E0E0E] p-3 bg-[#F4F3EE]">
            <div className="flex items-baseline justify-between">
              <span className="font-mono text-xs font-bold uppercase">
                AVG UNIT SIZE (60m² CLIFF)
              </span>
              <span
                className={`font-mono text-xl font-bold ${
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
            <p className="font-mono text-[11px] text-[#57554F]">
              {rules.condoParkingCliffTriggered
                ? "CLIFF HIT (>=60m²): BMA 2544 Cl. 83(3) forces 1 car/unit (eats FAR!)."
                : "BELOW CLIFF (<60m²): Large Bldg floor 1 car / 120m² GFA."}
            </p>
          </div>
        )}
      </section>

      <Separator />

      {/* SECTION 04: ACTIVE STATUTORY RULES */}
      <section className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold uppercase tracking-wider">
            04 // STATUTORY RULES
          </h2>
          <span className="font-mono text-[11px] text-[#57554F]">LIVE TOGGLE</span>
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
              sub: "B.E. 2556 Cl. 21 + Cl. 57 (+20% max)",
            },
            {
              key: "osrCap",
              title: `OSR ${rules.osrPct}% + 50% Soil`,
              sub: "B.E. 2556 Cl. 21 · Scales with FAR GFA",
            },
          ] as Array<{ key: keyof RuleToggles; title: string; sub: string }>
        ).map((item) => (
          <div
            key={item.key}
            className="flex items-center justify-between gap-3 py-1.5 border-b border-[#0E0E0E]/20 last:border-b-0"
          >
            <div>
              <p className="text-sm font-bold leading-tight">{item.title}</p>
              <p className="font-mono text-[11px] text-[#57554F]">{item.sub}</p>
            </div>
            <Switch
              checked={plot.ruleToggles[item.key]}
              onCheckedChange={(v) => onToggleRule(item.key, v)}
              aria-label={item.title}
            />
          </div>
        ))}
      </section>

      <Separator />

      {/* SECTION 05: FAR BONUS LEVERS */}
      <section className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold uppercase tracking-wider">
            05 // FAR BONUSES (CL. 52–57)
          </h2>
          <Badge variant={rules.appliedBonusPct > 0 ? "pass" : "outline"}>
            +{rules.appliedBonusPct.toFixed(1)}% / 20% CAP
          </Badge>
        </div>

        <div className="space-y-2">
          <p className="font-mono text-xs font-bold uppercase text-[#57554F]">
            CL. 56 GREEN BUILDING (TREES / LEED)
          </p>
          <div className="grid grid-cols-5 gap-1">
            {GREEN_TIERS.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => onUpdateFarBonus({ greenBuildingTier: g.id })}
                className={`py-1.5 border-2 border-[#0E0E0E] font-mono text-xs font-bold cursor-pointer ${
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

        <div className="space-y-1.5">
          <div className="flex justify-between font-mono text-xs font-bold">
            <span>CL. 53 PUBLIC PLAZA (5x GFA)</span>
            <span>{plot.farBonuses.publicPlazaSqm} m²</span>
          </div>
          <Slider
            value={[plot.farBonuses.publicPlazaSqm]}
            min={0}
            max={600}
            step={20}
            onValueChange={([v]) => onUpdateFarBonus({ publicPlazaSqm: v })}
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between font-mono text-xs font-bold items-center">
            <span className="flex items-center gap-1">
              <Train className="w-3.5 h-3.5" /> CL. 54 TRANSIT PARK-AND-RIDE
            </span>
            <span>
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
      </section>

      <Separator />

      {/* SECTION 06: LIVE KARTAVIEW STREET-LEVEL IMAGERY */}
      <section className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold uppercase tracking-wider flex items-center gap-1.5">
            <Camera className="w-4 h-4" /> 06 // SITE STREET VIEW
          </h2>
          <Badge variant="outline" className="text-[10px]">
            KARTAVIEW CC-BY-SA
          </Badge>
        </div>

        {photosLoading ? (
          <p className="font-mono text-xs text-[#57554F]">
            Querying live KartaView 2.0 captures near plot...
          </p>
        ) : streetPhotos.length > 0 ? (
          <div className="grid grid-cols-2 gap-2">
            {streetPhotos.map((ph) => (
              <a
                key={ph.id}
                href={ph.imageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group block border-2 border-[#0E0E0E] bg-[#0E0E0E] overflow-hidden"
              >
                <img
                  src={ph.thumbUrl}
                  alt={`Bangkok street view ${ph.shotDate}`}
                  className="w-full h-24 object-cover group-hover:scale-105 transition-transform"
                  loading="lazy"
                />
                <div className="px-2 py-1 bg-[#0E0E0E] text-[#F4F3EE] font-mono text-[10px] flex justify-between">
                  <span>{ph.shotDate || "2026"}</span>
                  <span>{ph.projection}</span>
                </div>
              </a>
            ))}
          </div>
        ) : (
          <p className="font-mono text-xs text-[#57554F]">
            No KartaView captures in immediate 240m radius.
          </p>
        )}
      </section>

      <Separator />

      {/* SECTION 07: DATASET DATES & PROVENANCE (EXPLICIT FRESHNESS DISCLOSURE) */}
      <section className="p-5 space-y-3" data-testid="dataset-provenance-section">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold uppercase tracking-wider flex items-center gap-1.5">
            <Calendar className="w-4 h-4" /> 07 // DATASET DATES
          </h2>
          <Badge variant="pass" className="text-[10px]">
            UTM 47N VERIFIED
          </Badge>
        </div>

        {provenance ? (
          <div className="border-2 border-[#0E0E0E] divide-y divide-[#0E0E0E]/30 bg-[#F4F3EE] font-mono text-[10px]">
            {provenance.datasets.map((d) => (
              <div key={d.layer} className="p-2 flex flex-col gap-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#0E0E0E]">{d.layer}</span>
                  <span className="text-[#D92B2B] font-bold shrink-0">{d.datasetDate}</span>
                </div>
                <span className="text-[#57554F] truncate">{d.authority}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="font-mono text-[11px] text-[#57554F]">
            Loading dataset provenance timestamps...
          </p>
        )}
      </section>
    </aside>
  );
}

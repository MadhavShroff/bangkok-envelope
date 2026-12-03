"use client";

import React, { useEffect, useState } from "react";
import { BANGKOK_COVERAGE_MATRIX } from "@/engine/presets";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface DatasetProvenance {
  extractedAt: string;
  heroZone: string;
  datum: string;
  counts: {
    parcelsTotal: number;
    parcelsInP36: number;
    buildings2569: number;
    roadsBma: number;
    roadCurbs2568: number;
    elevatedWays: number;
    busStops: number;
    buildingParts: number;
    undergroundFeatures?: number;
    bmaElevationBenchmarks?: number;
  };
  undergroundDevianceAudit?: {
    bmaGroundDatumMsl: { benchmarkCount: number; meanMslM: number; minMslM: number; maxMslM: number };
    portalContinuity: { viaductToPortalMaxGapM: number; portalToBoredMaxGapM: number; continuous: boolean };
    osmVsBmaRailDeviance: {
      referenceSource: string;
      elevatedBlueLine: { sampleCount: number; meanM: number; rmsM: number; p95M: number; maxM: number };
      undergroundPortalAndStationZone: { sampleCount: number; meanM: number; rmsM: number; p95M: number; maxM: number };
      undergroundDeepCurveEastOfBangSue: { sampleCount: number; meanM: number; rmsM: number; p95M: number; maxM: number };
      note: string;
    };
    verticalClearance: {
      mrtBlueTunnelCenterM: number;
      mrtBlueTunnelDiameterM: number;
      mrtBlueTunnelCrownM: number;
      deepestProposedB3BasementM: number;
      clayCoverBufferAboveCrownM: number;
      clearOfBasements: boolean;
    };
    elevationStandards: Array<{
      structure: string;
      elevationM: number;
      osmLayer: number;
      authority: string;
    }>;
  };
  datasets: Array<{
    layer: string;
    source: string;
    datasetDate: string;
    authority: string;
  }>;
}

export function CoverageMapView() {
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
          setProvenanceError("Dataset provenance manifest could not be loaded.");
        }
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-[1500px] w-full mx-auto space-y-6 md:space-y-8 overflow-y-auto overflow-x-hidden h-full">
      <div className="border-b-2 border-[#0E0E0E] pb-6 flex flex-col md:flex-row md:items-end justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <p className="font-mono text-xs sm:text-sm font-bold uppercase tracking-widest text-[#D92B2B] break-words">
            02 // AUTHORITATIVE DATASET DATES, DATUM & BANGKOK COVERAGE AUDIT
          </p>
          <h2 className="text-2xl sm:text-4xl md:text-5xl font-bold uppercase tracking-tight mt-1 break-words">
            DATA FRESHNESS, UTM 47N & SOURCES
          </h2>
        </div>
        <Badge
          variant="pass"
          className="text-xs sm:text-sm py-1.5 px-3 sm:px-4 self-start md:self-auto max-w-full whitespace-normal leading-snug"
        >
          EPSG:32647 UTM 47N · 100.0% BUILDING-IN-PARCEL ALIGNMENT
        </Badge>
      </div>

      {/* Authoritative Dataset Dates & Freshness Table (User-Required!) */}
      {provenanceError && !provenance && (
        <div className="border-2 border-[#0E0E0E] bg-[#FAF9F5] p-4 font-mono text-xs font-bold text-[#D92B2B]">
          {provenanceError}
        </div>
      )}
      {provenance && (
        <Card className="min-w-0 max-w-full">
          <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <CardTitle className="text-lg sm:text-2xl leading-snug break-words">
                RENDERED ENVIRONMENT DATASET DATES & PROVENANCE
              </CardTitle>
              <p className="font-mono text-xs text-[#57554F] mt-1 break-words">
                HERO ZONE: {provenance.heroZone} · DATUM: {provenance.datum} · SNAPSHOT:{" "}
                {provenance.extractedAt}
              </p>
            </div>
            <Badge
              variant="outline"
              className="font-mono text-xs self-start max-w-full whitespace-normal leading-snug"
            >
              {provenance.counts.parcelsTotal.toLocaleString("en-US")} PARCELS ·{" "}
              {provenance.counts.buildings2569.toLocaleString("en-US")} BLDGS ·{" "}
              {provenance.counts.elevatedWays} FLYOVERS/MRT
            </Badge>
          </CardHeader>
          <CardContent className="p-0">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE] font-mono text-xs uppercase">
                    <th className="p-4">Rendered Layer</th>
                    <th className="p-4">Dataset Date / Freshness</th>
                    <th className="p-4">Authority</th>
                    <th className="p-4">Endpoint / Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-[#0E0E0E] text-sm">
                  {provenance.datasets.map((ds) => (
                    <tr key={ds.layer} className="bg-[#FAF9F5]">
                      <td className="p-4 font-bold">{ds.layer}</td>
                      <td className="p-4 font-mono font-bold text-[#D92B2B] whitespace-nowrap">
                        {ds.datasetDate}
                      </td>
                      <td className="p-4 text-xs">{ds.authority}</td>
                      <td className="p-4 font-mono text-xs text-[#57554F]">{ds.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Editorial Stacked List (No Fieldname Header / No JSON Keys) */}
            <div
              className="block md:hidden divide-y-2 divide-[#0E0E0E]"
              data-testid="mobile-provenance-list"
            >
              {provenance.datasets.map((ds) => (
                <article key={ds.layer} className="p-4 space-y-1.5 bg-[#FAF9F5]">
                  <h4 className="text-sm font-bold text-[#0E0E0E] leading-snug break-words">
                    {ds.layer}
                  </h4>
                  <p className="font-mono text-xs font-bold text-[#D92B2B] leading-snug break-words">
                    {ds.datasetDate}
                  </p>
                  <p className="text-xs text-[#0E0E0E] leading-snug break-words">
                    {ds.authority}
                  </p>
                  <p className="font-mono text-[11px] text-[#57554F] leading-snug break-all">
                    {ds.source}
                  </p>
                </article>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Authoritative Data Availability Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader>
            <p className="font-mono text-xs font-bold text-[#57554F]">CADASTRAL PARCELS</p>
            <CardTitle className="text-2xl text-[#156E3B]">2,833 SURVEYED</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="font-bold">BMA_PARCEL_01 (Bang Sue / Tao Poon)</p>
            <p className="text-[#57554F]">
              1,272 official Chanote parcels inside Zone พ.3-6 (zero road overlap). Selected over Rama 9 / พ.4-1 which has 0 public parcels.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <p className="font-mono text-xs font-bold text-[#57554F]">3D BUILDINGS & HEIGHTS</p>
            <CardTitle className="text-2xl text-[#156E3B]">99.1% MEASURED</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="font-bold">BMA HID/BUILDING_2569 (3,488 bldgs)</p>
            <p className="text-[#57554F]">
              Real laser/photogrammetric heights up to 136.3 m (Niche Pride) &amp; 106.7 m (Ideo Mobi), cross-checked with OSM PIP + Esri 0.5m rooftop RGB.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <p className="font-mono text-xs font-bold text-[#57554F]">UNIFIED CARTESIAN SPACE</p>
            <CardTitle className="text-2xl">EPSG:32647 UTM 47N</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="font-bold">Anchored UTM + Meridian Convergence</p>
            <p className="text-[#57554F]">
              Eliminates +0.598% spherical area drift and 2.54m north-south grid rotation drift across parcels, buildings, flyovers, and Three.js.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <p className="font-mono text-xs font-bold text-[#57554F]">ELEVATED 3D INFRASTRUCTURE</p>
            <CardTitle className="text-2xl">26 VIADUCTS + MRT</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="font-bold">Blue (+14.5m) + Purple (+21.5m) + Flyovers</p>
            <p className="text-[#57554F]">
              Real OSM bridge/layer alignments rendered as 3D decks, concrete piers, MRT Tao Poon interchange station concourse, and 7 bus stop shelters.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Underground & Multi-Level Elevation Mathematical Deviance Audit */}
      {provenance?.undergroundDevianceAudit && (
        <Card className="min-w-0 max-w-full">
          <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <CardTitle className="text-lg sm:text-2xl leading-snug break-words">
                SUBSURFACE &amp; ELEVATION MATHEMATICAL DEVIANCE AUDIT
              </CardTitle>
              <p className="font-mono text-xs text-[#57554F] mt-1 break-all sm:break-words">
                CROSS-CHECKED IN EPSG:32647 UTM 47N AGAINST OFFICIAL BMA CPUD_BASEMAP_2568/MAPSERVER/{`{1,3}`}
              </p>
            </div>
            <Badge
              variant="pass"
              className="font-mono text-xs self-start max-w-full whitespace-normal leading-snug"
            >
              PORTAL GAP: {provenance.undergroundDevianceAudit.portalContinuity.viaductToPortalMaxGapM.toFixed(2)}M ·{" "}
              ELEVATED RMS: {provenance.undergroundDevianceAudit.osmVsBmaRailDeviance.elevatedBlueLine.rmsM.toFixed(2)}M
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 font-mono text-xs">
              <div className="border-2 border-[#0E0E0E] bg-[#F4F3EE] p-3">
                <p className="text-[#57554F] font-bold">PORTAL CONTINUITY</p>
                <p className="text-xl font-bold text-[#156E3B] mt-1">
                  {provenance.undergroundDevianceAudit.portalContinuity.viaductToPortalMaxGapM.toFixed(2)} m
                </p>
                <p className="text-[11px] text-[#57554F] mt-1">
                  Viaduct → Cut-and-Cover → Bored Tunnel exact junction gap.
                </p>
              </div>
              <div className="border-2 border-[#0E0E0E] bg-[#F4F3EE] p-3">
                <p className="text-[#57554F] font-bold">ELEVATED vs BMA 1:1000</p>
                <p className="text-xl font-bold text-[#156E3B] mt-1">
                  {provenance.undergroundDevianceAudit.osmVsBmaRailDeviance.elevatedBlueLine.meanM.toFixed(2)} m mean
                </p>
                <p className="text-[11px] text-[#57554F] mt-1">
                  RMS {provenance.undergroundDevianceAudit.osmVsBmaRailDeviance.elevatedBlueLine.rmsM.toFixed(2)}m · P95{" "}
                  {provenance.undergroundDevianceAudit.osmVsBmaRailDeviance.elevatedBlueLine.p95M.toFixed(2)}m (
                  {provenance.undergroundDevianceAudit.osmVsBmaRailDeviance.elevatedBlueLine.sampleCount} pts).
                </p>
              </div>
              <div className="border-2 border-[#0E0E0E] bg-[#F4F3EE] p-3">
                <p className="text-[#57554F] font-bold">U/G PORTAL + STATION</p>
                <p className="text-xl font-bold text-[#0E0E0E] mt-1">
                  {provenance.undergroundDevianceAudit.osmVsBmaRailDeviance.undergroundPortalAndStationZone.meanM.toFixed(2)} m mean
                </p>
                <p className="text-[11px] text-[#57554F] mt-1">
                  RMS {provenance.undergroundDevianceAudit.osmVsBmaRailDeviance.undergroundPortalAndStationZone.rmsM.toFixed(2)}m (deep eastern curve diverges{" "}
                  {provenance.undergroundDevianceAudit.osmVsBmaRailDeviance.undergroundDeepCurveEastOfBangSue.meanM.toFixed(1)}m from BMA surface schematic).
                </p>
              </div>
              <div className="border-2 border-[#0E0E0E] bg-[#F4F3EE] p-3">
                <p className="text-[#57554F] font-bold">CLAY COVER &amp; MSL DATUM</p>
                <p className="text-xl font-bold text-[#156E3B] mt-1">
                  +{provenance.undergroundDevianceAudit.bmaGroundDatumMsl.meanMslM.toFixed(2)} m MSL
                </p>
                <p className="text-[11px] text-[#57554F] mt-1">
                  {provenance.undergroundDevianceAudit.verticalClearance.clayCoverBufferAboveCrownM.toFixed(2)}m soft-clay cover between B3 (-9.6m) &amp; MRT crown (-13.35m).
                </p>
              </div>
            </div>

            <div className="overflow-x-auto border-2 border-[#0E0E0E] max-w-full">
              <table
                className="w-full text-left border-collapse"
                data-testid="elevation-standards-table"
              >
                <thead>
                  <tr className="border-b-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE] font-mono text-[11px] uppercase">
                    <th className="p-2.5">Infrastructure Structure</th>
                    <th className="p-2.5 text-right">Elevation (m)</th>
                    <th className="p-2.5 text-right">OSM Layer</th>
                    <th className="p-2.5">Authoritative Engineering Reference</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0E0E0E]/30 text-xs">
                  {provenance.undergroundDevianceAudit.elevationStandards.map((row) => (
                    <tr key={row.structure} className="bg-[#FAF9F5]">
                      <td className="p-2.5 font-bold">{row.structure}</td>
                      <td className="p-2.5 text-right font-mono font-bold text-[#D92B2B]">
                        {row.elevationM > 0 ? `+${row.elevationM.toFixed(2)}` : row.elevationM.toFixed(2)} m
                      </td>
                      <td className="p-2.5 text-right font-mono">{row.osmLayer}</td>
                      <td className="p-2.5 text-[#57554F]">{row.authority}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Six-Neighborhood Empirical Coverage Matrix */}
      <Card className="min-w-0 max-w-full">
        <CardHeader className="min-w-0">
          <CardTitle className="text-lg sm:text-2xl leading-snug break-words">
            BANGKOK DISTRICT COVERAGE MATRIX (500 M RADIUS EMPIRICAL AUDIT)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE] font-mono text-xs uppercase">
                  <th className="p-4">District / Study Site</th>
                  <th className="p-4">Official 2556 Zone</th>
                  <th className="p-4 text-right">BMA 2569 Heights</th>
                  <th className="p-4 text-right">OSM Heights</th>
                  <th className="p-4 text-right">OSM Parts</th>
                  <th className="p-4 text-right">Arterial Lanes</th>
                  <th className="p-4">KartaView Street</th>
                  <th className="p-4">Verdict</th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-[#0E0E0E] text-sm">
                {BANGKOK_COVERAGE_MATRIX.map((row) => (
                  <tr
                    key={row.id}
                    className={
                      row.id === "taopoon-p36"
                        ? "bg-[#D92B2B]/10 font-bold"
                        : "bg-[#FAF9F5]"
                    }
                  >
                    <td className="p-4 font-bold text-base">{row.name}</td>
                    <td className="p-4 font-mono">{row.zoneExample}</td>
                    <td className="p-4 text-right font-mono text-base font-bold text-[#156E3B]">
                      {row.bma2569HeightPct.toFixed(1)}%
                    </td>
                    <td className="p-4 text-right font-mono">
                      {row.osmHeightPct.toFixed(1)}%
                    </td>
                    <td className="p-4 text-right font-mono">{row.osmBuildingParts}</td>
                    <td className="p-4 text-right font-mono">
                      {row.arterialLanesPct.toFixed(1)}%
                    </td>
                    <td className="p-4 font-mono text-xs">{row.kartaviewPhotos}</td>
                    <td className="p-4 text-xs max-w-[300px]">{row.verdict}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Editorial Stacked List (No Fieldname Header / No JSON Keys) */}
          <div
            className="block md:hidden divide-y-2 divide-[#0E0E0E]"
            data-testid="mobile-coverage-list"
          >
            {BANGKOK_COVERAGE_MATRIX.map((row) => (
              <article
                key={row.id}
                className={`p-4 space-y-2 ${
                  row.id === "taopoon-p36" ? "bg-[#D92B2B]/10" : "bg-[#FAF9F5]"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h4 className="text-base font-bold text-[#0E0E0E] leading-snug">
                    {row.name}
                  </h4>
                  <span className="font-mono text-xs px-2 py-0.5 border border-[#0E0E0E] bg-[#FAF9F5] text-[#0E0E0E] leading-snug break-words max-w-full">
                    {row.zoneExample}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 border-y border-[#0E0E0E]/20 py-2 font-mono text-xs">
                  <div className="min-w-0">
                    <span className="block font-bold text-[#156E3B]">
                      {row.bma2569HeightPct.toFixed(1)}%
                    </span>
                    <span className="block text-[10px] text-[#57554F]">BMA 2569</span>
                  </div>
                  <div className="min-w-0">
                    <span className="block font-bold text-[#0E0E0E]">
                      {row.osmHeightPct.toFixed(1)}%
                    </span>
                    <span className="block text-[10px] text-[#57554F]">
                      OSM ({row.osmBuildingParts} parts)
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="block font-bold text-[#0E0E0E]">
                      {row.arterialLanesPct.toFixed(1)}%
                    </span>
                    <span className="block text-[10px] text-[#57554F]">Lanes</span>
                  </div>
                </div>

                <p className="text-xs text-[#0E0E0E] leading-relaxed break-words">
                  {row.verdict}
                </p>

                <p className="text-[11px] font-mono text-[#57554F]">
                  KartaView street imagery · {row.kartaviewPhotos}
                </p>
              </article>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

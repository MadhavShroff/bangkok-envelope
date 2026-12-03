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

  useEffect(() => {
    fetch("/data/dataset-provenance.json")
      .then((r) => r.json())
      .then((d) => setProvenance(d))
      .catch(() => null);
  }, []);

  return (
    <div className="p-6 md:p-8 max-w-[1500px] mx-auto space-y-8 overflow-y-auto h-full">
      <div className="border-b-2 border-[#0E0E0E] pb-6 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="font-mono text-sm font-bold uppercase tracking-widest text-[#D92B2B]">
            02 // AUTHORITATIVE DATASET DATES, DATUM & BANGKOK COVERAGE AUDIT
          </p>
          <h2 className="text-4xl md:text-5xl font-bold uppercase tracking-tight mt-1">
            DATA FRESHNESS, UTM 47N & SOURCES
          </h2>
        </div>
        <Badge variant="pass" className="text-sm py-1.5 px-4 self-start md:self-auto">
          EPSG:32647 UTM 47N · 100.0% BUILDING-IN-PARCEL ALIGNMENT
        </Badge>
      </div>

      {/* Authoritative Dataset Dates & Freshness Table (User-Required!) */}
      {provenance && (
        <Card>
          <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-2xl">
                RENDERED ENVIRONMENT DATASET DATES & PROVENANCE
              </CardTitle>
              <p className="font-mono text-xs text-[#57554F] mt-1">
                HERO ZONE: {provenance.heroZone} · DATUM: {provenance.datum} · SNAPSHOT:{" "}
                {provenance.extractedAt}
              </p>
            </div>
            <Badge variant="outline" className="font-mono text-xs self-start">
              {provenance.counts.parcelsTotal.toLocaleString("en-US")} PARCELS ·{" "}
              {provenance.counts.buildings2569.toLocaleString("en-US")} BLDGS ·{" "}
              {provenance.counts.elevatedWays} FLYOVERS/MRT
            </Badge>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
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
            <p className="font-bold">Blue (13.5m) + Purple (21m) + Flyovers</p>
            <p className="text-[#57554F]">
              Real OSM bridge/layer alignments rendered as 3D decks, concrete piers, MRT Tao Poon interchange station concourse, and 7 bus stop shelters.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Six-Neighborhood Empirical Coverage Matrix */}
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">
            BANGKOK DISTRICT COVERAGE MATRIX (500 M RADIUS EMPIRICAL AUDIT)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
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
        </CardContent>
      </Card>
    </div>
  );
}

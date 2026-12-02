"use client";

import React from "react";
import { BANGKOK_COVERAGE_MATRIX } from "@/engine/presets";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function CoverageMapView() {
  return (
    <div className="p-6 md:p-8 max-w-[1500px] mx-auto space-y-8 overflow-y-auto h-full">
      <div className="border-b-2 border-[#0E0E0E] pb-6 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="font-mono text-sm font-bold uppercase tracking-widest text-[#D92B2B]">
            02 // EMPIRICAL BANGKOK SPATIAL DATA AUDIT (VERIFIED 2026-12-03)
          </p>
          <h2 className="text-4xl md:text-5xl font-bold uppercase tracking-tight mt-1">
            DATA COVERAGE & AUTHORITATIVE SOURCES
          </h2>
        </div>
        <Badge variant="pass" className="text-sm py-1.5 px-4 self-start md:self-auto">
          LIVE BMA ARCGIS 11.5 + OSM + OVERTURE + KARTAVIEW
        </Badge>
      </div>

      {/* Authoritative Data Availability Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader>
            <p className="font-mono text-xs font-bold text-[#57554F]">ZONING & ORDINANCES</p>
            <CardTitle className="text-2xl">100% PUBLIC LIVE</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="font-bold">BMA CPUD ArcGIS 11.5 REST (No Auth)</p>
            <p className="text-[#57554F]">
              607 enacted B.E. 2556 zoning polygons + 147 building-control ordinances + 4,671 July 2026 Draft 4th Rev polygons via native GeoJSON.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <p className="font-mono text-xs font-bold text-[#57554F]">3D BUILDINGS & HEIGHTS</p>
            <CardTitle className="text-2xl text-[#156E3B]">98.8% MEASURED</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="font-bold">BMA HID/BUILDING_2569 (2.56M bldgs)</p>
            <p className="text-[#57554F]">
              Beats OSM (3.4–39.3%) and Overture (0% ML heights in BKK). Google Photorealistic 3D Tiles do not cover Bangkok.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <p className="font-mono text-xs font-bold text-[#57554F]">LEGAL ROAD WIDTHS</p>
            <CardTitle className="text-2xl">7,760 ROADS LIVE</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="font-bold">BMA ROAD_BMA FeatureServer (0/1/2)</p>
            <p className="text-[#57554F]">
              95% arterial + 68% district soi legal ROW widths (`ROAD_WIDTH`), vs 0–2.7% width tags in OpenStreetMap.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <p className="font-mono text-xs font-bold text-[#D92B2B]">CADASTRAL PARCELS</p>
            <CardTitle className="text-2xl">PARTIAL PUBLIC</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="font-bold">DOL LandsMaps Restricted / BMA North Only</p>
            <p className="text-[#57554F]">
              BMA_PARCEL_01 exposes 589k north-BKK plots (13.735°N+); central CBD parcels require DOL license or interactive user tracing.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Five-Neighborhood Empirical Coverage Matrix */}
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">
            FIVE-DISTRICT BANGKOK COVERAGE MATRIX (500 M RADIUS AUDIT)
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
                    row.id === "rama9-p4"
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

      {/* Street-Level & Imagery Sources */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-xl">STREET-LEVEL IMAGERY (ZERO-AUTH)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between border-b border-[#0E0E0E]/30 pb-2">
              <span className="font-bold">KartaView API 2.0 (Integrated Live)</span>
              <Badge variant="pass">CC BY-SA 4.0 · NO KEY</Badge>
            </div>
            <p className="text-[#57554F]">
              100+ street-level and 360° captures through Oct 2026 in Rama 9, Asok, Silom, and Ari. Queried live for every plot via <code>/api/kartaview</code>.
            </p>
            <div className="flex justify-between border-b border-[#0E0E0E]/30 pb-2 pt-2">
              <span className="font-bold">Wikimedia Commons Geosearch</span>
              <Badge variant="outline">CC BY-SA · 500+ FILES</Badge>
            </div>
            <div className="flex justify-between pb-1 pt-2">
              <span className="font-bold">Google Street View / 3D Tiles</span>
              <Badge variant="fail">TOS 3.2.3 BANS 3D/ML</Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">LEGAL BASELINE (DECEMBER 2026)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              <strong>Active Law:</strong> Bangkok Comprehensive Plan <strong>B.E. 2556 (2013)</strong> remains legally binding for all BMA permit applications.
            </p>
            <p>
              <strong>4th Revision Draft:</strong> Statutory 90-day exhibition ended <strong>9 Nov 2026</strong> (~5,000 petitions). Expected Royal Gazette enactment is late 2027 — included as a visual comparison overlay only.
            </p>
            <p>
              <strong>Stacked Control Laws:</strong> Building Control Act B.E. 2522 + Ministerial Regs No. 55 & No. 33 (amended Nos. 42, 50, 69) + BMA Ordinance B.E. 2544 + NEQA EIA B.E. 2566.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

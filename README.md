# BKK // พ.4 ENVELOPE — Bangkok 3D Zoning & Concept Feasibility Studio (v0.1)

A real-time browser-based 3D architectural feasibility tool for **Bangkok Zone พ.4** (Commercial Sub-Center, FAR 8:1, OSR 4.0%) built with **Next.js 15, React 19, shadcn/ui, MapLibre GL JS v5, Three.js, and Clipper2**.

## What v0.1 Delivers

1. **Authoritative Bangkok Zone พ.4 Legal Engine (Verified December 2026)**
   - **Active Law:** Bangkok Comprehensive Plan **B.E. 2556 (2013)** (Clause 21 `พ.4`: FAR 8:1, OSR 4.0%, ≥50% permeable soil, Clauses 52–57 FAR bonus levers capped at +20% → 9.6:1). Includes July 2026 Draft 4th Revision (`LUP_July2026`) as a visual comparison overlay.
   - **Building Control Stack:** Building Control Act B.E. 2522, Ministerial Regulation No. 55 (Clause 44 2:1 angular sky-exposure plane, Clause 46 corner wider-road rule, Clauses 41 & 50 front/side/rear setbacks, Clause 22 floor-to-floor heights), Ministerial Regulation No. 33 / 50 / 69 (≥23 m high-rise / ≥10,000 m² extra-large road-width ≥10 m / ≥18 m and ≥12 m frontage gates, 6 m perimeter fire loop & underground setback, fireman staging bays), BMA Building Control Ordinance B.E. 2544 (Clause 52 30%/10% plot open space contagion, Clauses 83–84 parking ratios including the 60 m² condo parking cliff & FAR-counted indoor parking), and NEQA EIA triggers.
2. **Real 3D Bangkok Site Context (Zero API Key)**
   - 987 real BMA 2026 buildings (`HID/BUILDING_2569`, 98.8% real measured heights) around `พ.4-2` / `พ.4-3` (Rama 9 / Asok–Din Daeng / Phetchaburi).
   - Official BMA legal road widths (`ROAD_BMA`), enacted 2556 zoning polygons, 2026 Draft 4th Revision overlay, MRT/ARL transit stations (500 m TOD rule), OpenFreeMap vector basemap, optional Esri 0.5 m satellite layer, and live zero-auth **KartaView API 2.0** (CC BY-SA 4.0) street-level site photos.
3. **Any Polygon Shape + Live Editing + Responsive Concepts**
   - Draw any concave/convex polygon directly on the 3D map or drag any vertex live.
   - Analytical 3D half-space envelope cage (Hertel-Mehlhorn convex decomposition + Sutherland-Hodgman 3D clipping) with toggleable statutory rules where every rule visibly reshapes the 3D volume.
   - Three distinct responsive architectural concepts (`Max-Yield Tower/Low-Rise`, `Stepped Terrace Courtyard`, `Sub-23m / Zero-EIA Optimizer`) adapting across 5 geometric/legal breakpoints with exact 0.00% floor-area summation drift and a 12-clause pass/fail compliance checklist.
4. **Tested Multi-Pipeline Benchmark Suite**
   - Run `npm run bench` to compare 5 pipelines (`P1` Clipper2 stepped slicer, `P2` raw 3D half-space, `P3` `three-bvh-csg`, `P4` MapLibre native fill-extrusion, and `P5` optimized hybrid + drag mode) across 6 convex/concave/organic plots.

## Commands

```bash
npm install
npm run dev      # Start studio on http://localhost:3456
npm test         # Run Vitest legal & geometry test suite
npm run bench    # Run 5-pipeline benchmark across 6 test plots
npm run build    # Production Next.js build
```

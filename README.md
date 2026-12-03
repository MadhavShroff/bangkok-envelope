# BKK // พ.3-6 Envelope — Bangkok 3D Real-Estate Feasibility & Zoning Studio

An interactive browser-based 3D feasibility studio for **Bangkok Zone พ.3-6 (Bang Sue / MRT Tao Poon Interchange)** under enacted **Bangkok Comprehensive Plan B.E. 2556 (2013)**, **Building Control Act B.E. 2522**, **Ministerial Regulations Nos. 55 & 33 (as amended by Nos. 42, 50, 69)**, **BMA Ordinance B.E. 2544**, and **NEQA EIA B.E. 2566**.

---

## Core Capabilities

- **Select, Assemble, or Draw Any Plot Shape:** Click any of **2,833 real surveyed BMA `BMA_PARCEL_01` Chanote parcels** (`1,272` inside `พ.3-6`), merge adjacent parcels via **Multi-Parcel Assembly (`ASSEMBLE +` / `Shift+Click`)**, or draw and sculpt arbitrary concave polygons live (draggable vertices, midpoint `+` insert, right-click delete).
- **Unified Anchored UTM 47N (`EPSG:32647`):** All parcels, buildings, road widths, elevated viaducts, and Three.js meshes project into one Anchored UTM 47N Cartesian frame (`Origin: 13.8068°N, 100.5326°E`) with meridian convergence rotation (`-0.3658°`, reducing 400 m N-S drift from `2.54 m` to `0.9 mm`). Zero road overlap, `0.00%` floor-area sum drift.
- **Four Distinct Architectural Typologies (100% Legally Compliant):**
  1. **`01 / MAX-YIELD TOWER`** — Sculpted parking podium + slender high-rise pushing FAR and 2:1 limits with rooftop infinity pool.
  2. **`02 / PIXELATED SKY-TERRACE`** — MahaNakhon-inspired shifting cantilevered corner sky-gardens with concrete soffits and instanced tropical terrace plantings.
  3. **`03 / TWIN-WING SKYBRIDGE`** — Dual cross-ventilated wings separated by a central breeze canyon, linked by an elevated glazed skybridge, with separate MEP crowns per wing.
  4. **`04 / COURTYARD ATRIUM (<23M)`** — Carved U-shaped tropical garden courtyard staying `< 22.9 m` (and `< 80` units / `< 4,000 m²` Zero-EIA on inner sois) to drop the `6 m` fire perimeter to `2 m–3 m`.
- **Responsive Underground Parking (`B1–B3`) & Ground X-Ray Opacity:** Enforces **MR 50 Cl. 4 (`6.0 m` clear setback above AND below ground)** on high-rise/extra-large sites, models Bangkok soft-clay `B1–B3` excavation (`-3.2 m` to `-9.6 m`) with sloped entry ramps and structural column grids, and provides a live **Map Opacity / Underground X-Ray** slider in both the city map and Isolated 3D mode.
- **Real 1:1 Surrounding Bangkok Context & Living Urban Scene:**
  - `0–200 m` Focus Ring: **3,488 real BMA `BUILDING_2569` buildings** (`99.1%` measured heights up to `136.3 m` Niche Pride & `106.7 m` Ideo Mobi) with Esri `0.5 m` rooftop RGB, compiled into 1–2 WebGL draw calls via a custom Bangkok architectural ubershader with LRU hysteresis (`200 m` load / `260 m` unload) and click-to-hide (`< 0.05 ms`).
  - Elevated & Subterranean 3D Infrastructure: **26 real elevated road flyovers & MRT Blue (`+14.5 m`) / Purple (`+21.5 m`) viaducts** with piers, **MRT Tao Poon double-deck station**, **7 architectural BMTA bus shelters**, PLUS **28 real subterranean features** (`U/G RAIL` toggle): **MRT Blue Line twin bored TBM tunnels (`-16.5 m`, Ø `6.3 m`)**, cut-and-cover portal ramps (`0.00 m` continuity gap), **MRT Bang Sue (`BL11`) underground station box**, subterranean pedestrian concourses (`-5.0 m`), vehicle service tunnels (`-5.5 m`), and Khlong Prapa culverts (`-3.2 m`) — mathematically audited against official BMA `CPUD_Basemap_2568/MapServer/{1,3}` (`0.86 m` mean / `1.15 m` RMS on elevated Blue Line, `+1.44 m MSL` ground datum, `3.75 m` soft-clay cover above tunnel crown).
  - Official BMA 1:1000 City Basemap Overlay (`BMA MAP`): Toggleable `CPUD_Basemap_2568/MapServer` 1:1000 survey tiles proxied and LRU-cached in EPSG:3857 via `/api/bma-map-tile`.
  - Animated Urban Life (`6` draw calls): GPU-flapping tropical birds, sculpted Bangkok sedans/taxis driving in Thailand Left-Hand Traffic (LHT), aerodynamic MRT Blue/Purple trains, and hovering EVE-style pedestrians on mathematically verified disjoint walkways (`0` intersections, `>= 2.82 m` clearance).
- **Gestalt UX Control Dock, Legend, Hover & Mobile Layout:** Single compact collapsible top-right control hub (`ViewportControlDock`) replacing scattered overlays, featuring configurable group visibility (`⚙`, persisted in `localStorage`), full Controls & 3D Color Legend modal (`?`), cursor-tracking desktop hover tooltips (Chanote parcels + BMA 2569 buildings + tactile vertex handle hover), and a dedicated `< 1024px` mobile layout with zero horizontal overflow and a bottom workspace switcher (`3D MAP` | `PLOT & RULES` | `CONCEPTS`).
- **Isolated 3D Turntable, Beautification & Developer Pro-Forma:** Dedicated 360° damped `OrbitControls` turntable with real directional PCF shadows, horizontal section-cut slider, 3 facade palettes (`TROPICAL` / `BRUTALIST` / `GLASS`), `07:00–20:00` Bangkok sun/dusk shader, **4-Concept Developer Pro-Forma + 2D Section SVG**, and 1-click JSON/Print brief export.

---

## Bangkok Legal Engine Summary

| Regulation | Rule Implemented | Source |
|---|---|---|
| Base FAR / OSR | Zone `พ.3-6`: FAR `7:1`, OSR `4.5%` (Draft 4 preview `พ.8-2`: FAR `10:1`, OSR `3.5%`) | B.E. 2556 Cl. 20 / Draft 4 (Jul 2026) |
| FAR Bonuses | Public plaza (`5×`), TOD Park-and-Ride (`≤ 500 m`), rainwater, green building — hard capped at `+20%` (`8.4:1` max) | B.E. 2556 Cl. 52–57 |
| 2:1 Sky-Exposure Plane | `H ≤ 2 × (W_road + setback)` measured perpendicularly from the opposite road curb to absolute highest crown | MR 55 Cl. 44–46 |
| High-Rise & Road Cliffs | Road `< 10 m` or frontage `< 12 m` blocks `≥ 23 m` & `≥ 10,000 m²`; `> 30,000 m²` requires continuous `≥ 18 m` road | MR 33 Cl. 2 |
| Above & Below Ground Setbacks | Front (`0–6 m` by road width), side/rear (`2 m / 3 m`), high-rise/extra-large `6.0 m` clear loop **above and below ground** | MR 55 Cl. 41 & 50; MR 50 Cl. 4 |
| Parking & 60 m² Cliff | Indoor podium & basement parking counts toward FAR; condo units `≥ 60 m²` jump to `1 stall / unit` | BMA 2544 Cl. 83–84 |
| Permeable Open Space & EIA | `≥ 50%` of statutory open space as permeable soil; NEQA EIA triggers at `≥ 80` units or `≥ 4,000 m²` (condo/hotel) | B.E. 2556 Cl. 21; NEQA B.E. 2566 |

---

## Authoritative Data Provenance & Freshness

All dataset dates are stored in [public/data/dataset-provenance.json](public/data/dataset-provenance.json) and surfaced live inside the studio (`07 // DATASET DATES` and `DATA & DATES` tab):

| Layer | Dataset Date | Authority / Source |
|---|---|---|
| Enacted Zoning (`B.E. 2556`) | `2013-05-16` (Binding Dec 2026) | BMA CPUD ArcGIS `GI_Platform/กฎหมายผังเมือง/MapServer/1` |
| Draft 4th Revision Zoning | `2026-07-27` (90-day exhibition closed `2026-11-09`) | BMA CPUD `Hosted/4__แผนผัง.../FeatureServer/11` |
| Cadastral Parcels (`2,833`) | `2026-01-20` (Last ArcGIS edit) | BMA CPUD / DOL `Hosted/BMA_PARCEL_01/FeatureServer/0` |
| 3D Buildings & Heights (`3,488`) | `2026` (`B.E. 2569` survey, `99.1%` measured) | BMA CPUD `HID/BUILDING_2569/FeatureServer/0` + OSM PIP cross-check |
| Legal Road Widths & Curbs | `2025` (`B.E. 2568` 1:1000 basemap) | BMA `ROAD/ROAD_BMA` + `CPUD_Basemap_2568/MapServer/9` |
| Elevated Flyovers, MRT & Bus Stops | `2026-12-03` (Live snapshot) | OpenStreetMap API v0.6 (`bridge=yes`, `layer>0`, `highway=bus_stop`) |
| Underground MRT, Subways & Culverts | `2026-12-03` (Audited vs B.E. 2568) | OSM API v0.6 (`layer=-1/-2`, `tunnel=yes`) + MRTA Spec vs BMA `CPUD_Basemap_2568/MapServer/{1,3}` |
| Official BMA 1:1000 City Map Overlay | `2025` (`B.E. 2568` 1:1000 survey) | BMA `CPUD_Basemap_2568/MapServer/export` via same-origin `/api/bma-map-tile` |
| Rooftop RGB & Satellite Reference | `2026-03-05` | Esri World Imagery (Vantor WorldView-2 `0.5 m` z18) |
| Street-Level Imagery | `2026-07-31` (Live proxy) | KartaView API 2.0 (`CC BY-SA 4.0`, via `/api/kartaview`) |

---

## Production Security & Adversarial Hardening

- **Server-Only GIS Storage:** Raw `.geojson` datasets reside strictly in `server-data/` (never exposed under `public/`). Direct file download attempts return `HTTP 404`.
- **Signed Same-Origin Binary Streaming:** `/api/scene-token` mints 5-minute HMAC-SHA256 session tokens bound to client IP and browser same-origin signals (`Sec-Fetch-Site`, `Origin`, `Referer`). `/api/scene-pack` enforces sliding-window rate limiting and streams per-request XOR-masked gzip binary frames (`application/octet-stream`, `Cache-Control: no-store`).
- **Hardened HTTP Headers:** `next.config.ts` disables `productionBrowserSourceMaps` and sets strict `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `HSTS`.
- **Adversarial Geometry Guards:** `sanitizeInputPolygonCCW` repairs self-intersecting bowtie polygons via `Clipper.Union(NonZero)`, simplifies pathological `> 64`-vertex polygons via RDP, clamps `NaN`/extreme inputs, and surfaces explicit warnings on mega-plots (`> 25,000 m²`), micro-slivers (`< 40 m²`), and out-of-zone locations.

---

## Repository Structure

```text
src/
  app/
    page.tsx                 # Studio entry
    review/page.tsx          # SSR review hub & benchmark evidence
    api/
      bma-map-tile/route.ts  # Same-origin LRU-cached proxy for BMA CPUD_Basemap_2568 1:1000 tiles
      kartaview/route.ts     # Live KartaView 2.0 street-photo proxy
      scene-token/route.ts   # Ephemeral HMAC-SHA256 session token minter
      scene-pack/route.ts    # Signed, rate-limited, XOR-masked binary GIS stream
  components/
    BangkokStudioApp.tsx     # Top-level state, desktop 3-pane & responsive mobile tab layout
    BangkokViewport3D.tsx    # MapLibre v5 + Three.js UTM 47N city viewport & cursor-tracking hover
    ViewportControlDock.tsx  # Unified collapsible Gestalt dock, ? Legend modal & ⚙ group config
    IsolatedTurntable3D.tsx  # 360° OrbitControls studio turntable + PCF shadows + X-ray
    LeftControlRail.tsx      # Parcel selector, beautification, statutory toggles, dataset dates
    RightConceptRail.tsx     # 4 creative concepts, hero KPIs, 12-clause pass/fail checklist
    DeveloperBriefModal.tsx  # 4-concept pro-forma table, 2D section SVG, JSON/PDF export
    CoverageMapView.tsx      # Dataset freshness, underground deviance audit & Bangkok coverage matrix
  engine/
    geo.ts                   # Exact WGS 84 <-> EPSG:32647 UTM 47N & meridian convergence
    polygon-ops.ts           # Analytic offsets, O(N) 2:1 clipper, sanitizer, parcel union
    bangkok-rules.ts         # Enacted B.E. 2556 + MR 55/33/50 + BMA 2544 + NEQA EIA engine
    envelope-halfspace.ts    # Exact 3D half-space legal envelope + Hertel-Mehlhorn convex merge
    concept-generator.ts     # 4 creative typologies + responsive B1-B3 underground parking
    building-mesh-builder.ts # GPU procedural facade shader, foliage, pool, underground 3D
    context-mesh-builder.ts  # 0-200m neighbor ubershader + 3D elevated & subterranean transit meshes
    living-scene.ts          # Instanced birds, sculpted LHT cars, hovering EVE pedestrians, MRT trains
    pipelines.ts             # Hybrid P5 solver & benchmark harness
    presets.ts               # 4 official Tao Poon พ.3-6 Chanote presets + coverage matrix
    __tests__/engine.test.ts # 15 deterministic legal, UTM, mobility, underground & deviance tests
  lib/
    scene-security.ts        # Server HMAC signing, rate limiter, binary packer
    scene-client.ts          # Client Web Streams binary frame decoder
server-data/                 # Server-only GIS layers (bundled for /api/scene-pack, never public)
scripts/
  extract-taopoon-p36.py     # Authoritative BMA + OSM + Esri z18 extraction pipeline
  extract-mobility-loci.py   # Disjoint LHT car lanes & pedestrian walkway generator
  extract-underground-infra.py # Subterranean MRT/road/subway extractor & BMA deviance auditor
  benchmark-pipelines.ts     # Multi-pipeline speed & triangle benchmark harness
  test-ui-behavior.mjs       # 10 behavioral Playwright UI/UX tests (desktop 1440x900 + mobile 390x844)
  verify-v02-e2e.mjs         # Full visual review screenshot capture harness
```

---

## Local Development & Verification

```bash
npm install
npm test            # 15 Vitest unit, legal, UTM, disjoint-mobility & underground deviance tests
npm run test:e2e    # 10 real behavioral Playwright UI/UX integration tests (desktop + mobile)
npm run bench       # Multi-pipeline latency & triangle benchmark
npm run dev         # Local dev server on http://localhost:3456
npm run build       # Production Next.js 15 build
```

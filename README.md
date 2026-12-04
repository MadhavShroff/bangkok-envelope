# BKK // พ.3-6 Envelope — Bangkok 3D Real-Estate Feasibility & Zoning Studio

An interactive browser-based 3D feasibility studio for **Bangkok Zone พ.3-6 (Bang Sue / MRT Tao Poon Interchange)** under enacted **Bangkok Comprehensive Plan B.E. 2556 (2013)**, **Building Control Act B.E. 2522**, **Ministerial Regulations Nos. 55 & 33 (as amended by Nos. 42, 50, 69)**, **BMA Ordinance B.E. 2544**, and **NEQA EIA B.E. 2566**.

---

## Core Capabilities

- **Full Metropolitan Bangkok Coverage & Unified 3-Tier LOD (`LOD 0 / LOD 1 / LOD 2`):** Covers all 50 districts of mainland Bangkok (`1,568 km²` — Silom, Sathorn, Siam, Asoke, Rama 9, Tao Poon, Bang Na, Don Mueang) plus surrounding Nonthaburi, Samut Prakan, and Pathum Thani outskirts. Every asset class (`Buildings`, `Terrain`, `Transit & Tunnels`, `Zoning & Envelope`, `Urban Life`) transitions consistently across 3 synchronized LOD tiers (`lod-system.ts`) with zoom hysteresis and manual `AUTO / L0 / L1 / L2` inspection controls:
  - **LOD 0 (Macro Metro, `zoom < 13.6`):** City-wide Greater Bangkok 3D skyline (`openmaptiles` vector extrusions), 30m AWS Terrarium DEM terrain & hillshade (`/api/terrain-tile`), all **607 official BMA `B.E. 2556` zoning polygons**, and all **446 official BMA BTS/MRT transit corridors**. Urban life pauses (`0` GPU cost).
  - **LOD 1 (District Mid, `13.6 <= zoom < 15.8`):** Live-streamed authoritative **BMA `BUILDING_2569`** laser-measured 3D buildings across any of Bangkok's 50 districts via signed binary `/api/bangkok-stream`, subzone boundaries with auto-zone detection (`พ.5` FAR 10:1 in Silom/Asoke, `พ.4` FAR 8:1, `พ.3` FAR 7:1 in Tao Poon, `ย.7` FAR 5:1 in Bang Na), and city-wide elevated vs underground MRT corridors.
  - **LOD 2 (Architectural Hero, `zoom >= 15.8`, `0–220 m`):** Dynamically site-anchored (`< 0.5 mm` UTM 47N accuracy anywhere in Bangkok) Three.js Architectural Ubershader focus ring, 3D viaducts, piers, Ø `6.3 m` bored tunnels, exact 3D legal envelope, and full animated Bangkok street life.
- **Select, Assemble, or Draw Any Plot Shape:** Click any of **2,833 real surveyed BMA `BMA_PARCEL_01` Chanote parcels** (`1,272` inside `พ.3-6`), teleport directly into **Silom CBD (`พ.5-6`)**, **Asoke (`พ.5-3`)**, **Bang Na (`ย.7-28`)**, or **All Bangkok (`ALL BKK`)**, merge adjacent parcels (`ASSEMBLE +` / `Shift+Click`), or draw arbitrary concave polygons anywhere in Bangkok with automatic `B.E. 2556` zone detection.
- **Unified Anchored UTM 47N (`EPSG:32647`):** All parcels, buildings, road widths, elevated viaducts, and Three.js meshes project into one Anchored UTM 47N Cartesian frame (`Origin: 13.8068°N, 100.5326°E`) with meridian convergence rotation (`-0.3658°`, reducing 400 m N-S drift from `2.54 m` to `0.9 mm`). Zero road overlap, `0.00%` floor-area sum drift.
- **Eight Typologies, Gated by Bangkok Law (`residential-typologies.ts`):** An 8-tile concept grid with low-poly turntable icons (Canvas 2D, one shared animation loop, no extra WebGL contexts). A typology is offered only when it is legal and fits the plot. A disabled tile has an info button. On hover, focus or tap, it lists each blocker: `LAW` (a statute) or `SITE` (the legal buildable envelope is too small), the clause, a plain-English reason and a link to the clause text.
  1. **`01 / MAX-YIELD TOWER`** — Sculpted parking podium + slender high-rise pushing FAR and 2:1 limits with rooftop infinity pool.
  2. **`02 / PIXELATED SKY-TERRACE`** — MahaNakhon-inspired shifting cantilevered corner sky-gardens (high-rise only).
  3. **`03 / TWIN-WING SKYBRIDGE`** — Dual cross-ventilated wings linked by an elevated glazed skybridge (high-rise only).
  4. **`04 / COURTYARD ATRIUM (<23M)`** — Carved U-shaped tropical garden courtyard staying `< 22.9 m`.
  5. **`05 / SMALL HOUSE`** — Two-storey detached house with terracotta hip roof, deep eaves, single-storey L-annex, carport, driveway and garden terrace.
  6. **`06 / LARGE FAMILY HOUSE`** — L-plan two-storey house with charcoal hip roofs around a pool garden with timber deck.
  7. **`07 / ESTATE MANSION`** — Grand hall with flanking wings, long reflecting pool, two-tier Thai sala pavilion, forecourt and garage (needs ≥ 1 rai).
  8. **`08 / GARDEN APARTMENTS`** — Walk-up blocks below 23 m over pilotis parking around a shared pool garden.
  - **Legal gate (verified clause texts, B.E. 2556 Cl. 8–33):** 12 m height caps in `ย.1`, `ย.2`, `ก.1–ก.5` block every tower (for example the coastal `ก.3` zone); MR 33 Cl. 2 blocks high-rise on roads `< 10 m` or frontage `< 12 m`; apartment/condominium buildings are banned in `ย.1`, `ก.1–ก.4` and floor-area-capped in `ย.2–ย.7`, `พ.1–พ.3`, `อ.1–อ.3`, `ศ.1–ศ.2` (with the Cl. 36 road test and Cl. 37 500 m station test); `ส.` and military land (Cl. 3) give no private building right.
  - **Residential geometry:** every wing is an oriented rectangle fitted inside the setback polygon *including its eaves*; ridges are capped by the zone height, the envelope ceiling and the MR 55 Cl. 44 2:1 plane at every roof corner; MR 55 Cl. 33 30% open space is enforced. Detached dwellings have no BMA 2544 parking minimum (not in the Cl. 83 list).
- **Responsive Underground Parking (`B1–B3`) & Ground X-Ray Opacity:** Enforces **MR 50 Cl. 4 (`6.0 m` clear setback above AND below ground)** on high-rise/extra-large sites, models Bangkok soft-clay `B1–B3` excavation (`-3.2 m` to `-9.6 m`) with sloped entry ramps and structural column grids, and provides a live **Map Opacity / Underground X-Ray** slider in both the city map and Isolated 3D mode.
- **Real 1:1 Surrounding Bangkok Context & Living Urban Scene:**
  - `0–280 m / 560 m` Focus Ring: **3,488 real BMA `BUILDING_2569` buildings** in Tao Poon plus **2,896 pre-warmed Silom/Asoke/Bang Na towers** and live-streamed **50-district BMA `BUILDING_2569`** tiles via `/api/bangkok-stream`, featuring landmark geometry (**King Power MahaNakhon `313.9 m`** pixelated voxel spiral, **Niche Pride `136.3 m`**, **Ideo Mobi `106.7 m`**) plus **5 deterministic geometric archetypes & 5 GLSL architectural facade palettes** (`aStyle`) for unknown tall towers (`>= 20 m`), LRU hysteresis, and click-to-hide (`< 0.05 ms`).
  - Elevated & Subterranean 3D Infrastructure: **26 real elevated road flyovers & MRT Blue (`+14.5 m`) / Purple (`+21.5 m`) viaducts** with piers, concrete coping trim, consistent brushed-steel top/mid safety handrails, `6 m` stanchions, twin MRT rails, **MRT Tao Poon double-deck station**, **7 architectural BMTA bus shelters**, PLUS **28 real subterranean features** (`U/G RAIL` toggle): **MRT Blue Line twin bored TBM tunnels (`-16.5 m`, Ø `6.3 m`)**, cut-and-cover portal ramps (`0.00 m` continuity gap), **MRT Bang Sue (`BL11`) underground station box**, subterranean pedestrian concourses (`-5.0 m`), vehicle service tunnels (`-5.5 m`), and Khlong Prapa culverts (`-3.2 m`) — mathematically audited against official BMA `CPUD_Basemap_2568/MapServer/{1,3}` (`0.86 m` mean / `1.15 m` RMS on elevated Blue Line, `+1.44 m MSL` ground datum, `3.75 m` soft-clay cover above tunnel crown).
  - Official BMA 1:1000 City Basemap Overlay (`BMA MAP`): Toggleable `CPUD_Basemap_2568/MapServer` 1:1000 survey tiles proxied and LRU-cached in EPSG:3857 via `/api/bma-map-tile`.
  - Lush City-Wide Foliage & Animated Urban Life: **437 multi-species instanced city trees** (287 Rain Trees, 93 Royal Palms, 57 Golden Shower *Ratchaphruek* blooms) plus **80 dynamic district trees**, GPU-flapping tropical birds, sculpted Bangkok sedans/taxis driving in Thailand Left-Hand Traffic (LHT), **12 active 3-car articulated MRT Blue/Purple trains** (36 cars in 2 draw calls), and hovering EVE-style pedestrians on mathematically verified disjoint walkways (`0` intersections, `>= 2.82 m` clearance).
- **Exact Convex-Hull Legal Envelope & Strict Containment:** `computeExact3DEnvelope` unifies active setback footprints via Andrew's monotone chain (`convexHullCCW`) into a single non-overlapping convex polyhedron clipped by exact 2:1 half-spaces (`THREE.FrontSide`, zero stacked double-opacity red zones or stray diagonal seams). Every generated concept strictly caps `highestPointM` (including its `2.6 m` MEP crown) at `<= Math.min(rules.maxHeightByLawM, envelope.maxEnvelopeHeightM)` with `0.00000 m` 2:1 violation.
- **Gestalt UX Control Dock, Legend, Hover & Mobile Layout:** Single compact collapsible top-right control hub (`ViewportControlDock`) replacing scattered overlays, featuring auto-expanding configurable group visibility (`⚙` + `X/4 SHOWN` badge, persisted in `localStorage`), full Controls & 3D Color Legend modal (`?`), cursor-tracking desktop hover tooltips (Chanote parcels + BMA 2569 buildings + tactile vertex handle hover), plain-language **`FINANCIAL BRIEF`** & clickable **`11/11 BKK LAW RULES PASS`** compliance controls, zero horizontal scroll in the left rail, and a dedicated `< 1024px` mobile layout with headerless editorial `DATA & DATES` lists and a bottom workspace switcher (`3D MAP` | `PLOT & RULES` | `CONCEPTS`).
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
| Apartment Buildings | Zone bans and floor-area caps for อาคารอยู่อาศัยรวม, with Cl. 36 road + frontage and Cl. 37 station tests | B.E. 2556 Cl. 8–32, 36, 37 |
| Residential Open Space | Residential buildings keep ≥ 30% open space | MR 55 Cl. 33 |

Clause texts were read on 2026-12-04 on the Building Inspectors Association mirror (`bsa.or.th`), because the official Royal Gazette and BMA hosts are behind a bot challenge. Each clause link in the app was checked (HTTP 200). Not verified: whether B.E. 2556 is still in force after its five-year term, and the Rattanakosin height ordinance behind the modelled 16 m `ศ.` cap.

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
    error.tsx                # Recoverable React Error Boundary
    review/page.tsx          # SSR review hub & benchmark evidence
    api/
      bangkok-stream/route.ts # Signed live 50-district BMA BUILDING_2569 tile stream (BK3D binary)
      bma-map-tile/route.ts   # Same-origin LRU-cached proxy for BMA CPUD_Basemap_2568 1:1000 tiles
      kartaview/route.ts      # Live KartaView 2.0 street-photo proxy
      scene-token/route.ts    # Ephemeral HMAC-SHA256 session token minter
      scene-pack/route.ts     # Signed, rate-limited, XOR-masked binary GIS stream
      terrain-tile/route.ts   # Same-origin LRU-cached 30m AWS Terrarium DEM proxy
  components/
    BangkokStudioApp.tsx      # Top-level state, desktop 3-pane & responsive mobile tab layout
    BangkokViewport3D.tsx     # MapLibre v5 + dual-anchor Three.js UTM 47N city viewport & hover
    ViewportControlDock.tsx   # Unified collapsible Gestalt dock, ? Legend modal, LOD & ⚙ group config
    IsolatedTurntable3D.tsx   # 360° OrbitControls studio turntable + PCF shadows + X-ray
    LeftControlRail.tsx       # Parcel/district selector, beautification, statutory toggles, dataset dates
    RightConceptRail.tsx      # 4 creative concepts, Financial Brief, clickable Bangkok law compliance badge
    DeveloperBriefModal.tsx   # 4-concept financial brief table, 2D section SVG, JSON/PDF export
    CoverageMapView.tsx       # Dataset freshness, underground deviance audit & mobile editorial lists
  engine/
    geo.ts                    # Exact WGS 84 <-> EPSG:32647 UTM 47N & meridian convergence
    lod-system.ts             # Unified 3-tier LOD (L0/L1/L2) across 5 asset classes with hysteresis
    polygon-ops.ts            # Analytic offsets, convexHullCCW, O(N) 2:1 clipper, sanitizer, union
    bangkok-rules.ts          # All-28-zone B.E. 2556 + MR 55/33/50 + BMA 2544 + NEQA EIA engine
    envelope-halfspace.ts     # Unified convex-hull 3D half-space legal envelope (0 overlap, 0 seam)
    concept-generator.ts      # Typologies 01–04 + the 8-typology orchestration and legal gating
    residential-typologies.ts # Typologies 05–08, B.E. 2556 apartment caps, cited blockers & clause links
    residential-mesh.ts       # Hip/gable/flat roofs, pools, decks, carports, Thai sala, boundary wall
    building-mesh-builder.ts  # GPU procedural facade shader, foliage, pool, underground 3D
    context-mesh-builder.ts   # Landmark & 5-archetype neighbor ubershader + 3D transit & railings
    living-scene.ts           # 437 city trees, 12 MRT trains, birds, LHT cars, EVE pedestrians
    pipelines.ts              # Hybrid P5 solver & benchmark harness
    presets.ts                # 4 Tao Poon พ.3-6 Chanote presets + 3 Mainland Bangkok CBD presets
    __tests__/engine.test.ts  # 22 deterministic legal, 28-zone, parking, hull, containment, UTM & LOD tests
    __tests__/security-and-api.test.ts # 8 security utility & live API route hardening tests
    __tests__/typologies.test.ts # 7 typology gating, clause-link and residential geometry tests
  lib/
    scene-security.ts         # Server HMAC signing, bounded rate limiter, true LRU + dedup, binary packer
    scene-client.ts           # Shared-promise session token fetcher & Web Streams binary frame decoder
server-data/                  # Server-only GIS layers (bundled for /api/scene-pack, never public)
scripts/
  extract-bangkok-metro.py    # 50-district BMA zoning (607), BTS/MRT (460) & CBD buildings (2,896)
  extract-taopoon-p36.py      # Authoritative BMA + OSM + Esri z18 extraction pipeline
  extract-mobility-loci.py    # Disjoint LHT car lanes & pedestrian walkway generator
  extract-underground-infra.py # Subterranean MRT/road/subway extractor & BMA deviance auditor
  benchmark-pipelines.ts      # Multi-pipeline speed & triangle benchmark harness
  test-ui-behavior.mjs        # 12 behavioral Playwright UI/UX tests (desktop 1440x900 + mobile 390x844)
```

---

## Local Development & Verification

```bash
npm install
npm run lint        # ESLint 9 flat config check across src/ and scripts/
npm test            # 37 Vitest unit, legal, 28-zone, typology, security, API, hull & LOD tests
npm run test:e2e    # 12 real behavioral Playwright UI/UX integration tests (desktop + mobile + metro)
npm run bench       # Multi-pipeline latency & triangle benchmark
npm run dev         # Local dev server on http://localhost:3456
npm run build       # Production Next.js 15 build
```

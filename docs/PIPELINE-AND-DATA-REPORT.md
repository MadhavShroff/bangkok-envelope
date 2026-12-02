# Bangkok Zone พ.4 Feasibility Studio (v0.1) — Data Coverage & Multi-Pipeline Tradeoff Report

Date: 2026-12-03  
Target Zone: **Bangkok Zone `พ.4` (`พ.4-2` / `พ.4-3`, Rama 9 / Asok–Din Daeng / Phetchaburi)** — FAR 8:1 (max 9.6:1 with +20% Clause 57 bonus cap), OSR 4.0% (≥50% permeable soil).

---

## 1. Authoritative Bangkok Data Availability & Coverage Audit

We tested every major Thai government, open-map, 3D-city, and street-level endpoint live on 2026-12-03.

| Data Category | Best Verified Live Source | Authority & Freshness | Coverage in Bangkok | Access / License | Key Limitation |
|---|---|---|---|---|---|
| **Official Enacted Zoning** | BMA CPUD ArcGIS 11.5 (`GI_Platform/กฎหมายผังเมือง/MapServer/1`) | BMA Binding Law (**B.E. 2556 / 2013**, still active Dec 2026) | **100%** (607 polygons + 147 building-control ordinances) | Public REST GeoJSON, no auth | Native EPSG:32647; pass `outSR=4326` |
| **Draft 4th Revision Zoning** | BMA CPUD ArcGIS 11.5 (`Hosted/4__แผนผัง.../FeatureServer/11`) | BMA Draft (**90-day review closed 9 Nov 2026**; ~5,000 petitions; target late 2027) | **100%** (4,671 polygons, edited 2026-07-27) | Public REST GeoJSON, no auth | Not yet legally enacted — comparison overlay only |
| **3D Building Footprints & Heights** | BMA CPUD `HID/BUILDING_2569/FeatureServer/0` (2.56M bldgs) + OSM/Overture `2026-11-18.0` | BMA 2026 survey (`BL_HEIGHT` measured to cm) | **98.8%–99.5%** real heights in `พ.4`/`พ.5` (vs **3.4%–39.3%** in OSM; **0%** ML heights in Overture BKK) | Public REST GeoJSON, no auth | Google Photorealistic 3D Tiles do not cover Thailand |
| **Legal Road ROW Widths** | BMA CPUD `ROAD/ROAD_BMA/FeatureServer/{0,1,2}` | BMA Public Works & District Offices | **95%** arterials (`ROAD_WIDTH>0`), **68%** district sois (7,760 roads total vs 0–2.7% in OSM) | Public REST GeoJSON, no auth | Minor private alleys fall back to geometric width / class default |
| **Cadastral Plot Layouts** | DOL `LandsMaps` (~34M plots) + BMA `BMA_PARCEL_01` | DOL is sole legal title authority (Chanote / Nor Sor 3 Gor) | **Partial public:** `BMA_PARCEL_01` exposes 589,245 plots in **North Bangkok only** (`13.735°N–13.955°N`); **CBD absent** | DOL blocked/WAF outside Thailand, PDPA restricts bulk download | Requires DOL license for bulk CBD parcels; v0.1 enables drawing/editing any polygon directly |
| **Street-Level Imagery** | **KartaView API 2.0** (`api.kartaview.org/2.0/photo/`) | Grab / GrabMaps contributors | **100+ photos/bbox** (plane + 360° `SPHERE`) through **Oct 2026** across all tested districts | Public zero-auth JSON + CDN JPEG, **CC BY-SA 4.0** | Use `imageProcUrl`/`imageLthUrl` (legacy `openstreetcam.org` fails TLS); Google SV ToS 3.2.3 bans 3D/ML |

### Five-District Empirical Coverage Matrix (500 m Radius)

| District | Official 2556 Zone | BMA 2569 Heights | OSM Heights | OSM `building:part` | Arterial Lanes (OSM) | KartaView Street | Selection Verdict |
|---|---|---:|---:|---:|---:|---|---|
| **Rama 9 / Asok–Din Daeng** | **`พ.4-2` / `พ.4-3`** | **98.8%** | 29.5% | 12 | **96.2%** | 100+ (Oct 2026) | **SELECTED (Active v0.1 Site)** |
| Phaya Thai / Ratchathewi | `พ.4-2` | **99.5%** | 25.2% | 4 | 13.6% | 100+ (Oct 2026) | Strongest BMA heights; weaker OSM lanes |
| Asok / Phrom Phong | `พ.5-3` / `พ.5-4` | 98.9% | **39.3%** | 9 | 95.6% | 100+ (Oct 2026) | Highest OSM heights; zone is `พ.5` CBD |
| Silom / Sathorn | `พ.5-6` / `พ.5-7` | 98.5% | 28.9% | **299** (314 m) | 82.1% | 100+ (Oct 2026) | Richest OSM skyline; zone is `พ.5` CBD |
| Thonglor / Ekkamai | `ย.9` / `ย.10` | 98.0% | **3.4%** | 0 | 39.1% | 100+ (Oct 2026) | Worst OSM coverage; avoids OSM-only bias |

---

## 2. Plot-to-3D Pipeline Benchmark & Tradeoff Study

We implemented and benchmarked **five distinct plot-to-3D pipelines** across **six test geometries** (Concave L-Corner 34.5 m, 8 m Inner Soi Trapezoid, 6-Vertex Transit Superblock 30 m, 6 m Compact Lot, Concave U-Courtyard 14 m, and 14-Vertex Irregular Organic Concave 12 m) along three axes: **Speed (browser latency & WebGL draw calls)**, **Accuracy (exact polygon/2:1 volume & 0.00% floor area drift)**, and **Quality (architectural fidelity)**.

### Measured Benchmark Table (Node v22.23.2 / `npm run bench`)

| Pipeline Architecture | Avg p50 (ms) | Worst p95 (ms) | Avg Tris | WebGL Draws | Exact 2:1 Slope | Architectural Quality & Tradeoff |
|---|---:|---:|---:|---:|:---:|---|
| **P1 · Pure 2D Clipper2 Stepped Slicer** | **0.78 ms** | **6.71 ms** | 677 | 4 | NO (stepped) | Fastest envelope approximation, but renders jagged 3 m stair-steps instead of a clean 63.43° sky-exposure bevel. |
| **P2 · 3D Half-Space Clipper (Raw Earcut Prisms)** | 3.32 ms | 21.56 ms | 63 | 2 | **YES** | Exact smooth 3D bevel, but raw earcut triangles create 44% more prism faces and internal seam overhead before merging. |
| **P3 · `three-bvh-csg` 3D Boolean CSG** | 4.84 ms | 11.30 ms | 44 | 2 | **YES** | True 3D CSG subtraction works for single envelope solid, but struggles with multi-floor architectural cuts, GC spikes, and coplanar edge artifacts on complex concave unions. |
| **P4 · MapLibre Native GPU `fill-extrusion`** | 7.78 ms | 28.56 ms | 344 | 2 | NO | Zero Three.js code, but cannot draw inclined 2:1 planes, concrete slab reveals, recessed glazing, mullions, or rooftops — flat colored boxes only. |
| **P5 · Hybrid Full (Merged Half-Space + Memoized Clipper2 + Instanced Three.js — All 3 Concepts)** | 7.82 ms | 33.53 ms | 9,903 | **10.3** | **YES** | Complete 3D legal cage + **all 3 responsive concepts** + slabs, glazing, podium, green terraces, rooftop core, and hundreds of instanced vertical fins in ~10 draw calls. |
| **P5-Drag · Live Vertex Drag Mode (Active Concept + Instanced Three.js)** | **5.52 ms** | 36.42 ms | 9,903 | **10.3** | **YES** | Defers the 2 inactive concepts to `pointerup` so live vertex reshaping runs at ~5.5 ms avg p50 with 0.00% floor area drift. |

### Performance Optimization Iteration (Before vs After on P5)

| Optimization Round | Avg p50 (Full 3 Concepts + Mesh) | Worst p95 (14-Vertex Concave) | Envelope Triangles (6 Plots) | Key Engineering Changes |
|---|---:|---:|---:|---|
| **Baseline P5 (Round 0)** | 15.55 ms | 65.43 ms | 380 | 14-step bisection area shrink, per-edge `Clipper.InflatePaths`, 2-pass parking loop, repeated `earcut` per floor, unmerged earcut prisms. |
| **Optimized P5 (Round 3)** | **7.82 ms** (**2.0x faster**) | **29.17–33.53 ms** (**2.0–2.2x faster**) | **264 (-30.5%)** | Perimeter-guided Secant solver (3–6 steps, strict `<= target` invariant), batched same-setback edge groups, Hertel-Mehlhorn convex merging, `WeakMap` `earcut` cache across identical floors, single-pass analytical parking sizing, `InstancedMesh` facade fins (~10 draw calls). |
| **P5-Drag Mode (Active Concept)** | **5.52 ms** (**2.8x faster**) | — | **264** | Computes only active concept during live `pointermove`, updating inactive 2 concepts on `pointerup`. |

### Local GB10 Generative 3D Audit Verdict
We audited Sparky (`NVIDIA GB10`, 121 GiB unified RAM, 96% live GPU load across 15 GATE jobs, zero cached 3D/diffusion weights, `aarch64`/`sm_121` build constraints) and rejected local neural 3D mesh generators (Hunyuan3D 2.0/2.5, TRELLIS, TripoSG, SPAR3D) for the live loop because they fail all three core axes: **15 s–10+ min latency** vs **5.5 ms**, **non-metric triangle soup** that violates exact plot outlines and floor-area sums, and **Sparky tunnel dependency** instead of a standalone public browser app. If photorealistic presentation renders are added in v1.0, they belong strictly as an optional on-demand 2D ControlNet pass over the live parametric depth buffer.

---

## 3. Ten Bangkok Legal Edge Cases Implemented in v0.1

1. **B.E. 2556 Still Enacted (Dec 2026):** 4th Revision draft closed petitions 9 Nov 2026 and is overlay-only.
2. **Indoor Parking Counts Toward FAR:** Podium/basement parking consumes FAR GFA (only Clause 54 public Park-and-Ride within 500 m of mass transit is exempt).
3. **OSR Crossover + 50% Permeable Soil:** In `พ.4` (FAR 8:1, OSR 4%), full base FAR forces `32%` plot open space (and `38.4%` at +20% bonus FAR 9.6:1), with `>=50%` permeable landscaped soil.
4. **MR 50 Cl. 4 6 m Underground Setback:** High-rise/extra-large buildings (`>=23 m` or `>=10,000 m²`) enforce 6 m perimeter setbacks both above and below ground.
5. **BMA 2544 Cl. 83/84 60 m² Condo Parking Cliff:** Units `<60 m²` use `1/120 m²` GFA; crossing `>=60 m²` jumps to `1 stall/unit`, directly cutting sellable FAR.
6. **MR 33 Cl. 2 Continuous Road & 12 m Frontage Cliff:** `<10 m` road or `<12 m` frontage hard-caps height at `<23.0 m` and GFA at `<10,000 m²`; `>30,000 m²` requires `>=18 m` road.
7. **MR 55 Cl. 44 & 46 2:1 Sky-Exposure Plane:** Measured perpendicular to the **opposite** edge of the public road (using the wider road on corner lots).
8. **Two Distinct Height Definitions:** `23.0 m` MR 33 high-rise trigger measures to the **roof deck slab**, while the 2:1 sky-exposure plane measures to the **highest building point** (including crown/MEP overrun).
9. **Mixed-Use Residential Contagion:** Any residential component shifts BMA Cl. 52 open space minimum from 10% to 30% of plot area.
10. **Low-Rise NEQA EIA Trigger:** Condos and hotels trigger EIA at `>=80 units/rooms` OR `>=4,000 m²` even below 23 m — driving Concept 03's `Sub-23m / Zero-EIA` responsive breakpoint.

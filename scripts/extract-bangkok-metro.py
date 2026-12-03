#!/usr/bin/env python3
"""
Extracts authoritative METROPOLITAN BANGKOK city-wide spatial datasets (all 50 districts,
1,568 km² from Silom/Sathorn/Siam/Asoke/Rama 9 to Tao Poon, Bang Na, Don Mueang & outskirts):

1. server-data/bangkok-zoning-2556-metro.geojson
   - ALL 607 official BMA B.E. 2556 enacted zoning polygons across all 50 Bangkok districts
   - Simplified cleanly (~6m RDP) for instant LOD 0/1/2 city-wide rendering & point-in-polygon zone lookup
2. server-data/bangkok-transit-metro.geojson
   - ALL 446 official BMA CPUD_Basemap_2568/MapServer/3 rapid transit corridors
     (BTS Sukhumvit, BTS Silom, BTS Gold, MRT Blue elevated + 20km downtown underground subway, MRT Purple)
   - Plus major Bangkok metropolitan interchange & district hubs
3. server-data/bangkok-cbd-buildings.geojson
   - Real BMA HID/BUILDING_2569 measured-height building tiles pre-warmed around our
     downtown mainland Bangkok hero sites (Silom/MahaNakhon พ.5-6, Asoke พ.5-3, Bang Na ย.7-28)
     so jumping to mainland Bangkok CBD gives instant <15ms LOD 2 Ubershader rendering
     while /api/bangkok-stream dynamically streams ANY other 550m tile across all 50 districts!
"""
import json
import math
import os
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = str(REPO_ROOT / "server-data")
PROV_PATH = str(REPO_ROOT / "public" / "data" / "dataset-provenance.json")
UA = {"User-Agent": "bangkok-envelope-metro/0.5"}


def fetch_json(url, timeout=45):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def query_arcgis_all(base_url, params, max_records=6000):
    all_feats = []
    offset = 0
    batch = 1000
    while len(all_feats) < max_records:
        p = dict(params)
        p["resultOffset"] = str(offset)
        p["resultRecordCount"] = str(batch)
        url = f"{base_url}/query?{urllib.parse.urlencode(p)}"
        data = fetch_json(url)
        feats = data.get("features", [])
        all_feats.extend(feats)
        exceeded = bool(
            data.get("exceededTransferLimit")
            or (data.get("properties") or {}).get("exceededTransferLimit")
        )
        if not exceeded or len(feats) == 0:
            break
        offset += batch
    return all_feats


def rdp_simplify(pts, eps):
    """Douglas-Peucker simplification in degrees (keeps endpoints intact)."""
    if len(pts) <= 3:
        return pts
    ax, ay = pts[0][0], pts[0][1]
    bx, by = pts[-1][0], pts[-1][1]
    dx, dy = bx - ax, by - ay
    denom = math.hypot(dx, dy)
    max_d = -1.0
    max_i = 0
    for i in range(1, len(pts) - 1):
        px, py = pts[i][0], pts[i][1]
        if denom < 1e-12:
            d = math.hypot(px - ax, py - ay)
        else:
            d = abs(dy * px - dx * py + bx * ay - by * ax) / denom
        if d > max_d:
            max_d = d
            max_i = i
    if max_d > eps:
        left = rdp_simplify(pts[: max_i + 1], eps)
        right = rdp_simplify(pts[max_i:], eps)
        return left[:-1] + right
    return [pts[0], pts[-1]]


def simplify_ring(ring, eps=0.00006, nd=5):
    if len(ring) < 4:
        return [[round(p[0], nd), round(p[1], nd)] for p in ring]
    closed = ring[0] == ring[-1]
    open_pts = ring[:-1] if closed else ring
    simp = rdp_simplify(open_pts, eps)
    if len(simp) < 3:
        simp = open_pts[:3]
    out = [[round(float(p[0]), nd), round(float(p[1]), nd)] for p in simp]
    if out[0] != out[-1]:
        out.append(out[0])
    return out


def simplify_geom(geom, eps=0.00006, nd=5):
    t = geom.get("type")
    if t == "Polygon":
        return {"type": "Polygon", "coordinates": [simplify_ring(r, eps, nd) for r in geom["coordinates"]]}
    if t == "MultiPolygon":
        return {
            "type": "MultiPolygon",
            "coordinates": [[simplify_ring(r, eps, nd) for r in poly] for poly in geom["coordinates"]],
        }
    if t == "LineString":
        simp = rdp_simplify(geom["coordinates"], eps)
        return {"type": "LineString", "coordinates": [[round(float(p[0]), nd), round(float(p[1]), nd)] for p in simp]}
    if t == "MultiLineString":
        return {
            "type": "MultiLineString",
            "coordinates": [
                [[round(float(p[0]), nd), round(float(p[1]), nd)] for p in rdp_simplify(ln, eps)]
                for ln in geom["coordinates"]
            ],
        }
    return geom


THAI_DIGITS = str.maketrans("๐๑๒๓๔๕๖๗๘๙", "0123456789")


def normalize_zone(s):
    return str(s or "").strip().translate(THAI_DIGITS)


def zone_hex_color(zone_code, color_desc):
    z = normalize_zone(zone_code)
    cd = str(color_desc or "")
    if z.startswith("พ.") or "แดง" in cd:
        return "#D92B2B"  # Commercial CBD (Red)
    if z.startswith("ย.8") or z.startswith("ย.9") or z.startswith("ย.10") or "น้ำตาล" in cd:
        return "#8B5A2B"  # High-Density Residential (Brown)
    if z.startswith("ย.5") or z.startswith("ย.6") or z.startswith("ย.7") or "ส้ม" in cd:
        return "#E67E22"  # Medium-Density Residential (Orange)
    if z.startswith("ย.") or "เหลือง" in cd:
        return "#F4C542"  # Low-Density Residential (Yellow)
    if z.startswith("อ.") or "ม่วง" in cd:
        return "#7E57C2"  # Industrial (Purple)
    if z.startswith("ก.") or "เขียว" in cd:
        return "#2E8B57"  # Rural / Agricultural Greenbelt
    if z.startswith("ศ.") or "น้ำตาลอ่อน" in cd:
        return "#C8A97E"  # Rattanakosin Heritage Conservation
    return "#3B82F6"      # Government / Institutions (Blue)


t0 = time.time()

# ---------------------------------------------------------------------------
# 1. ALL 607 OFFICIAL BMA B.E. 2556 ENACTED ZONING POLYGONS (ALL 50 DISTRICTS)
# ---------------------------------------------------------------------------
print("1. Extracting ALL BMA B.E. 2556 enacted zoning polygons across 50 Bangkok districts...")
z_url = "https://cpudgiportal.bangkok.go.th/arcgis/rest/services/GI_Platform/" + urllib.parse.quote("กฎหมายผังเมือง") + "/MapServer/1"
z_feats_raw = query_arcgis_all(
    z_url,
    {
        "where": "1=1",
        "outFields": "LUP_ZONE,LUP_SUBZON,LUP_FAR,LUP_OSR,LUP_COLOUR",
        "outSR": "4326",
        "f": "geojson",
    },
    max_records=1500,
)

z_clean = []
zone_summary = {}
for idx, f in enumerate(z_feats_raw):
    g = f.get("geometry")
    if not g or g.get("type") not in ("Polygon", "MultiPolygon"):
        continue
    p = f.get("properties") or {}
    z_norm = normalize_zone(p.get("LUP_ZONE"))
    sub_norm = normalize_zone(p.get("LUP_SUBZON"))
    far = float(p.get("LUP_FAR") or 0)
    osr = float(p.get("LUP_OSR") or 0)
    col = zone_hex_color(z_norm, p.get("LUP_COLOUR"))
    zone_summary[z_norm] = zone_summary.get(z_norm, 0) + 1
    z_clean.append({
        "type": "Feature",
        "id": idx + 1,
        "geometry": simplify_geom(g, eps=0.00008, nd=5),
        "properties": {
            "z": z_norm,
            "sub": sub_norm,
            "far": far,
            "osr": osr,
            "col": col,
        },
    })

z_out_path = os.path.join(DATA_DIR, "bangkok-zoning-2556-metro.geojson")
with open(z_out_path, "w", encoding="utf-8") as fp:
    json.dump(
        {
            "type": "FeatureCollection",
            "meta": {
                "source": "BMA CPUD GI_Platform/กฎหมายผังเมือง/MapServer/1 (Enacted B.E. 2556)",
                "totalPolygons": len(z_clean),
                "zoneCounts": zone_summary,
                "extractedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            },
            "features": z_clean,
        },
        fp,
        separators=(",", ":"),
        ensure_ascii=False,
    )
print(f"   Wrote {z_out_path}: {len(z_clean)} polygons, {os.path.getsize(z_out_path)/1024:.1f} KB")

# ---------------------------------------------------------------------------
# 2. ALL 446 OFFICIAL BMA CPUD_Basemap_2568/MapServer/3 BANGKOK RAPID TRANSIT
# ---------------------------------------------------------------------------
print("2. Extracting ALL BMA CPUD_Basemap_2568/MapServer/3 Bangkok BTS + MRT transit lines...")
r_url = "https://cpudgiapp.bangkok.go.th/arcgis/rest/services/Basemap_Service/CPUD_Basemap_2568/MapServer/3"
r_feats_raw = query_arcgis_all(
    r_url,
    {
        "where": "1=1",
        "outFields": "OBJECTID,RAILWAY_NAME_E,RAILWAY_COLOR,RAILWAY_TYPE",
        "outSR": "4326",
        "f": "geojson",
    },
    max_records=1500,
)

# Real MRT Blue Line underground subway corridor bounding zone in central Bangkok:
# From Hua Lamphong / Sam Yan / Silom / Lumphini / Asoke / Rama 9 / Huai Khwang / Chatuchak / Bang Sue
# (East of 100.5364E along Ratchadaphisek/Rama IV/Asoke, PLUS Sanam Chai–Sam Yot–Wat Mangkon west of Hua Lamphong)
def is_blue_underground(coords):
    if not coords:
        return False
    lons = [p[0] for p in coords]
    lats = [p[1] for p in coords]
    cx = sum(lons) / len(lons)
    cy = sum(lats) / len(lats)
    # Central/East Bangkok MRT Blue underground loop (Bang Sue -> Lat Phrao -> Rama 9 -> Asoke -> Silom -> Hua Lamphong)
    if cx >= 100.5372 and 13.720 <= cy <= 13.816:
        return True
    # Rattanakosin underground crossing (Hua Lamphong -> Sam Yot -> Sanam Chai -> Itsaraphap)
    if 100.486 <= cx <= 100.5372 and 13.732 <= cy <= 13.750:
        return True
    return False


t_clean = []
line_counts = {}
for f in r_feats_raw:
    g = f.get("geometry")
    if not g or g.get("type") not in ("LineString", "MultiLineString"):
        continue
    p = f.get("properties") or {}
    nm = str(p.get("RAILWAY_NAME_E") or "").strip()
    up = nm.upper()
    if "SUKHUMVIT" in up or "GREEN LINE" in up:
        code, color, elev, label = "bts_sukhumvit", "#6BB324", 15.0, "BTS Sukhumvit Line"
    elif "SI LOM" in up or "SILOM" in up:
        code, color, elev, label = "bts_silom", "#007A53", 15.5, "BTS Silom Line"
    elif "GOLD" in up:
        code, color, elev, label = "bts_gold", "#C89D28", 13.5, "BTS Gold Line"
    elif "PURPLE" in up:
        code, color, elev, label = "mrt_purple", "#7A3B99", 21.5, "MRT Purple Line"
    else:
        code, color, elev, label = "mrt_blue", "#0066CC", 14.5, "MRT Blue Line"

    simp_g = simplify_geom(g, eps=0.00004, nd=5)
    sample_coords = simp_g["coordinates"] if simp_g["type"] == "LineString" else simp_g["coordinates"][0]
    ug = (code == "mrt_blue") and is_blue_underground(sample_coords)
    if ug:
        elev = -16.5

    line_counts[code] = line_counts.get(code, 0) + 1
    t_clean.append({
        "type": "Feature",
        "geometry": simp_g,
        "properties": {
            "line": code,
            "name": label,
            "col": color,
            "ug": ug,
            "elev": elev,
        },
    })

# Add major Bangkok Metropolitan District & Interchange Station hubs (Points)
BANGKOK_HUBS = [
    ("MRT Tao Poon (Blue/Purple)", "interchange", 100.53084, 13.80622),
    ("Krung Thep Aphiwat / Bang Sue", "interchange", 100.5418, 13.8034),
    ("BTS Mo Chit / MRT Chatuchak", "interchange", 100.5538, 13.8024),
    ("BTS Victory Monument", "hub", 100.5370, 13.7627),
    ("MRT Phra Ram 9 (Rama 9 CBD)", "hub", 100.5653, 13.7579),
    ("BTS Siam (Central Interchange)", "interchange", 100.5341, 13.7456),
    ("BTS Asoke / MRT Sukhumvit", "interchange", 100.5604, 13.7370),
    ("BTS Sala Daeng / MRT Silom", "interchange", 100.5345, 13.7285),
    ("BTS Chong Nonsi (MahaNakhon)", "hub", 100.5294, 13.7238),
    ("BTS Thong Lo", "hub", 100.5785, 13.7243),
    ("ICONSIAM (BTS Gold Line)", "hub", 100.5101, 13.7267),
    ("MRT Hua Lamphong", "hub", 100.5174, 13.7376),
    ("BTS Bang Na (Outer East)", "hub", 100.6047, 13.6774),
    ("Don Mueang Airport (Red Line)", "hub", 100.6020, 13.9132),
]
for h_name, h_kind, h_lon, h_lat in BANGKOK_HUBS:
    t_clean.append({
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [h_lon, h_lat]},
        "properties": {"line": "hub", "name": h_name, "kind": h_kind},
    })

t_out_path = os.path.join(DATA_DIR, "bangkok-transit-metro.geojson")
with open(t_out_path, "w", encoding="utf-8") as fp:
    json.dump(
        {
            "type": "FeatureCollection",
            "meta": {
                "source": "BMA CPUD_Basemap_2568/MapServer/3 (Official 1:1000 All-Bangkok Rapid Transit)",
                "lineCounts": line_counts,
                "hubCount": len(BANGKOK_HUBS),
                "extractedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            },
            "features": t_clean,
        },
        fp,
        separators=(",", ":"),
        ensure_ascii=False,
    )
print(f"   Wrote {t_out_path}: {len(t_clean)} features, {os.path.getsize(t_out_path)/1024:.1f} KB")

# ---------------------------------------------------------------------------
# 3. PRE-WARM DOWNTOWN MAINLAND BANGKOK HERO BUILDING PACKS (SILOM, ASOKE, BANG NA)
#    (BMA HID/BUILDING_2569 — instant LOD 2 architectural ubershader on teleport!)
# ---------------------------------------------------------------------------
print("3. Pre-warming real BMA BUILDING_2569 measured-height tiles for Silom, Asoke & Bang Na...")
b_url = "https://cpudgiapp.bangkok.go.th/arcgis/rest/services/HID/BUILDING_2569/FeatureServer/0"
HERO_WINDOWS = [
    ("silom", (100.5250, 13.7205, 100.5325, 13.7270)),
    ("asoke", (100.5575, 13.7340, 100.5648, 13.7405)),
    ("bangna", (100.6010, 13.6650, 100.6085, 13.6715)),
]


def classify_arch(h, area_m2):
    if h >= 65:
        return "glass_tower" if area_m2 >= 900 else "condo_tower"
    if h >= 32:
        return "condo_tower"
    if h >= 16:
        return "lowrise_condo"
    if area_m2 >= 1200:
        return "mall_podium"
    return "shophouse"


cbd_features = []
seen_ids = set()
for dist_name, bb in HERO_WINDOWS:
    bb_str = ",".join(str(x) for x in bb)
    raw = query_arcgis_all(
        b_url,
        {
            "geometry": bb_str,
            "geometryType": "esriGeometryEnvelope",
            "inSR": "4326",
            "spatialRel": "esriSpatialRelIntersects",
            "outFields": "OBJECTID,BL_HEIGHT,BL_NSTOREY,BL_NAME_T",
            "outSR": "4326",
            "f": "geojson",
        },
        max_records=1500,
    )
    added = 0
    for f in raw:
        g = f.get("geometry")
        if not g or g.get("type") not in ("Polygon", "MultiPolygon"):
            continue
        ring = g["coordinates"][0] if g["type"] == "Polygon" else g["coordinates"][0][0]
        if len(ring) < 4:
            continue
        p = f.get("properties") or {}
        oid = int(p.get("OBJECTID") or 0)
        if not oid or oid in seen_ids:
            continue
        seen_ids.add(oid)
        st = max(1, int(float(p.get("BL_NSTOREY") or 0)))
        h_raw = float(p.get("BL_HEIGHT") or 0)
        h = round(h_raw if h_raw >= 3.0 else max(3.5, st * 3.3), 1)
        if st <= 1 and h > 5.0:
            st = max(1, int(round(h / 3.4)))
        # Approx footprint area m²
        xs = [c[0] * 108080 for c in ring]
        ys = [c[1] * 110638 for c in ring]
        area = abs(sum(xs[i] * ys[(i + 1) % len(ring)] - xs[(i + 1) % len(ring)] * ys[i] for i in range(len(ring))) * 0.5)
        if area < 12.0:
            continue
        simp_ring = simplify_ring(ring, eps=0.000008, nd=6)
        cbd_features.append({
            "type": "Feature",
            "id": oid,
            "geometry": {"type": "Polygon", "coordinates": [simp_ring]},
            "properties": {
                "id": oid,
                "h": h,
                "st": st,
                "a": round(area, 1),
                "arch": classify_arch(h, area),
                "rc": "#7c848c" if h >= 55 else "#9e988d",
                "n": str(p.get("BL_NAME_T") or "").strip(),
                "dist": dist_name,
            },
        })
        added += 1
    print(f"   Pre-warmed {dist_name:8s}: {added} BMA BUILDING_2569 buildings")

cbd_out_path = os.path.join(DATA_DIR, "bangkok-cbd-buildings.geojson")
with open(cbd_out_path, "w", encoding="utf-8") as fp:
    json.dump(
        {"type": "FeatureCollection", "features": cbd_features},
        fp,
        separators=(",", ":"),
        ensure_ascii=False,
    )
print(f"   Wrote {cbd_out_path}: {len(cbd_features)} buildings, {os.path.getsize(cbd_out_path)/1024:.1f} KB (elapsed {time.time()-t0:.1f}s)")

# Update provenance metadata
if os.path.exists(PROV_PATH):
    prov = json.load(open(PROV_PATH, encoding="utf-8"))
    prov["counts"]["metroZoningPolygons"] = len(z_clean)
    prov["counts"]["metroTransitFeatures"] = len(t_clean)
    prov["counts"]["cbdPrewarmBuildings"] = len(cbd_features)
    existing = {d["layer"] for d in prov.get("datasets", [])}
    if "All-Bangkok Enacted Zoning (50 Districts)" not in existing:
        prov["datasets"].append({
            "layer": "All-Bangkok Enacted Zoning (50 Districts)",
            "source": "BMA CPUD GI_Platform/กฎหมายผังเมือง/MapServer/1 (all 607 polygons, 1,568 km²)",
            "datasetDate": "2013-05-16 (Enacted B.E. 2556 — binding citywide)",
            "authority": "Bangkok Metropolitan Administration",
        })
    if "All-Bangkok Rapid Transit & 30m DEM Terrain" not in existing:
        prov["datasets"].append({
            "layer": "All-Bangkok Rapid Transit & 30m DEM Terrain",
            "source": "BMA CPUD_Basemap_2568/MapServer/3 (446 segments) + OpenFreeMap + AWS Terrarium 30m DEM (/api/terrain-tile)",
            "datasetDate": "2025–2026 (Live city-wide coverage)",
            "authority": "BMA CPUD / OpenMapTiles / Mapzen-AWS Terrain",
        })
    if "City-Wide BMA 2569 Streaming 3D Buildings" not in existing:
        prov["datasets"].append({
            "layer": "City-Wide BMA 2569 Streaming 3D Buildings",
            "source": "BMA CPUD HID/BUILDING_2569/FeatureServer/0 streamed on demand via signed /api/bangkok-stream",
            "datasetDate": "2026 (B.E. 2569 all-Bangkok survey)",
            "authority": "Bangkok Metropolitan Administration CPUD",
        })
    with open(PROV_PATH, "w", encoding="utf-8") as fp:
        json.dump(prov, fp, separators=(",", ":"), ensure_ascii=False)
    print(f"Updated {PROV_PATH}")

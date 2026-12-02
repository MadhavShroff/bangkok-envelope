"use client";

import React, { useEffect, useRef, useState } from "react";
import maplibregl, {
  CustomLayerInterface,
  Map as MapLibreMap,
  Marker,
} from "maplibre-gl";
import * as THREE from "three";
import type {
  ConceptDesign,
  FeasibilityResult,
  LngLat,
  PlotInput,
} from "@/engine/types";
import { buildConceptThreeGroup } from "@/engine/building-mesh-builder";
import { pointInPolygon } from "@/engine/geo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Box,
  Compass,
  Eye,
  Layers,
  Map as MapIcon,
  Pencil,
  RotateCcw,
  Scissors,
  X,
} from "lucide-react";

interface BmaRoadFeature {
  properties: {
    name: string;
    effective_width: number;
    width_source?: string;
  };
  geometry: {
    type: string;
    coordinates: number[][] | number[][][];
  };
}

interface BangkokViewport3DProps {
  plot: PlotInput;
  result: FeasibilityResult;
  activeConcept: ConceptDesign;
  activeConceptIndex: number;
  isDrawing: boolean;
  onToggleDrawing: (drawing: boolean) => void;
  onUpdatePolygon: (
    newRing: LngLat[],
    opts?: {
      isDragging?: boolean;
      autoSnapRoad?: { edgeIndex: number; roadWidthM: number; roadName: string };
      transitDistanceM?: number;
    }
  ) => void;
  onStatsUpdate?: (stats: { drawCalls: number; triangles: number; fps: number }) => void;
}

const OPENFREEMAP_POSITRON = "https://tiles.openfreemap.org/styles/positron";

const MRT_STATIONS: Array<{ name: string; lng: number; lat: number }> = [
  { name: "MRT Phra Ram 9", lng: 100.56534, lat: 13.75765 },
  { name: "MRT Phetchaburi", lng: 100.56372, lat: 13.74845 },
  { name: "ARL Makkasan", lng: 100.56125, lat: 13.75102 },
];

function computeNearestTransitM(ring: LngLat[]): number {
  let cLng = 0,
    cLat = 0;
  for (const [x, y] of ring) {
    cLng += x;
    cLat += y;
  }
  cLng /= Math.max(1, ring.length);
  cLat /= Math.max(1, ring.length);
  let best = Infinity;
  for (const st of MRT_STATIONS) {
    const dx = (st.lng - cLng) * 111320 * Math.cos((cLat * Math.PI) / 180);
    const dy = (st.lat - cLat) * 110540;
    const d = Math.hypot(dx, dy);
    if (d < best) best = d;
  }
  return Math.round(best);
}

function snapBestRoadEdge(
  ring: LngLat[],
  roads: BmaRoadFeature[]
): { edgeIndex: number; roadWidthM: number; roadName: string } {
  if (roads.length === 0 || ring.length < 3) {
    return { edgeIndex: 0, roadWidthM: 12, roadName: "Local Bangkok Road" };
  }
  let bestDist = Infinity;
  let bestEdge = 0;
  let bestRoad = roads[0];

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const midLng = (a[0] + b[0]) * 0.5;
    const midLat = (a[1] + b[1]) * 0.5;

    for (const r of roads) {
      const lines: number[][][] =
        r.geometry.type === "MultiLineString"
          ? (r.geometry.coordinates as number[][][])
          : [r.geometry.coordinates as number[][]];
      for (const line of lines) {
        for (let k = 0; k < line.length; k += Math.max(1, Math.floor(line.length / 20))) {
          const pt = line[k];
          const d = Math.hypot((pt[0] - midLng) * 108000, (pt[1] - midLat) * 111000);
          if (d < bestDist) {
            bestDist = d;
            bestEdge = i;
            bestRoad = r;
          }
        }
      }
    }
  }

  const rawW = bestRoad.properties.effective_width || 12;
  const clampedW = Math.min(40, Math.max(4, rawW));
  return {
    edgeIndex: bestEdge,
    roadWidthM: Number(clampedW.toFixed(1)),
    roadName: bestRoad.properties.name || "BMA Public Road",
  };
}

export function BangkokViewport3D({
  plot,
  result,
  activeConcept,
  activeConceptIndex,
  isDrawing,
  onToggleDrawing,
  onUpdatePolygon,
  onStatsUpdate,
}: BangkokViewport3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const threeStateRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.Camera;
    renderer: THREE.WebGLRenderer | null;
    rootGroup: THREE.Group;
    disposeCurrent: (() => void) | null;
    originLngLat: LngLat;
  }>({
    scene: new THREE.Scene(),
    camera: new THREE.Camera(),
    renderer: null,
    rootGroup: new THREE.Group(),
    disposeCurrent: null,
    originLngLat: result.originLngLat,
  });

  const markersRef = useRef<Marker[]>([]);
  const bmaRoadsRef = useRef<BmaRoadFeature[]>([]);
  const bmaBuildingsRawRef = useRef<GeoJSON.FeatureCollection | null>(null);
  const drawPtsRef = useRef<LngLat[]>([]);
  const isDrawingRef = useRef<boolean>(isDrawing);
  const plotRef = useRef<PlotInput>(plot);
  const onUpdatePolygonRef = useRef(onUpdatePolygon);

  isDrawingRef.current = isDrawing;
  plotRef.current = plot;
  onUpdatePolygonRef.current = onUpdatePolygon;

  const [showEnvelope, setShowEnvelope] = useState(true);
  const [showSkyPlane, setShowSkyPlane] = useState(true);
  const [showBuilding, setShowBuilding] = useState(true);
  const [showHandles, setShowHandles] = useState(true);
  const [showDraft4, setShowDraft4] = useState(false);
  const [showSatellite, setShowSatellite] = useState(false);
  const [isTopDown, setIsTopDown] = useState(false);
  const [drawCount, setDrawCount] = useState(0);
  const [renderLabel, setRenderLabel] = useState("ON-DEMAND");
  const [drawCallCount, setDrawCallCount] = useState(10);
  const [mapReady, setMapReady] = useState(false);

  // Sync Three.js concept + envelope scene whenever geometry or toggles change
  const rebuildThreeScene = useRef<() => void>(() => {});
  rebuildThreeScene.current = () => {
    const st = threeStateRef.current;
    if (st.disposeCurrent) {
      st.disposeCurrent();
      st.disposeCurrent = null;
    }
    while (st.rootGroup.children.length > 0) {
      st.rootGroup.remove(st.rootGroup.children[0]);
    }
    st.originLngLat = result.originLngLat;

    const built = buildConceptThreeGroup(
      activeConcept,
      result.plotLocal,
      result.envelope,
      {
        showEnvelope,
        showSkyPlane,
        showBuilding,
        designIndex: activeConceptIndex,
      }
    );
    st.rootGroup.add(built.group);
    st.disposeCurrent = built.dispose;
    setDrawCallCount(built.stats.drawCalls);
    onStatsUpdate?.({
      drawCalls: built.stats.drawCalls,
      triangles: built.stats.triangles,
      fps: 60,
    });

    mapRef.current?.triggerRepaint();
  };

  // Initialize MapLibre GL JS v5 + Three.js CustomLayerInterface once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const st = threeStateRef.current;
    st.scene = new THREE.Scene();
    st.camera = new THREE.Camera();
    st.rootGroup = new THREE.Group();
    st.scene.add(st.rootGroup);

    // Architectural daylight rig (crisp directional sunlight + cool sky fill)
    const amb = new THREE.AmbientLight(0xf6f5f0, 0.85);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8d8980, 0.65);
    const sun = new THREE.DirectionalLight(0xfff9ef, 1.35);
    sun.position.set(120, -90, 180);
    const rim = new THREE.DirectionalLight(0xcdd9e8, 0.45);
    rim.position.set(-100, 120, 90);
    st.scene.add(amb, hemi, sun, rim);

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: OPENFREEMAP_POSITRON,
      center: result.originLngLat,
      zoom: 17.3,
      pitch: 58,
      bearing: -24,
      canvasContextAttributes: { antialias: true },
      attributionControl: { compact: true },
    });
    mapRef.current = map;

    // Frame timing monitor (tracks active FPS during orbit/drag; shows ON-DEMAND when idle)
    let frames = 0;
    let lastFpsTs = performance.now();
    map.on("render", () => {
      frames++;
      const now = performance.now();
      if (now - lastFpsTs >= 500) {
        const measured = Math.min(120, Math.round((frames * 1000) / (now - lastFpsTs)));
        setRenderLabel(measured >= 15 ? `${measured} FPS` : "ON-DEMAND");
        frames = 0;
        lastFpsTs = now;
      }
    });

    map.on("load", async () => {
      // Optional Esri 0.5m satellite imagery source (hidden by default)
      map.addSource("esri-satellite", {
        type: "raster",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 19,
      });
      map.addLayer(
        {
          id: "esri-satellite-layer",
          type: "raster",
          source: "esri-satellite",
          layout: { visibility: "none" },
          paint: { "raster-opacity": 0.85 },
        },
        map.getStyle().layers?.[1]?.id
      );

      // Load our authoritative BMA 2026 GIS layers in parallel
      const [z2556, zDraft, bmaBldgs, bmaRoads, transit] = await Promise.all([
        fetch("/data/zoning-2556.geojson").then((r) => r.json()).catch(() => null),
        fetch("/data/zoning-draft4.geojson").then((r) => r.json()).catch(() => null),
        fetch("/data/bma-buildings-2569.geojson").then((r) => r.json()).catch(() => null),
        fetch("/data/bma-roads.geojson").then((r) => r.json()).catch(() => null),
        fetch("/data/transit-stations.geojson").then((r) => r.json()).catch(() => null),
      ]);

      if (z2556) {
        map.addSource("bma-zoning-2556", { type: "geojson", data: z2556 });
        map.addLayer({
          id: "zoning-p4-fill",
          type: "fill",
          source: "bma-zoning-2556",
          filter: ["==", ["get", "LUP_ZONE"], "พ.๔"],
          paint: {
            "fill-color": "#D92B2B",
            "fill-opacity": 0.07,
          },
        });
        map.addLayer({
          id: "zoning-p4-outline",
          type: "line",
          source: "bma-zoning-2556",
          filter: ["==", ["get", "LUP_ZONE"], "พ.๔"],
          paint: {
            "line-color": "#D92B2B",
            "line-width": 2.5,
            "line-dasharray": [4, 2],
          },
        });
      }

      if (zDraft) {
        map.addSource("bma-zoning-draft4", { type: "geojson", data: zDraft });
        map.addLayer({
          id: "zoning-draft4-outline",
          type: "line",
          source: "bma-zoning-draft4",
          layout: { visibility: "none" },
          paint: {
            "line-color": "#0055FF",
            "line-width": 2,
          },
        });
      }

      if (bmaRoads) {
        bmaRoadsRef.current = bmaRoads.features ?? [];
        map.addSource("bma-roads", { type: "geojson", data: bmaRoads });
        map.addLayer({
          id: "bma-roads-line",
          type: "line",
          source: "bma-roads",
          paint: {
            "line-color": [
              "case",
              [">=", ["coalesce", ["get", "effective_width"], 0], 18],
              "#0E0E0E",
              [">=", ["coalesce", ["get", "effective_width"], 0], 10],
              "#57554F",
              "#9A968E",
            ],
            "line-width": [
              "interpolate",
              ["linear"],
              ["coalesce", ["get", "effective_width"], 6],
              4,
              1.5,
              12,
              3,
              30,
              6,
            ],
            "line-opacity": 0.55,
          },
        });
      }

      if (bmaBldgs) {
        bmaBuildingsRawRef.current = bmaBldgs;
        map.addSource("bma-buildings-2569", { type: "geojson", data: bmaBldgs });
        map.addLayer({
          id: "bma-buildings-3d",
          type: "fill-extrusion",
          source: "bma-buildings-2569",
          paint: {
            "fill-extrusion-color": [
              "interpolate",
              ["linear"],
              ["get", "h"],
              5,
              "#DDDAD1",
              30,
              "#CECAC0",
              90,
              "#BAB6AC",
            ],
            "fill-extrusion-height": ["get", "h"],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.92,
          },
        });
      }

      if (transit) {
        map.addSource("transit-stations", { type: "geojson", data: transit });
        map.addLayer({
          id: "transit-dots",
          type: "circle",
          source: "transit-stations",
          paint: {
            "circle-radius": 7,
            "circle-color": "#0E0E0E",
            "circle-stroke-width": 2.5,
            "circle-stroke-color": "#F4F3EE",
          },
        });
        map.addLayer({
          id: "transit-labels",
          type: "symbol",
          source: "transit-stations",
          layout: {
            "text-field": ["get", "name"],
            "text-font": ["Noto Sans Regular"],
            "text-size": 12,
            "text-offset": [0, 1.3],
            "text-anchor": "top",
          },
          paint: {
            "text-color": "#0E0E0E",
            "text-halo-color": "#F4F3EE",
            "text-halo-width": 2,
          },
        });
      }

      // Live custom-drawing preview source
      map.addSource("draw-preview", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "draw-preview-fill",
        type: "fill",
        source: "draw-preview",
        paint: { "fill-color": "#D92B2B", "fill-opacity": 0.22 },
      });
      map.addLayer({
        id: "draw-preview-line",
        type: "line",
        source: "draw-preview",
        paint: { "line-color": "#D92B2B", "line-width": 3 },
      });

      // Highlighted fronting road edge indicator
      map.addSource("road-frontage-highlight", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "road-frontage-line",
        type: "line",
        source: "road-frontage-highlight",
        paint: {
          "line-color": "#FF6B00",
          "line-width": 5,
        },
      });

      // Shared WebGL2 Three.js 3D Custom Layer
      const customLayer: CustomLayerInterface = {
        id: "bangkok-envelope-three",
        type: "custom",
        renderingMode: "3d",
        onAdd(_map, gl) {
          st.renderer = new THREE.WebGLRenderer({
            canvas: map.getCanvas(),
            context: gl,
            antialias: true,
          });
          st.renderer.autoClear = false;
        },
        render(_gl, args) {
          if (!st.renderer) return;
          const origin = maplibregl.MercatorCoordinate.fromLngLat(
            st.originLngLat,
            0
          );
          const scale = origin.meterInMercatorCoordinateUnits();

          // Convert local meters (xEast, yNorth, zUp) -> MapLibre Mercator (xEast, ySouth, zUp)
          const modelMatrix = new THREE.Matrix4()
            .makeTranslation(origin.x, origin.y, origin.z ?? 0)
            .scale(new THREE.Vector3(scale, -scale, scale));

          const proj = new THREE.Matrix4().fromArray(
            args.defaultProjectionData.mainMatrix as number[]
          );
          st.camera.projectionMatrix = proj.multiply(modelMatrix);

          st.renderer.resetState();
          st.renderer.render(st.scene, st.camera);
        },
      };

      map.addLayer(customLayer);
      setMapReady(true);
      rebuildThreeScene.current();
    });

    // Click handler for Draw Custom Polygon mode
    map.on("click", (e) => {
      if (!isDrawingRef.current) return;
      const pt: LngLat = [
        Number(e.lngLat.lng.toFixed(6)),
        Number(e.lngLat.lat.toFixed(6)),
      ];
      drawPtsRef.current = [...drawPtsRef.current, pt];
      setDrawCount(drawPtsRef.current.length);

      const src = map.getSource("draw-preview") as maplibregl.GeoJSONSource | undefined;
      if (src) {
        const pts = drawPtsRef.current;
        const features: GeoJSON.Feature[] = [];
        if (pts.length >= 2) {
          features.push({
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: pts.length >= 3 ? [...pts, pts[0]] : pts,
            },
          });
        }
        if (pts.length >= 3) {
          features.push({
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [[...pts, pts[0]]],
            },
          });
        }
        src.setData({ type: "FeatureCollection", features });
      }
    });

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      if (st.disposeCurrent) st.disposeCurrent();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update Three.js meshes whenever concept/envelope/toggles change
  useEffect(() => {
    if (!mapReady) return;
    rebuildThreeScene.current();
  }, [
    mapReady,
    result,
    activeConcept,
    activeConceptIndex,
    showEnvelope,
    showSkyPlane,
    showBuilding,
  ]);

  // Update MapLibre context filters (hide overlapping existing BMA buildings + highlight road edges + vertex handles)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    // 1. Filter out colliding existing BMA 2569 buildings whose centroid falls inside active plot
    const raw = bmaBuildingsRawRef.current;
    const bldgSrc = map.getSource("bma-buildings-2569") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (raw && bldgSrc && plot.polygonLngLat.length >= 3) {
      const ring = plot.polygonLngLat;
      const filtered: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: raw.features.filter((f) => {
          if (f.geometry.type !== "Polygon") return true;
          const coords = f.geometry.coordinates[0];
          if (!coords || coords.length === 0) return true;
          let cx = 0,
            cy = 0;
          for (const c of coords) {
            cx += c[0];
            cy += c[1];
          }
          cx /= coords.length;
          cy /= coords.length;
          return !pointInPolygon([cx, cy], ring);
        }),
      };
      bldgSrc.setData(filtered);
    }

    // 2. Highlight active fronting road edge(s) in vibrant safety orange
    const roadSrc = map.getSource("road-frontage-highlight") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (roadSrc && plot.polygonLngLat.length >= 3) {
      const n = plot.polygonLngLat.length;
      const feats: GeoJSON.Feature[] = plot.roadEdges.map((re) => {
        const i = ((re.edgeIndex % n) + n) % n;
        return {
          type: "Feature",
          properties: { name: re.roadName },
          geometry: {
            type: "LineString",
            coordinates: [plot.polygonLngLat[i], plot.polygonLngLat[(i + 1) % n]],
          },
        };
      });
      roadSrc.setData({ type: "FeatureCollection", features: feats });
    }

    // 3. Render sleek CAD-style draggable vertex handles (toggleable for clean client screenshots)
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    if (!isDrawing && showHandles) {
      plot.polygonLngLat.forEach((coord, idx) => {
        const el = document.createElement("div");
        el.style.width = "11px";
        el.style.height = "11px";
        el.style.background = "rgba(250, 249, 245, 0.85)";
        el.style.border = "2px solid #0E0E0E";
        el.style.outline = "1px solid #D92B2B";
        el.style.cursor = "grab";
        el.title = `Vertex V${idx + 1} — Drag to reshape plot live`;

        const marker = new maplibregl.Marker({ element: el, draggable: true })
          .setLngLat(coord)
          .addTo(map);

        marker.on("drag", () => {
          const ll = marker.getLngLat();
          const next = [...plotRef.current.polygonLngLat];
          next[idx] = [Number(ll.lng.toFixed(6)), Number(ll.lat.toFixed(6))];
          onUpdatePolygonRef.current(next, { isDragging: true });
        });

        marker.on("dragend", () => {
          const ll = marker.getLngLat();
          const next = [...plotRef.current.polygonLngLat];
          next[idx] = [Number(ll.lng.toFixed(6)), Number(ll.lat.toFixed(6))];
          onUpdatePolygonRef.current(next, {
            isDragging: false,
            transitDistanceM: computeNearestTransitM(next),
          });
        });

        markersRef.current.push(marker);
      });
    }
  }, [mapReady, plot.id, plot.polygonLngLat, plot.roadEdges, isDrawing, showHandles]);

  // Smoothly fly camera when user switches preset plot ID
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.flyTo({
      center: result.originLngLat,
      zoom: 17.3,
      pitch: isTopDown ? 0 : 58,
      bearing: isTopDown ? 0 : -24,
      duration: 650,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plot.id, mapReady]);

  // Toggle Draft 4th Rev & Satellite layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer("zoning-draft4-outline")) {
      map.setLayoutProperty(
        "zoning-draft4-outline",
        "visibility",
        showDraft4 ? "visible" : "none"
      );
    }
    if (map.getLayer("esri-satellite-layer")) {
      map.setLayoutProperty(
        "esri-satellite-layer",
        "visibility",
        showSatellite ? "visible" : "none"
      );
    }
  }, [showDraft4, showSatellite, mapReady]);

  // Clear preview when leaving draw mode
  const finishDrawing = () => {
    const pts = drawPtsRef.current;
    const map = mapRef.current;
    const src = map?.getSource("draw-preview") as maplibregl.GeoJSONSource | undefined;
    src?.setData({ type: "FeatureCollection", features: [] });

    if (pts.length >= 3) {
      const snapped = snapBestRoadEdge(pts, bmaRoadsRef.current);
      const transitM = computeNearestTransitM(pts);
      onUpdatePolygon(pts, {
        isDragging: false,
        autoSnapRoad: snapped,
        transitDistanceM: transitM,
      });
    }
    drawPtsRef.current = [];
    setDrawCount(0);
    onToggleDrawing(false);
  };

  const cancelDrawing = () => {
    drawPtsRef.current = [];
    setDrawCount(0);
    const src = mapRef.current?.getSource("draw-preview") as
      | maplibregl.GeoJSONSource
      | undefined;
    src?.setData({ type: "FeatureCollection", features: [] });
    onToggleDrawing(false);
  };

  const togglePitch = () => {
    const next = !isTopDown;
    setIsTopDown(next);
    mapRef.current?.easeTo({
      pitch: next ? 0 : 58,
      bearing: next ? 0 : -24,
      duration: 450,
    });
  };

  const resetCamera = () => {
    setIsTopDown(false);
    mapRef.current?.flyTo({
      center: result.originLngLat,
      zoom: 17.3,
      pitch: 58,
      bearing: -24,
      duration: 500,
    });
  };

  return (
    <div className="relative flex-1 h-full min-h-[540px] bg-[#E7E5DD] overflow-hidden">
      <div
        ref={containerRef}
        className={`w-full h-full ${isDrawing ? "cursor-crosshair" : ""}`}
        data-testid="bangkok-3d-canvas"
      />

      {/* Top Floating Bar — Zero Overlap */}
      <div className="absolute top-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto">
          {isDrawing && (
            <div className="flex items-center gap-2 border-2 border-[#0E0E0E] bg-[#D92B2B] text-white px-3.5 py-1.5 font-mono text-xs font-bold">
              <Pencil className="w-3.5 h-3.5" />
              <span>CLICK MAP TO PLACE VERTICES ({drawCount} PTS)</span>
              {drawCount >= 3 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-2 h-7 text-xs bg-[#FAF9F5] text-[#0E0E0E]"
                  onClick={finishDrawing}
                >
                  FINISH PLOT
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs bg-[#0E0E0E] text-white border-white"
                onClick={cancelDrawing}
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5 justify-end pointer-events-auto ml-auto">
          <Button
            size="sm"
            variant={showEnvelope ? "accent" : "outline"}
            onClick={() => setShowEnvelope((v) => !v)}
          >
            <Box className="w-3.5 h-3.5" /> ENVELOPE
          </Button>
          <Button
            size="sm"
            variant={showSkyPlane ? "default" : "outline"}
            onClick={() => setShowSkyPlane((v) => !v)}
          >
            <Scissors className="w-3.5 h-3.5" /> 2:1 PLANE
          </Button>
          <Button
            size="sm"
            variant={showBuilding ? "default" : "outline"}
            onClick={() => setShowBuilding((v) => !v)}
          >
            <Eye className="w-3.5 h-3.5" /> BUILDING
          </Button>
          <Button
            size="sm"
            variant={showHandles ? "default" : "outline"}
            onClick={() => setShowHandles((v) => !v)}
          >
            HANDLES
          </Button>
          <Button
            size="sm"
            variant={showDraft4 ? "default" : "outline"}
            onClick={() => setShowDraft4((v) => !v)}
          >
            <Layers className="w-3.5 h-3.5" /> DRAFT 4
          </Button>
          <Button
            size="sm"
            variant={showSatellite ? "default" : "outline"}
            onClick={() => setShowSatellite((v) => !v)}
          >
            <MapIcon className="w-3.5 h-3.5" /> SAT
          </Button>
        </div>
      </div>

      {/* Bottom-Right Camera Controls */}
      <div className="absolute bottom-11 right-3 z-10 flex gap-1.5 pointer-events-auto">
        <Button size="sm" variant="outline" onClick={togglePitch}>
          <Compass className="w-3.5 h-3.5" /> {isTopDown ? "3D VIEW" : "TOP 2D"}
        </Button>
        <Button size="sm" variant="outline" onClick={resetCamera}>
          <RotateCcw className="w-3.5 h-3.5" /> RESET
        </Button>
      </div>

      {/* Bottom-Left Live Performance & Site Legend HUD */}
      <div className="absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-1.5 pointer-events-none">
        <Badge
          variant="default"
          className="text-[11px] py-1 px-2.5"
          suppressHydrationWarning
        >
          {result.timings.totalMs.toFixed(1)} MS SOLVE · {drawCallCount} DRAWS · {renderLabel}
        </Badge>
        <Badge variant="outline" className="text-[11px] py-1 px-2.5 bg-[#FAF9F5]/95">
          BMA 2569: 987 BLDGS · DRAG CORNER HANDLES TO EDIT
        </Badge>
      </div>
    </div>
  );
}

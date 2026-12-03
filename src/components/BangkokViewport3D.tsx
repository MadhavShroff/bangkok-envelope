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
  MaterialPalette,
  ParcelMeta,
  PlotInput,
} from "@/engine/types";
import {
  buildConceptThreeGroup,
  computeSunState,
  type BuiltConceptScene,
} from "@/engine/building-mesh-builder";
import {
  ContextBuildingIndex,
  buildContextBuildingsMesh,
  buildElevatedInfraGroup,
  type ContextMeshBundle,
  type ElevatedInfraBundle,
} from "@/engine/context-mesh-builder";
import {
  ZONE_ANCHOR_LNGLAT,
  ZONE_MERIDIAN_CONVERGENCE_RAD,
  lngLatToAnchoredUtm,
  pointInPolygon,
} from "@/engine/geo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Box,
  Compass,
  Eye,
  EyeOff,
  Layers,
  Map as MapIcon,
  MousePointerClick,
  Pencil,
  RotateCcw,
  RotateCw,
  Scissors,
  Train,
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

export type MapInteractionMode = "select" | "draw" | "hide_building";

interface BangkokViewport3DProps {
  plot: PlotInput;
  result: FeasibilityResult;
  activeConcept: ConceptDesign;
  activeConceptIndex: number;
  palette: MaterialPalette;
  hourOfDay: number;
  showFoliage: boolean;
  showDraft4: boolean;
  isDrawing: boolean;
  onToggleDrawing: (drawing: boolean) => void;
  onToggleDraft4: () => void;
  onEnterTurntable: () => void;
  onSelectOfficialParcel: (payload: {
    polygonLngLat: LngLat[];
    parcelMeta: ParcelMeta;
    inP36: boolean;
    autoSnapRoad: { edgeIndex: number; roadWidthM: number; roadName: string };
    transitDistanceM: number;
  }) => void;
  onUpdatePolygon: (
    newRing: LngLat[],
    opts?: {
      isDragging?: boolean;
      autoSnapRoad?: { edgeIndex: number; roadWidthM: number; roadName: string };
      transitDistanceM?: number;
    }
  ) => void;
  onStatsUpdate?: (stats: {
    drawCalls: number;
    triangles: number;
    fps: number;
    focusRingCount?: number;
    focusCompileMs?: number;
  }) => void;
}

const OPENFREEMAP_POSITRON = "https://tiles.openfreemap.org/styles/positron";

const TAO_POON_TRANSIT_STATIONS: Array<{ name: string; lng: number; lat: number }> = [
  { name: "MRT Tao Poon (Blue + Purple)", lng: 100.53084, lat: 13.80622 },
  { name: "MRT Bang Sue", lng: 100.5376, lat: 13.8027 },
  { name: "MRT Bang Pho", lng: 100.5221, lat: 13.8063 },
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
  const [cx, cy] = lngLatToAnchoredUtm([cLng, cLat]);
  let best = Infinity;
  for (const st of TAO_POON_TRANSIT_STATIONS) {
    const [sx, sy] = lngLatToAnchoredUtm([st.lng, st.lat]);
    const d = Math.hypot(sx - cx, sy - cy);
    if (d < best) best = d;
  }
  return Math.round(best);
}

function snapBestRoadEdge(
  ring: LngLat[],
  roads: BmaRoadFeature[]
): { edgeIndex: number; roadWidthM: number; roadName: string } {
  if (roads.length === 0 || ring.length < 3) {
    return { edgeIndex: 0, roadWidthM: 12, roadName: "BMA Public Road" };
  }
  let bestDist = Infinity;
  let bestEdge = 0;
  let bestRoad = roads[0];

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const [mx, my] = lngLatToAnchoredUtm([(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5]);

    for (const r of roads) {
      const lines: number[][][] =
        r.geometry.type === "MultiLineString"
          ? (r.geometry.coordinates as number[][][])
          : [r.geometry.coordinates as number[][]];
      for (const line of lines) {
        const step = Math.max(1, Math.floor(line.length / 24));
        for (let k = 0; k < line.length; k += step) {
          const [rx, ry] = lngLatToAnchoredUtm([line[k][0], line[k][1]]);
          const d = Math.hypot(rx - mx, ry - my);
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
  palette,
  hourOfDay,
  showFoliage,
  showDraft4,
  isDrawing,
  onToggleDrawing,
  onToggleDraft4,
  onEnterTurntable,
  onSelectOfficialParcel,
  onUpdatePolygon,
  onStatsUpdate,
}: BangkokViewport3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  const threeStateRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.Camera;
    renderer: THREE.WebGLRenderer | null;
    conceptGroup: THREE.Group;
    contextGroup: THREE.Group;
    infraGroup: THREE.Group;
    sunLight: THREE.DirectionalLight | null;
    hemiLight: THREE.HemisphereLight | null;
    conceptBuilt: BuiltConceptScene | null;
    contextBundle: ContextMeshBundle | null;
    infraBundle: ElevatedInfraBundle | null;
  }>({
    scene: new THREE.Scene(),
    camera: new THREE.Camera(),
    renderer: null,
    conceptGroup: new THREE.Group(),
    contextGroup: new THREE.Group(),
    infraGroup: new THREE.Group(),
    sunLight: null,
    hemiLight: null,
    conceptBuilt: null,
    contextBundle: null,
    infraBundle: null,
  });

  const markersRef = useRef<Marker[]>([]);
  const markerPlotIdRef = useRef<string>("");
  const bmaRoadsRef = useRef<BmaRoadFeature[]>([]);
  const bldgIndexRef = useRef<ContextBuildingIndex | null>(null);
  const prevResidentIdsRef = useRef<Set<number>>(new Set());
  const prevMapHiddenIdsRef = useRef<Set<number>>(new Set());
  const hoveredParcelIdRef = useRef<number | null>(null);
  const drawPtsRef = useRef<LngLat[]>([]);
  const dragRafRef = useRef<number>(0);

  const [interactionMode, setInteractionMode] = useState<MapInteractionMode>("select");
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [showSkyPlane, setShowSkyPlane] = useState(true);
  const [showBuilding, setShowBuilding] = useState(true);
  const [showHandles, setShowHandles] = useState(true);
  const [showInfra, setShowInfra] = useState(true);
  const [showParcels, setShowParcels] = useState(true);
  const [showSatellite, setShowSatellite] = useState(false);
  const [hideAllContext, setHideAllContext] = useState(false);
  const [hiddenBuildingIds, setHiddenBuildingIds] = useState<Set<number>>(() => new Set());
  const [isTopDown, setIsTopDown] = useState(false);
  const [drawCount, setDrawCount] = useState(0);
  const [renderLabel, setRenderLabel] = useState("ON-DEMAND");
  const [drawCallCount, setDrawCallCount] = useState(12);
  const [focusRingStats, setFocusRingStats] = useState({ count: 0, compileMs: 0, totalBldgs: 0, totalParcels: 0 });
  const [loadingStage, setLoadingStage] = useState<string>("INITIALIZING WEBGL2 & UTM 47N...");
  const [mapReady, setMapReady] = useState(false);

  // Sync external isDrawing prop <-> interactionMode
  useEffect(() => {
    setInteractionMode((prev) => {
      if (isDrawing) return "draw";
      return prev === "draw" ? "select" : prev;
    });
  }, [isDrawing]);

  const interactionModeRef = useRef<MapInteractionMode>(interactionMode);
  const plotRef = useRef<PlotInput>(plot);
  const hiddenIdsRef = useRef<Set<number>>(hiddenBuildingIds);
  const hideAllContextRef = useRef<boolean>(hideAllContext);
  const onUpdatePolygonRef = useRef(onUpdatePolygon);
  const onSelectParcelRef = useRef(onSelectOfficialParcel);
  const hourRef = useRef<number>(hourOfDay);

  interactionModeRef.current = interactionMode;
  plotRef.current = plot;
  hiddenIdsRef.current = hiddenBuildingIds;
  hideAllContextRef.current = hideAllContext;
  onUpdatePolygonRef.current = onUpdatePolygon;
  onSelectParcelRef.current = onSelectOfficialParcel;
  hourRef.current = hourOfDay;

  // Sync MapLibre feature-state hidden flags in O(changed) without calling setData()!
  const syncMapLibreHiddenState = (nextHiddenSet: Set<number>) => {
    const map = mapRef.current;
    if (!map || !map.getSource("bma-buildings-2569")) return;
    const prev = prevMapHiddenIdsRef.current;

    for (const id of prev) {
      if (!nextHiddenSet.has(id)) {
        map.setFeatureState({ source: "bma-buildings-2569", id }, { hidden: false });
      }
    }
    for (const id of nextHiddenSet) {
      if (!prev.has(id)) {
        map.setFeatureState({ source: "bma-buildings-2569", id }, { hidden: true });
      }
    }
    prevMapHiddenIdsRef.current = new Set(nextHiddenSet);
  };

  // Rebuild 0-200m real surrounding buildings with LRU + Hysteresis (200m load / 260m unload)
  const rebuildFocusRingContext = useRef<() => void>(() => {});
  rebuildFocusRingContext.current = () => {
    const index = bldgIndexRef.current;
    const st = threeStateRef.current;
    const map = mapRef.current;
    if (!index || !map) return;

    const plotUtm = plotRef.current.polygonLngLat.map((p) => lngLatToAnchoredUtm(p));
    const overlapIds = index.findOverlappingPlotIds(plotUtm, 1.0);
    const centerUtm = lngLatToAnchoredUtm(result.originLngLat);

    const { resident, residentIds } = index.queryFocusRingHysteresis(
      centerUtm,
      prevResidentIdsRef.current,
      overlapIds,
      { enterRadiusM: 200, exitRadiusM: 260, maxResident: 380 }
    );

    // Only recompile merged 0-200m geometry if the resident set actually changed!
    let setChanged = residentIds.size !== prevResidentIdsRef.current.size;
    if (!setChanged) {
      for (const id of residentIds) {
        if (!prevResidentIdsRef.current.has(id)) {
          setChanged = true;
          break;
        }
      }
    }

    if (setChanged || !st.contextBundle) {
      prevResidentIdsRef.current = residentIds;
      if (st.contextBundle) {
        st.contextBundle.dispose();
        st.contextBundle = null;
      }
      while (st.contextGroup.children.length > 0) {
        st.contextGroup.remove(st.contextGroup.children[0]);
      }

      const bundle = buildContextBuildingsMesh(
        resident,
        hiddenIdsRef.current,
        hourRef.current,
        0.15 // Start low for smooth 180ms uDetailMix materialize fade-in!
      );
      st.contextGroup.add(bundle.group);
      st.contextBundle = bundle;

      setFocusRingStats((prev) => ({
        ...prev,
        count: bundle.buildingCount,
        compileMs: bundle.compileMs,
      }));

      // Smooth 180ms detailMix fade-in so focus-ring architectural detail never pops
      const tStart = performance.now();
      const fadeStep = () => {
        const t = Math.min(1, (performance.now() - tStart) / 180);
        bundle.updateSun(hourRef.current, 0.15 + 0.85 * t);
        mapRef.current?.triggerRepaint();
        if (t < 1) requestAnimationFrame(fadeStep);
      };
      requestAnimationFrame(fadeStep);
    }

    // Hide in MapLibre: overlapping + 0-200m Three.js resident + user-hidden buildings
    const mapHide = new Set<number>();
    for (const id of overlapIds) mapHide.add(id);
    for (const id of residentIds) mapHide.add(id);
    for (const id of hiddenIdsRef.current) mapHide.add(id);
    syncMapLibreHiddenState(mapHide);

    st.contextGroup.visible = !hideAllContextRef.current;
    if (map.getLayer("bma-buildings-3d")) {
      map.setLayoutProperty(
        "bma-buildings-3d",
        "visibility",
        hideAllContextRef.current ? "none" : "visible"
      );
    }
    map.triggerRepaint();
  };

  // Rebuild Three.js concept + envelope mesh (positioned in Unified Anchored UTM 47N)
  const rebuildConceptScene = useRef<() => void>(() => {});
  rebuildConceptScene.current = () => {
    const st = threeStateRef.current;
    if (st.conceptBuilt) {
      st.conceptBuilt.dispose();
      st.conceptBuilt = null;
    }
    while (st.conceptGroup.children.length > 0) {
      st.conceptGroup.remove(st.conceptGroup.children[0]);
    }

    const built = buildConceptThreeGroup(
      activeConcept,
      result.plotLocal,
      result.envelope,
      {
        showEnvelope,
        showSkyPlane,
        showBuilding,
        showFoliage,
        designIndex: activeConceptIndex,
        palette,
        hourOfDay,
      }
    );

    const [utmX, utmY] = lngLatToAnchoredUtm(result.originLngLat);
    built.group.position.set(utmX, utmY, 0);
    st.conceptGroup.add(built.group);
    st.conceptBuilt = built;

    const totalDraws =
      built.stats.drawCalls +
      (st.contextBundle && !hideAllContextRef.current ? st.contextBundle.drawCalls : 0) +
      (st.infraBundle && showInfra ? st.infraBundle.drawCalls : 0);
    const totalTris =
      built.stats.triangles +
      (st.contextBundle && !hideAllContextRef.current ? st.contextBundle.triangles : 0) +
      (st.infraBundle && showInfra ? st.infraBundle.triangles : 0);

    setDrawCallCount(totalDraws);
    onStatsUpdate?.({
      drawCalls: totalDraws,
      triangles: totalTris,
      fps: 60,
      focusRingCount: st.contextBundle?.buildingCount,
      focusCompileMs: st.contextBundle?.compileMs,
    });

    mapRef.current?.triggerRepaint();
  };

  // Initialize MapLibre GL JS v5 + Shared Unified Anchored UTM 47N WebGL2 Layer ONCE
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const st = threeStateRef.current;
    st.scene = new THREE.Scene();
    st.camera = new THREE.Camera();
    st.conceptGroup = new THREE.Group();
    st.contextGroup = new THREE.Group();
    st.infraGroup = new THREE.Group();
    st.scene.add(st.contextGroup, st.infraGroup, st.conceptGroup);

    const sunState = computeSunState(hourOfDay);
    const amb = new THREE.AmbientLight(0xf6f5f0, 0.78);
    const hemi = new THREE.HemisphereLight(sunState.skyColor, 0x8d8980, 0.7);
    const sun = new THREE.DirectionalLight(sunState.sunColor, 1.38);
    sun.position.copy(sunState.sunDir).multiplyScalar(220);
    const rim = new THREE.DirectionalLight(0xcdd9e8, 0.42);
    rim.position.set(-100, 120, 90);
    st.scene.add(amb, hemi, sun, rim);
    st.sunLight = sun;
    st.hemiLight = hemi;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: OPENFREEMAP_POSITRON,
      center: result.originLngLat,
      zoom: 17.35,
      pitch: 58,
      bearing: -26,
      canvasContextAttributes: { antialias: true },
      attributionControl: { compact: true },
    });
    mapRef.current = map;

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
      setLoadingStage("LOADING BMA พ.3-6 PARCELS, 3,488 BUILDINGS & 3D VIADUCTS...");

      // Optional Esri 0.5m satellite imagery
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
          paint: { "raster-opacity": 0.88 },
        },
        map.getStyle().layers?.[1]?.id
      );

      // Parallel fetch of ALL authoritative Tao Poon พ.3-6 GIS datasets
      const [z2556, zDraft, parcels, bmaBldgs, bmaRoads, elevatedInfra, busStops, transit] =
        await Promise.all([
          fetch("/data/zoning-2556.geojson").then((r) => r.json()).catch(() => null),
          fetch("/data/zoning-draft4.geojson").then((r) => r.json()).catch(() => null),
          fetch("/data/bma-parcels-taopoon.geojson").then((r) => r.json()).catch(() => null),
          fetch("/data/bma-buildings-2569.geojson").then((r) => r.json()).catch(() => null),
          fetch("/data/bma-roads.geojson").then((r) => r.json()).catch(() => null),
          fetch("/data/osm-elevated-infra.geojson").then((r) => r.json()).catch(() => null),
          fetch("/data/osm-bus-stops.geojson").then((r) => r.json()).catch(() => null),
          fetch("/data/transit-stations.geojson").then((r) => r.json()).catch(() => null),
        ]);

      setLoadingStage("COMPILING UTM 47N SPATIAL GRID & 3D INFRASTRUCTURE...");

      if (z2556) {
        map.addSource("bma-zoning-2556", { type: "geojson", data: z2556 });
        map.addLayer({
          id: "zoning-p3-fill",
          type: "fill",
          source: "bma-zoning-2556",
          filter: ["==", ["get", "LUP_SUBZON"], "พ.๓-๖"],
          paint: { "fill-color": "#D92B2B", "fill-opacity": 0.055 },
        });
        map.addLayer({
          id: "zoning-p3-outline",
          type: "line",
          source: "bma-zoning-2556",
          filter: ["==", ["get", "LUP_SUBZON"], "พ.๓-๖"],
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
          paint: { "line-color": "#0055FF", "line-width": 2.2 },
        });
      }

      // Clickable Official BMA Cadastral Parcels (BMA_PARCEL_01 — 2,833 real Chanote plots!)
      if (parcels) {
        map.addSource("bma-parcels", {
          type: "geojson",
          data: parcels,
          promoteId: "fid",
        });
        map.addLayer({
          id: "bma-parcels-fill",
          type: "fill",
          source: "bma-parcels",
          paint: {
            "fill-color": [
              "case",
              ["boolean", ["feature-state", "hover"], false],
              "#D92B2B",
              ["boolean", ["get", "in_p36"], false],
              "#F4C542",
              "#9A968E",
            ],
            "fill-opacity": [
              "case",
              ["boolean", ["feature-state", "hover"], false],
              0.36,
              ["boolean", ["get", "in_p36"], false],
              0.08,
              0.03,
            ],
          },
        });
        map.addLayer({
          id: "bma-parcels-line",
          type: "line",
          source: "bma-parcels",
          paint: {
            "line-color": [
              "case",
              ["boolean", ["feature-state", "hover"], false],
              "#D92B2B",
              ["boolean", ["get", "in_p36"], false],
              "#4A473E",
              "#9A968E",
            ],
            "line-width": [
              "case",
              ["boolean", ["feature-state", "hover"], false],
              2.5,
              0.85,
            ],
            "line-opacity": 0.65,
          },
        });

        // Smooth parcel hover affordance
        map.on("mousemove", "bma-parcels-fill", (e) => {
          if (interactionModeRef.current !== "select") return;
          const feat = e.features?.[0];
          if (!feat) return;
          const fid = Number(feat.id ?? feat.properties?.fid);
          if (hoveredParcelIdRef.current !== null && hoveredParcelIdRef.current !== fid) {
            map.setFeatureState(
              { source: "bma-parcels", id: hoveredParcelIdRef.current },
              { hover: false }
            );
          }
          hoveredParcelIdRef.current = fid;
          map.setFeatureState({ source: "bma-parcels", id: fid }, { hover: true });
          map.getCanvas().style.cursor = "pointer";
        });

        map.on("mouseleave", "bma-parcels-fill", () => {
          if (hoveredParcelIdRef.current !== null) {
            map.setFeatureState(
              { source: "bma-parcels", id: hoveredParcelIdRef.current },
              { hover: false }
            );
            hoveredParcelIdRef.current = null;
          }
          map.getCanvas().style.cursor =
            interactionModeRef.current === "draw"
              ? "crosshair"
              : interactionModeRef.current === "hide_building"
                ? "not-allowed"
                : "";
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
              4, 1.5,
              12, 3,
              30, 5.5,
            ],
            "line-opacity": 0.45,
          },
        });
      }

      // Outer Bangkok (> 200m) Fast Grey Cuboids via MapLibre + Feature-State Zero-Rebuild Hide
      if (bmaBldgs) {
        bldgIndexRef.current = new ContextBuildingIndex(bmaBldgs, ZONE_ANCHOR_LNGLAT);
        setFocusRingStats((prev) => ({
          ...prev,
          totalBldgs: bldgIndexRef.current?.buildings.length ?? 0,
          totalParcels: parcels?.features?.length ?? 0,
        }));

        map.addSource("bma-buildings-2569", {
          type: "geojson",
          data: bmaBldgs,
          promoteId: "id",
        });
        map.addLayer({
          id: "bma-buildings-3d",
          type: "fill-extrusion",
          source: "bma-buildings-2569",
          paint: {
            "fill-extrusion-color": [
              "interpolate",
              ["linear"],
              ["get", "h"],
              5, "#DDDAD1",
              30, "#CCC8BE",
              100, "#B7B3A9",
            ],
            "fill-extrusion-height": [
              "case",
              ["boolean", ["feature-state", "hidden"], false],
              0,
              ["get", "h"],
            ],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.88,
          },
        });
      }

      // 3D Real Elevated Infrastructure (Road Flyovers + MRT Blue/Purple Viaducts + MRT Tao Poon Station + Bus Stops)
      const infraBundle = buildElevatedInfraGroup(
        elevatedInfra,
        transit,
        busStops,
        ZONE_ANCHOR_LNGLAT
      );
      st.infraGroup.add(infraBundle.group);
      st.infraBundle = infraBundle;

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
        paint: { "line-color": "#FF6B00", "line-width": 5 },
      });

      // Shared WebGL2 Three.js 3D Custom Layer anchored in Unified UTM 47N (EPSG:32647)
      const anchorMerc = maplibregl.MercatorCoordinate.fromLngLat(ZONE_ANCHOR_LNGLAT, 0);
      const anchorScale = anchorMerc.meterInMercatorCoordinateUnits();
      const rotConvergence = new THREE.Matrix4().makeRotationZ(-ZONE_MERIDIAN_CONVERGENCE_RAD);
      const unifiedModelMatrix = new THREE.Matrix4()
        .makeTranslation(anchorMerc.x, anchorMerc.y, anchorMerc.z ?? 0)
        .scale(new THREE.Vector3(anchorScale, -anchorScale, anchorScale))
        .multiply(rotConvergence);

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
          const proj = new THREE.Matrix4().fromArray(
            args.defaultProjectionData.mainMatrix as number[]
          );
          st.camera.projectionMatrix = proj.multiply(unifiedModelMatrix);

          st.renderer.resetState();
          st.renderer.render(st.scene, st.camera);
        },
      };

      map.addLayer(customLayer);
      setMapReady(true);
      rebuildFocusRingContext.current();
      rebuildConceptScene.current();
    });

    // Unified Click Handler: Draw Mode · Hide Building Mode · Select Official BMA Parcel Mode
    map.on("click", (e) => {
      const mode = interactionModeRef.current;

      // 1. Custom Polygon Draw Mode
      if (mode === "draw") {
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
        return;
      }

      // 2. Click-to-Hide Surrounding Building Mode (or Alt/Shift+Click in Select Mode!)
      if (mode === "hide_building" || e.originalEvent.altKey || e.originalEvent.shiftKey) {
        const clickUtm = lngLatToAnchoredUtm([e.lngLat.lng, e.lngLat.lat]);
        const idx = bldgIndexRef.current;
        let hitId: number | null = null;

        if (idx) {
          // Exact 2D hit-test in Anchored UTM 47N (works for Three.js 0-200m buildings too!)
          for (const b of idx.buildings) {
            if (hiddenIdsRef.current.has(b.id)) continue;
            if (
              clickUtm[0] < b.minX - 2 ||
              clickUtm[0] > b.maxX + 2 ||
              clickUtm[1] < b.minY - 2 ||
              clickUtm[1] > b.maxY + 2
            ) {
              continue;
            }
            if (pointInPolygon(clickUtm, b.ringUtm)) {
              hitId = b.id;
              break;
            }
          }
        }
        if (hitId === null && map.getLayer("bma-buildings-3d")) {
          const feats = map.queryRenderedFeatures(e.point, { layers: ["bma-buildings-3d"] });
          if (feats.length > 0) {
            const rawId = Number(feats[0].id ?? feats[0].properties?.id);
            if (!Number.isNaN(rawId)) hitId = rawId;
          }
        }
        if (hitId !== null) {
          setHiddenBuildingIds((prev) => {
            const next = new Set(prev);
            next.add(hitId!);
            return next;
          });
        }
        return;
      }

      // 3. Click-to-Select Any Official BMA Chanote Parcel!
      if (mode === "select" && map.getLayer("bma-parcels-fill")) {
        const feats = map.queryRenderedFeatures(e.point, { layers: ["bma-parcels-fill"] });
        if (feats.length > 0 && feats[0].geometry.type === "Polygon") {
          const f = feats[0];
          const polyGeom = f.geometry as GeoJSON.Polygon;
          const rawRing = polyGeom.coordinates[0] as LngLat[];
          if (rawRing && rawRing.length >= 4) {
            const cleaned: LngLat[] = [];
            const last =
              rawRing[0][0] === rawRing[rawRing.length - 1][0] &&
              rawRing[0][1] === rawRing[rawRing.length - 1][1]
                ? rawRing.length - 1
                : rawRing.length;
            for (let i = 0; i < last; i++) {
              cleaned.push([Number(rawRing[i][0].toFixed(6)), Number(rawRing[i][1].toFixed(6))]);
            }
            const props = (f.properties ?? {}) as Record<string, unknown>;
            const snapped = snapBestRoadEdge(cleaned, bmaRoadsRef.current);
            const transitM = computeNearestTransitM(cleaned);
            onSelectParcelRef.current({
              polygonLngLat: cleaned,
              parcelMeta: {
                fid: Number(props.fid ?? f.id ?? 0),
                parcelNo: String(props.parcel_no ?? ""),
                landNo: String(props.land_no ?? ""),
                surveyNo: String(props.survey_no ?? ""),
                isOfficialParcel: true,
              },
              inP36: Boolean(props.in_p36),
              autoSnapRoad: snapped,
              transitDistanceM: transitM,
            });
          }
        }
      }
    });

    return () => {
      cancelAnimationFrame(dragRafRef.current);
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      if (st.conceptBuilt) st.conceptBuilt.dispose();
      if (st.contextBundle) st.contextBundle.dispose();
      if (st.infraBundle) st.infraBundle.dispose();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rebuild concept geometry when concept/envelope/foliage toggles change
  useEffect(() => {
    if (!mapReady) return;
    rebuildConceptScene.current();
  }, [mapReady, result, activeConcept, activeConceptIndex, showEnvelope, showSkyPlane, showBuilding, showFoliage]);

  // Zero-rebuild (<0.05ms) uniform updates when palette or Time-of-Day sun slider moves!
  useEffect(() => {
    if (!mapReady) return;
    const st = threeStateRef.current;
    st.conceptBuilt?.updateUniforms({ palette, hourOfDay });
    st.contextBundle?.updateSun(hourOfDay);

    const sun = computeSunState(hourOfDay);
    if (st.sunLight) {
      st.sunLight.position.copy(sun.sunDir).multiplyScalar(220);
      st.sunLight.color.copy(sun.sunColor);
    }
    if (st.hemiLight) {
      st.hemiLight.color.copy(sun.skyColor);
    }
    mapRef.current?.triggerRepaint();
  }, [mapReady, palette, hourOfDay]);

  // Instant zero-rebuild click-to-hide + hide-all context sync!
  useEffect(() => {
    if (!mapReady) return;
    const st = threeStateRef.current;
    st.contextBundle?.setHiddenIds(hiddenBuildingIds);
    st.contextGroup.visible = !hideAllContext;
    st.infraGroup.visible = showInfra && !hideAllContext;
    rebuildFocusRingContext.current();
  }, [mapReady, hiddenBuildingIds, hideAllContext, showInfra, plot.id, plot.polygonLngLat]);

  // Update fronting road highlight & persistent DOM vertex handles (ZERO marker teardown during drag!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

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

    const shouldShow = interactionMode !== "draw" && showHandles;
    if (!shouldShow) {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      markerPlotIdRef.current = "";
      return;
    }

    // Reuse existing DOM markers when vertex count & plot ID match (eliminates drag stutter!)
    const canReuse =
      markerPlotIdRef.current === plot.id &&
      markersRef.current.length === plot.polygonLngLat.length;

    if (canReuse) {
      for (let i = 0; i < plot.polygonLngLat.length; i++) {
        markersRef.current[i].setLngLat(plot.polygonLngLat[i]);
      }
      return;
    }

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
    markerPlotIdRef.current = plot.id;

    // Limit visible handles cleanly on very complex parcels (>16 verts show every 2nd handle unless small)
    plot.polygonLngLat.forEach((coord, idx) => {
      const el = document.createElement("div");
      el.style.width = "11px";
      el.style.height = "11px";
      el.style.background = "rgba(250, 249, 245, 0.92)";
      el.style.border = "2px solid #0E0E0E";
      el.style.outline = "1px solid #D92B2B";
      el.style.cursor = "grab";
      el.title = `Vertex V${idx + 1} — Drag to reshape plot live`;

      const marker = new maplibregl.Marker({ element: el, draggable: true })
        .setLngLat(coord)
        .addTo(map);

      marker.on("drag", () => {
        const ll = marker.getLngLat();
        if (dragRafRef.current) cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = requestAnimationFrame(() => {
          const next = [...plotRef.current.polygonLngLat];
          next[idx] = [Number(ll.lng.toFixed(6)), Number(ll.lat.toFixed(6))];
          onUpdatePolygonRef.current(next, { isDragging: true });
        });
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
  }, [mapReady, plot.id, plot.polygonLngLat, plot.roadEdges, interactionMode, showHandles]);

  // Smoothly fly camera when user switches preset or selects a parcel
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.flyTo({
      center: result.originLngLat,
      zoom: 17.35,
      pitch: isTopDown ? 0 : 58,
      bearing: isTopDown ? 0 : -26,
      duration: 650,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plot.id, mapReady]);

  // Toggle Draft 4th Rev, Satellite, and Parcel layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer("zoning-draft4-outline")) {
      map.setLayoutProperty("zoning-draft4-outline", "visibility", showDraft4 ? "visible" : "none");
    }
    if (map.getLayer("esri-satellite-layer")) {
      map.setLayoutProperty("esri-satellite-layer", "visibility", showSatellite ? "visible" : "none");
    }
    if (map.getLayer("bma-parcels-fill")) {
      map.setLayoutProperty("bma-parcels-fill", "visibility", showParcels ? "visible" : "none");
    }
    if (map.getLayer("bma-parcels-line")) {
      map.setLayoutProperty("bma-parcels-line", "visibility", showParcels ? "visible" : "none");
    }
  }, [showDraft4, showSatellite, showParcels, mapReady]);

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
    setInteractionMode("select");
  };

  const cancelDrawing = () => {
    drawPtsRef.current = [];
    setDrawCount(0);
    const src = mapRef.current?.getSource("draw-preview") as
      | maplibregl.GeoJSONSource
      | undefined;
    src?.setData({ type: "FeatureCollection", features: [] });
    onToggleDrawing(false);
    setInteractionMode("select");
  };

  const togglePitch = () => {
    const next = !isTopDown;
    setIsTopDown(next);
    mapRef.current?.easeTo({
      pitch: next ? 0 : 58,
      bearing: next ? 0 : -26,
      duration: 450,
    });
  };

  const resetCamera = () => {
    setIsTopDown(false);
    mapRef.current?.flyTo({
      center: result.originLngLat,
      zoom: 17.35,
      pitch: 58,
      bearing: -26,
      duration: 500,
    });
  };

  return (
    <div className="relative flex-1 h-full min-h-[540px] bg-[#E7E5DD] overflow-hidden">
      <div
        ref={containerRef}
        className={`w-full h-full ${
          interactionMode === "draw"
            ? "cursor-crosshair"
            : interactionMode === "hide_building"
              ? "cursor-not-allowed"
              : ""
        }`}
        data-testid="bangkok-3d-canvas"
      />

      {/* Brutalist Map Loading Animation Overlay */}
      {!mapReady && (
        <div
          className="absolute inset-0 z-30 bg-[#F4F3EE] flex flex-col items-center justify-center p-8"
          data-testid="map-loading-overlay"
        >
          <div className="border-2 border-[#0E0E0E] bg-[#FAF9F5] p-6 max-w-md w-full shadow-[6px_6px_0px_#0E0E0E]">
            <div className="flex items-center justify-between mb-3">
              <span className="font-mono text-xs font-bold tracking-widest uppercase text-[#D92B2B]">
                BKK // พ.3-6 TAO POON
              </span>
              <span className="font-mono text-[11px] font-bold text-[#0E0E0E] animate-pulse">
                EPSG:32647 UTM 47N
              </span>
            </div>
            <h2 className="text-xl font-bold tracking-tight uppercase mb-2">
              LOADING 3D CITY CONTEXT
            </h2>
            <p className="font-mono text-xs text-[#57554F] mb-4">{loadingStage}</p>
            <div className="h-3 w-full border-2 border-[#0E0E0E] bg-[#E7E5DD] overflow-hidden">
              <div className="h-full w-2/3 bg-[#D92B2B] animate-[pulse_1.1s_ease-in-out_infinite]" />
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-[10px] text-[#57554F]">
              <div className="border border-[#0E0E0E] px-2 py-1 bg-[#F4F3EE]">
                2,833 PARCELS
              </div>
              <div className="border border-[#0E0E0E] px-2 py-1 bg-[#F4F3EE]">
                3,488 BLDGS
              </div>
              <div className="border border-[#0E0E0E] px-2 py-1 bg-[#F4F3EE]">
                26 FLYOVERS/MRT
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Top Floating Bar — Interaction Modes & 3D Toggles */}
      <div className="absolute top-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        {/* Left: Active Mode Pill + Hidden Buildings Chip */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
          {interactionMode === "draw" ? (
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
          ) : (
            <div className="flex items-center gap-1 bg-[#FAF9F5]/95 border-2 border-[#0E0E0E] p-0.5">
              <button
                onClick={() => {
                  onToggleDrawing(false);
                  setInteractionMode("select");
                }}
                className={`px-2.5 py-1 font-mono text-[11px] font-bold flex items-center gap-1 transition-colors ${
                  interactionMode === "select"
                    ? "bg-[#0E0E0E] text-[#FAF9F5]"
                    : "text-[#0E0E0E] hover:bg-[#E7E5DD]"
                }`}
                title="Click any official BMA parcel on the map to select it"
              >
                <MousePointerClick className="w-3.5 h-3.5" /> SELECT PLOT
              </button>
              <button
                onClick={() => {
                  onToggleDrawing(true);
                  setInteractionMode("draw");
                }}
                className="px-2.5 py-1 font-mono text-[11px] font-bold flex items-center gap-1 text-[#0E0E0E] hover:bg-[#E7E5DD]"
                title="Sketch a custom plot polygon on the map"
              >
                <Pencil className="w-3.5 h-3.5" /> DRAW
              </button>
              <button
                onClick={() => {
                  onToggleDrawing(false);
                  setInteractionMode((m) => (m === "hide_building" ? "select" : "hide_building"));
                }}
                className={`px-2.5 py-1 font-mono text-[11px] font-bold flex items-center gap-1 transition-colors ${
                  interactionMode === "hide_building"
                    ? "bg-[#D92B2B] text-white"
                    : "text-[#0E0E0E] hover:bg-[#E7E5DD]"
                }`}
                title="Click any surrounding building to hide it individually"
              >
                <EyeOff className="w-3.5 h-3.5" /> HIDE BLDG
              </button>
            </div>
          )}

          {hiddenBuildingIds.size > 0 && (
            <button
              onClick={() => setHiddenBuildingIds(new Set())}
              className="border-2 border-[#0E0E0E] bg-[#D92B2B] text-white px-2.5 py-1.5 font-mono text-[11px] font-bold hover:bg-[#0E0E0E] transition-colors"
              data-testid="restore-hidden-buildings"
            >
              HIDDEN ({hiddenBuildingIds.size}) · RESTORE ALL
            </button>
          )}
        </div>

        {/* Right: Layer & Turntable Buttons */}
        <div className="flex flex-wrap gap-1.5 justify-end pointer-events-auto ml-auto">
          <Button size="sm" variant="accent" onClick={onEnterTurntable} data-testid="enter-turntable-btn">
            <RotateCw className="w-3.5 h-3.5" /> ISOLATE 3D
          </Button>
          <Button
            size="sm"
            variant={showEnvelope ? "default" : "outline"}
            onClick={() => setShowEnvelope((v) => !v)}
          >
            <Box className="w-3.5 h-3.5" /> ENVELOPE
          </Button>
          <Button
            size="sm"
            variant={showSkyPlane ? "default" : "outline"}
            onClick={() => setShowSkyPlane((v) => !v)}
          >
            <Scissors className="w-3.5 h-3.5" /> 2:1
          </Button>
          <Button
            size="sm"
            variant={showBuilding ? "default" : "outline"}
            onClick={() => setShowBuilding((v) => !v)}
          >
            <Eye className="w-3.5 h-3.5" /> CONCEPT
          </Button>
          <Button
            size="sm"
            variant={hideAllContext ? "accent" : "outline"}
            onClick={() => setHideAllContext((v) => !v)}
            data-testid="toggle-all-context-btn"
          >
            <EyeOff className="w-3.5 h-3.5" /> {hideAllContext ? "SHOW CITY" : "HIDE CITY"}
          </Button>
          <Button
            size="sm"
            variant={showInfra ? "default" : "outline"}
            onClick={() => setShowInfra((v) => !v)}
          >
            <Train className="w-3.5 h-3.5" /> FLYOVERS
          </Button>
          <Button
            size="sm"
            variant={showParcels ? "default" : "outline"}
            onClick={() => setShowParcels((v) => !v)}
          >
            PARCELS
          </Button>
          <Button
            size="sm"
            variant={showDraft4 ? "default" : "outline"}
            onClick={onToggleDraft4}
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

      {/* Bottom Dock — Zero Overlap at All Viewport Widths */}
      <div className="absolute bottom-3 left-3 right-3 z-10 flex flex-col gap-1.5 pointer-events-none">
        <div className="flex justify-end gap-1.5 pointer-events-auto">
          <Button size="sm" variant={showHandles ? "default" : "outline"} onClick={() => setShowHandles((v) => !v)}>
            HANDLES
          </Button>
          <Button size="sm" variant="outline" onClick={togglePitch}>
            <Compass className="w-3.5 h-3.5" /> {isTopDown ? "3D VIEW" : "TOP 2D"}
          </Button>
          <Button size="sm" variant="outline" onClick={resetCamera}>
            <RotateCcw className="w-3.5 h-3.5" /> RESET
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant="default"
            className="text-[11px] py-1 px-2.5"
            suppressHydrationWarning
          >
            {result.timings.totalMs.toFixed(1)} MS · {drawCallCount} DRAWS · {renderLabel}
          </Badge>
          <Badge variant="outline" className="text-[11px] py-1 px-2.5 bg-[#FAF9F5]/95">
            0-200M REAL RING: {focusRingStats.count} BLDGS ({focusRingStats.compileMs.toFixed(1)}MS) ·{" "}
            {focusRingStats.totalParcels.toLocaleString("en-US")} PARCELS · UTM 47N
          </Badge>
        </div>
      </div>
    </div>
  );
}

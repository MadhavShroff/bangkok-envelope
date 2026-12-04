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
  Vec2,
  ZoneCode,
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
  buildUndergroundInfraGroup,
  type ContextMeshBundle,
  type ElevatedInfraBundle,
  type IndexedBuilding,
  type UndergroundInfraBundle,
} from "@/engine/context-mesh-builder";
import {
  createLivingBangkokScene,
  type LivingSceneBundle,
} from "@/engine/living-scene";
import { unionParcelsLngLat } from "@/engine/polygon-ops";
import { normalizeZoneCode } from "@/engine/bangkok-rules";
import {
  LOD_PROFILES,
  resolveLodTierWithHysteresis,
  type LodMode,
  type LodTier,
} from "@/engine/lod-system";
import { fetchBangkokBuildingTile, fetchProtectedSceneLayer } from "@/lib/scene-client";
import { roundBuildingFeatureForDisplay } from "@/engine/rounding";
import {
  ZONE_ANCHOR_LNGLAT,
  ZONE_MERIDIAN_CONVERGENCE_RAD,
  lngLatToAnchoredUtm,
  pointInPolygon,
} from "@/engine/geo";
import { ViewportControlDock } from "@/components/ViewportControlDock";
import { AlertTriangle } from "lucide-react";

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

export type MapInteractionMode = "select" | "assemble" | "draw" | "hide_building";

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
  onSelectMetroDistrict: (district: "taopoon" | "silom" | "asoke" | "bangna") => void;
  onSelectOfficialParcel: (payload: {
    polygonLngLat: LngLat[];
    parcelMeta: ParcelMeta;
    inP36: boolean;
    autoSnapRoad: {
      edgeIndex: number;
      roadWidthM: number;
      roadName: string;
      widthSource?: "bma_road_width" | "bma_surface_est" | "bma_lanes_est" | "bma_class_default" | "manual";
    };
    transitDistanceM: number;
  }) => void;
  onUpdatePolygon: (
    newRing: LngLat[],
    opts?: {
      isDragging?: boolean;
      autoSnapRoad?: {
        edgeIndex: number;
        roadWidthM: number;
        roadName: string;
        widthSource?: "bma_road_width" | "bma_surface_est" | "bma_lanes_est" | "bma_class_default" | "manual";
      };
      transitDistanceM?: number;
      detectedZone?: { zoneCode: ZoneCode; subzone: string };
    }
  ) => void;
}

const OPENFREEMAP_POSITRON = "https://tiles.openfreemap.org/styles/positron";

const TAO_POON_TRANSIT_STATIONS: Array<{ name: string; lng: number; lat: number }> = [
  { name: "MRT Tao Poon (Blue + Purple)", lng: 100.53084, lat: 13.80622 },
  { name: "MRT Bang Sue", lng: 100.5376, lat: 13.8027 },
  { name: "MRT Bang Pho", lng: 100.5221, lat: 13.8063 },
  { name: "BTS Chong Nonsi", lng: 100.5294, lat: 13.7238 },
  { name: "BTS Asoke / MRT Sukhumvit", lng: 100.5604, lat: 13.737 },
  { name: "BTS Siam", lng: 100.5341, lat: 13.7456 },
  { name: "MRT Phra Ram 9", lng: 100.5653, lat: 13.7579 },
  { name: "BTS Bang Na", lng: 100.6047, lat: 13.6774 },
];

/**
 * Exact local Mercator-to-UTM47N model matrix anchored at any site across Greater Bangkok
 * (eliminates Mercator latitude cosine drift even 25km from Tao Poon!).
 */
function buildSiteModelMatrix(origin: LngLat): THREE.Matrix4 {
  const merc = maplibregl.MercatorCoordinate.fromLngLat(origin, 0);
  const scale = merc.meterInMercatorCoordinateUnits();
  const convRad =
    Math.sin((origin[1] * Math.PI) / 180) * (((origin[0] - 99.0) * Math.PI) / 180);
  return new THREE.Matrix4()
    .makeTranslation(merc.x, merc.y, merc.z ?? 0)
    .scale(new THREE.Vector3(scale, -scale, scale))
    .multiply(new THREE.Matrix4().makeRotationZ(-convRad));
}

function computeNearestTransitM(
  ring: LngLat[],
  extraStations?: Array<{ lng: number; lat: number }>
): number {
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
  const all = extraStations && extraStations.length > 0 ? extraStations : TAO_POON_TRANSIT_STATIONS;
  for (const st of all) {
    const [sx, sy] = lngLatToAnchoredUtm([st.lng, st.lat]);
    const d = Math.hypot(sx - cx, sy - cy);
    if (d < best) best = d;
  }
  return Math.round(best);
}

const VALID_WIDTH_SOURCES = new Set([
  "bma_road_width",
  "bma_surface_est",
  "bma_lanes_est",
  "bma_class_default",
  "manual",
]);

function snapBestRoadEdge(
  ring: LngLat[],
  roads: BmaRoadFeature[]
): {
  edgeIndex: number;
  roadWidthM: number;
  roadName: string;
  widthSource: "bma_road_width" | "bma_surface_est" | "bma_lanes_est" | "bma_class_default" | "manual";
} {
  if (roads.length === 0 || ring.length < 3) {
    return { edgeIndex: 0, roadWidthM: 12, roadName: "BMA Public Road", widthSource: "bma_road_width" };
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
  const rawSrc = String(bestRoad.properties.width_source ?? "bma_road_width");
  const widthSource = VALID_WIDTH_SOURCES.has(rawSrc)
    ? (rawSrc as "bma_road_width" | "bma_surface_est" | "bma_lanes_est" | "bma_class_default" | "manual")
    : "bma_road_width";
  return {
    edgeIndex: bestEdge,
    roadWidthM: Number(clampedW.toFixed(1)),
    roadName: bestRoad.properties.name || "BMA Public Road",
    widthSource,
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
  onSelectMetroDistrict,
  onSelectOfficialParcel,
  onUpdatePolygon,
}: BangkokViewport3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  const threeStateRef = useRef<{
    scene: THREE.Scene;
    siteScene: THREE.Scene;
    camera: THREE.Camera;
    renderer: THREE.WebGLRenderer | null;
    siteModelMatrix: THREE.Matrix4;
    conceptGroup: THREE.Group;
    contextGroup: THREE.Group;
    infraGroup: THREE.Group;
    undergroundGroup: THREE.Group;
    livingGroup: THREE.Group;
    siteTreesGroup: THREE.Group;
    sunLights: THREE.DirectionalLight[];
    hemiLights: THREE.HemisphereLight[];
    conceptBuilt: BuiltConceptScene | null;
    contextBundle: ContextMeshBundle | null;
    infraBundle: ElevatedInfraBundle | null;
    undergroundBundle: UndergroundInfraBundle | null;
    livingBundle: LivingSceneBundle | null;
  }>({
    scene: new THREE.Scene(),
    siteScene: new THREE.Scene(),
    camera: new THREE.Camera(),
    renderer: null,
    siteModelMatrix: new THREE.Matrix4(),
    conceptGroup: new THREE.Group(),
    contextGroup: new THREE.Group(),
    infraGroup: new THREE.Group(),
    undergroundGroup: new THREE.Group(),
    livingGroup: new THREE.Group(),
    siteTreesGroup: new THREE.Group(),
    sunLights: [],
    hemiLights: [],
    conceptBuilt: null,
    contextBundle: null,
    infraBundle: null,
    undergroundBundle: null,
    livingBundle: null,
  });

  const markersRef = useRef<Marker[]>([]);
  const midMarkersRef = useRef<Marker[]>([]);
  const hitAreaUpdateRef = useRef<() => void>(() => {});
  const markerPlotIdRef = useRef<string>("");
  const bmaRoadsRef = useRef<BmaRoadFeature[]>([]);
  // Surveyed parcel rings by fid: picking never uses the simplified/quantized rendered tile geometry.
  const parcelRingByFidRef = useRef<Map<number, LngLat[]>>(new Map());
  const bldgIndexRef = useRef<ContextBuildingIndex | null>(null);
  const bmaBldgsMasterRef = useRef<GeoJSON.Feature[]>([]);
  const bmaBldgIdSetRef = useRef<Set<number>>(new Set());
  const streamedGridCellsRef = useRef<Set<string>>(new Set());
  const metroZoningFeaturesRef = useRef<GeoJSON.Feature[]>([]);
  const transitHubsRef = useRef<Array<{ lng: number; lat: number }>>(TAO_POON_TRANSIT_STATIONS);
  const residentRingsRef = useRef<Vec2[][]>([]);
  const prevResidentIdsRef = useRef<Set<number>>(new Set());
  const prevMapHiddenIdsRef = useRef<Set<number>>(new Set());
  const hoveredParcelIdRef = useRef<number | null>(null);
  const drawPtsRef = useRef<LngLat[]>([]);
  const dragRafRef = useRef<number>(0);
  const fadeRafRef = useRef<number>(0);
  const isMountedRef = useRef<boolean>(true);

  const [interactionMode, setInteractionMode] = useState<MapInteractionMode>("select");
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [showSkyPlane, setShowSkyPlane] = useState(true);
  const [showBuilding, setShowBuilding] = useState(true);
  const [showHandles, setShowHandles] = useState(true);
  const [showInfra, setShowInfra] = useState(true);
  const [showUndergroundRail, setShowUndergroundRail] = useState(false);
  const [showBmaMapOverlay, setShowBmaMapOverlay] = useState(false);
  const [showMetroZoning, setShowMetroZoning] = useState(true);
  const [showTerrain, setShowTerrain] = useState(true);
  const [showParcels, setShowParcels] = useState(true);
  const [showSatellite, setShowSatellite] = useState(false);
  const [showLife, setShowLife] = useState(true);
  const [lodMode, setLodMode] = useState<LodMode>("auto");
  const [activeLodTier, setActiveLodTier] = useState<LodTier>(2);
  const [mapOpacity, setMapOpacity] = useState<number>(1.0); // 1.0 = solid map, 0.22 = Underground X-Ray!
  const [hoverTooltip, setHoverTooltip] = useState<{
    x: number;
    y: number;
    building: IndexedBuilding | null;
    parcel: { parcelNo: string; landNo: string; areaSqm: number; inP36: boolean } | null;
  } | null>(null);
  const [assemblyNotice, setAssemblyNotice] = useState<string | null>(null);
  const [hideAllContext, setHideAllContext] = useState(false);
  const [hiddenBuildingIds, setHiddenBuildingIds] = useState<Set<number>>(() => new Set());
  const [isTopDown, setIsTopDown] = useState(false);
  const [drawCount, setDrawCount] = useState(0);
  const [drawCallCount, setDrawCallCount] = useState(12);
  const [focusRingStats, setFocusRingStats] = useState({ count: 0, compileMs: 0, totalBldgs: 0, totalParcels: 0 });
  const [loadingStage, setLoadingStage] = useState<string>("INITIALIZING WEBGL2 & UTM 47N...");
  const [viewportError, setViewportError] = useState<string | null>(null);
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
  const lodModeRef = useRef<LodMode>(lodMode);
  const activeLodTierRef = useRef<LodTier>(activeLodTier);

  interactionModeRef.current = interactionMode;
  plotRef.current = plot;
  hiddenIdsRef.current = hiddenBuildingIds;
  hideAllContextRef.current = hideAllContext;
  onUpdatePolygonRef.current = onUpdatePolygon;
  onSelectParcelRef.current = onSelectOfficialParcel;
  hourRef.current = hourOfDay;
  lodModeRef.current = lodMode;
  activeLodTierRef.current = activeLodTier;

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
      { enterRadiusM: 280, exitRadiusM: 340, maxResident: 480 }
    );
    residentRingsRef.current = resident.map((b) => b.ringUtm);

    // Only recompile merged 0-280m geometry if the resident set actually changed!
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
      cancelAnimationFrame(fadeRafRef.current);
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

      // Smooth 180ms detailMix fade-in (tracked in fadeRafRef & cancelled on rebuild/unmount!)
      const tStart = performance.now();
      const fadeStep = () => {
        if (!isMountedRef.current || threeStateRef.current.contextBundle !== bundle) return;
        const t = Math.min(1, (performance.now() - tStart) / 180);
        bundle.updateSun(hourRef.current, 0.15 + 0.85 * t);
        mapRef.current?.triggerRepaint();
        if (t < 1) {
          fadeRafRef.current = requestAnimationFrame(fadeStep);
        }
      };
      fadeRafRef.current = requestAnimationFrame(fadeStep);
    }

    // Refresh site-local dynamic boulevard trees using resident CBD footprints (zero clipping / zero anchor shift!)
    if (st.livingBundle) {
      st.livingBundle.setPedestrianCenter(centerUtm, plotUtm, residentRingsRef.current);
    }

    // Offset contextGroup by -siteUtm so siteScene (anchored at originLngLat) aligns <0.5mm across ALL of Bangkok!
    st.contextGroup.position.set(-centerUtm[0], -centerUtm[1], 0);
    st.siteModelMatrix = buildSiteModelMatrix(result.originLngLat);

    // Hide in MapLibre: overlapping + 0-220m Three.js resident (when LOD 2 active) + user-hidden buildings
    const lodProf = LOD_PROFILES[activeLodTierRef.current];
    const mapHide = new Set<number>();
    for (const id of overlapIds) mapHide.add(id);
    if (lodProf.threeFocusRingEnabled) {
      for (const id of residentIds) mapHide.add(id);
    }
    for (const id of hiddenIdsRef.current) mapHide.add(id);
    syncMapLibreHiddenState(mapHide);

    st.contextGroup.visible = !hideAllContextRef.current && lodProf.threeFocusRingEnabled;
    if (map.getLayer("bma-buildings-3d")) {
      const showBmaExt = !hideAllContextRef.current && activeLodTierRef.current >= 1;
      map.setLayoutProperty("bma-buildings-3d", "visibility", showBmaExt ? "visible" : "none");
    }
    if (map.getLayer("metro-buildings-3d")) {
      const showMetroExt =
        !hideAllContextRef.current &&
        (activeLodTierRef.current < 2 || residentIds.size === 0);
      map.setLayoutProperty("metro-buildings-3d", "visibility", showMetroExt ? "visible" : "none");
      map.setPaintProperty(
        "metro-buildings-3d",
        "fill-extrusion-opacity",
        activeLodTierRef.current === 0 ? 0.88 : activeLodTierRef.current === 1 ? 0.62 : 0.72
      );
    }
    map.triggerRepaint();
  };

  // Rebuild Three.js concept + envelope mesh (positioned at exact local originLngLat across all 50 Bangkok districts!)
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
        palette,
        hourOfDay,
      }
    );

    built.group.position.set(0, 0, 0);
    st.siteModelMatrix = buildSiteModelMatrix(result.originLngLat);
    st.conceptGroup.add(built.group);
    st.conceptBuilt = built;

    const totalDraws =
      built.stats.drawCalls +
      (st.contextBundle && !hideAllContextRef.current ? st.contextBundle.drawCalls : 0) +
      (st.infraBundle && showInfra ? st.infraBundle.drawCalls : 0) +
      (st.undergroundBundle && showUndergroundRail ? st.undergroundBundle.drawCalls : 0) +
      (st.livingBundle && showLife && !hideAllContextRef.current ? st.livingBundle.drawCalls : 0);

    setDrawCallCount(totalDraws);
    mapRef.current?.triggerRepaint();
  };

  // Initialize MapLibre GL JS v5 + Shared Unified Anchored UTM 47N WebGL2 Layer ONCE
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    isMountedRef.current = true;
    let cancelled = false;

    const st = threeStateRef.current;
    st.scene = new THREE.Scene();
    st.siteScene = new THREE.Scene();
    st.camera = new THREE.Camera();
    st.siteModelMatrix = buildSiteModelMatrix(result.originLngLat);
    st.conceptGroup = new THREE.Group();
    st.contextGroup = new THREE.Group();
    st.infraGroup = new THREE.Group();
    st.undergroundGroup = new THREE.Group();
    st.undergroundGroup.visible = false;
    st.livingGroup = new THREE.Group();
    st.siteTreesGroup = new THREE.Group();
    st.scene.add(st.undergroundGroup, st.infraGroup, st.livingGroup);
    st.siteScene.add(st.contextGroup, st.siteTreesGroup, st.conceptGroup);

    const sunState = computeSunState(hourOfDay);
    st.sunLights = [];
    st.hemiLights = [];
    for (const targetScene of [st.scene, st.siteScene]) {
      const amb = new THREE.AmbientLight(0xf6f5f0, 0.78);
      const hemi = new THREE.HemisphereLight(sunState.skyColor, 0x8d8980, 0.7);
      const sun = new THREE.DirectionalLight(sunState.sunColor, 1.38);
      sun.position.copy(sunState.sunDir).multiplyScalar(220);
      const rim = new THREE.DirectionalLight(0xcdd9e8, 0.42);
      rim.position.set(-100, 120, 90);
      targetScene.add(amb, hemi, sun, rim);
      st.sunLights.push(sun);
      st.hemiLights.push(hemi);
    }

    let map: MapLibreMap;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: OPENFREEMAP_POSITRON,
        center: result.originLngLat,
        zoom: 17.35,
        pitch: 58,
        bearing: -26,
        canvasContextAttributes: { antialias: true },
        attributionControl: { compact: true },
      });
    } catch {
      setViewportError("WebGL2 could not initialize. Enable hardware acceleration or reload the page.");
      return;
    }
    mapRef.current = map;

    map.on("error", (ev) => {
      if (cancelled) return;
      const msg = ev?.error?.message || "";
      if (!map.loaded() && /webgl|style|failed to fetch/i.test(msg)) {
        setViewportError("3D basemap failed to load. Check network access and retry.");
      }
    });

    map.on("load", async () => {
      if (cancelled) return;
      try {
        setLoadingStage("LOADING ALL-BANGKOK 3D SKYLINE, 607 ZONES, TRANSIT & TERRAIN...");

      // Real 30m AWS Terrarium DEM Terrain & Hillshade (same-origin cached /api/terrain-tile)
      map.addSource("bangkok-dem", {
        type: "raster-dem",
        tiles: ["/api/terrain-tile?z={z}&x={x}&y={y}"],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: 12,
      });
      map.addLayer(
        {
          id: "bangkok-hillshade",
          type: "hillshade",
          source: "bangkok-dem",
          paint: {
            "hillshade-exaggeration": 0.18,
            "hillshade-shadow-color": "#4A473E",
            "hillshade-highlight-color": "#FAF9F5",
          },
        },
        map.getStyle().layers?.[2]?.id
      );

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

      // Official BMA 1:1000 City Basemap Overlay (CPUD_Basemap_2568/MapServer via signed same-origin /api/bma-map-tile)
      map.addSource("bma-official-map", {
        type: "raster",
        tiles: ["/api/bma-map-tile?bbox={bbox-epsg-3857}"],
        tileSize: 256,
        maxzoom: 19,
      });
      map.addLayer({
        id: "bma-official-map-layer",
        type: "raster",
        source: "bma-official-map",
        layout: { visibility: "none" },
        paint: { "raster-opacity": 0.9 },
      });

      // Parallel fetch of ALL authoritative Tao Poon + Metropolitan Bangkok (50 districts) GIS layers via /api/scene-pack
      const [
        z2556,
        zDraft,
        parcels,
        bmaBldgs,
        cbdBldgs,
        bmaRoads,
        roadCurbs,
        mobility,
        elevatedInfra,
        undergroundInfra,
        busStops,
        transit,
        metroZoning,
        metroTransit,
      ] = await Promise.all([
        fetchProtectedSceneLayer("zoning2556"),
        fetchProtectedSceneLayer("zoningDraft4"),
        fetchProtectedSceneLayer("parcels"),
        fetchProtectedSceneLayer("buildings"),
        fetchProtectedSceneLayer("cbdBuildings"),
        fetchProtectedSceneLayer("roads"),
        fetchProtectedSceneLayer("roadCurbs"),
        fetchProtectedSceneLayer("mobility"),
        fetchProtectedSceneLayer("elevated"),
        fetchProtectedSceneLayer("underground"),
        fetchProtectedSceneLayer("busStops"),
        fetchProtectedSceneLayer("transit"),
        fetchProtectedSceneLayer("metroZoning"),
        fetchProtectedSceneLayer("metroTransit"),
      ]);

      if (cancelled) return;
      const loadedCount = [
        z2556,
        zDraft,
        parcels,
        bmaBldgs,
        cbdBldgs,
        bmaRoads,
        roadCurbs,
        mobility,
        elevatedInfra,
        undergroundInfra,
        busStops,
        transit,
        metroZoning,
        metroTransit,
      ].filter(Boolean).length;
      if (loadedCount === 0) {
        setViewportError("Authoritative Bangkok GIS layers could not be loaded. Reload to retry.");
      }

      // Collect all metro transit station points for accurate 50-district Cl. 54 TOD proximity
      const hubPts: Array<{ lng: number; lat: number }> = [...TAO_POON_TRANSIT_STATIONS];
      for (const f of metroTransit?.features ?? []) {
        if (f.geometry?.type === "Point") {
          const [lng, lat] = f.geometry.coordinates;
          if (Number.isFinite(lng) && Number.isFinite(lat)) hubPts.push({ lng, lat });
        }
      }
      for (const f of transit?.features ?? []) {
        if (f.geometry?.type === "Point") {
          const [lng, lat] = f.geometry.coordinates;
          if (Number.isFinite(lng) && Number.isFinite(lat)) hubPts.push({ lng, lat });
        }
      }
      transitHubsRef.current = hubPts;

      setLoadingStage("COMPILING UNIFIED 3-TIER LOD CITY SKYLINE & UTM 47N GRID...");

      // ALL 607 Official BMA B.E. 2556 Enacted Zoning Polygons (all 50 Bangkok districts, 1,568 km²)
      if (metroZoning) {
        metroZoningFeaturesRef.current = metroZoning.features ?? [];
        map.addSource("bangkok-metro-zoning", { type: "geojson", data: metroZoning });
        map.addLayer({
          id: "metro-zoning-fill",
          type: "fill",
          source: "bangkok-metro-zoning",
          paint: {
            "fill-color": ["coalesce", ["get", "col"], "#D92B2B"],
            "fill-opacity": 0.05,
          },
        });
        map.addLayer({
          id: "metro-zoning-line",
          type: "line",
          source: "bangkok-metro-zoning",
          paint: {
            "line-color": ["coalesce", ["get", "col"], "#D92B2B"],
            "line-width": ["interpolate", ["linear"], ["zoom"], 10.5, 0.7, 15.0, 1.8],
            "line-opacity": 0.45,
          },
        });
      }

      // ALL 446 Official BMA Bangkok Rapid Transit Lines (BTS Sukhumvit/Silom/Gold + MRT Blue/Purple) & 14 Hubs
      if (metroTransit) {
        map.addSource("bangkok-metro-transit", { type: "geojson", data: metroTransit });
        map.addLayer({
          id: "metro-transit-elevated",
          type: "line",
          source: "bangkok-metro-transit",
          filter: ["all", ["!=", ["get", "line"], "hub"], ["!=", ["get", "ug"], true]],
          paint: {
            "line-color": ["coalesce", ["get", "col"], "#0066CC"],
            "line-width": ["interpolate", ["linear"], ["zoom"], 10.5, 2.2, 14.5, 4.2, 17.0, 2.0],
            "line-opacity": 0.88,
          },
        });
        map.addLayer({
          id: "metro-transit-underground",
          type: "line",
          source: "bangkok-metro-transit",
          filter: ["==", ["get", "ug"], true],
          paint: {
            "line-color": "#0080FF",
            "line-width": ["interpolate", ["linear"], ["zoom"], 10.5, 2.2, 14.5, 4.4],
            "line-dasharray": [3, 2],
            "line-opacity": 0.85,
          },
        });
        map.addLayer({
          id: "metro-hubs-dots",
          type: "circle",
          source: "bangkok-metro-transit",
          filter: ["==", ["get", "line"], "hub"],
          maxzoom: 16.2,
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 10.5, 4, 14.5, 6.5],
            "circle-color": "#D92B2B",
            "circle-stroke-width": 2,
            "circle-stroke-color": "#FAF9F5",
          },
        });
        map.addLayer({
          id: "metro-hubs-labels",
          type: "symbol",
          source: "bangkok-metro-transit",
          filter: ["==", ["get", "line"], "hub"],
          maxzoom: 16.2,
          layout: {
            "text-field": ["get", "name"],
            "text-font": ["Noto Sans Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 10.5, 10, 14.0, 12],
            "text-offset": [0, 1.1],
            "text-anchor": "top",
          },
          paint: {
            "text-color": "#0E0E0E",
            "text-halo-color": "#FAF9F5",
            "text-halo-width": 1.8,
          },
        });
      }

      // Lush Tropical Bangkok Urban Park & Tree Canopy Layer across all 50 districts (Lumphini, Benchakitti, Chatuchak, Bang Krachao)
      if (map.getSource("openmaptiles")) {
        map.addLayer(
          {
            id: "bangkok-tropical-parks",
            type: "fill",
            source: "openmaptiles",
            "source-layer": "park",
            paint: {
              "fill-color": "#6E9F65",
              "fill-opacity": 0.48,
            },
          },
          map.getLayer("metro-zoning-fill") ? "metro-zoning-fill" : undefined
        );
        map.addLayer(
          {
            id: "bangkok-tropical-canopy",
            type: "fill",
            source: "openmaptiles",
            "source-layer": "landcover",
            filter: ["in", ["get", "class"], ["literal", ["wood", "grass", "wetland"]]],
            paint: {
              "fill-color": "#7BA870",
              "fill-opacity": 0.42,
            },
          },
          map.getLayer("metro-zoning-fill") ? "metro-zoning-fill" : undefined
        );
      }

      // LOD 0 / LOD 1 City-Wide Greater Bangkok + Outskirts 3D Vector Building Skyline (openmaptiles)
      if (map.getSource("openmaptiles")) {
        map.addLayer({
          id: "metro-buildings-3d",
          type: "fill-extrusion",
          source: "openmaptiles",
          "source-layer": "building",
          minzoom: 10.2,
          layout: { visibility: "none" },
          paint: {
            "fill-extrusion-color": [
              "interpolate",
              ["linear"],
              ["coalesce", ["get", "render_height"], 10],
              8, "#DDD6C8",
              22, "#D2C4B0",
              48, "#93AAB8",
              95, "#6E8EA8",
              165, "#4E708E",
              260, "#375573",
            ],
            "fill-extrusion-height": ["coalesce", ["get", "render_height"], 10],
            "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
            "fill-extrusion-opacity": 0.88,
          },
        });
      }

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
        const byFid = new Map<number, LngLat[]>();
        for (const pf of parcels.features ?? []) {
          const fid = Number((pf.properties as Record<string, unknown> | null)?.fid);
          if (Number.isFinite(fid) && pf.geometry?.type === "Polygon") {
            byFid.set(fid, (pf.geometry as GeoJSON.Polygon).coordinates[0] as LngLat[]);
          }
        }
        parcelRingByFidRef.current = byFid;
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

        // Smooth parcel hover affordance (works in both Select and Assemble+ modes!)
        map.on("mousemove", "bma-parcels-fill", (e) => {
          const m = interactionModeRef.current;
          if (m !== "select" && m !== "assemble") return;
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
          map.getCanvas().style.cursor = m === "assemble" ? "cell" : "pointer";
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

      // Surveyed BMA 1:1000 Road Carriageway Asphalt & Concrete Curbs (CPUD_Basemap_2568)
      if (roadCurbs) {
        map.addSource("bma-road-curbs", { type: "geojson", data: roadCurbs });
        map.addLayer({
          id: "bma-road-curbs-fill",
          type: "fill",
          source: "bma-road-curbs",
          paint: {
            "fill-color": "#55534E",
            "fill-opacity": 0.68,
          },
        });
        map.addLayer({
          id: "bma-road-curbs-edge",
          type: "line",
          source: "bma-road-curbs",
          paint: {
            "line-color": "#FAF9F5",
            "line-width": 1.6,
            "line-opacity": 0.85,
          },
        });
      }

      // Verified Disjoint Pedestrian Walkways (54 real OSM footways + BMA curb sidewalks, >=2.8m clear of car lanes)
      if (mobility) {
        map.addSource("tao-poon-mobility", { type: "geojson", data: mobility });
        map.addLayer({
          id: "mobility-walkways-line",
          type: "line",
          source: "tao-poon-mobility",
          filter: ["==", ["get", "kind"], "pedestrian_walkway"],
          paint: {
            "line-color": "#DCD8CC",
            "line-width": ["interpolate", ["linear"], ["zoom"], 15.5, 2.2, 18.5, 6.0],
            "line-opacity": 0.78,
          },
        });
        map.addLayer({
          id: "mobility-walkways-accent",
          type: "line",
          source: "tao-poon-mobility",
          filter: ["==", ["get", "kind"], "pedestrian_walkway"],
          paint: {
            "line-color": "#4E7A5B",
            "line-width": 1.1,
            "line-dasharray": [3, 3],
            "line-opacity": 0.55,
          },
        });
      }

      if (bmaRoads) {
        bmaRoadsRef.current = (bmaRoads.features ?? []) as unknown as BmaRoadFeature[];
        map.addSource("bma-roads", { type: "geojson", data: bmaRoads });
        map.addLayer({
          id: "bma-roads-line",
          type: "line",
          source: "bma-roads",
          paint: {
            "line-color": [
              "case",
              [">=", ["coalesce", ["get", "effective_width"], 0], 18],
              "#F4F3EE",
              [">=", ["coalesce", ["get", "effective_width"], 0], 10],
              "#E2DFD5",
              "#9A968E",
            ],
            "line-width": [
              "interpolate",
              ["linear"],
              ["coalesce", ["get", "effective_width"], 6],
              4, 1.0,
              12, 1.6,
              30, 2.2,
            ],
            "line-dasharray": [5, 5],
            "line-opacity": 0.65,
          },
        });
      }

      // Authoritative BMA BUILDING_2569 Measured Heights (Tao Poon 3,488 + Pre-warmed Silom/Asoke/Bang Na 2,896 + Live Streaming!)
      if (bmaBldgs) {
        const mergedFeats: GeoJSON.Feature[] = [];
        const rawFeats: GeoJSON.Feature[] = [];
        for (const srcFc of [bmaBldgs, cbdBldgs]) {
          for (const f of srcFc?.features ?? []) {
            const id = Number((f.properties as Record<string, unknown>)?.id ?? f.id ?? 0);
            if (id && !bmaBldgIdSetRef.current.has(id)) {
              bmaBldgIdSetRef.current.add(id);
              rawFeats.push(f);
              mergedFeats.push(roundBuildingFeatureForDisplay(f));
            }
          }
        }
        bmaBldgsMasterRef.current = mergedFeats;
        const combinedFc: GeoJSON.FeatureCollection = {
          type: "FeatureCollection",
          features: mergedFeats,
        };
        // The spatial index keeps the surveyed (unrounded) footprints for picking & plot overlap.
        bldgIndexRef.current = new ContextBuildingIndex(
          { type: "FeatureCollection", features: rawFeats },
          ZONE_ANCHOR_LNGLAT
        );
        setFocusRingStats((prev) => ({
          ...prev,
          totalBldgs: bldgIndexRef.current?.buildings.length ?? 0,
          totalParcels: parcels?.features?.length ?? 0,
        }));

        map.addSource("bma-buildings-2569", {
          type: "geojson",
          data: combinedFc,
          promoteId: "id",
        });
        map.addLayer({
          id: "bma-buildings-3d",
          type: "fill-extrusion",
          source: "bma-buildings-2569",
          paint: {
            "fill-extrusion-color": [
              "case",
              [">=", ["get", "h"], 24],
              [
                "match",
                ["%", ["to-number", ["coalesce", ["get", "id"], 0]], 5],
                0, "#6E8FA8", // sapphire curtain glass tower
                1, "#D8CDBB", // warm Thai travertine & bronze condo
                2, "#6E928E", // emerald-teal glass tower
                3, "#C0AA90", // champagne-sandstone high-rise
                "#7E8B97",    // slate architectural tower
              ],
              [">=", ["get", "h"], 12],
              "#DCD5C7",
              "#E2DDD2",
            ],
            "fill-extrusion-height": [
              "case",
              ["boolean", ["feature-state", "hidden"], false],
              0,
              ["get", "h"],
            ],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.9,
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

      // 3D Real Subterranean Infrastructure (MRT Blue Line Bored Tunnels -16.5m + Portal + Bang Sue BL11 + Road/Pedestrian Tunnels + Culverts)
      const undergroundBundle = buildUndergroundInfraGroup(
        undergroundInfra,
        ZONE_ANCHOR_LNGLAT
      );
      st.undergroundGroup.add(undergroundBundle.group);
      st.undergroundBundle = undergroundBundle;

      // 2D Surface Corridor Guide for Subterranean Rail & Road Tunnels (visible when U/G RAIL is active)
      if (undergroundInfra) {
        map.addSource("underground-corridor-src", { type: "geojson", data: undergroundInfra });
        map.addLayer({
          id: "underground-corridor-guide",
          type: "line",
          source: "underground-corridor-src",
          layout: { visibility: "none" },
          paint: {
            "line-color": [
              "match",
              ["get", "kind"],
              "mrt_blue_tunnel", "#0080FF",
              "mrt_blue_portal", "#1D4ED8",
              "road_tunnel", "#EA580C",
              "pedestrian_subway", "#F59E0B",
              "#0D9488",
            ],
            "line-width": [
              "match",
              ["get", "kind"],
              "mrt_blue_tunnel", 4.5,
              "mrt_blue_portal", 4.5,
              2.6,
            ],
            "line-dasharray": [3, 2],
            "line-opacity": 0.9,
          },
        });
      }

      // Living Animated Bangkok Urban Context (Sculpted Cars in LHT + Hovering EVE Humans on Disjoint Walkways + MRT Trains + Birds + Streetscape!)
      const livingBundle = createLivingBangkokScene(
        mobility,
        elevatedInfra,
        ZONE_ANCHOR_LNGLAT
      );
      st.livingGroup.add(livingBundle.group);
      st.siteTreesGroup.add(livingBundle.siteTreesGroup);
      st.livingBundle = livingBundle;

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
          // At LOD 0 (Macro Metro), city-wide vector skyline + 607 zones + 446 transit + DEM hillshade
          // carry the full metropolitan view cleanly with zero local Three.js clipping artifacts!
          if (activeLodTierRef.current === 0) return;

          const proj = new THREE.Matrix4().fromArray(
            args.defaultProjectionData.mainMatrix as number[]
          );
          st.renderer.resetState();

          // Pass 1: Fixed Tao Poon 3D elevated viaducts, subterranean tubes & living streetscape
          st.camera.projectionMatrix = proj.clone().multiply(unifiedModelMatrix);
          st.renderer.render(st.scene, st.camera);

          // Pass 2: Site-anchored concept massing + 0-220m LOD 2 architectural ubershader (<0.5mm drift across all 50 Bangkok districts!)
          st.camera.projectionMatrix = proj.clone().multiply(st.siteModelMatrix);
          st.renderer.render(st.siteScene, st.camera);
        },
      };

      map.addLayer(customLayer);

      // Map labels (areas, streets, POIs) float ABOVE every 3D layer: Three.js context, concept
      // massing and fill-extrusion skylines. MapLibre keeps its own zoom-dependent label LOD and
      // collision culling, so higher-rank names (districts) appear first and street names fade in
      // as the user zooms. A paper-coloured halo keeps text legible over dark glass towers.
      const raiseLabelsAbove3D = () => {
        const layers = map.getStyle().layers ?? [];
        for (const l of layers) {
          if (l.type !== "symbol") continue;
          map.moveLayer(l.id);
          const hasText = map.getLayoutProperty(l.id, "text-field") !== undefined;
          if (hasText) {
            map.setPaintProperty(l.id, "text-halo-color", "rgba(250,249,245,0.94)");
            map.setPaintProperty(l.id, "text-halo-width", 1.6);
            map.setPaintProperty(l.id, "text-halo-blur", 0.3);
          }
        }
      };
      raiseLabelsAbove3D();

      // Dynamic Zoom -> Unified 3-Tier LOD Hysteresis + On-Demand BMA 2569 District Tile Streaming!
      const syncZoomLod = () => {
        const nextTier = resolveLodTierWithHysteresis(
          map.getZoom(),
          activeLodTierRef.current,
          lodModeRef.current
        );
        if (nextTier !== activeLodTierRef.current) {
          activeLodTierRef.current = nextTier;
          setActiveLodTier(nextTier);
        }
      };

      const streamViewportBmaTile = async () => {
        if (cancelled || map.getZoom() < 14.0) return;
        const c = map.getCenter();
        if (c.lng < 100.32 || c.lng > 100.96 || c.lat < 13.48 || c.lat > 13.97) return;
        const gx = Math.floor(c.lng / 0.005);
        const gy = Math.floor(c.lat / 0.005);
        const cellKey = `${gx},${gy}`;
        if (streamedGridCellsRef.current.has(cellKey)) return;

        const tileFc = await fetchBangkokBuildingTile(gx, gy);
        // Only cache cellKey on valid server response (transient failures stay retryable!)
        if (cancelled || !tileFc) return;
        streamedGridCellsRef.current.add(cellKey);
        if (!tileFc.features?.length) return;
        const added = bldgIndexRef.current?.appendFeatures(tileFc) ?? 0;
        if (added > 0) {
          for (const f of tileFc.features) {
            const id = Number((f.properties as Record<string, unknown>)?.id ?? f.id ?? 0);
            if (id && !bmaBldgIdSetRef.current.has(id)) {
              bmaBldgIdSetRef.current.add(id);
              bmaBldgsMasterRef.current.push(roundBuildingFeatureForDisplay(f));
            }
          }
          const bSrc = map.getSource("bma-buildings-2569") as maplibregl.GeoJSONSource | undefined;
          bSrc?.setData({ type: "FeatureCollection", features: bmaBldgsMasterRef.current });
          setFocusRingStats((prev) => ({
            ...prev,
            totalBldgs: bldgIndexRef.current?.buildings.length ?? prev.totalBldgs,
          }));
          rebuildFocusRingContext.current();
        }
      };

      map.on("zoom", syncZoomLod);
      map.on("moveend", () => {
        syncZoomLod();
        void streamViewportBmaTile();
      });

      setMapReady(true);
      rebuildFocusRingContext.current();
      rebuildConceptScene.current();
      } catch {
        if (!cancelled) {
          setViewportError("3D scene initialization failed. Reload the studio to retry.");
        }
      }
    });

    // Unified Click Handler: Draw Mode · Hide Building Mode · Select Official BMA Parcel Mode
    map.on("click", (e) => {
      const mode = interactionModeRef.current;
      // Expose the exact unprojected click (WGS 84) for end-to-end accuracy verification.
      containerRef.current?.setAttribute(
        "data-last-click-lnglat",
        `${e.lngLat.lng.toFixed(8)},${e.lngLat.lat.toFixed(8)}`
      );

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

      // 2. Click-to-Hide Surrounding Building Mode (or Alt+Click in Select Mode!)
      if (mode === "hide_building" || e.originalEvent.altKey) {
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

      // 3. Click-to-Select OR Assemble (Shift+Click / Assemble Mode) Official BMA Chanote Parcels!
      if ((mode === "select" || mode === "assemble") && map.getLayer("bma-parcels-fill")) {
        const feats = map.queryRenderedFeatures(e.point, { layers: ["bma-parcels-fill"] });
        if (feats.length > 0 && feats[0].geometry.type === "Polygon") {
          const f = feats[0];
          const polyGeom = f.geometry as GeoJSON.Polygon;
          const pickedFid = Number(f.id ?? (f.properties as Record<string, unknown>)?.fid);
          // Prefer the surveyed source ring (full precision) over the rendered tile geometry.
          const rawRing =
            parcelRingByFidRef.current.get(pickedFid) ?? (polyGeom.coordinates[0] as LngLat[]);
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
            const clickedNo = String(props.parcel_no ?? f.id ?? "");

            // Multi-Parcel Chanote Assembly (Shift+Click OR Assemble mode!)
            if (mode === "assemble" || e.originalEvent.shiftKey) {
              const merged = unionParcelsLngLat(plotRef.current.polygonLngLat, cleaned);
              if (merged && merged.length >= 3) {
                const prevNos =
                  plotRef.current.parcelMeta?.assembledParcelNos ??
                  (plotRef.current.parcelMeta?.parcelNo ? [plotRef.current.parcelMeta.parcelNo] : []);
                const nextNos = Array.from(new Set([...prevNos, clickedNo].filter(Boolean)));
                const snapped = snapBestRoadEdge(merged, bmaRoadsRef.current);
                const transitM = computeNearestTransitM(merged, transitHubsRef.current);
                setAssemblyNotice(`ASSEMBLED ${nextNos.length} CHANOTE PARCELS (#${nextNos.join(" + #")})`);
                onSelectParcelRef.current({
                  polygonLngLat: merged,
                  parcelMeta: {
                    fid: Number(props.fid ?? f.id ?? 0),
                    parcelNo: nextNos.join("+"),
                    landNo: String(props.land_no ?? ""),
                    surveyNo: String(props.survey_no ?? ""),
                    isOfficialParcel: true,
                    assembledParcelCount: nextNos.length,
                    assembledParcelNos: nextNos,
                  },
                  inP36: Boolean(props.in_p36),
                  autoSnapRoad: snapped,
                  transitDistanceM: transitM,
                });
              } else {
                setAssemblyNotice("PARCEL NOT ADJACENT — CLICK A NEIGHBORING PARCEL TO MERGE");
              }
              return;
            }

            setAssemblyNotice(null);
            const snapped = snapBestRoadEdge(cleaned, bmaRoadsRef.current);
            const transitM = computeNearestTransitM(cleaned, transitHubsRef.current);
            onSelectParcelRef.current({
              polygonLngLat: cleaned,
              parcelMeta: {
                fid: Number(props.fid ?? f.id ?? 0),
                parcelNo: clickedNo,
                landNo: String(props.land_no ?? ""),
                surveyNo: String(props.survey_no ?? ""),
                isOfficialParcel: true,
                assembledParcelCount: 1,
                assembledParcelNos: clickedNo ? [clickedNo] : [],
              },
              inP36: Boolean(props.in_p36),
              autoSnapRoad: snapped,
              transitDistanceM: transitM,
            });
          }
        }
      }
    });

    // Unified Desktop Cursor-Tracking Hover: Real BMA 2569 Buildings (3,488) + Official Chanote Parcels (2,833)!
    let lastHoverTs = 0;
    const clearHover = () => {
      setHoverTooltip(null);
      if (hoveredParcelIdRef.current !== null && map.getSource("bma-parcels")) {
        map.setFeatureState(
          { source: "bma-parcels", id: hoveredParcelIdRef.current },
          { hover: false }
        );
        hoveredParcelIdRef.current = null;
      }
    };

    map.on("dragstart", clearHover);
    map.on("mouseout", clearHover);
    const domContainer = containerRef.current;
    domContainer?.addEventListener("mouseleave", clearHover);

    map.on("mousemove", (e) => {
      const now = performance.now();
      if (now - lastHoverTs < 45) return;
      lastHoverTs = now;
      const mode = interactionModeRef.current;
      if (mode === "draw") {
        setHoverTooltip(null);
        return;
      }

      // 1. Check real BMA 2569 surrounding buildings in Anchored UTM 47N
      let foundBuilding: IndexedBuilding | null = null;
      const idx = bldgIndexRef.current;
      if (idx && !hideAllContextRef.current) {
        const clickUtm = lngLatToAnchoredUtm([e.lngLat.lng, e.lngLat.lat]);
        for (const b of idx.buildings) {
          if (hiddenIdsRef.current.has(b.id)) continue;
          if (
            clickUtm[0] < b.minX ||
            clickUtm[0] > b.maxX ||
            clickUtm[1] < b.minY ||
            clickUtm[1] > b.maxY
          ) {
            continue;
          }
          if (pointInPolygon(clickUtm, b.ringUtm)) {
            foundBuilding = b;
            break;
          }
        }
      }

      // 2. Check official BMA Chanote parcels under cursor
      let foundParcel: { parcelNo: string; landNo: string; areaSqm: number; inP36: boolean } | null = null;
      if (map.getLayer("bma-parcels-fill")) {
        const pFeats = map.queryRenderedFeatures(e.point, { layers: ["bma-parcels-fill"] });
        if (pFeats.length > 0) {
          const pf = pFeats[0];
          const pp = (pf.properties ?? {}) as Record<string, unknown>;
          foundParcel = {
            parcelNo: String(pp.parcel_no ?? pf.id ?? ""),
            landNo: String(pp.land_no ?? ""),
            areaSqm: Number(pp.area_m2 ?? 0),
            inP36: Boolean(pp.in_p36),
          };
        }
      }

      if (foundBuilding || foundParcel) {
        setHoverTooltip({
          x: e.point.x,
          y: e.point.y,
          building: foundBuilding,
          parcel: foundParcel,
        });
      } else {
        setHoverTooltip(null);
      }
    });

    // Keep MapLibre canvas sized properly when switching mobile tabs or resizing split panes
    const ro = new ResizeObserver(() => {
      if (domContainer && domContainer.clientWidth > 0 && domContainer.clientHeight > 0) {
        map.resize();
      }
    });
    if (domContainer) ro.observe(domContainer);

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      ro.disconnect();
      domContainer?.removeEventListener("mouseleave", clearHover);
      cancelAnimationFrame(dragRafRef.current);
      cancelAnimationFrame(fadeRafRef.current);
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      midMarkersRef.current.forEach((m) => m.remove());
      midMarkersRef.current = [];
      if (st.conceptBuilt) st.conceptBuilt.dispose();
      if (st.contextBundle) st.contextBundle.dispose();
      if (st.infraBundle) st.infraBundle.dispose();
      if (st.undergroundBundle) st.undergroundBundle.dispose();
      if (st.livingBundle) st.livingBundle.dispose();
      if (st.renderer) {
        st.renderer.dispose();
        st.renderer = null;
      }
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
    for (const sLight of st.sunLights) {
      sLight.position.copy(sun.sunDir).multiplyScalar(220);
      sLight.color.copy(sun.sunColor);
    }
    for (const hLight of st.hemiLights) {
      hLight.color.copy(sun.skyColor);
    }
    mapRef.current?.triggerRepaint();
  }, [mapReady, palette, hourOfDay]);

  // Unified 3-Tier LOD Mode override sync (AUTO | LOD 0 | LOD 1 | LOD 2)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const nextTier = resolveLodTierWithHysteresis(map.getZoom(), activeLodTierRef.current, lodMode);
    if (nextTier !== activeLodTierRef.current) {
      activeLodTierRef.current = nextTier;
      setActiveLodTier(nextTier);
    }
  }, [lodMode, mapReady]);

  // Consistent Cross-Asset Enforcement of Unified 3-Tier LOD (Buildings, Terrain, Transit, Zoning, Urban Life)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const st = threeStateRef.current;
    const prof = LOD_PROFILES[activeLodTier];

    // 1. Buildings (LOD 0 skyline vs LOD 1 BMA 2569 vs LOD 2 Three.js Ubershader)
    st.contextBundle?.setHiddenIds(hiddenBuildingIds);
    st.contextGroup.visible = !hideAllContext && prof.threeFocusRingEnabled;

    // 2. Transit & Infrastructure (LOD 0/1 metro corridors vs LOD 2 3D viaducts/tubes)
    st.infraGroup.visible = showInfra && !hideAllContext && prof.threeInfraDetailEnabled;
    st.undergroundGroup.visible = showUndergroundRail && prof.threeInfraDetailEnabled;
    if (map.getLayer("metro-transit-elevated")) {
      map.setLayoutProperty("metro-transit-elevated", "visibility", showInfra ? "visible" : "none");
    }
    if (map.getLayer("metro-transit-underground")) {
      const showMetroUg = showUndergroundRail || activeLodTier <= 1;
      map.setLayoutProperty("metro-transit-underground", "visibility", showMetroUg ? "visible" : "none");
      map.setPaintProperty(
        "metro-transit-underground",
        "line-opacity",
        showUndergroundRail ? 0.95 : 0.42
      );
    }

    // 3. Terrain (30m AWS Terrarium DEM Hillshade across Chao Phraya basin & outskirts — keeps 3D depth plane exact!)
    if (map.getLayer("bangkok-hillshade")) {
      map.setLayoutProperty("bangkok-hillshade", "visibility", showTerrain ? "visible" : "none");
      map.setPaintProperty("bangkok-hillshade", "hillshade-exaggeration", prof.demHillshadeOpacity);
    }

    // 4. Metropolitan 50-District Zoning (607 BMA B.E. 2556 polygons)
    if (map.getLayer("metro-zoning-fill")) {
      map.setLayoutProperty("metro-zoning-fill", "visibility", showMetroZoning ? "visible" : "none");
      map.setPaintProperty("metro-zoning-fill", "fill-opacity", prof.metroZoningFillOpacity * mapOpacity);
    }
    if (map.getLayer("metro-zoning-line")) {
      map.setLayoutProperty("metro-zoning-line", "visibility", showMetroZoning ? "visible" : "none");
    }

    // 5. Urban Life (Paused at LOD 0, aerial/transit at LOD 1, full street life at LOD 2)
    st.livingGroup.visible = showLife && !hideAllContext && prof.livingAerialEnabled;
    st.siteTreesGroup.visible = showLife && !hideAllContext && prof.livingAerialEnabled;
    st.livingBundle?.setTrafficVisible(prof.livingTrafficEnabled);
    map.triggerRepaint();
  }, [
    mapReady,
    activeLodTier,
    hiddenBuildingIds,
    hideAllContext,
    showInfra,
    showUndergroundRail,
    showLife,
    showTerrain,
    showMetroZoning,
    mapOpacity,
  ]);

  // Rebuild Three.js focus-ring buildings & pedestrian anchor ONLY when geometry/LOD/site/hide inputs change
  useEffect(() => {
    if (!mapReady) return;
    const st = threeStateRef.current;
    if (st.livingBundle) {
      const centerUtm = lngLatToAnchoredUtm(result.originLngLat);
      const plotUtm = plot.polygonLngLat.map((p) => lngLatToAnchoredUtm(p));
      st.livingBundle.setPedestrianCenter(centerUtm, plotUtm);
    }
    rebuildFocusRingContext.current();
  }, [
    mapReady,
    activeLodTier,
    hiddenBuildingIds,
    hideAllContext,
    plot.id,
    plot.polygonLngLat,
    result.originLngLat,
  ]);

  // Living 3D Animation Loop (Adaptive pacing: 25fps on real GPUs, yields cleanly on slow software WebGL!)
  useEffect(() => {
    if (!mapReady || !showLife || hideAllContext || activeLodTier === 0) return;
    let rafId1 = 0;
    let rafId2 = 0;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    const t0 = performance.now();
    const tick = () => {
      if (cancelled) return;
      const start = performance.now();
      if (!document.hidden) {
        const st = threeStateRef.current;
        if (st.livingBundle) {
          st.livingBundle.update((start - t0) / 1000);
          mapRef.current?.triggerRepaint();
        }
      }
      // Measure true end-to-end paint duration across two animation frames
      rafId1 = requestAnimationFrame(() => {
        if (cancelled) return;
        rafId2 = requestAnimationFrame(() => {
          if (cancelled) return;
          const frameMs = performance.now() - start;
          const delayMs =
            frameMs > 120 ? Math.min(2000, Math.round(frameMs * 2.4)) : 40;
          timerId = setTimeout(tick, delayMs);
        });
      });
    };
    timerId = setTimeout(tick, 60);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId1);
      cancelAnimationFrame(rafId2);
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [mapReady, showLife, hideAllContext, activeLodTier]);

  // Ground Map Opacity / Underground X-Ray Mode: fades MapLibre surface layers cleanly to reveal B1-B3 below z = 0!
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const style = map.getStyle();
    if (!style?.layers) return;
    for (const layer of style.layers) {
      if (
        layer.id === "bangkok-envelope-three" ||
        layer.id === "bma-buildings-3d" ||
        layer.id === "metro-buildings-3d" ||
        layer.id === "metro-zoning-fill" ||
        layer.id === "road-frontage-line" ||
        layer.id === "zoning-p3-outline" ||
        layer.id === "bma-parcels-line"
      ) {
        continue;
      }
      try {
        if (layer.type === "background") {
          map.setPaintProperty(layer.id, "background-opacity", mapOpacity);
        } else if (layer.id === "bma-parcels-fill") {
          // Preserve MapLibre case hover-opacity expression while scaling cleanly with X-Ray opacity!
          map.setPaintProperty(layer.id, "fill-opacity", [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            Number((0.36 * mapOpacity).toFixed(3)),
            ["boolean", ["get", "in_p36"], false],
            Number((0.08 * mapOpacity).toFixed(3)),
            Number((0.03 * mapOpacity).toFixed(3)),
          ]);
        } else if (layer.type === "fill") {
          const base =
            layer.id === "zoning-p3-fill"
              ? 0.055
              : layer.id === "bangkok-tropical-parks"
                ? 0.48
                : layer.id === "bangkok-tropical-canopy"
                  ? 0.42
                  : layer.id === "bma-road-curbs-fill"
                    ? 0.68
                    : 0.9;
          map.setPaintProperty(layer.id, "fill-opacity", base * mapOpacity);
        } else if (layer.type === "raster") {
          map.setPaintProperty(layer.id, "raster-opacity", 0.88 * mapOpacity);
        }
      } catch {
        // Ignore style layers with non-scalar expressions
      }
    }
    map.triggerRepaint();
  }, [mapOpacity, mapReady]);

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
      midMarkersRef.current.forEach((m) => m.remove());
      midMarkersRef.current = [];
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
      if (midMarkersRef.current.length === plot.polygonLngLat.length) {
        const n = plot.polygonLngLat.length;
        for (let i = 0; i < n; i++) {
          const a = plot.polygonLngLat[i];
          const b = plot.polygonLngLat[(i + 1) % n];
          midMarkersRef.current[i].setLngLat([(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5]);
        }
      }
      hitAreaUpdateRef.current();
      return;
    }

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
    midMarkersRef.current.forEach((m) => m.remove());
    midMarkersRef.current = [];
    markerPlotIdRef.current = plot.id;

    // Grow each handle's invisible hit circle to the room its nearest neighbour leaves (screen px).
    const HANDLE_HALF_PX = 5.5;
    const MAX_VERTEX_HIT_PX = 22;
    const MAX_MID_HIT_PX = 12;
    const updateHitAreas = () => {
      const vs = markersRef.current;
      const pts = vs.map((m) => map.project(m.getLngLat()));
      const mids = midMarkersRef.current;
      const midPts = mids.map((m) => map.project(m.getLngLat()));
      const room = (p: { x: number; y: number }, others: { x: number; y: number }[], self: number) => {
        let min = Infinity;
        others.forEach((o, k) => {
          if (k !== self) min = Math.min(min, Math.hypot(p.x - o.x, p.y - o.y));
        });
        return min;
      };
      vs.forEach((m, i) => {
        // Vertex handles sit above midpoint handles, so only other vertices limit the circle.
        // 0.7 x gap keeps a neighbour's centre outside this circle; hover raises the hovered one.
        const radius = Math.min(MAX_VERTEX_HIT_PX, Math.max(HANDLE_HALF_PX, room(pts[i], pts, i) * 0.7));
        m.getElement().style.setProperty("--hit-inset", String(Math.round(radius - HANDLE_HALF_PX)));
      });
      mids.forEach((m, i) => {
        const nearest = Math.min(room(midPts[i], pts, -1), room(midPts[i], midPts, i));
        const radius = Math.min(MAX_MID_HIT_PX, Math.max(HANDLE_HALF_PX, nearest / 2 - 0.5));
        m.getElement().style.setProperty("--hit-inset", String(Math.round(radius - HANDLE_HALF_PX)));
      });
    };
    hitAreaUpdateRef.current = updateHitAreas;

    plot.polygonLngLat.forEach((coord, idx) => {
      const el = document.createElement("div");
      el.className = "bkk-vertex-handle";
      el.title = `Vertex V${idx + 1} — Drag to reshape · Right-click to delete`;

      // Right-click vertex delete (when >= 4 vertices)
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        if (plotRef.current.polygonLngLat.length <= 3) return;
        const next = plotRef.current.polygonLngLat.filter((_, i) => i !== idx);
        onUpdatePolygonRef.current(next, {
          isDragging: false,
          transitDistanceM: computeNearestTransitM(next, transitHubsRef.current),
        });
      });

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
        if (dragRafRef.current) {
          cancelAnimationFrame(dragRafRef.current);
          dragRafRef.current = 0;
        }
        const ll = marker.getLngLat();
        const next = [...plotRef.current.polygonLngLat];
        next[idx] = [Number(ll.lng.toFixed(6)), Number(ll.lat.toFixed(6))];
        onUpdatePolygonRef.current(next, {
          isDragging: false,
          transitDistanceM: computeNearestTransitM(next, transitHubsRef.current),
        });
      });

      markersRef.current.push(marker);
    });

    // Subtle midpoint '+' handles (when <= 12 verts) to insert new vertices & sculpt wild concave shapes!
    if (plot.polygonLngLat.length <= 12) {
      const n = plot.polygonLngLat.length;
      for (let i = 0; i < n; i++) {
        const a = plot.polygonLngLat[i];
        const b = plot.polygonLngLat[(i + 1) % n];
        const initialMid: LngLat = [
          Number(((a[0] + b[0]) * 0.5).toFixed(6)),
          Number(((a[1] + b[1]) * 0.5).toFixed(6)),
        ];
        const mel = document.createElement("div");
        mel.className = "bkk-mid-handle";
        mel.textContent = "+";
        mel.title = "Click to insert vertex on this edge";
        mel.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const cur = [...plotRef.current.polygonLngLat];
          if (cur.length < 3 || i >= cur.length) return;
          const liveA = cur[i];
          const liveB = cur[(i + 1) % cur.length];
          const liveMid: LngLat = [
            Number(((liveA[0] + liveB[0]) * 0.5).toFixed(6)),
            Number(((liveA[1] + liveB[1]) * 0.5).toFixed(6)),
          ];
          cur.splice(i + 1, 0, liveMid);
          onUpdatePolygonRef.current(cur, {
            isDragging: false,
            transitDistanceM: computeNearestTransitM(cur, transitHubsRef.current),
          });
        });
        const mm = new maplibregl.Marker({ element: mel }).setLngLat(initialMid).addTo(map);
        midMarkersRef.current.push(mm);
      }
    }
    updateHitAreas();
  }, [mapReady, plot.id, plot.polygonLngLat, plot.roadEdges, interactionMode, showHandles]);

  // Hit areas depend on screen spacing, so they follow zoom.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const onZoom = () => hitAreaUpdateRef.current();
    map.on("zoom", onZoom);
    return () => {
      map.off("zoom", onZoom);
    };
  }, [mapReady]);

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

  // Toggle Draft 4th Rev, Satellite, Official BMA Map, Underground Corridor Guide, and Parcel layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer("zoning-draft4-outline")) {
      map.setLayoutProperty("zoning-draft4-outline", "visibility", showDraft4 ? "visible" : "none");
    }
    if (map.getLayer("esri-satellite-layer")) {
      map.setLayoutProperty("esri-satellite-layer", "visibility", showSatellite ? "visible" : "none");
    }
    if (map.getLayer("bma-official-map-layer")) {
      map.setLayoutProperty("bma-official-map-layer", "visibility", showBmaMapOverlay ? "visible" : "none");
    }
    if (map.getLayer("underground-corridor-guide")) {
      map.setLayoutProperty("underground-corridor-guide", "visibility", showUndergroundRail ? "visible" : "none");
    }
    if (map.getLayer("bma-parcels-fill")) {
      map.setLayoutProperty("bma-parcels-fill", "visibility", showParcels ? "visible" : "none");
    }
    if (map.getLayer("bma-parcels-line")) {
      map.setLayoutProperty("bma-parcels-line", "visibility", showParcels ? "visible" : "none");
    }
  }, [showDraft4, showSatellite, showBmaMapOverlay, showUndergroundRail, showParcels, mapReady]);

  const detectMetroZoneAtLngLat = (pt: LngLat): { zoneCode: ZoneCode; subzone: string } | undefined => {
    const feats = metroZoningFeaturesRef.current;
    for (const f of feats) {
      const g = f.geometry;
      if (!g) continue;
      const rings: number[][][] =
        g.type === "Polygon"
          ? [g.coordinates[0]]
          : g.type === "MultiPolygon"
            ? g.coordinates.map((poly) => poly[0])
            : [];
      for (const ring of rings) {
        if (pointInPolygon(pt, ring as [number, number][])) {
          const p = (f.properties ?? {}) as Record<string, unknown>;
          const z = normalizeZoneCode(String(p.z ?? "พ.3"));
          const sub = String(p.sub ?? z);
          return { zoneCode: z, subzone: sub };
        }
      }
    }
    return undefined;
  };

  const finishDrawing = () => {
    const pts = drawPtsRef.current;
    const map = mapRef.current;
    const src = map?.getSource("draw-preview") as maplibregl.GeoJSONSource | undefined;
    src?.setData({ type: "FeatureCollection", features: [] });

    if (pts.length >= 3) {
      const snapped = snapBestRoadEdge(pts, bmaRoadsRef.current);
      const transitM = computeNearestTransitM(pts, transitHubsRef.current);
      const cLng = pts.reduce((a, b) => a + b[0], 0) / pts.length;
      const cLat = pts.reduce((a, b) => a + b[1], 0) / pts.length;
      const detectedZone = detectMetroZoneAtLngLat([cLng, cLat]);
      onUpdatePolygon(pts, {
        isDragging: false,
        autoSnapRoad: snapped,
        transitDistanceM: transitM,
        detectedZone,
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
    setLodMode("auto");
    mapRef.current?.flyTo({
      center: result.originLngLat,
      zoom: 17.35,
      pitch: 58,
      bearing: -26,
      duration: 500,
    });
  };

  const flyMetroOverview = () => {
    setIsTopDown(false);
    setLodMode("auto");
    // z=13.15 sits cleanly inside LOD 0 (<13.6) AND >= OpenFreeMap building minzoom 13 so all Bangkok skyscrapers render in 3D!
    mapRef.current?.flyTo({
      center: [100.537, 13.738],
      zoom: 13.15,
      pitch: 58,
      bearing: -18,
      duration: 850,
    });
  };

  const handleSetMode = (mode: MapInteractionMode) => {
    onToggleDrawing(mode === "draw");
    setInteractionMode(mode);
  };

  const handleToggleUndergroundRail = () => {
    const next = !showUndergroundRail;
    setShowUndergroundRail(next);
    const map = mapRef.current;
    if (next) {
      if (mapOpacity > 0.7) setMapOpacity(0.36);
      // Frame the Tao Poon <-> Bang Sue MRT underground tunnel portal & BL11 corridor clearly in LOD 2
      if (map && map.getZoom() > 16.0) {
        map.easeTo({
          center: [100.5364, 13.8045],
          zoom: 15.85,
          pitch: 56,
          bearing: -26,
          duration: 500,
        });
      }
    } else if (mapOpacity <= 0.4) {
      setMapOpacity(1.0);
    }
  };

  const containerW = containerRef.current?.clientWidth ?? 900;
  const containerH = containerRef.current?.clientHeight ?? 700;
  const tooltipX = hoverTooltip ? Math.min(Math.max(10, hoverTooltip.x + 14), Math.max(10, containerW - 256)) : 0;
  const tooltipY = hoverTooltip ? Math.min(Math.max(10, hoverTooltip.y + 14), Math.max(10, containerH - 104)) : 0;

  return (
    <div className="relative flex-1 h-full min-h-[360px] bg-[#E7E5DD] overflow-hidden">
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

      {/* Brutalist Map Loading / Error Recovery Overlay */}
      {viewportError ? (
        <div
          className="absolute inset-0 z-30 bg-[#F4F3EE]/95 flex flex-col items-center justify-center p-6"
          data-testid="map-error-overlay"
        >
          <div className="border-2 border-[#0E0E0E] bg-[#FAF9F5] p-5 max-w-md w-full shadow-[6px_6px_0px_#0E0E0E] space-y-3">
            <span className="font-mono text-xs font-bold tracking-widest uppercase text-[#D92B2B]">
              VIEWPORT RECOVERY
            </span>
            <h2 className="text-lg font-bold tracking-tight uppercase">
              3D MAP INITIALIZATION PAUSED
            </h2>
            <p className="font-mono text-xs text-[#57554F]">{viewportError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="border-2 border-[#0E0E0E] bg-[#D92B2B] text-white px-4 py-2 font-mono text-xs font-bold uppercase tracking-wider hover:bg-[#0E0E0E] transition-colors cursor-pointer"
            >
              RELOAD 3D STUDIO
            </button>
          </div>
        </div>
      ) : !mapReady && (
        <div
          className="absolute inset-0 z-30 bg-[#F4F3EE] flex flex-col items-center justify-center p-6"
          data-testid="map-loading-overlay"
        >
          <div className="border-2 border-[#0E0E0E] bg-[#FAF9F5] p-5 max-w-md w-full shadow-[6px_6px_0px_#0E0E0E]">
            <div className="flex items-center justify-between mb-3">
              <span className="font-mono text-xs font-bold tracking-widest uppercase text-[#D92B2B]">
                BKK // พ.3-6 TAO POON
              </span>
              <span className="font-mono text-[11px] font-bold text-[#0E0E0E] animate-pulse">
                EPSG:32647 UTM 47N
              </span>
            </div>
            <h2 className="text-lg font-bold tracking-tight uppercase mb-2">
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
                U/G + FLYOVERS
              </div>
            </div>
          </div>
        </div>
      )}

      {/* UNIFIED GESTALT CONTROL DOCK (Single Top-Right Region — Collapsible, Configurable, Legend Modal) */}
      <ViewportControlDock
        interactionMode={interactionMode}
        drawCount={drawCount}
        hiddenBuildingCount={hiddenBuildingIds.size}
        showEnvelope={showEnvelope}
        showSkyPlane={showSkyPlane}
        showBuilding={showBuilding}
        hideAllContext={hideAllContext}
        showInfra={showInfra}
        showUndergroundRail={showUndergroundRail}
        showBmaMapOverlay={showBmaMapOverlay}
        showMetroZoning={showMetroZoning}
        showTerrain={showTerrain}
        showParcels={showParcels}
        showLife={showLife}
        showDraft4={showDraft4}
        showSatellite={showSatellite}
        showHandles={showHandles}
        mapOpacity={mapOpacity}
        isTopDown={isTopDown}
        activeLodTier={activeLodTier}
        lodMode={lodMode}
        telemetryText={`L${activeLodTier} · ${result.timings.totalMs.toFixed(1)}ms · ${drawCallCount} draws · ${focusRingStats.totalBldgs.toLocaleString("en-US")} BMA bldgs · UTM 47N`}
        onSetMode={handleSetMode}
        onFinishDrawing={finishDrawing}
        onCancelDrawing={cancelDrawing}
        onRestoreHiddenBuildings={() => setHiddenBuildingIds(new Set())}
        onEnterTurntable={onEnterTurntable}
        onToggleEnvelope={() => setShowEnvelope((v) => !v)}
        onToggleSkyPlane={() => setShowSkyPlane((v) => !v)}
        onToggleBuilding={() => setShowBuilding((v) => !v)}
        onToggleAllContext={() => setHideAllContext((v) => !v)}
        onToggleInfra={() => setShowInfra((v) => !v)}
        onToggleUndergroundRail={handleToggleUndergroundRail}
        onToggleBmaMapOverlay={() => setShowBmaMapOverlay((v) => !v)}
        onToggleMetroZoning={() => setShowMetroZoning((v) => !v)}
        onToggleTerrain={() => setShowTerrain((v) => !v)}
        onToggleParcels={() => setShowParcels((v) => !v)}
        onToggleLife={() => setShowLife((v) => !v)}
        onToggleDraft4={onToggleDraft4}
        onToggleSatellite={() => setShowSatellite((v) => !v)}
        onToggleHandles={() => setShowHandles((v) => !v)}
        onChangeMapOpacity={setMapOpacity}
        onToggleXray={() => setMapOpacity((v) => (v < 0.7 ? 1.0 : 0.25))}
        onTogglePitch={togglePitch}
        onResetCamera={resetCamera}
        onChangeLodMode={setLodMode}
        onFlyMetroOverview={flyMetroOverview}
        onSelectMetroDistrict={onSelectMetroDistrict}
      />

      {/* Contextual Site Warnings & Assembly Confirmation (Only shown when active) */}
      {(assemblyNotice || (result.rules.siteWarnings && result.rules.siteWarnings.length > 0)) && (
        <div className="absolute top-2.5 left-2.5 z-10 flex flex-col gap-1 pointer-events-none max-w-[260px]">
          {result.rules.siteWarnings?.map((w, i) => (
            <div
              key={i}
              className="border-2 border-[#0E0E0E] bg-[#FF6B00] text-[#0E0E0E] px-2 py-1 font-mono text-[9.5px] font-bold flex items-center gap-1.5"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
          {assemblyNotice && (
            <div className="border-2 border-[#0E0E0E] bg-[#156E3B] text-white px-2 py-1 font-mono text-[9.5px] font-bold">
              {assemblyNotice}
            </div>
          )}
        </div>
      )}

      {/* DESKTOP CURSOR-TRACKING HOVER TOOLTIP (Buildings + Official Chanote Parcels) */}
      {hoverTooltip && (hoverTooltip.building || hoverTooltip.parcel) && (
        <div
          className="hidden md:block absolute top-0 left-0 z-20 pointer-events-none w-[244px] border-2 border-[#0E0E0E] bg-[#FAF9F5]/96 shadow-[3px_3px_0px_#0E0E0E] divide-y divide-[#0E0E0E]/20 font-mono text-[10px]"
          style={{ transform: `translate3d(${tooltipX}px, ${tooltipY}px, 0)` }}
          data-testid="map-hover-tooltip"
        >
          {hoverTooltip.building && (
            <div className="px-2 py-1.5">
              <p className="font-bold text-[#0E0E0E] uppercase truncate">
                {hoverTooltip.building.name || `BMA BUILDING #${hoverTooltip.building.id}`}
              </p>
              <p className="text-[#57554F]">
                <span className="text-[#D92B2B] font-bold">
                  {hoverTooltip.building.heightM.toFixed(1)}m
                </span>{" "}
                · {hoverTooltip.building.storeys}F ·{" "}
                {hoverTooltip.building.arch.replaceAll("_", " ").toUpperCase()}
              </p>
              <p className="text-[9px] text-[#57554F] mt-0.5">
                {interactionMode === "hide_building"
                  ? "Click to hide this building"
                  : "Alt+Click to hide · BMA 2569"}
              </p>
            </div>
          )}
          {hoverTooltip.parcel && (
            <div className="px-2 py-1.5 bg-[#F4F3EE]/90">
              <div className="flex items-center justify-between gap-1">
                <p className="font-bold text-[#0E0E0E] truncate">
                  CHANOTE #{hoverTooltip.parcel.parcelNo}
                </p>
                <span
                  className={`px-1 text-[8.5px] font-bold ${
                    hoverTooltip.parcel.inP36
                      ? "bg-[#D92B2B] text-white"
                      : "bg-[#E7E5DD] text-[#0E0E0E]"
                  }`}
                >
                  {hoverTooltip.parcel.inP36 ? "พ.3-6" : "ADJ."}
                </span>
              </div>
              <p className="text-[#57554F]">
                {hoverTooltip.parcel.areaSqm > 0
                  ? `${Math.round(hoverTooltip.parcel.areaSqm).toLocaleString("en-US")} m²`
                  : "Surveyed"}
                {hoverTooltip.parcel.landNo ? ` · Land #${hoverTooltip.parcel.landNo}` : ""}
              </p>
              <p className="text-[9px] text-[#57554F] mt-0.5">
                {interactionMode === "assemble"
                  ? "Click to merge into plot"
                  : "Click to select · Shift+Click merge"}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

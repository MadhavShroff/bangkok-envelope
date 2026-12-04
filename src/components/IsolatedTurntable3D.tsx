"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  ConceptDesign,
  FeasibilityResult,
  MaterialPalette,
} from "@/engine/types";
import {
  buildConceptThreeGroup,
  computeSunState,
  type BuiltConceptScene,
} from "@/engine/building-mesh-builder";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import {
  Box,
  Layers,
  Map as MapIcon,
  RotateCw,
  Scissors,
  Sun,
  Trees,
} from "lucide-react";

interface IsolatedTurntable3DProps {
  result: FeasibilityResult;
  activeConcept: ConceptDesign;
  activeConceptIndex: number;
  palette: MaterialPalette;
  hourOfDay: number;
  showFoliage: boolean;
  onChangePalette: (p: MaterialPalette) => void;
  onChangeHour: (h: number) => void;
  onToggleFoliage: () => void;
  onExitTurntable: () => void;
}

function formatHour(h: number): string {
  const hr = Math.floor(h);
  const mn = Math.round((h - hr) * 60);
  return `${String(hr).padStart(2, "0")}:${String(mn).padStart(2, "0")}`;
}

export function IsolatedTurntable3D({
  result,
  activeConcept,
  activeConceptIndex,
  palette,
  hourOfDay,
  showFoliage,
  onChangePalette,
  onChangeHour,
  onToggleFoliage,
  onExitTurntable,
}: IsolatedTurntable3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const builtRef = useRef<BuiltConceptScene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rootGroupRef = useRef<THREE.Group | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const plinthMatRef = useRef<THREE.MeshStandardMaterial | null>(null);

  const [showEnvelope, setShowEnvelope] = useState(true);
  const [showSkyPlane, setShowSkyPlane] = useState(false);
  const [undergroundXRay, setUndergroundXRay] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [sectionCutM, setSectionCutM] = useState<number>(999);
  const [stats, setStats] = useState({ drawCalls: 0, triangles: 0 });
  const [webglError, setWebglError] = useState<string | null>(null);

  const maxH = Math.max(15, Math.ceil(activeConcept.topHeightM + 4));

  // Reset section cut when switching concept
  useEffect(() => {
    setSectionCutM(maxH);
  }, [activeConcept.id, maxH]);

  // Mount Three.js renderer + OrbitControls once
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf0efe9);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      40,
      Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight),
      0.5,
      1800
    );
    camera.up.set(0, 0, 1); // Z-up architectural convention
    camera.position.set(115, -135, 92);
    cameraRef.current = camera;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance",
        preserveDrawingBuffer: true,
      });
    } catch {
      setWebglError("Unable to initialize isolated 3D WebGL context. Return to City Map or close extra tabs.");
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 18;
    controls.maxDistance = 420;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.75;
    controlsRef.current = controls;

    // Studio lighting rig with real physical directional shadows
    const amb = new THREE.AmbientLight(0xf6f5f0, 0.72);
    const hemi = new THREE.HemisphereLight(0xf5f8ff, 0x8b867d, 0.75);
    const sun = new THREE.DirectionalLight(0xfff8ed, 1.45);
    sun.position.set(110, -85, 160);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 480;
    sun.shadow.camera.left = -120;
    sun.shadow.camera.right = 120;
    sun.shadow.camera.top = 120;
    sun.shadow.camera.bottom = -120;
    sun.shadow.bias = -0.0005;
    const rim = new THREE.DirectionalLight(0xc2d4ea, 0.45);
    rim.position.set(-90, 110, 75);
    scene.add(amb, hemi, sun, rim);
    sunLightRef.current = sun;
    hemiLightRef.current = hemi;

    // Minimalist brutalist concrete studio plinth + 10m architectural grid (turns X-ray glass for subterranean view!)
    const plinthGeo = new THREE.CylinderGeometry(92, 95, 0.6, 64);
    plinthGeo.rotateX(Math.PI / 2);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0xe2e0d7,
      roughness: 0.94,
      metalness: 0.02,
      transparent: true,
      opacity: 0.96,
    });
    plinthMatRef.current = plinthMat;
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.set(0, 0, -0.35);
    plinth.receiveShadow = true;
    scene.add(plinth);

    const grid = new THREE.GridHelper(160, 16, 0x99958c, 0xc9c6bc);
    grid.rotation.x = Math.PI / 2;
    grid.position.set(0, 0, -0.02);
    scene.add(grid);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);
    rootGroupRef.current = rootGroup;

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const onResize = () => {
      if (!el) return;
      const w = Math.max(1, el.clientWidth);
      const h = Math.max(1, el.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(el);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      if (builtRef.current) {
        builtRef.current.dispose();
        builtRef.current = null;
      }
      plinthGeo.dispose();
      plinthMat.dispose();
      grid.dispose();
      renderer.dispose();
    };
  }, []);

  // Sync auto-rotate & Underground X-Ray plinth transparency (unlocks sub-grade orbit!)
  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
      controlsRef.current.maxPolarAngle = undergroundXRay ? Math.PI * 0.84 : Math.PI * 0.49;
    }
    if (plinthMatRef.current) {
      plinthMatRef.current.opacity = undergroundXRay ? 0.22 : 0.96;
      plinthMatRef.current.depthWrite = !undergroundXRay;
      plinthMatRef.current.needsUpdate = true;
    }
  }, [autoRotate, undergroundXRay]);

  // Rebuild concept geometry when concept or geometry toggles change
  useEffect(() => {
    const rootGroup = rootGroupRef.current;
    const controls = controlsRef.current;
    if (!rootGroup) return;

    if (builtRef.current) {
      builtRef.current.dispose();
      builtRef.current = null;
    }
    while (rootGroup.children.length > 0) {
      rootGroup.remove(rootGroup.children[0]);
    }

    const built = buildConceptThreeGroup(
      activeConcept,
      result.plotLocal,
      result.envelope,
      {
        showEnvelope,
        showSkyPlane,
        showBuilding: true,
        showFoliage,
        palette,
        hourOfDay,
        clipHeightM: sectionCutM >= maxH ? 999 : sectionCutM,
      }
    );

    // Center building centroid cleanly at (0, 0) on the studio plinth!
    const box = new THREE.Box3().setFromObject(built.group);
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    built.group.position.set(-center.x, -center.y, 0);

    rootGroup.add(built.group);
    builtRef.current = built;
    setStats({
      drawCalls: built.stats.drawCalls,
      triangles: built.stats.triangles,
    });

    if (controls && cameraRef.current) {
      if (activeConcept.roofs && activeConcept.roofs.length > 0) {
        // Low-rise residential: frame the house + its garden, not the 100 m+ legal envelope.
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        const grow = (x: number, y: number, r: number) => {
          minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r);
          minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r);
        };
        for (const r of activeConcept.roofs) grow(r.center[0], r.center[1], Math.hypot(r.widthM, r.depthM) / 2);
        for (const sf of activeConcept.siteFeatures ?? []) {
          if (sf.kind !== "driveway") grow(sf.center[0], sf.center[1], Math.hypot(sf.widthM, sf.depthM) / 2);
        }
        const hx = (minX + maxX) / 2 - center.x;
        const hy = (minY + maxY) / 2 - center.y;
        const span = Math.max(maxX - minX, maxY - minY, activeConcept.topHeightM * 2);
        const targetZ = Math.max(2.5, activeConcept.topHeightM * 0.35);
        const dist = Math.max(30, span * 1.25);
        controls.target.set(hx, hy, targetZ);
        cameraRef.current.position.set(hx + dist * 0.68, hy - dist * 0.82, targetZ + dist * 0.5);
      } else {
        const targetZ = Math.max(8, activeConcept.topHeightM * 0.44);
        const maxDim = Math.max(activeConcept.topHeightM, size.x * 0.9, size.y * 0.9);
        const dist = Math.max(105, maxDim * 1.95);
        controls.target.set(0, 0, targetZ);
        cameraRef.current.position.set(dist * 0.68, -dist * 0.82, targetZ + dist * 0.44);
      }
      controls.update();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    result,
    activeConcept,
    activeConceptIndex,
    showEnvelope,
    showSkyPlane,
    showFoliage,
  ]);

  // Zero-rebuild (<0.05ms) uniform updates for palette, sun time, and section-cut!
  useEffect(() => {
    builtRef.current?.updateUniforms({
      palette,
      hourOfDay,
      clipHeightM: sectionCutM >= maxH ? 999 : sectionCutM,
    });

    const sun = computeSunState(hourOfDay);
    if (sunLightRef.current) {
      sunLightRef.current.position.copy(sun.sunDir).multiplyScalar(180);
      sunLightRef.current.color.copy(sun.sunColor);
    }
    if (hemiLightRef.current) {
      hemiLightRef.current.color.copy(sun.skyColor);
    }
    if (sceneRef.current) {
      const duskBg = new THREE.Color(0x161b26);
      const dayBg = new THREE.Color(0xf0efe9);
      const goldenBg = new THREE.Color(0xece0d4);
      const targetBg =
        sun.duskFactor > 0.35
          ? dayBg.clone().lerp(duskBg, sun.duskFactor)
          : hourOfDay >= 16.2 && hourOfDay <= 18.0
            ? goldenBg
            : dayBg;
      sceneRef.current.background = targetBg;
    }
  }, [palette, hourOfDay, sectionCutM, maxH]);

  return (
    <div
      className="relative flex-1 h-full min-h-[360px] bg-[#F0EFE9] overflow-hidden"
      data-testid="isolated-turntable-3d"
    >
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {webglError && (
        <div className="absolute inset-0 z-30 bg-[#F4F3EE]/95 flex items-center justify-center p-6">
          <div className="border-2 border-[#0E0E0E] bg-[#FAF9F5] p-5 max-w-md w-full shadow-[5px_5px_0px_#0E0E0E] space-y-3">
            <p className="font-mono text-xs font-bold uppercase text-[#D92B2B]">
              WEBGL CONTEXT UNAVAILABLE
            </p>
            <p className="text-sm text-[#57554F]">{webglError}</p>
            <Button size="sm" variant="accent" onClick={onExitTurntable}>
              <MapIcon className="w-3.5 h-3.5" /> RETURN TO 3D CITY MAP
            </Button>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <div className="absolute top-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2">
          <Button size="sm" variant="accent" onClick={onExitTurntable} data-testid="exit-turntable-btn">
            <MapIcon className="w-3.5 h-3.5" /> BACK TO 3D CITY MAP
          </Button>
          <Badge variant="default" className="text-[11px] py-1 px-2.5">
            ISOLATED 3D TURNTABLE · {activeConcept.name.toUpperCase()}
          </Badge>
        </div>

        <div className="pointer-events-auto flex flex-wrap gap-1.5">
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
            variant={showFoliage ? "default" : "outline"}
            onClick={onToggleFoliage}
          >
            <Trees className="w-3.5 h-3.5" /> FOLIAGE
          </Button>
          <Button
            size="sm"
            variant={undergroundXRay ? "accent" : "outline"}
            onClick={() => setUndergroundXRay((v) => !v)}
            data-testid="turntable-underground-btn"
          >
            <Layers className="w-3.5 h-3.5" /> {undergroundXRay ? "X-RAY B1-B3 ON" : "UNDERGROUND"}
          </Button>
          <Button
            size="sm"
            variant={autoRotate ? "default" : "outline"}
            onClick={() => setAutoRotate((v) => !v)}
          >
            <RotateCw className="w-3.5 h-3.5" /> {autoRotate ? "ORBIT ON" : "ORBIT OFF"}
          </Button>
        </div>
      </div>

      {/* Bottom Floating Architectural Inspection Dock */}
      <div className="absolute bottom-3 left-3 right-3 z-10 flex flex-wrap items-end justify-between gap-3 pointer-events-none">
        <div className="pointer-events-auto border-2 border-[#0E0E0E] bg-[#FAF9F5]/95 px-4 py-3 flex flex-wrap items-center gap-5 shadow-[4px_4px_0px_#0E0E0E]">
          {/* Material Palette Switcher */}
          <div className="flex flex-col gap-1">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#57554F]">
              FACADE PALETTE
            </span>
            <div className="flex gap-1">
              {(
                [
                  ["tropical_modern", "TROPICAL"],
                  ["brutalist_concrete", "BRUTALIST"],
                  ["glass_tower", "GLASS"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => onChangePalette(id)}
                  className={`px-2 py-1 font-mono text-[10px] font-bold border-2 border-[#0E0E0E] transition-colors ${
                    palette === id
                      ? "bg-[#0E0E0E] text-[#FAF9F5]"
                      : "bg-[#FAF9F5] text-[#0E0E0E] hover:bg-[#E7E5DD]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Sun Time-of-Day */}
          <div className="w-36 flex flex-col gap-1.5">
            <div className="flex items-center justify-between font-mono text-[10px] font-bold uppercase text-[#57554F]">
              <span className="flex items-center gap-1">
                <Sun className="w-3 h-3" /> SUN
              </span>
              <span className="text-[#0E0E0E]">{formatHour(hourOfDay)}</span>
            </div>
            <Slider
              min={7}
              max={20}
              step={0.25}
              value={[hourOfDay]}
              onValueChange={([v]) => onChangeHour(v)}
            />
          </div>

          {/* Live Horizontal Section Cut */}
          <div className="w-40 flex flex-col gap-1.5">
            <div className="flex items-center justify-between font-mono text-[10px] font-bold uppercase text-[#57554F]">
              <span>SECTION CUT</span>
              <span className="text-[#D92B2B]">
                {sectionCutM >= maxH ? "FULL" : `${sectionCutM.toFixed(0)} M`}
              </span>
            </div>
            <Slider
              min={4}
              max={maxH}
              step={1}
              value={[Math.min(maxH, sectionCutM)]}
              onValueChange={([v]) => setSectionCutM(v)}
            />
          </div>
        </div>

        <Badge variant="default" className="text-[11px] py-1 px-2.5 pointer-events-auto">
          360° DRAG ORBIT · SCROLL ZOOM · {stats.drawCalls} DRAWS · {stats.triangles.toLocaleString("en-US")} TRIS
        </Badge>
      </div>
    </div>
  );
}

"use client";

import React, { useEffect, useRef } from "react";
import type { ConceptStrategy } from "@/engine/types";

/**
 * Low-poly turntable silhouettes for the 8 concept typologies.
 *
 * - Canvas 2D orthographic projection, flat Lambert shading, painter's sort: no WebGL contexts.
 * - ONE shared requestAnimationFrame ticker drives every icon; off-screen icons are skipped
 *   (IntersectionObserver) and `prefers-reduced-motion` freezes them at a 3/4 view.
 */

type Kind = "wall" | "roof" | "glass" | "water" | "slab";
type Prim =
  | { t: "box"; x: number; y: number; z: number; w: number; d: number; h: number; k?: Kind }
  | { t: "hip"; x: number; y: number; z: number; w: number; d: number; h: number }
  | { t: "flat"; x: number; y: number; z: number; w: number; d: number; h: number; k: Kind };

const box = (x: number, y: number, z: number, w: number, d: number, h: number, k: Kind = "wall"): Prim => ({ t: "box", x, y, z, w, d, h, k });
const hip = (x: number, y: number, z: number, w: number, d: number, h: number): Prim => ({ t: "hip", x, y, z, w, d, h });
const flat = (x: number, y: number, z: number, w: number, d: number, h: number, k: Kind): Prim => ({ t: "flat", x, y, z, w, d, h, k });

export const TYPOLOGY_ICON_SPECS: Record<ConceptStrategy, Prim[]> = {
  max_yield: [box(0, 0, 0, 10, 8, 3.2), box(0, 0.5, 3.2, 5.2, 5.2, 14, "glass"), box(0, 0.5, 17.2, 2.6, 2.6, 1.4)],
  terraced_courtyard: [
    box(0, 0, 0, 9.5, 8, 3),
    box(-0.7, 0.6, 3, 5.6, 5, 4, "glass"),
    box(0.7, -0.6, 7, 5.6, 5, 4, "glass"),
    box(-0.7, -0.6, 11, 5.6, 5, 4, "glass"),
    box(0.7, 0.6, 15, 5, 4.4, 3, "glass"),
  ],
  twin_skybridge: [
    box(0, 0, 0, 11.5, 7, 3),
    box(-3.4, 0, 3, 3.8, 5, 13, "glass"),
    box(3.4, 0, 3, 3.8, 5, 10.5, "glass"),
    box(0, 0, 11, 3.0, 2.2, 1.3),
  ],
  sub_threshold: [
    box(-4.2, 0, 0, 2.8, 9.5, 6.2),
    box(4.2, 0, 0, 2.8, 9.5, 6.2),
    box(0, 3.35, 0, 5.6, 2.8, 6.2),
    flat(0, -1, 0, 4.2, 4.6, 0.15, "water"),
  ],
  small_house: [
    box(0, 0.6, 0, 6.2, 5, 4.8),
    hip(0, 0.6, 4.8, 7.4, 6.2, 2.5),
    box(4.4, -0.2, 0, 3.0, 3.0, 2.5),
    hip(4.4, -0.2, 2.5, 3.8, 3.8, 1.3),
    flat(-1.4, -3.4, 0, 2.6, 2.4, 2.4, "slab"),
  ],
  large_house: [
    box(-1.6, 1.4, 0, 9.4, 5, 5.2),
    hip(-1.6, 1.4, 5.2, 10.6, 6.2, 2.3),
    box(2.9, -2.6, 0, 4.2, 5.2, 5.2),
    hip(2.9, -2.6, 5.2, 5.4, 6.4, 2.1),
    flat(-3.6, -2.8, 0, 5.2, 2.2, 0.18, "water"),
  ],
  estate_mansion: [
    box(0, 0, 0, 8.4, 5.6, 6.6),
    hip(0, 0, 6.6, 9.8, 7, 3.6),
    box(-6.4, -0.8, 0, 4.4, 4, 5.6),
    hip(-6.4, -0.8, 5.6, 5.4, 5, 2.4),
    box(6.4, -0.8, 0, 4.4, 4, 5.6),
    hip(6.4, -0.8, 5.6, 5.4, 5, 2.4),
    flat(0, 5.4, 0, 8.6, 1.6, 0.18, "water"),
    hip(5.6, 5.4, 1.6, 2.4, 2.4, 2.2),
  ],
  garden_apartments: [
    box(0, -3.6, 0, 12.5, 3.4, 7.6),
    flat(0, -3.6, 7.6, 13.3, 4.2, 0.35, "slab"),
    box(0, 3.6, 0, 12.5, 3.4, 7.6),
    flat(0, 3.6, 7.6, 13.3, 4.2, 0.35, "slab"),
    flat(0, 0, 0, 6, 1.6, 0.18, "water"),
  ],
};

interface Face {
  pts: Array<[number, number, number]>;
  n: [number, number, number];
  kind: Kind;
}

function facesOf(spec: Prim[]): { faces: Face[]; radius: number; zMax: number } {
  const faces: Face[] = [];
  let radius = 0;
  let zMax = 0;
  const push = (pts: Array<[number, number, number]>, kind: Kind, inside: [number, number, number]) => {
    const [a, b, c] = pts;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n: [number, number, number] = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    n = [n[0] / l, n[1] / l, n[2] / l];
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const cz = pts.reduce((s, p) => s + p[2], 0) / pts.length;
    if (n[0] * (cx - inside[0]) + n[1] * (cy - inside[1]) + n[2] * (cz - inside[2]) < 0) {
      n = [-n[0], -n[1], -n[2]];
    }
    faces.push({ pts, n, kind });
    for (const p of pts) {
      radius = Math.max(radius, Math.hypot(p[0], p[1]));
      zMax = Math.max(zMax, p[2]);
    }
  };
  for (const p of spec) {
    const x0 = p.x - p.w / 2, x1 = p.x + p.w / 2, y0 = p.y - p.d / 2, y1 = p.y + p.d / 2;
    const z0 = p.z, z1 = p.z + p.h;
    const inside: [number, number, number] = [p.x, p.y, (z0 + z1) / 2];
    if (p.t === "box" || p.t === "flat") {
      const k: Kind = p.k ?? "wall";
      const topKind: Kind = k === "glass" ? "slab" : k;
      push([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], topKind, inside);
      push([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], k, inside);
      push([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], k, inside);
      push([[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]], k, inside);
      push([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], k, inside);
    } else {
      const along = p.w >= p.d;
      const half = (along ? p.d : p.w) / 2;
      const rh = Math.max(0, (along ? p.w : p.d) / 2 - half);
      const r0: [number, number, number] = along ? [p.x - rh, p.y, z1] : [p.x, p.y - rh, z1];
      const r1: [number, number, number] = along ? [p.x + rh, p.y, z1] : [p.x, p.y + rh, z1];
      const c0: [number, number, number] = [x0, y0, z0];
      const c1: [number, number, number] = [x1, y0, z0];
      const c2: [number, number, number] = [x1, y1, z0];
      const c3: [number, number, number] = [x0, y1, z0];
      const inR: [number, number, number] = [p.x, p.y, z0 - 0.01];
      if (along) {
        push([c0, c1, r1, r0], "roof", inR);
        push([c2, c3, r0, r1], "roof", inR);
        push([c1, c2, r1], "roof", inR);
        push([c3, c0, r0], "roof", inR);
      } else {
        push([c1, c2, r1, r0], "roof", inR);
        push([c3, c0, r0, r1], "roof", inR);
        push([c0, c1, r0], "roof", inR);
        push([c2, c3, r1], "roof", inR);
      }
    }
  }
  return { faces, radius, zMax };
}

const PALETTES = {
  idle: { wall: "#E9E6DE", glass: "#AFC0CB", roof: "#C2553A", water: "#3FB6C8", slab: "#F6F4EE", stroke: "#0E0E0E", bg: null as string | null },
  active: { wall: "#F4F3EE", glass: "#C9D8E2", roof: "#E0603F", water: "#53CADB", slab: "#FFFFFF", stroke: "#0E0E0E", bg: null as string | null },
  disabled: { wall: "#D8D5CD", glass: "#D0CEC7", roof: "#C7C3BA", water: "#CFCBC2", slab: "#E2DFD8", stroke: "#A29E95", bg: null as string | null },
};

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * k));
  const b = Math.min(255, Math.round((n & 255) * k));
  return `rgb(${r},${g},${b})`;
}

const EL = (30 * Math.PI) / 180;
const SIN_EL = Math.sin(EL);
const COS_EL = Math.cos(EL);
const LIGHT = (() => {
  const l = [-0.45, -0.55, 0.85];
  const m = Math.hypot(...l);
  return [l[0] / m, l[1] / m, l[2] / m];
})();

function draw(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  geo: ReturnType<typeof facesOf>,
  yaw: number,
  pal: (typeof PALETTES)["idle"]
) {
  ctx.clearRect(0, 0, w, h);
  const R = Math.max(1, geo.radius);
  const scale = Math.min(w / (2.15 * R), h / (2.15 * R * SIN_EL + geo.zMax * COS_EL * 1.08));
  const midSy = (-geo.zMax * COS_EL) / 2;
  const ox = w / 2;
  const oy = h / 2 - midSy * scale;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const items: Array<{ d: number; pts: Array<[number, number]>; fill: string }> = [];
  for (const f of geo.faces) {
    // Rotate normal by yaw and test against the camera direction (0, -cosEl, sinEl).
    const nx = f.n[0] * cy - f.n[1] * sy;
    const ny = f.n[0] * sy + f.n[1] * cy;
    const nz = f.n[2];
    if (-ny * COS_EL + nz * SIN_EL <= 0.001) continue;
    let depth = 0;
    const pts: Array<[number, number]> = f.pts.map((p) => {
      const xr = p[0] * cy - p[1] * sy;
      const yr = p[0] * sy + p[1] * cy;
      depth += yr * COS_EL - p[2] * SIN_EL;
      return [ox + xr * scale, oy + (yr * SIN_EL - p[2] * COS_EL) * scale];
    });
    depth /= f.pts.length;
    const lambert = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
    items.push({ d: depth, pts, fill: shade(pal[f.kind], 0.62 + 0.45 * lambert) });
  }
  items.sort((a, b) => b.d - a.d);
  ctx.lineJoin = "round";
  ctx.lineWidth = 0.75;
  ctx.strokeStyle = pal.stroke;
  for (const it of items) {
    ctx.beginPath();
    ctx.moveTo(it.pts[0][0], it.pts[0][1]);
    for (let i = 1; i < it.pts.length; i++) ctx.lineTo(it.pts[i][0], it.pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = it.fill;
    ctx.fill();
    ctx.stroke();
  }
}

// --- One shared ticker for all icons ---------------------------------------------------------
type Tick = (tSec: number) => void;
const subscribers = new Set<Tick>();
let rafId = 0;
function loop(ts: number) {
  const t = ts / 1000;
  subscribers.forEach((fn) => fn(t));
  rafId = subscribers.size > 0 ? requestAnimationFrame(loop) : 0;
}
function subscribe(fn: Tick): () => void {
  subscribers.add(fn);
  if (!rafId) rafId = requestAnimationFrame(loop);
  return () => {
    subscribers.delete(fn);
  };
}

const ROTATION_RAD_PER_SEC = 0.42; // one turn every ~15 s
const geoCache = new Map<ConceptStrategy, ReturnType<typeof facesOf>>();

export function TypologyIcon({
  id,
  state,
  width = 64,
  height = 54,
  phase = 0,
}: {
  id: ConceptStrategy;
  state: "idle" | "active" | "disabled";
  width?: number;
  height?: number;
  phase?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    let geo = geoCache.get(id);
    if (!geo) {
      geo = facesOf(TYPOLOGY_ICON_SPECS[id]);
      geoCache.set(id, geo);
    }
    const pal = PALETTES[state];
    const restYaw = -0.62 + phase * 0.05;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    canvas.dataset.rotating = String(!(reduced || state === "disabled"));
    draw(ctx, width, height, geo, restYaw, pal);
    if (reduced || state === "disabled") return;

    let visible = true;
    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            visible = entries.some((e) => e.isIntersecting);
          })
        : null;
    io?.observe(canvas);
    const unsub = subscribe((t) => {
      if (!visible) return;
      const yaw = restYaw + t * ROTATION_RAD_PER_SEC;
      draw(ctx, width, height, geo!, yaw, pal);
      canvas.dataset.yaw = yaw.toFixed(3);
    });
    return () => {
      unsub();
      io?.disconnect();
    };
  }, [id, state, width, height, phase]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid={`typology-icon-${id}`}
      style={{ width, height }}
      className="block pointer-events-none"
    />
  );
}

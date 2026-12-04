import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { googleMapsUrlForPlot, parseGoogleMapsQuery, plotPinLngLat } from "../gmaps";
import { pointInPolygon, pointToSegmentDistance, polygonArea } from "../geo";
import { roundBuildingFeatureForDisplay, roundRingCorners } from "../rounding";
import { PRESET_PLOTS, METROPOLITAN_BANGKOK_SITES } from "../presets";
import type { LngLat, Vec2 } from "../types";

const M_LAT = 110574;
function clearanceM(pin: LngLat, ring: LngLat[]): number {
  const kx = 111320 * Math.cos((pin[1] * Math.PI) / 180);
  const toM = (p: LngLat): Vec2 => [(p[0] - pin[0]) * kx, (p[1] - pin[1]) * M_LAT];
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) {
    d = Math.min(d, pointToSegmentDistance([0, 0], toM(ring[i]), toM(ring[(i + 1) % ring.length])));
  }
  return d;
}

describe("Google Maps plot hand-off", () => {
  const parcels = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), "server-data/bma-parcels-taopoon.geojson"), "utf-8")
  ) as GeoJSON.FeatureCollection;

  it("places the pin strictly inside every one of the 2,833 surveyed BMA parcels and round-trips the URL to <1 cm", () => {
    let checked = 0;
    let minClear = Infinity;
    for (const f of parcels.features) {
      if (f.geometry?.type !== "Polygon") continue;
      const raw = f.geometry.coordinates[0] as LngLat[];
      const ring = raw.slice(0, -1);
      const { url, pin } = googleMapsUrlForPlot(raw);
      expect(pointInPolygon(pin, ring)).toBe(true);
      const parsed = parseGoogleMapsQuery(url)!;
      // 7 decimals: |error| <= 5e-8 deg ~ 0.55 cm
      expect(Math.abs(parsed[0] - pin[0])).toBeLessThanOrEqual(5.1e-8);
      expect(Math.abs(parsed[1] - pin[1])).toBeLessThanOrEqual(5.1e-8);
      expect(pointInPolygon(parsed, ring)).toBe(true);
      expect(url.startsWith("https://www.google.com/maps/search/?api=1&query=")).toBe(true);
      minClear = Math.min(minClear, clearanceM(pin, ring));
      checked++;
    }
    expect(checked).toBe(2833);
    // Even the thinnest sliver parcel keeps the pin off its boundary line
    expect(minClear).toBeGreaterThan(0.05);
  });

  it("keeps the pin inside concave plots where the centroid falls outside", () => {
    // U-shaped plot ~60 x 45 m: the vertex centroid lies in the open notch
    const o: LngLat = [100.5326, 13.8068];
    const m = (x: number, y: number): LngLat => [o[0] + x / (111320 * Math.cos((o[1] * Math.PI) / 180)), o[1] + y / M_LAT];
    const u: LngLat[] = [m(0, 0), m(60, 0), m(60, 45), m(42, 45), m(42, 8), m(18, 8), m(18, 45), m(0, 45)];
    const cx = u.reduce((s, p) => s + p[0], 0) / u.length;
    const cy = u.reduce((s, p) => s + p[1], 0) / u.length;
    expect(pointInPolygon([cx, cy], u)).toBe(false);
    const pin = plotPinLngLat(u);
    expect(pointInPolygon(pin, u)).toBe(true);
    expect(clearanceM(pin, u)).toBeGreaterThan(3);
  });

  it("produces an inside pin for every preset and metropolitan site", () => {
    for (const p of [...PRESET_PLOTS, ...METROPOLITAN_BANGKOK_SITES]) {
      const pin = plotPinLngLat(p.polygonLngLat);
      expect(pointInPolygon(pin, p.polygonLngLat)).toBe(true);
    }
  });
});

describe("Presentation corner rounding", () => {
  const sq: Vec2[] = [[0, 0], [30, 0], [30, 30], [0, 30]];

  it("rounds convex corners with a tiny area loss and never leaves the original footprint", () => {
    const r = roundRingCorners(sq, 1.6, { convexOnly: true });
    expect(r.length).toBe(4 * 4);
    const loss = polygonArea(sq) - polygonArea(r);
    expect(loss).toBeGreaterThan(0);
    expect(loss).toBeLessThan(0.005 * polygonArea(sq));
    for (const p of r) {
      const inside = pointInPolygon([p[0] * 0.9999 + 15 * 0.0001, p[1] * 0.9999 + 15 * 0.0001], sq);
      expect(inside).toBe(true);
    }
  });

  it("leaves reflex corners sharp in convexOnly mode so L-shaped plates stay inside their legal outline", () => {
    const L: Vec2[] = [[0, 0], [20, 0], [20, 8], [8, 8], [8, 20], [0, 20]];
    const r = roundRingCorners(L, 1.0, { convexOnly: true });
    expect(r.length).toBe(L.length * 4);
    // The reflex corner (8, 8) is kept exactly
    expect(r.filter((p) => p[0] === 8 && p[1] === 8).length).toBe(4);
  });

  it("rounds only >=23 m BMA buildings for display and keeps the ring closed", () => {
    const f = (h: number): GeoJSON.Feature => ({
      type: "Feature",
      properties: { h },
      geometry: {
        type: "Polygon",
        coordinates: [[[100.53, 13.8], [100.5303, 13.8], [100.5303, 13.8003], [100.53, 13.8003], [100.53, 13.8]]],
      },
    });
    const low = f(12);
    expect(roundBuildingFeatureForDisplay(low)).toBe(low);
    const tall = roundBuildingFeatureForDisplay(f(80));
    const ring = (tall.geometry as GeoJSON.Polygon).coordinates[0];
    expect(ring.length).toBe(4 * 4 + 1);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });
});

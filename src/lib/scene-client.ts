/**
 * Client-side decoder for signed, XOR-masked, gzip-compressed binary scene frames
 * served from /api/scene-pack (keeps raw GIS files strictly server-only!).
 */
let cachedToken: string | null = null;
let cachedTokenExp = 0;

async function getSceneToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedTokenExp) {
    return cachedToken;
  }
  const res = await fetch("/api/scene-token", { credentials: "same-origin" });
  if (!res.ok) throw new Error(`Scene token error: ${res.status}`);
  const data = (await res.json()) as { token: string; ttlSec: number };
  cachedToken = data.token;
  cachedTokenExp = Date.now() + Math.max(30, (data.ttlSec || 300) - 30) * 1000;
  return cachedToken;
}

export async function fetchProtectedSceneLayer<T = GeoJSON.FeatureCollection>(
  layer:
    | "zoning2556"
    | "zoningDraft4"
    | "parcels"
    | "buildings"
    | "roads"
    | "roadCurbs"
    | "mobility"
    | "elevated"
    | "underground"
    | "busStops"
    | "transit"
    | "metroZoning"
    | "metroTransit"
    | "cbdBuildings"
): Promise<T | null> {
  try {
    const token = await getSceneToken();
    const res = await fetch(`/api/scene-pack?layer=${encodeURIComponent(layer)}`, {
      credentials: "same-origin",
      headers: { "x-scene-token": token },
    });
    if (!res.ok) return null;

    const buf = new Uint8Array(await res.arrayBuffer());
    // Verify BK3D magic header
    if (
      buf.length < 37 ||
      buf[0] !== 0x42 ||
      buf[1] !== 0x4b ||
      buf[2] !== 0x33 ||
      buf[3] !== 0x44
    ) {
      return null;
    }

    const mask = buf.subarray(4, 36);
    const gz = new Uint8Array(buf.length - 36);
    for (let i = 0; i < gz.length; i++) {
      gz[i] = buf[36 + i] ^ mask[i & 31];
    }

    // Native browser Web Streams gzip inflate (zero bundle overhead)
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([gz]).stream().pipeThrough(ds);
    const text = await new Response(stream).text();
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/**
 * Streams a live 550m x 550m tile of authoritative BMA BUILDING_2569 measured-height
 * buildings for ANY district across all 50 districts of Greater Bangkok via /api/bangkok-stream.
 */
export async function fetchBangkokBuildingTile(
  gx: number,
  gy: number
): Promise<GeoJSON.FeatureCollection | null> {
  try {
    const token = await getSceneToken();
    const res = await fetch(`/api/bangkok-stream?gx=${gx}&gy=${gy}`, {
      credentials: "same-origin",
      headers: { "x-scene-token": token },
    });
    if (!res.ok) return null;

    const buf = new Uint8Array(await res.arrayBuffer());
    if (
      buf.length < 37 ||
      buf[0] !== 0x42 ||
      buf[1] !== 0x4b ||
      buf[2] !== 0x33 ||
      buf[3] !== 0x44
    ) {
      return null;
    }

    const mask = buf.subarray(4, 36);
    const gz = new Uint8Array(buf.length - 36);
    for (let i = 0; i < gz.length; i++) {
      gz[i] = buf[36 + i] ^ mask[i & 31];
    }

    const ds = new DecompressionStream("gzip");
    const stream = new Blob([gz]).stream().pipeThrough(ds);
    const text = await new Response(stream).text();
    return JSON.parse(text) as GeoJSON.FeatureCollection;
  } catch {
    return null;
  }
}

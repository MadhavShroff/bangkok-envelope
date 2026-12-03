/**
 * Client-side decoder for signed, XOR-masked, gzip-compressed binary scene frames
 * served from /api/scene-pack and /api/bangkok-stream.
 * Deduplicates concurrent token requests and recovers automatically from HTTP 403 token rotations.
 */
let cachedToken: string | null = null;
let cachedTokenExp = 0;
let inFlightToken: Promise<string> | null = null;

export function clearCachedSceneToken(): void {
  cachedToken = null;
  cachedTokenExp = 0;
}

async function getSceneToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedToken && Date.now() < cachedTokenExp) {
    return cachedToken;
  }
  if (!forceRefresh && inFlightToken) {
    return inFlightToken;
  }

  const req = (async () => {
    const res = await fetch("/api/scene-token", { credentials: "same-origin" });
    if (!res.ok) throw new Error(`Scene token error: ${res.status}`);
    const data: unknown = await res.json();
    if (
      !data ||
      typeof data !== "object" ||
      typeof (data as { token?: unknown }).token !== "string"
    ) {
      throw new Error("Invalid scene token payload");
    }
    const token = (data as { token: string }).token;
    const ttlSec =
      typeof (data as { ttlSec?: unknown }).ttlSec === "number"
        ? (data as { ttlSec: number }).ttlSec
        : 300;
    cachedToken = token;
    cachedTokenExp = Date.now() + Math.max(30, ttlSec - 30) * 1000;
    return token;
  })();

  inFlightToken = req;
  try {
    return await req;
  } finally {
    if (inFlightToken === req) {
      inFlightToken = null;
    }
  }
}

async function fetchWithSceneToken(url: string): Promise<Response> {
  const token = await getSceneToken(false);
  let res = await fetch(url, {
    credentials: "same-origin",
    headers: { "x-scene-token": token },
  });
  // Recover once on 403 (e.g. server restart rotating ephemeral signing secret)
  if (res.status === 403) {
    clearCachedSceneToken();
    const freshToken = await getSceneToken(true);
    res = await fetch(url, {
      credentials: "same-origin",
      headers: { "x-scene-token": freshToken },
    });
  }
  return res;
}

async function decodeBk3dFrame<T>(res: Response): Promise<T | null> {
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
    const res = await fetchWithSceneToken(
      `/api/scene-pack?layer=${encodeURIComponent(layer)}`
    );
    if (!res.ok) return null;
    return await decodeBk3dFrame<T>(res);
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
    const res = await fetchWithSceneToken(`/api/bangkok-stream?gx=${gx}&gy=${gy}`);
    if (!res.ok) return null;
    return await decodeBk3dFrame<GeoJSON.FeatureCollection>(res);
  } catch {
    return null;
  }
}

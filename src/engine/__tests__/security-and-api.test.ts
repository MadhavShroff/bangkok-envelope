import zlib from "zlib";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  buildProtectedBinaryFrame,
  createLruCache,
  createRateLimiter,
  getClientIp,
  isPngBuffer,
  mintSceneToken,
  packJsonAsProtectedFrame,
  parseStrictIntParam,
  verifySameOriginRequest,
  verifySceneToken,
} from "@/lib/scene-security";
import { GET as getSceneToken } from "@/app/api/scene-token/route";
import { GET as getScenePack } from "@/app/api/scene-pack/route";
import { GET as getBangkokStream } from "@/app/api/bangkok-stream/route";
import { GET as getTerrainTile } from "@/app/api/terrain-tile/route";
import { GET as getBmaMapTile } from "@/app/api/bma-map-tile/route";
import { GET as getKartaView } from "@/app/api/kartaview/route";

function makeReq(url: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, { headers });
}

function sameOriginHeaders(ip = "198.51.100.42"): Record<string, string> {
  return {
    host: "localhost:3456",
    origin: "http://localhost:3456",
    referer: "http://localhost:3456/",
    "sec-fetch-site": "same-origin",
    "x-real-ip": ip,
  };
}

function decodeBk3d(bytes: Uint8Array): unknown {
  expect(bytes[0]).toBe(0x42);
  expect(bytes[1]).toBe(0x4b);
  expect(bytes[2]).toBe(0x33);
  expect(bytes[3]).toBe(0x44);
  const mask = bytes.subarray(4, 36);
  const gz = Buffer.alloc(bytes.length - 36);
  for (let i = 0; i < gz.length; i++) {
    gz[i] = bytes[36 + i] ^ mask[i & 31];
  }
  return JSON.parse(zlib.gunzipSync(gz).toString("utf-8"));
}

describe("Scene Security Utilities & API Route Hardening", () => {
  it("mints and verifies HMAC scene tokens while rejecting tampering, IP mismatch, expiry, and future skew", () => {
    const ip = "203.0.113.10";
    const token = mintSceneToken(ip);
    expect(verifySceneToken(token, ip)).toBe(true);
    expect(verifySceneToken(token, "203.0.113.11")).toBe(false);
    expect(verifySceneToken(null, ip)).toBe(false);
    expect(verifySceneToken("toString", ip)).toBe(false);
    expect(verifySceneToken(`${token}00`, ip)).toBe(false);

    // Tampered last hex char
    const last = token.endsWith("a") ? "b" : "a";
    expect(verifySceneToken(`${token.slice(0, -1)}${last}`, ip)).toBe(false);

    // Expired timestamp (10 minutes ago)
    const parts = token.split(".");
    const oldTs = (Date.now() - 10 * 60 * 1000).toString(36);
    expect(verifySceneToken(`${oldTs}.${parts[1]}.${parts[2]}`, ip)).toBe(false);

    // Future timestamp (+2 minutes)
    const futureTs = (Date.now() + 2 * 60 * 1000).toString(36);
    expect(verifySceneToken(`${futureTs}.${parts[1]}.${parts[2]}`, ip)).toBe(false);
  });

  it("enforces strict URL host equality in verifySameOriginRequest and blocks substring/same-site bypasses", () => {
    // Valid browser same-origin request
    expect(
      verifySameOriginRequest(
        makeReq("http://localhost:3456/api/scene-token", sameOriginHeaders())
      )
    ).toBe(true);

    // Substring origin bypass: http://localhost:3456.evil.tld
    expect(
      verifySameOriginRequest(
        makeReq("http://localhost:3456/api/scene-token", {
          host: "localhost:3456",
          origin: "http://localhost:3456.evil.tld",
          "sec-fetch-site": "same-origin",
        })
      )
    ).toBe(false);

    // Substring referer bypass: https://evil.tld/?next=http://localhost:3456
    expect(
      verifySameOriginRequest(
        makeReq("http://localhost:3456/api/scene-token", {
          host: "localhost:3456",
          referer: "https://evil.tld/?next=http://localhost:3456",
        })
      )
    ).toBe(false);

    // Rejects same-site and cross-site fetch metadata
    expect(
      verifySameOriginRequest(
        makeReq("http://localhost:3456/api/scene-token", {
          host: "localhost:3456",
          origin: "http://localhost:3456",
          "sec-fetch-site": "same-site",
        })
      )
    ).toBe(false);
    expect(
      verifySameOriginRequest(
        makeReq("http://localhost:3456/api/scene-token", {
          host: "localhost:3456",
          "sec-fetch-site": "cross-site",
        })
      )
    ).toBe(false);

    // Blocks naked curl with no browser fetch headers
    expect(
      verifySameOriginRequest(
        makeReq("http://localhost:3456/api/scene-token", { host: "localhost:3456" })
      )
    ).toBe(false);
  });

  it("extracts client IP safely from proxy headers and ignores spoofed leftmost X-Forwarded-For", () => {
    expect(
      getClientIp(
        makeReq("http://localhost:3456/api/scene-token", {
          "x-forwarded-for": "1.2.3.4, 198.51.100.7",
        })
      )
    ).toBe("198.51.100.7");

    expect(
      getClientIp(
        makeReq("http://localhost:3456/api/scene-token", {
          "x-real-ip": "203.0.113.5",
          "x-forwarded-for": "1.2.3.4",
        })
      )
    ).toBe("203.0.113.5");

    expect(
      getClientIp(
        makeReq("http://localhost:3456/api/scene-token", {
          "x-real-ip": "../../etc/passwd",
          "x-forwarded-for": "not-an-ip-at-all!",
        })
      )
    ).toBe("local");
  });

  it("caps rate-limiter memory under rotating IPs and enforces per-IP ceilings", () => {
    const limiter = createRateLimiter(3, 60_000, 10);
    expect(limiter.allow("10.0.0.1")).toBe(true);
    expect(limiter.allow("10.0.0.1")).toBe(true);
    expect(limiter.allow("10.0.0.1")).toBe(true);
    expect(limiter.allow("10.0.0.1")).toBe(false);

    for (let i = 0; i < 50; i++) {
      limiter.allow(`192.0.2.${i}`);
    }
    expect(limiter.size()).toBeLessThanOrEqual(10);
  });

  it("refreshes MRU on cache hit and deduplicates concurrent in-flight fetches", async () => {
    const cache = createLruCache<string>(2, 60_000);
    cache.set("a", "alpha");
    cache.set("b", "beta");
    // Touch "a" so "b" becomes LRU
    expect(cache.get("a")).toBe("alpha");
    cache.set("c", "gamma");
    expect(cache.get("a")).toBe("alpha");
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")).toBe("gamma");

    // In-flight deduplication
    let calls = 0;
    const fetcher = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 15));
      return "computed-once";
    };
    const results = await Promise.all([
      cache.getOrFetch("shared", fetcher),
      cache.getOrFetch("shared", fetcher),
      cache.getOrFetch("shared", fetcher),
      cache.getOrFetch("shared", fetcher),
    ]);
    expect(calls).toBe(1);
    expect(results.every((r) => r.value === "computed-once")).toBe(true);

    const second = await cache.getOrFetch("shared", fetcher);
    expect(second.hit).toBe(true);
    expect(calls).toBe(1);
  });

  it("strictly parses integers, rejects prototype-chain layer keys, and round-trips BK3D frames", () => {
    expect(parseStrictIntParam(null)).toBeNull();
    expect(parseStrictIntParam("")).toBeNull();
    expect(parseStrictIntParam("   ")).toBeNull();
    expect(parseStrictIntParam("1.5")).toBeNull();
    expect(parseStrictIntParam("1e3")).toBeNull();
    expect(parseStrictIntParam("abc")).toBeNull();
    expect(parseStrictIntParam("0")).toBe(0);
    expect(parseStrictIntParam("-14")).toBe(-14);
    expect(parseStrictIntParam("12345")).toBe(12345);

    // Prototype pollution / Object.prototype keys must return null (never throw!)
    expect(buildProtectedBinaryFrame("toString")).toBeNull();
    expect(buildProtectedBinaryFrame("constructor")).toBeNull();
    expect(buildProtectedBinaryFrame("__proto__")).toBeNull();
    expect(buildProtectedBinaryFrame("valueOf")).toBeNull();

    // Round-trip packJsonAsProtectedFrame
    const packed = packJsonAsProtectedFrame({ ok: true, count: 42 });
    expect(decodeBk3d(packed)).toEqual({ ok: true, count: 42 });

    // Real server-data layer frame
    const transitFrame = buildProtectedBinaryFrame("transit");
    expect(transitFrame).not.toBeNull();
    const decoded = decodeBk3d(transitFrame!) as { type?: string; features?: unknown[] };
    expect(decoded.type).toBe("FeatureCollection");
    expect(Array.isArray(decoded.features)).toBe(true);

    // PNG magic check
    expect(isPngBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(isPngBuffer(Buffer.from("<html>502 Bad Gateway</html>"))).toBe(false);
  });

  it("guards /api/scene-token and /api/scene-pack against unauthorized origins and prototype keys", async () => {
    const nakedToken = await getSceneToken(
      makeReq("http://localhost:3456/api/scene-token", { host: "localhost:3456" })
    );
    expect(nakedToken.status).toBe(403);

    const ip = "198.51.100.88";
    const okToken = await getSceneToken(
      makeReq("http://localhost:3456/api/scene-token", sameOriginHeaders(ip))
    );
    expect(okToken.status).toBe(200);
    const { token } = (await okToken.json()) as { token: string; expiresInSec: number };
    expect(typeof token).toBe("string");

    // Naked /api/scene-pack -> 403
    const nakedPack = await getScenePack(
      makeReq("http://localhost:3456/api/scene-pack?layer=transit", { host: "localhost:3456" })
    );
    expect(nakedPack.status).toBe(403);

    // Prototype key with valid token -> 400 (never 500)
    const protoPack = await getScenePack(
      makeReq("http://localhost:3456/api/scene-pack?layer=toString", {
        ...sameOriginHeaders(ip),
        "x-scene-token": token,
      })
    );
    expect(protoPack.status).toBe(400);

    // Valid layer with valid token -> 200 + BK3D frame
    const validPack = await getScenePack(
      makeReq("http://localhost:3456/api/scene-pack?layer=transit", {
        ...sameOriginHeaders(ip),
        "x-scene-token": token,
      })
    );
    expect(validPack.status).toBe(200);
    const bytes = new Uint8Array(await validPack.arrayBuffer());
    expect(bytes[0]).toBe(0x42);
    expect(bytes[1]).toBe(0x4b);
  });

  it("enforces strict query validation and origin guards on /api/bangkok-stream, /api/terrain-tile, /api/bma-map-tile, and /api/kartaview", async () => {
    const ip = "198.51.100.89";
    const token = mintSceneToken(ip);

    // /api/bangkok-stream missing gx/gy -> 400 (no Number(null)===0 silent default)
    const missingGrid = await getBangkokStream(
      makeReq("http://localhost:3456/api/bangkok-stream", {
        ...sameOriginHeaders(ip),
        "x-scene-token": token,
      })
    );
    expect(missingGrid.status).toBe(400);

    const invalidGrid = await getBangkokStream(
      makeReq("http://localhost:3456/api/bangkok-stream?gx=abc&gy=10", {
        ...sameOriginHeaders(ip),
        "x-scene-token": token,
      })
    );
    expect(invalidGrid.status).toBe(400);

    // Out-of-Bangkok grid cell returns clean empty BK3D FeatureCollection without calling BMA upstream
    const outOfRangeGrid = await getBangkokStream(
      makeReq("http://localhost:3456/api/bangkok-stream?gx=9999&gy=9999", {
        ...sameOriginHeaders(ip),
        "x-scene-token": token,
      })
    );
    expect(outOfRangeGrid.status).toBe(200);
    expect(decodeBk3d(new Uint8Array(await outOfRangeGrid.arrayBuffer()))).toEqual({
      type: "FeatureCollection",
      features: [],
    });

    // /api/terrain-tile: naked -> 403, missing params -> 400, non-Bangkok tile -> 400
    expect(
      (
        await getTerrainTile(
          makeReq("http://localhost:3456/api/terrain-tile?z=10&x=798&y=471", {
            host: "localhost:3456",
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await getTerrainTile(
          makeReq("http://localhost:3456/api/terrain-tile?z=10", sameOriginHeaders(ip))
        )
      ).status
    ).toBe(400);
    expect(
      (
        await getTerrainTile(
          makeReq("http://localhost:3456/api/terrain-tile?z=10&x=0&y=0", sameOriginHeaders(ip))
        )
      ).status
    ).toBe(400);

    // /api/bma-map-tile: naked -> 403, world-span bbox -> 400, small out-of-Bangkok bbox -> 200 1x1 PNG
    expect(
      (
        await getBmaMapTile(
          makeReq("http://localhost:3456/api/bma-map-tile?bbox=11190000,1550000,11195000,1555000", {
            host: "localhost:3456",
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await getBmaMapTile(
          makeReq(
            "http://localhost:3456/api/bma-map-tile?bbox=11000000,1400000,11500000,1900000",
            sameOriginHeaders(ip)
          )
        )
      ).status
    ).toBe(400);
    const outsidePng = await getBmaMapTile(
      makeReq(
        "http://localhost:3456/api/bma-map-tile?bbox=100000,100000,105000,105000",
        sameOriginHeaders(ip)
      )
    );
    expect(outsidePng.status).toBe(200);
    expect(isPngBuffer(Buffer.from(await outsidePng.arrayBuffer()))).toBe(true);

    // /api/kartaview: naked -> 403, invalid/out-of-Bangkok lat/lng -> 400
    expect(
      (
        await getKartaView(
          makeReq("http://localhost:3456/api/kartaview?lat=13.8068&lng=100.5326", {
            host: "localhost:3456",
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await getKartaView(
          makeReq("http://localhost:3456/api/kartaview?lat=abc&lng=100.5", sameOriginHeaders(ip))
        )
      ).status
    ).toBe(400);
    expect(
      (
        await getKartaView(
          makeReq("http://localhost:3456/api/kartaview?lat=51.5&lng=-0.1", sameOriginHeaders(ip))
        )
      ).status
    ).toBe(400);
  });
});

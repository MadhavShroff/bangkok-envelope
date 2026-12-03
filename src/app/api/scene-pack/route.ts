import { NextRequest, NextResponse } from "next/server";
import {
  ALLOWED_SCENE_LAYERS,
  buildProtectedBinaryFrame,
  checkRateLimit,
  getClientIp,
  logSecurityEvent,
  verifySameOriginRequest,
  verifySceneToken,
} from "@/lib/scene-security";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  if (!verifySameOriginRequest(req)) {
    logSecurityEvent("/api/scene-pack", 403, ip, "forbidden_origin");
    return new NextResponse("Forbidden", { status: 403 });
  }
  if (!checkRateLimit(ip)) {
    logSecurityEvent("/api/scene-pack", 429, ip, "rate_limited");
    return new NextResponse("Rate limit exceeded", { status: 429 });
  }
  const token = req.headers.get("x-scene-token");
  if (!verifySceneToken(token, ip)) {
    logSecurityEvent("/api/scene-pack", 403, ip, "invalid_scene_token");
    return new NextResponse("Invalid or expired scene token", { status: 403 });
  }

  const layer = req.nextUrl.searchParams.get("layer") || "";
  if (!Object.hasOwn(ALLOWED_SCENE_LAYERS, layer)) {
    logSecurityEvent("/api/scene-pack", 400, ip, "unknown_layer");
    return new NextResponse("Unknown layer", { status: 400 });
  }

  try {
    const frame = buildProtectedBinaryFrame(layer);
    if (!frame) {
      logSecurityEvent("/api/scene-pack", 404, ip, `layer_unavailable:${layer}`);
      return new NextResponse("Layer unavailable", { status: 404 });
    }

    return new NextResponse(Buffer.from(frame), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store, private, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (err) {
    logSecurityEvent(
      "/api/scene-pack",
      500,
      ip,
      `unexpected_error:${err instanceof Error ? err.name : "unknown"}`
    );
    return new NextResponse("Internal layer error", { status: 500 });
  }
}

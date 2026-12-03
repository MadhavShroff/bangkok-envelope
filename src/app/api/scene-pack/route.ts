import { NextRequest, NextResponse } from "next/server";
import {
  ALLOWED_SCENE_LAYERS,
  buildProtectedBinaryFrame,
  checkRateLimit,
  getClientIp,
  verifySameOriginRequest,
  verifySceneToken,
} from "@/lib/scene-security";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  if (!verifySameOriginRequest(req)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    return new NextResponse("Rate limit exceeded", { status: 429 });
  }
  const token = req.headers.get("x-scene-token");
  if (!verifySceneToken(token, ip)) {
    return new NextResponse("Invalid or expired scene token", { status: 403 });
  }

  const layer = req.nextUrl.searchParams.get("layer") || "";
  if (!(layer in ALLOWED_SCENE_LAYERS)) {
    return new NextResponse("Unknown layer", { status: 400 });
  }

  const frame = buildProtectedBinaryFrame(layer);
  if (!frame) {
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
}

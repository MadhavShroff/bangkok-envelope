import { NextRequest, NextResponse } from "next/server";
import {
  checkRateLimit,
  getClientIp,
  logSecurityEvent,
  mintSceneToken,
  verifySameOriginRequest,
} from "@/lib/scene-security";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  if (!verifySameOriginRequest(req)) {
    logSecurityEvent("/api/scene-token", 403, ip, "forbidden_origin");
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!checkRateLimit(ip)) {
    logSecurityEvent("/api/scene-token", 429, ip, "rate_limited");
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const token = mintSceneToken(ip);
  return NextResponse.json(
    { token, ttlSec: 300 },
    {
      headers: {
        "Cache-Control": "no-store, private, max-age=0",
        "X-Robots-Tag": "noindex, nofollow",
      },
    }
  );
}

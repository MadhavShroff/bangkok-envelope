import { NextRequest, NextResponse } from "next/server";
import {
  checkRateLimit,
  getClientIp,
  mintSceneToken,
  verifySameOriginRequest,
} from "@/lib/scene-security";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  if (!verifySameOriginRequest(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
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

import { NextRequest, NextResponse } from "next/server";

export interface KartaViewPhoto {
  id: string;
  lat: number;
  lng: number;
  heading: number;
  shotDate: string;
  imageUrl: string;
  thumbUrl: string;
  projection: string;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const lat = Number(searchParams.get("lat") ?? "13.7522");
  const lng = Number(searchParams.get("lng") ?? "100.5646");
  const radiusDeg = 0.0045; // ~500m radius

  const nwLat = (lat + radiusDeg).toFixed(5);
  const nwLng = (lng - radiusDeg).toFixed(5);
  const seLat = (lat - radiusDeg).toFixed(5);
  const seLng = (lng + radiusDeg).toFixed(5);

  const apiUrl = `https://api.kartaview.org/2.0/photo/?nwLat=${nwLat}&nwLng=${nwLng}&seLat=${seLat}&seLng=${seLng}&itemsPerPage=12&orderBy=id&orderDirection=desc`;

  try {
    const resp = await fetch(apiUrl, {
      headers: { Accept: "application/json", "User-Agent": "curl/8.0" },
      next: { revalidate: 3600 },
    });
    if (!resp.ok) {
      return NextResponse.json(
        { photos: [], error: `KartaView upstream ${resp.status}` },
        { status: 200 }
      );
    }
    const json = await resp.json();
    const rawList: Array<Record<string, unknown>> = json?.result?.data ?? [];
    const photos: KartaViewPhoto[] = [];

    for (const item of rawList) {
      const img =
        (item.imageProcUrl as string) ||
        (item.imageLthUrl as string) ||
        "";
      if (!img) continue;
      photos.push({
        id: String(item.id ?? ""),
        lat: Number(item.lat ?? lat),
        lng: Number(item.lng ?? lng),
        heading: Number(item.heading ?? 0),
        shotDate: String(item.shotDate ?? "").slice(0, 10),
        imageUrl: img,
        thumbUrl: (item.imageLthUrl as string) || (item.imageThUrl as string) || img,
        projection: String(item.projection ?? "PLANE"),
      });
      if (photos.length >= 6) break;
    }

    return NextResponse.json({
      photos,
      source: "KartaView API 2.0 (CC BY-SA 4.0, zero-auth)",
      totalFound: rawList.length,
    });
  } catch (err) {
    return NextResponse.json(
      {
        photos: [],
        error: err instanceof Error ? err.message : "Failed to query KartaView",
      },
      { status: 200 }
    );
  }
}

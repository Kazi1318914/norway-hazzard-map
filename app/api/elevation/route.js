// Height above sea level at one point, for the cursor readout on the map.
// The point verdict gets its height from /api/risk instead, in the same answer
// as the hazards, so the card and the PDF always agree.

import { pointHeight } from "../../../lib/elevation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const q = new URL(request.url).searchParams;
  const lng = parseFloat(q.get("lng"));
  const lat = parseFloat(q.get("lat"));
  if (!isFinite(lng) || !isFinite(lat)) {
    return Response.json({ error: "lng and lat required" }, { status: 400 });
  }
  try {
    const height = await pointHeight(lng, lat);
    // Terrain does not change from one day to the next, so let the browser and
    // the CDN keep an answer for a given point.
    return Response.json({ height }, { headers: { "Cache-Control": "public, max-age=86400, s-maxage=604800" } });
  } catch {
    return Response.json({ height: { kind: "failed", m: null } }, { status: 502 });
  }
}

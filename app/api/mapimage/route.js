// Server-side map compositor for the PDF reports.
//
// WHY THIS EXISTS: the reports used to build their map as a stack of
// absolutely-positioned cross-origin <img>s plus CSS decor (a translucent,
// border-radius'd, transform'd circle). Chrome's print rasterizer promotes such
// an element to its own composited layer and can rasterize it WITHOUT its
// backdrop — the layer's white backing then paints over the map, producing a
// white disc in the saved PDF while the same page looks fine on screen.
//
// So we flatten everything here instead: base map + hazard overlays + ring +
// pin are composited into ONE fully-opaque PNG. The report then contains a
// single static bitmap — no transparency, no transforms, no stacking contexts,
// and (once inlined as a data: URI by the client) no network at print time.

import { PNG } from "pngjs";
import { HAZARD_LAYERS, layerPartIds, layerTiles, seaScenario, seaTiles } from "../../../lib/layers";

export const runtime = "nodejs"; // pngjs needs zlib + Buffer
export const dynamic = "force-dynamic"; // reads searchParams

const BASE_WMS = "https://wms.geonorge.no/skwms1/wms.topograatone";
const NO_DATA = [0xee, 0xf2, 0xf7]; // matches the old .mapwrap background
const RING_COLOR = [0x25, 0x63, 0xeb];
const PIN_FILL = [0xdc, 0x26, 0x26];
const PIN_EDGE = [0xb9, 0x1d, 0x1d];

function toMerc3857(lng, lat) {
  const R = 6378137;
  return { x: (R * lng * Math.PI) / 180, y: R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Fetch + decode a PNG. Throws on anything that isn't a usable RGBA raster. */
async function fetchPng(url, ms) {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`http ${res.status}`);
  // ArcGIS `export?f=image` answers 200 with a JSON/HTML error body on bad
  // params, so the content type — not the status — is the real gate.
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("image/png")) throw new Error(`not a png: ${ct}`);
  const png = PNG.sync.read(Buffer.from(await res.arrayBuffer()));
  if (png.data.length !== png.width * png.height * 4) throw new Error("unexpected raster shape");
  return png;
}

/** Rewrite a HAZARD_LAYERS tile template to the size we need. */
function overlayUrl(template, bbox, S) {
  const u = new URL(template.replace("{bbox-epsg-3857}", bbox));
  if (u.searchParams.has("size")) u.searchParams.set("size", `${S},${S}`); // NVE ArcGIS
  if (u.searchParams.has("width")) u.searchParams.set("width", String(S)); // NGU WMS
  if (u.searchParams.has("height")) u.searchParams.set("height", String(S));
  return u.toString();
}

/**
 * Source-over composite of `src` onto `dst`, nearest-neighbour sampled.
 * Nearest-neighbour is the correct choice here rather than a shortcut: these
 * are flat-colour categorical hazard polygons, and bilinear would blend their
 * colours against transparent pixels and ring every polygon with a halo.
 */
function compositeOver(dst, dw, dh, src, sw, sh, alphaMul) {
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / dw));
      const si = (sy * sw + sx) * 4;
      const a = (src[si + 3] / 255) * alphaMul;
      if (a <= 0) continue;
      const di = (y * dw + x) * 4;
      dst[di] = src[si] * a + dst[di] * (1 - a);
      dst[di + 1] = src[si + 1] * a + dst[di + 1] * (1 - a);
      dst[di + 2] = src[si + 2] * a + dst[di + 2] * (1 - a);
      dst[di + 3] = 255;
    }
  }
}

/** Whether a decoded overlay draws anything at all, i.e. has a pixel that is not fully transparent. */
function hasInk(png) {
  for (let i = 3; i < png.data.length; i += 4) if (png.data[i] > 0) return true;
  return false;
}

/** Blend a colour into one pixel at the given coverage (0..1). */
function blendPx(data, S, x, y, rgb, cov) {
  if (cov <= 0 || x < 0 || y < 0 || x >= S || y >= S) return;
  const a = cov > 1 ? 1 : cov;
  const i = (y * S + x) * 4;
  data[i] = rgb[0] * a + data[i] * (1 - a);
  data[i + 1] = rgb[1] * a + data[i + 1] * (1 - a);
  data[i + 2] = rgb[2] * a + data[i + 2] * (1 - a);
  data[i + 3] = 255;
}

/**
 * Dashed ring, anti-aliased, centred anywhere.
 *
 * The centre is in pixels rather than assumed to be the middle of the image,
 * because a per-hazard detail map is aimed at the hazard and not at the middle
 * of the screening circle. The circle's edge then cuts across the frame at an
 * offset, and often the centre is off-image entirely, so every pixel is clipped
 * and the y range is clamped to the image.
 */
function drawRing(data, S, cx, cy, r, width) {
  if (!(r > 1)) return;
  const halfW = width / 2;
  const period = Math.max(10, Math.round(18 * (S / 640))); // dash cadence ~ CSS [2,1]
  const onLen = period * 0.62;
  const yLo = Math.max(0, Math.floor(cy - r - halfW - 2));
  const yHi = Math.min(S - 1, Math.ceil(cy + r + halfW + 2));
  const xLo = Math.max(0, Math.floor(cx - r - halfW - 2));
  const xHi = Math.min(S - 1, Math.ceil(cx + r + halfW + 2));
  for (let y = yLo; y <= yHi; y++) {
    const dy = y + 0.5 - cy;
    for (let x = xLo; x <= xHi; x++) {
      const dx = x + 0.5 - cx;
      const band = Math.abs(Math.hypot(dx, dy) - r);
      if (band > halfW + 1) continue;
      // arc position -> dash on/off
      const arc = Math.atan2(dy, dx) * r;
      if (((arc % period) + period) % period > onLen) continue;
      blendPx(data, S, x, y, RING_COLOR, halfW + 0.5 - band);
    }
  }
}

/** Filled AA disc. */
function disc(data, S, cx, cy, r, rgb) {
  for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) {
    for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      blendPx(data, S, x, y, rgb, r + 0.5 - d);
    }
  }
}

/** Centre marker: white halo, red core, dark rim. Scaled up from the tiny CSS dot. */
function drawPin(data, S) {
  const c = S / 2;
  const k = S / 640;
  const rOuter = 9 * k;
  disc(data, S, c, c, rOuter, [255, 255, 255]);
  disc(data, S, c, c, 6 * k, PIN_FILL);
  // 1px-ish rim on the white halo
  for (let y = Math.floor(c - rOuter - 2); y <= Math.ceil(c + rOuter + 2); y++) {
    for (let x = Math.floor(c - rOuter - 2); x <= Math.ceil(c + rOuter + 2); x++) {
      const band = Math.abs(Math.hypot(x + 0.5 - c, y + 0.5 - c) - rOuter);
      if (band > 1.2) continue;
      blendPx(data, S, x, y, PIN_EDGE, 1.0 - band);
    }
  }
}

export async function GET(request) {
  const q = new URL(request.url).searchParams;

  const lng = parseFloat(q.get("lng"));
  const lat = parseFloat(q.get("lat"));
  if (!isFinite(lng) || !isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 85) {
    return Response.json({ error: "valid lng/lat required" }, { status: 400 });
  }
  const half = clamp(parseFloat(q.get("half")) || 6000, 100, 2_000_000);
  const S = clamp(parseInt(q.get("size"), 10) || 768, 256, 1280);
  const ring = parseFloat(q.get("ring"));
  const pin = q.get("pin") === "1";
  // A geographic ring, for detail maps that are not centred on the circle.
  const ringLng = parseFloat(q.get("ringlng"));
  const ringLat = parseFloat(q.get("ringlat"));
  const ringKm = parseFloat(q.get("ringkm"));

  // Resolve overlay ids against our own layer list — never accept a URL, or
  // this endpoint becomes an open image proxy (SSRF).
  const ids = (q.get("overlays") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  // The surge layer renders one scenario at a time, and HAZARD_LAYERS only
  // carries the default. Resolve the requested scenario through seaScenario(),
  // which falls back to the default for anything unrecognised, so no
  // caller-supplied string ever reaches an outbound URL.
  const seaId = seaScenario(q.get("sea")).id;
  const layers = ids
    .map((id) => HAZARD_LAYERS.find((l) => l.id === id))
    .filter(Boolean)
    .map((l) => (l.id === "sea-level" ? { ...l, tiles: seaTiles(seaId) } : l))
    .slice(0, 4);

  const m = toMerc3857(lng, lat);
  const bbox = `${m.x - half},${m.y - half},${m.x + half},${m.y + half}`;

  // 1. Base map. If this fails there is no report map worth showing.
  const baseUrl =
    `${BASE_WMS}?service=WMS&version=1.3.0&request=GetMap&layers=topograatone&styles=` +
    `&crs=EPSG:3857&bbox=${bbox}&width=${S}&height=${S}&format=image/png`;
  let out;
  try {
    out = await fetchPng(baseUrl, 15000);
  } catch (e) {
    return Response.json({ error: "base map unavailable", detail: String(e.message || e) }, { status: 502 });
  }

  // 2. Force full opacity: any transparent base pixel becomes the no-data grey.
  //    From here on every pixel is opaque, so nothing downstream can composite
  //    wrong — this is the property that makes the print bug impossible.
  for (let i = 0; i < out.data.length; i += 4) {
    if (out.data[i + 3] < 255) {
      const a = out.data[i + 3] / 255;
      out.data[i] = out.data[i] * a + NO_DATA[0] * (1 - a);
      out.data[i + 1] = out.data[i + 1] * a + NO_DATA[1] * (1 - a);
      out.data[i + 2] = out.data[i + 2] * a + NO_DATA[2] * (1 - a);
      out.data[i + 3] = 255;
    }
  }

  // 3. Overlays. A slow or broken one must not fail the whole image, but the
  //    caller has to know, or a report prints a "Flood zones" map with no zones
  //    on it beside a "Found" verdict. So each overlay that failed is listed in
  //    X-Overlays-Dropped, and each that came back without a single visible
  //    pixel in X-Overlays-Blank. A struggling server can send an empty image
  //    just as it sends empty identify answers (lib/controls.js). A blank one
  //    is not always a fault, since a zone can lie outside the frame, so the
  //    caller decides what it means.
  //
  //    A layer can draw from several services (quick clay: NVE's zones and
  //    Statens vegvesen's areas). Each part is listed on its own, by its part
  //    id (lib/layers.js layerPartIds), so the caller can tell which source is
  //    missing. A layer with one part keeps its plain id.
  const dropped = [];
  const blank = [];
  if (layers.length) {
    const parts = layers.flatMap((l) => {
      const ids = layerPartIds(l);
      return layerTiles(l).map((t, i) => ({ id: ids[i], url: overlayUrl(t, bbox, S) }));
    });
    const settled = await Promise.allSettled(parts.map((pt) => fetchPng(pt.url, 12000)));
    settled.forEach((r, i) => {
      if (r.status !== "fulfilled") {
        dropped.push(parts[i].id);
      } else if (!hasInk(r.value)) {
        blank.push(parts[i].id);
      } else {
        compositeOver(out.data, out.width, out.height, r.value.data, r.value.width, r.value.height, 0.75);
      }
    });
  }

  // 4. Decor, drawn straight into the pixels.
  const ringW = Math.max(2, 2.5 * (S / 640));
  // `ring` is the DIAMETER as a fraction of image width, for a circle centred on
  // the image. Used by the overview map.
  if (isFinite(ring) && ring > 0 && ring <= 1) drawRing(out.data, S, S / 2, S / 2, (ring * S) / 2, ringW);
  // A geographic ring instead: project its centre and radius into pixels. Off
  // image is fine and normal, since drawRing clips. Mercator metres shrink with
  // latitude, so the radius is inflated by 1/cos(lat) to mean ground distance.
  if (isFinite(ringLng) && isFinite(ringLat) && isFinite(ringKm) && ringKm > 0) {
    const rc = toMerc3857(ringLng, ringLat);
    const perPx = (2 * half) / S;
    drawRing(
      out.data,
      S,
      (rc.x - (m.x - half)) / perPx,
      (m.y + half - rc.y) / perPx,
      (ringKm * 1000) / Math.cos((ringLat * Math.PI) / 180) / perPx,
      ringW
    );
  }
  if (pin) drawPin(out.data, S);

  // colorType 2 (RGB, no alpha): ~15% smaller and structurally guarantees the
  // output cannot carry transparency.
  const buf = PNG.sync.write(out, {
    colorType: 2,
    inputColorType: 6,
    inputHasAlpha: true,
    deflateLevel: 9,
  });

  const complete = !dropped.length && !blank.length;
  const headers = {
    "Content-Type": "image/png",
    "Content-Length": String(buf.length),
    // An image with an overlay missing must not be cached, or the CDN would
    // hand the same incomplete map to every report of this spot for a day.
    "Cache-Control": complete ? "public, max-age=3600, s-maxage=86400" : "no-store",
  };
  if (dropped.length) headers["X-Overlays-Dropped"] = dropped.join(",");
  if (blank.length) headers["X-Overlays-Blank"] = blank.join(",");
  return new Response(buf, { headers });
}

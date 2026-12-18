// Builds lib/legend-swatches.json: one small PNG per legend entry, taken from
// the map services themselves, for the legends under the PDF report maps.
//
//   node scripts/legend-swatches.mjs
//
// The maps in the report use NVE's and Kartverket's own symbols, so a legend
// has to show those, not the colour dots in the sidebar (lib/layers.js `color`
// is only a swatch for the layer list). NVE publishes each layer's symbols as
// 20x20 PNGs through the ArcGIS `legend` operation, patterns included. The
// storm surge and radon WMS services only publish a whole legend image, so for
// those this reads the fill and border colour of each square and redraws it.
//
// /api/mapimage draws the hazard layers at 75% opacity over the base map, so
// every swatch is blended the same way over white here. Run this again if a
// provider changes its map symbols. The output is checked in, so a report
// never waits for (or fails on) a legend request.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PNG } = require("pngjs");

// Same services as NVE_SERVICES in lib/layers.js.
const GIS3 = "https://gis3.nve.no/map/rest/services/Mapservices";
const KART = "https://kart.nve.no/enterprise/rest/services";
const FLOOD = `${GIS3}/FlomsoneKart2/MapServer`;
const LANDSLIDE = `${KART}/Skredfaresoner3/MapServer`;
const QUICK_CLAY = `${KART}/SkredKvikkleire2/MapServer`;
const QUICK_CLAY_SVV = `${GIS3}/SVV_kvikkleireomrade/MapServer`;
const SNOW = `${KART}/SnoskredAktsomhet/MapServer`;
const ROCK = `${KART}/Fjellskred2/MapServer`;
const RADON =
  "https://geo.ngu.no/mapserver/RadonWMS2?service=WMS&version=1.1.1&request=GetLegendGraphic&format=image/png&layer=Radon_aktsomhet";
const SURGE =
  "https://wms.geonorge.no/skwms1/wms.stormflo_havniva?service=WMS&version=1.3.0&request=GetLegendGraphic" +
  "&format=image/png&layer=stormflo200ar_klimaar2100&sld_version=1.1.0";

const OPACITY = 0.75; // keep in step with compositeOver(..., 0.75) in app/api/mapimage/route.js
const SIZE = 20;

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  const j = await res.json();
  if (j.error) throw new Error(`${url}: ${JSON.stringify(j.error)}`);
  return j;
}
async function getPng(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${url}: http ${res.status}`);
  return PNG.sync.read(Buffer.from(await res.arrayBuffer()));
}

/** Blend an RGBA PNG over white at OPACITY and return it as a data: URI. */
function flatten(png) {
  const out = new PNG({ width: png.width, height: png.height });
  for (let i = 0; i < png.data.length; i += 4) {
    const a = (png.data[i + 3] / 255) * OPACITY;
    for (let k = 0; k < 3; k++) out.data[i + k] = Math.round(png.data[i + k] * a + 255 * (1 - a));
    out.data[i + 3] = 255;
  }
  const buf = PNG.sync.write(out, { colorType: 2, inputColorType: 6, inputHasAlpha: true, deflateLevel: 9 });
  return `data:image/png;base64,${buf.toString("base64")}`;
}

/** A plain square: one-pixel border, solid fill. */
function square(fill, edge) {
  const png = new PNG({ width: SIZE, height: SIZE });
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const c = x === 0 || y === 0 || x === SIZE - 1 || y === SIZE - 1 ? edge : fill;
      const i = (y * SIZE + x) * 4;
      png.data[i] = c[0];
      png.data[i + 1] = c[1];
      png.data[i + 2] = c[2];
      png.data[i + 3] = 255;
    }
  }
  return flatten(png);
}

/**
 * The squares in a WMS legend image, top to bottom, as { fill, edge }. Reads
 * one pixel column through the squares: a fill is a run of at least 5 rows that
 * is not the background, and its border is the row just above it.
 */
function wmsSquares(png, x = 10) {
  const px = (y) => {
    const i = (y * png.width + x) * 4;
    return [png.data[i], png.data[i + 1], png.data[i + 2]];
  };
  const bg = px(0).join();
  const out = [];
  let start = 0;
  for (let y = 1; y <= png.height; y++) {
    const same = y < png.height && px(y).join() === px(start).join();
    if (same) continue;
    if (y - start >= 5 && px(start).join() !== bg) out.push({ fill: px(start), edge: px(Math.max(0, start - 1)) });
    start = y;
  }
  return out;
}

/** The legend entries of one ArcGIS layer, as { label, png }. */
function nveEntries(legend, layerId) {
  const layer = legend.layers.find((l) => l.layerId === layerId);
  if (!layer) throw new Error(`legend has no layer ${layerId}`);
  return layer.legend.map((e) => ({ label: e.label, png: PNG.sync.read(Buffer.from(e.imageData, "base64")) }));
}
function pick(entries, label) {
  const e = entries.find((x) => x.label.trim() === label);
  if (!e) throw new Error(`no legend entry "${label}" in ${entries.map((x) => x.label).join(" | ")}`);
  return e.png;
}

const [flood, landslide, quickClay, quickClaySvv, snow, rock, radonPng, surgePng] = await Promise.all([
  getJson(`${FLOOD}/legend?f=json`),
  getJson(`${LANDSLIDE}/legend?f=json`),
  getJson(`${QUICK_CLAY}/legend?f=json`),
  getJson(`${QUICK_CLAY_SVV}/legend?f=json`),
  getJson(`${SNOW}/legend?f=json`),
  getJson(`${ROCK}/legend?f=json`),
  getPng(RADON),
  getPng(SURGE),
]);

// Flomsone_200ar (22) stands for every return period: 10 to 1000-year all use
// the same blue. Flomsone_200ar_klima (34) is the red one.
const f200 = nveEntries(flood, 22);
const fKlima = nveEntries(flood, 34);
// Skredfaresone_100 / _1000 / _5000.
const s100 = nveEntries(landslide, 6)[0].png;
const s1000 = nveEntries(landslide, 7)[0].png;
const s5000 = nveEntries(landslide, 8)[0].png;
// Quick clay: KvikkleireFaregrad (0) by degree. The release and run-out areas
// share a fill and differ only in their outline, so the release area stands
// for both. Statens vegvesen's areas are layer 1 of their service.
const qc = nveEntries(quickClay, 0);
const qcSvv = nveEntries(quickClaySvv, 1)[0].png;
// Snow: 1 = S3 map, 2 = S2 without forest, 3 = S2 with forest.
const snowS3 = nveEntries(snow, 1)[0].png;
const snowS2 = nveEntries(snow, 2)[0].png;
const snowS2Forest = nveEntries(snow, 3)[0].png;
// Rock: 8 = run-out zones, 9 = tsunami zones, both by annual probability,
// most likely first. The labels carry stray spaces, so compare them squeezed.
const squeeze = (s) => s.replace(/\s+/g, "");
const runout = nveEntries(rock, 8);
const tsunami = nveEntries(rock, 9);
const order = [">1/100", "1/100-1/1000", "1/1000-1/5000"];
order.forEach((want, i) => {
  if (!squeeze(runout[i].label).startsWith(want)) throw new Error(`rock run-out entry ${i} is "${runout[i].label}"`);
});
if (!squeeze(tsunami[1].label).startsWith(order[1])) throw new Error(`tsunami entry 1 is "${tsunami[1].label}"`);

const radon = wmsSquares(radonPng);
if (radon.length !== 4) throw new Error(`expected 4 radon classes, found ${radon.length}`);
const surge = wmsSquares(surgePng);
if (surge.length !== 1) throw new Error(`expected 1 surge square, found ${surge.length}`);

const swatches = {
  floodZone: flatten(pick(f200, "Flomutsatt")),
  floodLow: flatten(pick(f200, "Lavpunkt")),
  floodClimate: flatten(pick(fKlima, "Flomutsatt")),
  landslide100: flatten(s100),
  landslide1000: flatten(s1000),
  landslide5000: flatten(s5000),
  quickClayHigh: flatten(pick(qc, "Høy (løsneområde)")),
  quickClayMedium: flatten(pick(qc, "Middels (løsneområde)")),
  quickClayLow: flatten(pick(qc, "Lav (løsneområde)")),
  quickClaySvv: flatten(qcSvv),
  snowS2: flatten(snowS2),
  snowS2Forest: flatten(snowS2Forest),
  snowS3: flatten(snowS3),
  rock100: flatten(runout[0].png),
  rock1000: flatten(runout[1].png),
  rock5000: flatten(runout[2].png),
  rockTsunami: flatten(tsunami[1].png),
  // NGU lists the classes from the highest down.
  radonVeryHigh: square(radon[0].fill, radon[0].edge),
  radonHigh: square(radon[1].fill, radon[1].edge),
  radonModerate: square(radon[2].fill, radon[2].edge),
  radonUncertain: square(radon[3].fill, radon[3].edge),
  surge: square(surge[0].fill, surge[0].edge),
};

const file = new URL("../lib/legend-swatches.json", import.meta.url);
const before = (() => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
})();
const json = JSON.stringify(swatches, null, 1) + "\n";
writeFileSync(file, json);
console.log(`${Object.keys(swatches).length} swatches, ${json.length} bytes${before && before !== json ? ", changed" : ""}`);

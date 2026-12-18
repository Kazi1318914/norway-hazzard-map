// The printable site and area reports.
//
// HazardMap gathers the data and the map images. The functions here turn them
// into one self-contained HTML page, which the app shows in an iframe and
// prints from there (see showReport in components/HazardMap.jsx). Nothing here
// fetches, except qrSvg(), which loads the QR encoder on first use.
//
// Layout (chosen 2026-12-14, in the style of the result cards): page 1 answers
// the question on its own. A header coloured by the verdict, fact tiles, the
// checks with the found ones first, and beside them a small overview map with
// the conditions under it.
// The close-up map of each hazard found starts page 2, followed by the sources
// and the link back to the live map. A clean site usually fits on one page.
//
// Print rules learned the hard way (see app/api/mapimage/route.js): every map
// is one flat, opaque bitmap, and nothing on the page uses transparency,
// transforms or positioned layers, which Chrome's print rasterizer can paint
// wrong. Colours print because of print-color-adjust: exact.

import SWATCH from "./legend-swatches.json";
import { heightParts } from "./elevation";
import { warningLines, warningCaption } from "./warnings";
import { SEA_DEFAULT } from "./layers";

export const esc = (s) =>
  String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/**
 * A CSS string literal, for `content:` in the page margin boxes. A place name
 * comes from what the user typed, so quotes, backslashes and "<" (which could
 * close the <style> element) are escaped.
 */
const cssString = (s) =>
  `"${String(s == null ? "" : s)
    .replace(/[\\"]/g, "\\$&")
    .replace(/</g, "\\3c ")
    .replace(/[\r\n]+/g, " ")}"`;

/** "1 zone" / "3 zones", which reads better than "zone(s)". */
export function plural(n, word) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** "22 Aug 2026 at 17:28": readable, and unambiguous about day and month. */
export function reportStamp(d = new Date()) {
  const date = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `${date} at ${time}`;
}

/** Local date as 2026-12-09. */
function isoDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Title for the app page while a report is open, which Chrome's Save as PDF
 * uses as the file name. It takes the top-level page title, not the report
 * iframe's <title>, so without this every report saved under the app's own
 * title. Characters that are not allowed in file names are replaced.
 */
export function pdfFileTitle(kind, where) {
  const place = String(where || "")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return [kind, place, isoDay()].filter(Boolean).join(", ");
}

/**
 * Readable location for a report header: "Fretheim, Aurland". Adds the
 * municipality when it differs from the place name, and falls back to just the
 * municipality, or to nothing, when the name lookup comes back empty.
 */
export function areaWhere(place) {
  if (!place) return "an unnamed location";
  const parts = [];
  if (place.name) parts.push(place.name);
  if (place.municipality && place.municipality !== place.name) parts.push(place.municipality);
  return parts.length ? parts.join(", ") : "an unnamed location";
}

/**
 * "Where is this" for a close-up caption. Prefers a place name, but keeps the
 * distance when the name is not right at the point, so a label 2 km away does
 * not read as the exact spot. Falls back to coordinates.
 */
export function placeLabel(place, lng, lat) {
  if (!place) return `at ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  if (place.distanceM >= 1200) return `${(place.distanceM / 1000).toFixed(1)} km from ${place.name}`;
  return `near ${place.name}`;
}

/** Ground width of a mercator half-extent, in km (mercator metres shrink by cos(lat)). */
export function groundWidthKm(halfMerc, lat) {
  return (2 * halfMerc * Math.cos((lat * Math.PI) / 180)) / 1000;
}

/**
 * The link a report prints, which opens the live map at the same spot (and, for
 * an area, the same circle). HazardMap reads these parameters on load. Five
 * decimals is about a metre, and a short link keeps the QR code small enough to
 * scan from paper. The surge scenario is only added when it is not the default.
 */
export function mapLink(origin, { lng, lat, radius, sea }) {
  const p = new URLSearchParams({ lat: lat.toFixed(5), lng: lng.toFixed(5) });
  if (radius) p.set("r", String(radius));
  if (sea && sea !== SEA_DEFAULT) p.set("sea", sea);
  return `${origin}/?${p.toString()}`;
}

/**
 * A QR code for `text` as inline SVG, or null if the encoder cannot load. The
 * encoder (qrcode-generator, MIT, no dependencies) is imported here rather than
 * at the top so it only downloads when someone makes a report.
 */
export async function qrSvg(text) {
  try {
    const mod = await import("qrcode-generator");
    const qrcode = mod.default || mod.qrcode || mod;
    const qr = qrcode(0, "M"); // smallest version that fits, 15% error correction
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; ) {
        if (!qr.isDark(r, c)) {
          c++;
          continue;
        }
        let run = 1;
        while (c + run < n && qr.isDark(r, c + run)) run++;
        d += `M${c} ${r}h${run}v1h-${run}z`;
        c += run;
      }
    }
    const q = 2; // quiet zone in modules; the white tile around it adds more
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-q} ${-q} ${n + 2 * q} ${n + 2 * q}" shape-rendering="crispEdges" aria-hidden="true">` +
      `<rect x="${-q}" y="${-q}" width="${n + 2 * q}" height="${n + 2 * q}" fill="#fff"/><path d="${d}" fill="#111827"/></svg>`
    );
  } catch {
    return null;
  }
}

// ---- small pieces ----

// The same line drawings as components/Icon.jsx, as markup strings.
const ICON = {
  alert:
    '<path d="M10.3 4.2 2.6 17.6A2 2 0 0 0 4.3 20.6h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 17h.01"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  question: '<path d="M9.2 9.2a2.9 2.9 0 0 1 5.6 1c0 1.9-2.8 2.6-2.8 2.6M12 17h.01"/>',
  area: '<circle cx="12" cy="12" r="8" stroke-dasharray="3.2 2.6"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  pin: '<path d="M12 21s-6.5-5.8-6.5-10.8a6.5 6.5 0 0 1 13 0C18.5 15.2 12 21 12 21z"/><circle cx="12" cy="10.2" r="2.3"/>',
  mountain: '<path d="M2.5 19.5h19L14.6 7.2l-3.7 6.1-2.4-3.4z" fill="currentColor" stroke="none"/>',
  height: '<path d="m3 19.5 6.2-10.4 3.9 5.8 2.4-3.6 5.5 8.2z"/>',
  bolt: '<path d="M13 3 5.5 13.5h5.8L10.5 21 18 10.5h-5.8z"/>',
  cloud: '<path d="M7.2 18.5h9.6a4.1 4.1 0 0 0 .5-8.2 5.6 5.6 0 0 0-10.8 1.4 3.4 3.4 0 0 0 .7 6.8z"/>',
  drop: '<path d="M12 3.5s6 6.3 6 10.4a6 6 0 0 1-12 0c0-4.1 6-10.4 6-10.4z"/>',
  pulse: '<path d="M3 12h3.5l2.2-6 4.6 12 2.2-6H21"/>',
  home: '<path d="M4 11.2 12 4.5l8 6.7M6.5 9.5v10h11v-10"/>',
  wave: '<path d="M2.5 10c2.4 0 2.4-2 4.75-2s2.35 2 4.75 2 2.4-2 4.75-2 2.35 2 4.75 2M2.5 16c2.4 0 2.4-2 4.75-2s2.35 2 4.75 2 2.4-2 4.75-2 2.35 2 4.75 2"/>',
};
function icon(name, size = 14) {
  return (
    `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name] || ""}</svg>`
  );
}

// What each symbol on a close-up means, from the providers' own legends (the
// swatches come from scripts/legend-swatches.mjs). Only the symbols the report
// maps draw: lib/layers.js picks the sublayers.
const LEGEND = {
  "flood-zones": [
    ["floodZone", "Flood zone, 10 to 1000-year flood"],
    ["floodClimate", "200-year flood with the 2100 climate projection"],
    ["floodLow", "Hatched: low ground below the flood level, not connected to the river"],
  ],
  "landslide-zones": [
    ["landslide100", "Landslide chance 1 in 100 a year or higher"],
    ["landslide1000", "1 in 1000 a year or higher"],
    ["landslide5000", "1 in 5000 a year or higher"],
  ],
  "quick-clay": [
    ["quickClayHigh", "Quick-clay zone, high hazard"],
    ["quickClayMedium", "Medium hazard"],
    ["quickClayLow", "Low hazard"],
    ["quickClaySvv", "Quick-clay area from Statens vegvesen"],
  ],
  "snow-avalanche": [
    ["snowS2", "Avalanche-prone if there were no forest"],
    ["snowS2Forest", "Avalanche-prone with the forest that stands today"],
    ["snowS3", "Wider area that applies to safety class S3 buildings"],
  ],
  "rock-avalanche": [
    ["rock100", "Run-out more likely than 1 in 100 a year"],
    ["rock1000", "Between 1 in 100 and 1 in 1000 a year"],
    ["rock5000", "Between 1 in 1000 and 1 in 5000 a year"],
    ["rockTsunami", "Blue dots: tsunami from the slide, same colours"],
  ],
  radon: [
    ["radonVeryHigh", "Radon: particularly high"],
    ["radonHigh", "High"],
    ["radonModerate", "Moderate to low"],
    ["radonUncertain", "Uncertain"],
  ],
};

function legendHtml(layerId, seaLabel) {
  const items =
    layerId === "sea-level" ? [["surge", `Under water in the ${seaLabel || "chosen"} scenario`]] : LEGEND[layerId] || [];
  if (!items.length) return "";
  return (
    `<ul class="key">` +
    items
      .filter(([k]) => SWATCH[k])
      .map(([k, label]) => `<li><img class="sw" src="${SWATCH[k]}" width="20" height="20" alt="">${esc(label)}</li>`)
      .join("") +
    `</ul>`
  );
}

const DOT = `<svg class="mk" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5" fill="#fff" stroke="#b91c1c" stroke-width="1"/><circle cx="6" cy="6" r="3.4" fill="#dc2626"/></svg>`;
const RING = `<svg class="mk" width="22" height="12" viewBox="0 0 22 12" aria-hidden="true"><path d="M1 6h20" stroke="#2563eb" stroke-width="2" stroke-dasharray="4 2.5"/></svg>`;

// Round lengths for the scale bar, in km.
const NICE_KM = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50];

/**
 * A scale bar for a map `widthKm` across, at most 30% of its width. It sits in
 * a block as wide as the map, so a percentage width is a true length. The
 * maps are small enough that Web Mercator's change of scale from top to bottom
 * does not matter.
 */
function scaleBar(widthKm) {
  if (!(widthKm > 0)) return "";
  const km = [...NICE_KM].reverse().find((k) => k / widthKm <= 0.3) || NICE_KM[0];
  const text = km < 1 ? `${Math.round(km * 1000)} m` : `${km} km`;
  return `<div class="scale"><i style="width:${((km / widthKm) * 100).toFixed(2)}%"></i>${text}</div>`;
}

/**
 * One map: the flat bitmap (or the fallback stack), its scale, legend and
 * caption. A map that could not be drawn (`map.missing`, see detailFigures in
 * HazardMap) becomes a note in its place, without the scale and key that would
 * describe a map that is not there.
 */
function mapFigure(map, { title, keyHtml, caption, size }) {
  if (!map.src && !map.html) {
    return (
      `<figure class="mapfig">` +
      (title ? `<h3>${esc(title)}</h3>` : "") +
      `<div class="nomap"><p>${esc(map.missing || "The map could not be loaded.")}</p></div>` +
      `</figure>`
    );
  }
  const img = map.src ? `<img width="${size}" height="${size}" src="${map.src}" alt="${esc(title || "Map")}">` : map.html;
  return (
    `<figure class="mapfig">` +
    (title ? `<h3>${esc(title)}</h3>` : "") +
    img +
    scaleBar(map.widthKm) +
    (keyHtml || "") +
    (caption ? `<figcaption>${esc(caption)}</figcaption>` : "") +
    `</figure>`
  );
}

const STATE_ICON = { hit: "alert", possible: "alert", unk: "question", clear: "check" };

/**
 * Hits first, then the possible ones (no mapped zone, but the 2024 quick-clay
 * map covers the spot), then checks that failed, then the clear ones, each in
 * API order.
 */
function byState(list, stateOf) {
  const rank = { hit: 0, possible: 1, unk: 2, clear: 3 };
  return list
    .map((h, i) => ({ h, i, st: stateOf(h) }))
    .sort((a, b) => rank[a.st] - rank[b.st] || a.i - b.i);
}

/** A check's state from /api/risk (inZone) or /api/area (present). */
const siteState = (h) => (h.inZone === true ? "hit" : h.inZone === null ? "unk" : h.possible ? "possible" : "clear");
const areaState = (h) => (h.present === true ? "hit" : h.present === null ? "unk" : h.possible ? "possible" : "clear");

/** "quick clay" or "quick clay and radon", for a sentence. */
function nameList(list) {
  const names = list.map((h, i) => (i ? h.label.toLowerCase() : h.label));
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] || "";
}

function hazardRow(st, label, chip, detail, note) {
  return (
    `<li class="hz-row ${st}"><span class="hz-ic">${icon(STATE_ICON[st], 12)}</span><div class="hz-text">` +
    `<div class="hz-top"><b>${esc(label)}</b><span class="chip">${esc(chip)}</span></div>` +
    (detail ? `<p class="hz-detail">${esc(detail)}</p>` : "") +
    (note ? `<p class="hz-note">${esc(note)}</p>` : "") +
    `</div></li>`
  );
}

function fact(iconName, label, valueHtml, captionHtml, small) {
  return (
    `<div class="fact"><span class="fact-k">${icon(iconName, 12)}${esc(label)}</span>` +
    `<span class="fact-v${small ? " sm" : ""}">${valueHtml}</span>` +
    (captionHtml ? `<span class="fact-c">${captionHtml}</span>` : "") +
    `</div>`
  );
}

function condList(items) {
  const li = items.filter(Boolean);
  if (!li.length) return "";
  return (
    `<section class="block"><h2>Conditions and history</h2><ul class="cond">` +
    li.map(([ic, head, text]) => `<li>${icon(ic, 14)}<span><b>${esc(head)}</b> ${esc(text)}</span></li>`).join("") +
    `</ul></section>`
  );
}

/**
 * Data sources, as prose rather than a label-and-value list. Each report names
 * only what it shows, so the area report, which has no warnings or weather,
 * does not credit them.
 */
function sourcesHtml({ warnings, weather, height }) {
  return (
    `<p class="src">` +
    `Flood, landslide, quick-clay, snow avalanche and rock avalanche zones come from NVE (<a href="https://www.nve.no">nve.no</a>), ` +
    `as does the 2024 quick-clay susceptibility map` +
    (warnings ? `, and the daily warnings come from NVE's Varsom service (<a href="https://www.varsom.no">varsom.no</a>)` : "") +
    `. Statens vegvesen maps more quick-clay areas, and NVE publishes them. ` +
    `Radon classes come from NGU (<a href="https://www.ngu.no">ngu.no</a>), storm surge and sea level rise from ` +
    `Kartverket, and earthquake records from the USGS (<a href="https://earthquake.usgs.gov">earthquake.usgs.gov</a>). ` +
    (weather ? `Temperature, wind and rainfall come from Open-Meteo (<a href="https://open-meteo.com">open-meteo.com</a>). ` : "") +
    `The base map, addresses${height ? ", place names and ground height" : " and place names"} come from Kartverket (<a href="https://www.kartverket.no">kartverket.no</a>). ` +
    `The map symbols are the providers' own.` +
    `</p>`
  );
}

/**
 * The close-up maps, the sources and the disclaimer: everything after page 1's
 * summary. The maps sit two to a row, so with an odd number of them the last
 * row has an empty cell, and the sources go there instead of onto a page of
 * their own.
 */
function backMatter({ closeups, seaLabel, sources, link, kindLower }) {
  const tail = (cls) =>
    `<section class="${cls}"><h2>Data sources</h2>${sourcesHtml(sources)}` +
    (link ? `<p class="live">Open this ${esc(kindLower)} on the live map: <a href="${esc(link)}">${esc(link.replace(/^https?:\/\//, ""))}</a></p>` : "") +
    `<p class="foot">This is a screening report. It does not replace a geotechnical assessment by a qualified engineer. Generated by the Norway Hazard Map.</p>` +
    `</section>`;
  if (!closeups.length) return tail("block tail");
  const inCell = closeups.length % 2 === 1;
  return (
    `<section class="maps"><h2>Hazard maps</h2>` +
    `<p class="lead">${
      kindLower === "area"
        ? // /api/area aims each map at the point of a zone nearest the centre (focusOf).
          "One map for each hazard found in the circle, centred on the mapped zone nearest the centre (the red dot) and zoomed in far enough for the provider to draw it."
        : "One map for each hazard found at the site, zoomed in far enough for the provider to draw it. The red dot is the site."
    }</p>` +
    `<div class="cgrid">` +
    closeups
      .map((c) =>
        mapFigure(c, {
          title: c.label,
          keyHtml: legendHtml(c.layerId, seaLabel),
          caption: c.note,
          size: c.size,
        })
      )
      .join("") +
    (inCell ? tail("tail in-cell") : "") +
    `</div></section>` +
    (inCell ? "" : tail("block tail"))
  );
}

/** The page around the content: styles, the page margin boxes and the print script. */
function page({ tone, title, footLeft, body }) {
  const marginBoxes =
    `@page{margin:13mm 14mm 16mm;` +
    // Any top box, even an empty one, stops Chrome printing its own date and
    // title header there when "Headers and footers" is ticked; the bottom boxes
    // replace its URL and page number line.
    `@top-right{content:""}` +
    `@bottom-left{content:${cssString(footLeft)};font:8pt system-ui,-apple-system,"Segoe UI",sans-serif;color:#6b7280}` +
    `@bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt system-ui,-apple-system,"Segoe UI",sans-serif;color:#6b7280}}`;
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>` +
    `<style>${REPORT_CSS}${marginBoxes}</style></head><body class="tone-${tone}"><main class="doc">${body}</main>` +
    `<script>
      var done=false;
      function go(){ if(done) return; done=true; try{ window.focus(); window.print(); }catch(e){} }
      function imagesReady(){
        var imgs=[].slice.call(document.images);
        return Promise.all(imgs.map(function(im){
          if(im.complete && im.naturalWidth>0) return Promise.resolve();
          return new Promise(function(res){ im.addEventListener('load',res); im.addEventListener('error',res); });
        }));
      }
      // Print only once every image has finished loading (slow tiles, VPN).
      imagesReady().then(function(){ setTimeout(go, 350); });
      setTimeout(go, 20000); // in case an image hangs
    </script>` +
    `</body></html>`
  );
}

function brandLine(kind, stamp) {
  return (
    `<header class="brand"><span class="logo">${icon("mountain", 13)}</span><b>Norway Hazard Map</b>` +
    `<span class="sep"></span><span>${esc(kind)}</span><span class="grow"></span><span>Prepared ${esc(stamp)}</span></header>`
  );
}

function hero({ tone, kind, place, coordsLine, verdict, note, qr, link }) {
  const badge = { bad: "alert", unk: "question", ok: "check", info: "area" }[tone];
  return (
    `<section class="hero"><span class="badge">${icon(badge, 20)}</span><div class="hero-text">` +
    `<p class="kicker">${esc(kind)}</p><h1>${esc(place)}</h1><p class="coords">${esc(coordsLine)}</p>` +
    `<p class="verdict">${esc(verdict)}</p>` +
    (note ? `<p class="verdict-note">${esc(note)}</p>` : "") +
    `</div>` +
    (qr && link ? `<a class="qr" href="${esc(link)}">${qr}<span>Scan to open on the live map</span></a>` : "") +
    `</section>`
  );
}

// ---- the two reports ----

/**
 * The site report. `m` holds the /api/risk answer fields plus: place (plain
 * text), stamp, seaLabel, overview { src | html, widthKm, size }, closeups
 * [{ layerId, label, src, widthKm, note, size }], link and qr (SVG or null).
 */
export function siteReportHtml(m) {
  const tone = m.overall === "at-risk" ? "bad" : m.overall === "incomplete" ? "unk" : "ok";
  const unk = m.unknownCount || 0;
  const found = (m.hazards || []).filter((h) => h.inZone === true);
  const maybe = (m.hazards || []).filter((h) => siteState(h) === "possible");
  const verdict =
    tone === "bad"
      ? `Inside ${plural(m.hitCount, "mapped hazard zone")}`
      : tone === "unk"
      ? `Not cleared: ${plural(unk, "check")} could not be completed`
      : "No mapped hazard zone covers this site";
  const note =
    (tone === "bad"
      ? `Found: ${found.map((h) => h.label).join(", ")}.` + (unk ? ` ${plural(unk, "other check")} could not be completed, so there could be more.` : "")
      : tone === "unk"
      ? "The checks that ran found no mapped zone, but this site has not been fully screened."
      : maybe.length
      ? `All ${(m.hazards || []).length} checks ran and found no mapped zone at this point.`
      : `All ${(m.hazards || []).length} checks ran and found nothing at this point.`) +
    (maybe.length ? ` ${nameList(maybe)} may be present here, though no zone is mapped.` : "");

  const hp = m.height && m.height.kind !== "failed" && m.height.kind !== "none" ? heightParts(m.height) : null;
  const w = m.warnings;
  const hasWarn = !!(w && (w.flood || w.landslide));
  const tiles = [
    fact("pin", "Coordinates", `${m.lat.toFixed(5)}, ${m.lng.toFixed(5)}`, "latitude, longitude", true),
    hp ? fact("height", hp.label, esc(hp.value), esc(hp.caption)) : "",
    // Words and small dots rather than coloured pills, so a green level is not
    // read as a cleared check (see lib/warnings.js).
    hasWarn
      ? fact(
          "bolt",
          "Warnings today",
          `<span class="warns">` +
            warningLines(w)
              .map((l) => `<span class="warn"><i class="dot lvl-${esc(l.level)}"></i>${esc(l.text)}</span>`)
              .join("") +
            `</span>`,
          esc(warningCaption(w)),
          true
        )
      : "",
    m.seaLabel ? fact("wave", "Surge scenario", esc(m.seaLabel), "used for the storm surge check", true) : "",
  ].filter(Boolean);

  const CHIP = { hit: "Found", possible: "Possible", unk: "Not checked", clear: "Clear" };
  const rows = byState(m.hazards || [], siteState)
    .map(({ h, st }) => hazardRow(st, h.label, CHIP[st], h.detail, h.note))
    .join("");

  const c = m.context || {};
  const conditions = condList([
    c.weather && ["cloud", c.weather.observedAt ? `Weather at ${c.weather.observedAt}.` : "Weather now.", c.weather.text],
    c.climate && ["drop", "Past year.", c.climate],
    c.quakes && ["pulse", "Earthquakes.", c.quakes],
  ]);

  const overview = mapFigure(m.overview, {
    keyHtml: `<ul class="key"><li>${DOT}The site</li></ul>`,
    caption: `About ${m.overview.widthKm.toFixed(0)} km across, centred on the site.`,
    size: m.overview.size,
  });

  const body =
    brandLine("Site report", m.stamp) +
    hero({ tone, kind: "Site report", place: m.place, coordsLine: `${m.lat.toFixed(5)} N, ${m.lng.toFixed(5)} E`, verdict, note, qr: m.qr, link: m.link }) +
    `<div class="facts" style="--n:${tiles.length}">${tiles.join("")}</div>` +
    `<div class="main"><section><h2>Hazard checks</h2><ul class="hz">${rows}</ul></section>` +
    // Conditions sit under the map: that column has room to spare, and with
    // seven checks the main column no longer did on Letter paper.
    `<aside><h2>Location</h2>${overview}${conditions}</aside></div>` +
    backMatter({
      closeups: m.closeups || [],
      seaLabel: m.seaLabel,
      sources: { warnings: hasWarn, weather: !!(c.weather || c.climate), height: !!hp },
      link: m.link,
      kindLower: "site",
    });

  return page({ tone, title: `Site report: ${m.place}`, footLeft: `Norway Hazard Map site report: ${m.place}`, body });
}

/**
 * The area report. `m` holds the /api/area answer fields plus: place, stamp,
 * seaLabel, overview, closeups, link and qr, as for siteReportHtml.
 */
export function areaReportHtml(m) {
  const list = m.hazards || [];
  const found = list.filter((h) => h.present === true);
  const failed = list.filter((h) => h.present === null).length;
  const maybe = list.filter((h) => areaState(h) === "possible");
  const verdict = found.length
    ? `Mapped zones for ${found.length} of ${list.length} hazard types inside the circle`
    : failed
    ? "No mapped zones found by the checks that ran"
    : "No mapped hazard zones inside the circle";
  const note = [
    found.length ? `Found: ${found.map((h) => h.label).join(", ")}.` : "",
    failed ? `${plural(failed, "check")} could not be completed, so there could be more.` : "",
    maybe.length ? `${nameList(maybe)} may be present in the circle, though no zone is mapped.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const areaKm2 = Math.PI * m.radius * m.radius;
  const tiles = [
    fact("pin", "Centre", `${m.lat.toFixed(5)}, ${m.lng.toFixed(5)}`, "latitude, longitude", true),
    fact("area", "Radius", `${m.radius} km`, `about ${Math.round(areaKm2).toLocaleString("en-GB")} km²`),
    m.seaLabel ? fact("wave", "Surge scenario", esc(m.seaLabel), "used for the storm surge count", true) : "",
  ].filter(Boolean);

  const rows = byState(list, areaState)
    .map(({ h, st }) =>
      hazardRow(
        st,
        h.label,
        st === "hit" ? plural(h.count, "zone") : st === "possible" ? "Possible" : st === "unk" ? "Not checked" : "None",
        st === "hit"
          ? h.detail || `${plural(h.count, "mapped zone")} reach${h.count === 1 ? "es" : ""} into the circle.`
          : st === "possible"
          ? h.detail
          : st === "unk"
          ? "Could not be checked."
          : "Nothing mapped in this area.",
        h.note
      )
    )
    .join("");

  const conditions = condList([
    m.quakes && ["pulse", "Earthquakes.", m.quakes.text],
    m.radon && ["home", "Radon.", m.radon.text],
  ]);

  const overview = mapFigure(m.overview, {
    keyHtml: `<ul class="key"><li>${RING}${esc(`${m.radius} km circle`)}</li><li>${DOT}Centre</li></ul>`,
    caption: `About ${m.overview.widthKm.toFixed(0)} km across.`,
    size: m.overview.size,
  });

  const body =
    brandLine(`Area report, ${m.radius} km`, m.stamp) +
    hero({
      tone: "info",
      kind: `Area report, ${m.radius} km`,
      place: m.place,
      coordsLine: `Everything within ${m.radius} km of ${m.lat.toFixed(5)} N, ${m.lng.toFixed(5)} E`,
      verdict,
      note,
      qr: m.qr,
      link: m.link,
    }) +
    `<div class="facts" style="--n:${tiles.length}">${tiles.join("")}</div>` +
    `<div class="main"><section><h2>Mapped zones in the circle</h2><ul class="hz">${rows}</ul>` +
    `<p class="hz-foot">Counts are mapped zones that reach into the circle, not buildings at risk.</p></section>` +
    // Conditions sit under the map: that column has room to spare, and with
    // seven checks the main column no longer did on Letter paper.
    `<aside><h2>Location</h2>${overview}${conditions}</aside></div>` +
    backMatter({
      closeups: m.closeups || [],
      seaLabel: m.seaLabel,
      sources: { warnings: false, weather: false, height: false },
      link: m.link,
      kindLower: "area",
    });

  return page({
    tone: "info",
    title: `Area report: ${m.place}`,
    footLeft: `Norway Hazard Map area report, ${m.radius} km: ${m.place}`,
    body,
  });
}

// Sizes are in px at 96 per inch. An A4 page between the margins is 182 mm, or
// 688 px, wide, and Letter 188 mm. The screen view mimics a sheet of paper.
const REPORT_CSS = `
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html{font-size:12px}
body{margin:0;font:1rem/1.45 -apple-system,system-ui,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#111827;background:#fff}
.doc{display:block;max-width:188mm;margin:0 auto}
@media screen{
  body{background:#e5e7eb;padding:24px 12px}
  .doc{max-width:210mm;padding:13mm 14mm;background:#fff;box-shadow:0 1px 3px rgba(15,23,42,.12),0 12px 32px rgba(15,23,42,.12)}
  /* Print starts the maps on a new page; on screen, mark where it would be. */
  .maps{margin-top:22px;padding-top:18px;border-top:1px dashed #d1d5db}
}
.tone-bad{--tone:#dc2626;--ink:#991b1b;--bg:#fef2f2;--line:#fbd5d5}
.tone-unk{--tone:#d97706;--ink:#92400e;--bg:#fffbeb;--line:#fbe3b0}
.tone-ok{--tone:#16a34a;--ink:#166534;--bg:#f0fdf4;--line:#cdeed9}
.tone-info{--tone:#2563eb;--ink:#1e3a8a;--bg:#eff6ff;--line:#d3e2fd}
a{color:#2563eb;text-decoration:none}
.ic{flex:none;display:block}

.brand{display:flex;align-items:center;gap:8px;margin:0 0 10px;color:#6b7280}
.brand .logo{display:grid;place-items:center;width:20px;height:20px;border-radius:6px;background:#0f172a;color:#fff}
.brand b{color:#111827}
.brand .sep{width:1px;height:12px;background:#d1d5db}
.brand .grow{flex:1}

.hero{display:flex;gap:14px;align-items:flex-start;padding:13px 15px;border-radius:14px;background:var(--bg);border:1px solid var(--line);break-inside:avoid}
.badge{flex:none;display:grid;place-items:center;width:40px;height:40px;border-radius:11px;background:var(--tone);color:#fff}
.hero-text{flex:1;min-width:0}
.kicker{margin:0;font-size:.8rem;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--ink)}
h1{margin:2px 0 0;font-size:1.85rem;line-height:1.15;letter-spacing:-.01em}
.coords{margin:2px 0 0;color:#4b5563;font-variant-numeric:tabular-nums}
.verdict{margin:8px 0 0;font-size:1.3rem;font-weight:700;line-height:1.25;color:var(--ink)}
.verdict-note{margin:3px 0 0;color:var(--ink)}
.qr{flex:none;display:flex;flex-direction:column;align-items:center;gap:4px;width:29mm;padding:7px 7px 6px;border-radius:10px;background:#fff;border:1px solid var(--line);color:#4b5563;font-size:.75rem;line-height:1.25;text-align:center}
.qr svg{display:block;width:21mm;height:21mm}

.facts{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));gap:8px;margin-top:10px;break-inside:avoid}
.fact{display:flex;flex-direction:column;gap:0;min-width:0;padding:7px 10px 8px;border:1px solid #e9edf3;border-radius:10px;background:#f8fafc}
.fact-k{display:flex;align-items:center;gap:5px;font-size:.82rem;font-weight:600;color:#6b7280}
.fact-v{font-size:1.3rem;font-weight:700;line-height:1.25;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.fact-v.sm{font-size:1.05rem;line-height:1.3}
.fact-c{font-size:.85rem;color:#6b7280}
.warns{display:flex;flex-direction:column;gap:1px;margin:1px 0}
.warn{display:flex;align-items:center;gap:6px;font-size:.95rem;font-weight:600;line-height:1.35}
.dot{flex:none;width:8px;height:8px;border-radius:50%;background:#9ca3af}
.dot.lvl-green{background:#22c55e}.dot.lvl-yellow{background:#eab308}.dot.lvl-orange{background:#f97316}.dot.lvl-red{background:#dc2626}

h2{margin:0 0 7px;font-size:.8rem;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#6b7280;break-after:avoid}
.main{display:grid;grid-template-columns:minmax(0,1fr) 64mm;gap:7mm;align-items:start;margin-top:14px}
/* Block lists, not flex columns: WebKit (Safari) cannot split a flex container
   across pages, so a list that did not fit beside the map moved to the next
   page whole and left an empty column behind. The rows still never split. */
.hz{list-style:none;margin:0;padding:0}
/* Spaced so seven checks with their longest texts (Havnegata 11 in Sandnes)
   fit on page 1 of Letter paper with room to spare. */
.hz>li+li{margin-top:2px}
.hz-row{display:flex;gap:9px;padding:5px 10px;border-radius:9px;border:1px solid #eef1f5;break-inside:avoid}
.hz-row.hit{background:#fef2f2;border-color:#fbd5d5}
.hz-row.unk{background:#fffbeb;border-color:#fbe3b0}
.hz-row.possible{background:#fff7ed;border-color:#fed7aa}
.hz-ic{flex:none;display:grid;place-items:center;width:20px;height:20px;margin-top:1px;border-radius:50%;color:#fff;background:#16a34a}
.hit .hz-ic{background:#dc2626}.unk .hz-ic{background:#d97706}
.possible .hz-ic{background:#fff;color:#c2410c;border:1.5px solid #ea580c}
.hz-text{flex:1;min-width:0}
.hz-top{display:flex;align-items:baseline;gap:8px}
.chip{margin-left:auto;padding:0 8px;border-radius:999px;font-size:.8rem;font-weight:700;line-height:1.6;white-space:nowrap;background:#dcfce7;color:#166534}
.hit .chip{background:#fee2e2;color:#991b1b}.unk .chip{background:#fef3c7;color:#92400e}.possible .chip{background:#ffedd5;color:#9a3412}
.hz-detail{margin:0;line-height:1.35;color:#374151}
.hz-note{margin:3px 0 0;font-size:.85rem;line-height:1.35;color:#6b7280}
.hz-foot{margin:7px 0 0;font-size:.88rem;color:#6b7280}

.mapfig{margin:0;break-inside:avoid}
.mapfig h3{margin:0 0 5px;font-size:1.05rem}
.mapfig>img{display:block;width:100%;height:auto;border:1px solid #d1d5db}
.scale{margin-top:5px;font-size:.82rem;line-height:1;color:#374151;white-space:nowrap}
.scale i{display:inline-block;height:6px;margin-right:5px;vertical-align:-1px;border:1px solid #111827;background:linear-gradient(90deg,#111827 50%,#fff 50%)}
.key{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:2px;font-size:.85rem;line-height:1.3;color:#374151}
.key li{display:flex;align-items:center;gap:6px}
.sw{flex:none;width:14px;height:14px}
.mk{flex:none;display:block}
.mapfig figcaption{margin-top:4px;font-size:.82rem;line-height:1.35;color:#6b7280}
.nomap{display:grid;place-items:center;aspect-ratio:1/1;padding:0 9mm;border:1px dashed #fbe3b0;border-radius:4px;background:#fffbeb;color:#92400e;text-align:center}
.nomap p{margin:0;font-size:.95rem;line-height:1.45}
/* Fallback map, only when /api/mapimage is unreachable (pdfMapImageFallback). */
.mapwrap.stack{position:relative;width:100%;aspect-ratio:1/1;border:1px solid #d1d5db;overflow:hidden;background:#eef2f7}
.mapwrap.stack img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border:0}
.mapwrap.stack .ov{opacity:.75}
.mapwrap.stack .dec{position:absolute;inset:0;width:100%;height:100%}

.block{margin-top:14px;break-inside:avoid}
.cond{list-style:none;margin:0;padding:0}
.cond>li+li{margin-top:3px}
.cond li{display:flex;gap:8px;align-items:flex-start;break-inside:avoid}
.cond .ic{margin-top:2px;color:#6b7280}

.maps{break-before:page}
.maps .lead{margin:0 0 10px;color:#4b5563;break-after:avoid}
/* Two rows of close-ups must fit on one page of US Letter (250 mm between
   the margins), so the maps stop at 78 mm wide. */
.cgrid{display:grid;grid-template-columns:repeat(2,minmax(0,78mm));justify-content:space-between;gap:6mm 7mm}

.src{margin:0;font-size:.88rem;line-height:1.45;color:#4b5563}
.live{margin:6px 0 0;font-size:.88rem;color:#4b5563;overflow-wrap:anywhere}
.foot{margin:8px 0 0;padding-top:6px;border-top:1px solid #e5e7eb;font-size:.88rem;color:#6b7280}
.in-cell{break-inside:avoid}
/* iOS prints web pages about 22% larger than Chrome (measured on a Letter
   PDF from Safari on an iPhone: the QR box, the map and the text all grew by
   the same factor), so page 1 overflowed and a clean report ran to three
   pages. Zoom the report back to Chrome's size there. Only iOS WebKit supports
   -webkit-touch-callout, so Chrome and Safari on a Mac are not affected (both
   checked). A width query cannot pick out iOS: when WebKit prints, the media
   width is the window's, not the paper's. */
@supports (-webkit-touch-callout:none){@media print{.doc{zoom:.82}}}
/* The preview on a phone, one column. Last, so it wins over the rules above. Printing still uses the page layout. */
@media screen and (max-width:640px){
  body{padding:0}
  .doc{padding:16px 14px;box-shadow:none}
  .brand .sep,.brand .grow+span{display:none}
  .hero{flex-wrap:wrap}
  .qr{display:none}
  .facts{grid-template-columns:repeat(2,minmax(0,1fr))}
  .main,.cgrid{grid-template-columns:minmax(0,1fr)}
}
`;

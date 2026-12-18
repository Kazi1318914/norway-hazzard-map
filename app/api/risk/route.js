// Server-side risk lookup. The browser calls /api/risk?lng=..&lat=.. and this
// route queries NVE's ArcGIS `identify` endpoints server-side (avoids CORS) for
// every hazard the map shows, then returns a clean verdict.
//
// Each check mirrors a map hazard layer. Some NVE services include a coverage /
// index polygon (e.g. "Dekningskart", "Kartleggingsomrade", flood "Analyse-
// omrade") that only means "this area was assessed" — NOT that a hazard exists.
// Those are filtered out so we don't report false positives.
//
// A lookup that fails must never read as "no hazard". Every source below throws
// when it cannot give a real answer, and the check then reports itself as
// unknown (inZone: null) instead of clear.

import { locateInNorway } from "../../../lib/norway-border";
import { NVE_SERVICES, QUICK_CLAY_HAZARD_WHERE, SEA_DEFAULT, seaScenario } from "../../../lib/layers";
import { pointHeight } from "../../../lib/elevation";
import { CONTROLS, controlForService } from "../../../lib/controls";

// Layers that mean "this area was assessed / potentially mappable", not "a
// hazard exists here". `PotensieltSkredfareOmr` is a near-national polygon that
// even covers open sea, so it must be excluded — the real snow-avalanche zones
// are the "...Aktsomhetsomrade" layers.
const COVERAGE_RE = /dekningskart|kartleggingsomr|analyseomr|utbredelse|coverage|potensiel/i;

// One entry per hazard layer on the map. `services` are queried together.
const CHECKS = [
  {
    id: "flood",
    label: "Flood",
    services: [NVE_SERVICES.flood],
    // Only the Flomsone_* polygons are the flood zone itself. The same service
    // also publishes Flomutsatte_bygg_* — the individual BUILDINGS that flood,
    // as points — and those were establishing the verdict on their own. At
    // Drammen no flood-zone polygon covers the point, yet exposed buildings fell
    // inside the identify tolerance, so the report claimed "inside a flood zone"
    // for a site that is outside every one of them.
    zoneRe: /^Flomsone_/i,
  },
  {
    id: "landslide",
    label: "Landslide",
    services: [NVE_SERVICES.landslide],
    // Skredfaresoner3 also returns Pavirkningsomrade, the influence area of a
    // hazard study. It is square kilometres around zones of a few thousand
    // square metres, and its name slips past COVERAGE_RE, so on its own it
    // reported "inside a landslide zone" at points outside every zone (seen at
    // 4.8973, 61.8348 in Bremanger). Only the zones decide. Quick clay has its
    // own check (fetchQuickClay).
    zoneRe: /^Skredfaresone_\d+/i,
  },
  { id: "snow", label: "Snow avalanche", services: [NVE_SERVICES.snow] },
  { id: "rock", label: "Rock avalanche", services: [NVE_SERVICES.rock] },
];

/** ArcGIS JSON, or a throw. A missing service answers HTTP 200 with an
 *  `error` body, so the status alone proves nothing. */
async function arcgisJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`http ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`arcgis ${j.error.code}: ${j.error.message}`);
  return j;
}

/** `layers` is ArcGIS's own syntax: "all", or "all:0,1" for those layers only. */
async function identify(service, lng, lat, layers = "all") {
  const d = 0.02; // ~1.5–2 km half-window for the pixel-based tolerance
  const ext = `${lng - d},${lat - d},${lng + d},${lat + d}`;
  const p = new URLSearchParams({
    geometry: `${lng},${lat}`,
    geometryType: "esriGeometryPoint",
    sr: "4326",
    tolerance: "4",
    mapExtent: ext,
    imageDisplay: "600,600,96",
    layers,
    returnGeometry: "false",
    f: "json",
  });
  const j = await arcgisJson(`${service}/identify?${p.toString()}`);
  if (!Array.isArray(j.results)) throw new Error("identify answered without results");
  return j.results;
}

const layerNameOf = (r) => String(r.layerName || "").trim();
/** Whether one identify result is a hazard zone for this check. */
const isZoneHit = (c, r) => !COVERAGE_RE.test(layerNameOf(r)) && (!c.zoneRe || c.zoneRe.test(layerNameOf(r)));

/**
 * Whether a service that just found nothing still finds a zone at its control
 * point (lib/controls.js). An overloaded server can answer with an empty but
 * valid list, which would otherwise read as "clear". A failed or empty control
 * means the empty answer cannot be believed.
 */
async function controlStillAnswers(service, c) {
  const ctl = controlForService(service);
  if (!ctl) return false; // no way to vouch for the answer, so do not
  try {
    const results = await identify(service, ctl.lng, ctl.lat);
    return results.some((r) => isZoneHit(c, r));
  } catch {
    return false;
  }
}

const UNTRUSTED_NVE =
  "Not checked properly. NVE also returned nothing for a test point inside one of its own zones, so its answer here cannot be trusted.";

function distinct(results, key) {
  const s = new Set();
  for (const r of results) {
    const v = r.attributes && r.attributes[key];
    if (v && v !== "Null" && v !== "null") s.add(String(v).trim());
  }
  return [...s];
}

function detailFor(id, hits, all) {
  if (id === "flood") {
    const name = distinct(all, "flomsoneNavn")[0];
    // Read the return period off the LAYER NAME, never off `gjentaksinterval`.
    // On the climate-adjusted layer NVE stores the climate YEAR in that field, so
    // Flomsone_200ar_klima reports 2100 and the old text read "the 2100-year
    // flood" — a return period that does not exist. The layer names are the
    // reliable source: Flomsone_10ar through Flomsone_1000ar, plus
    // Flomsone_200ar_klima.
    const periods = new Set();
    let klima = false;
    for (const r of hits) {
      const m = /^Flomsone_(\d+)ar(_klima)?$/i.exec(String(r.layerName || "").trim());
      if (!m) continue;
      periods.add(parseInt(m[1], 10));
      if (m[2]) klima = true;
    }
    const iv = [...periods].sort((a, b) => a - b);
    const parts = [];
    if (name) parts.push(`flood zone "${name}"`);
    if (iv.length) {
      parts.push(
        `inundated at the ${iv.join(", ")}-year flood` +
          (klima ? ", counting the 2100 climate projection" : "")
      );
    }
    return parts.length ? `Inside a ${parts.join("; ")}.` : "Inside a mapped flood zone.";
  }
  if (id === "landslide") return "Inside a mapped landslide hazard zone (steep-terrain skred).";
  if (id === "snow") return "Inside a mapped snow-avalanche susceptibility area.";
  if (id === "rock") return "Inside a mapped rock-avalanche (fjellskred) zone. These zones can include tsunami run-out.";
  return "Inside a mapped hazard zone.";
}

// ---------------------------------------------------------------------------
// "How close is the nearest zone?"
//
// A bare "no mapped hazard here" hides the difference between a site in the
// middle of a plateau and one 30 m outside a flood line. For each hazard that
// misses, we find the distance to the nearest mapped polygon.
//
// One queryable polygon layer per check (same ids as the area route). Radon is
// absent on purpose: every square metre of Norway is inside some radon polygon,
// so "distance to the nearest one" is always zero and means nothing.
// ---------------------------------------------------------------------------
// Each check may span several services, and the distance has to span the same
// ones. Querying only Skredfaresoner3 reported "nothing within 5 km" at
// Brattora in Trondheim while 80 quick-clay polygons sat inside that radius,
// because quick clay lives in separate services. The quick-clay distance
// counts the mapped zones only: NVE's rated Lav or higher, and Statens
// vegvesen's areas. The 2024 susceptibility map covers whole valleys, so a
// distance to it would say little.
const NEAREST = {
  flood: [{ service: NVE_SERVICES.flood, layer: 22 }],
  landslide: [{ service: NVE_SERVICES.landslide, layer: 7 }], // Skredfaresone_1000
  "quick-clay": [
    { service: NVE_SERVICES.quickClay, layer: 0, where: QUICK_CLAY_HAZARD_WHERE }, // KvikkleireFaregrad
    { service: NVE_SERVICES.quickClaySvv, layer: 1 }, // SVV_Kvikkleireomr
  ],
  snow: [{ service: NVE_SERVICES.snow, layer: 2 }],
  rock: [{ service: NVE_SERVICES.rock, layer: 8 }],
};
const NEAREST_SEARCH_KM = 5;

/** Distance from a point to a line segment, all in the same planar units. */
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Ground distance (metres) to the nearest polygon of `spec` within
 * NEAREST_SEARCH_KM, or null if nothing is in range. Throws if the lookup
 * failed: "nothing within 5 km" is a claim, and a dead service cannot make it.
 *
 * `maxAllowableOffset` is what makes this affordable: these polygons can carry
 * tens of thousands of vertices, and generalising to ~25 m turns a multi-MB
 * response into a few KB. The error it introduces is far below the precision we
 * report ("about 1.2 km").
 *
 * Distances are computed in web mercator and then multiplied by cos(lat),
 * because a mercator metre is shorter than a ground metre away from the equator
 * — at 60 degrees north, by a factor of two.
 */
async function nearestInLayer(spec, lng, lat) {
  const m = lngLatToMeters(lng, lat);
  // Search box in mercator units, so it covers NEAREST_SEARCH_KM on the ground.
  const d = (NEAREST_SEARCH_KM * 1000) / Math.cos((lat * Math.PI) / 180);
  const p = new URLSearchParams({
    geometry: `${m.x - d},${m.y - d},${m.x + d},${m.y + d}`,
    geometryType: "esriGeometryEnvelope",
    inSR: "3857",
    spatialRel: "esriSpatialRelIntersects",
    returnGeometry: "true",
    outSR: "3857",
    maxAllowableOffset: "25",
    resultRecordCount: "60",
    outFields: "",
    f: "json",
  });
  if (spec.where) p.set("where", spec.where);
  const j = await arcgisJson(`${spec.service}/${spec.layer}/query?${p.toString()}`);
  if (!Array.isArray(j.features)) throw new Error("query answered without features");
  let best = Infinity;
  for (const f of j.features) {
    const rings = (f.geometry && f.geometry.rings) || [];
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1];
        const b = ring[i];
        if (!isFinite(a[0]) || !isFinite(b[0])) continue;
        const dist = segDist(m.x, m.y, a[0], a[1], b[0], b[1]);
        if (dist < best) best = dist;
      }
    }
  }
  if (!isFinite(best)) return null;
  const ground = best * Math.cos((lat * Math.PI) / 180);
  return ground <= NEAREST_SEARCH_KM * 1000 ? ground : null;
}

/**
 * Closest of several layers: { m } with m null when none has anything in
 * range, or { failed: true } when any layer could not be asked. A partial
 * answer is not reported as the nearest, since the silent layer may hold a
 * closer zone.
 */
async function nearestZoneM(specs, lng, lat) {
  const got = await Promise.allSettled(specs.map((sp) => nearestInLayer(sp, lng, lat)));
  if (got.some((g) => g.status === "rejected")) return { failed: true, m: null };
  const found = got.map((g) => g.value).filter((v) => v != null);
  return { failed: false, m: found.length ? Math.min(...found) : null };
}

/** "about 400 m away" / "about 2.3 km away" — rounded, never falsely precise. */
function nearestPhrase({ failed, m: metres }) {
  if (failed) return "The distance to the nearest mapped zone could not be measured.";
  if (metres == null) return `Nothing mapped within ${NEAREST_SEARCH_KM} km.`;
  if (metres < 950) return `The nearest mapped zone is about ${Math.max(10, Math.round(metres / 10) * 10)} m away.`;
  return `The nearest mapped zone is about ${(metres / 1000).toFixed(1)} km away.`;
}

// ---------------------------------------------------------------------------
// Quick clay (kvikkleire).
//
// Three sources, read together (lib/layers.js):
//  - NVE's mapped quick-clay zones. Each has a hazard degree, and only Lav,
//    Middels and Høy are a hazard: a zone rated Ingen was assessed and found
//    safe. At Ask in Gjerdrum the same point touches a Lav and an Ingen zone.
//  - Statens vegvesen's quick-clay areas, and the boreholes where they found
//    quick clay.
//  - NVE's 2024 susceptibility map, which marks where quick clay may be. It
//    covers Stavanger, Bergen's Bryggen and Havnegata 11 in Sandnes, so it is
//    not a hazard zone. A site inside it, or next to an SVV borehole that found
//    quick clay, is "possible": shown as its own state, and not counted in the
//    verdict's mapped hazard zones.
//
// identify returns field aliases (faregrad, skrdOmrNvn, objType, NAVN), not the
// field names the query operation uses.
// ---------------------------------------------------------------------------
const QC_DEGREE = { Høy: "high", Middels: "medium", Lav: "low" };
const QC_RANK = { high: 3, medium: 2, low: 1 };

function attr(r, key) {
  const v = r.attributes && r.attributes[key];
  return v == null || v === "Null" || v === "null" || String(v).trim() === "" ? null : String(v).trim();
}
const qcRated = (rs) => rs.filter((r) => r.layerId === 0 && QC_DEGREE[attr(r, "faregrad")]);
const qcSafe = (rs) => rs.filter((r) => r.layerId === 0 && attr(r, "faregrad") === "Ingen");
const svvAreas = (rs) => rs.filter((r) => /^SVV_Kvikkleireomr/i.test(layerNameOf(r)));
const svvBoreholes = (rs) => rs.filter((r) => /^SVV_Kvikkleirepunkt/i.test(layerNameOf(r)));
const qcAware = (rs) => rs.filter((r) => r.layerId === 0);

const QC_SOURCES = {
  zones: { service: NVE_SERVICES.quickClay, layers: "all:0", control: CONTROLS.quickClay, hit: qcRated },
  svv: { service: NVE_SERVICES.quickClaySvv, layers: "all:0,1", control: CONTROLS.quickClaySvv, hit: svvAreas },
  aware: { service: NVE_SERVICES.quickClayAware, layers: "all:0", control: CONTROLS.quickClayAware, hit: qcAware },
};

/** Whether a source still finds its own control zone (see lib/controls.js). */
async function qcControlAnswers(src) {
  try {
    const rs = await identify(src.service, src.control.lng, src.control.lat, src.layers);
    return src.hit(rs).length > 0;
  } catch {
    return false;
  }
}

/** `"Askjordet"` style name, or "" when the zone has none. */
const quoted = (name) => (name ? ` "${name}"` : "");

function quickClayZoneDetail(rated, areas) {
  const parts = [];
  if (rated.length) {
    // The worst degree decides, and names the zone it belongs to.
    const top = rated.reduce((a, b) =>
      QC_RANK[QC_DEGREE[attr(b, "faregrad")]] > QC_RANK[QC_DEGREE[attr(a, "faregrad")]] ? b : a
    );
    const degree = QC_DEGREE[attr(top, "faregrad")];
    let s = `Inside the quick-clay zone${quoted(attr(top, "skrdOmrNvn"))}, which NVE rates as ${degree} hazard`;
    // objType UtlopOmr: the run-out area, which the debris of a slide that
    // starts in the zone can reach. UtlosningOmr is where it would start.
    if (attr(top, "objType") === "UtlopOmr") s += ". The site is in the zone's run-out area, which the debris of a slide can reach";
    parts.push(s + ".");
  }
  if (areas.length) {
    parts.push(`${rated.length ? "It is also inside" : "Inside"} Statens vegvesen's quick-clay area${quoted(attr(areas[0], "NAVN"))}.`);
  }
  return `${parts.join(" ")} A geotechnical assessment is required here.`;
}

/** The quick-clay check. Never throws: anything unexpected reads as unknown. */
async function fetchQuickClay(lng, lat) {
  try {
    return await quickClayAt(lng, lat);
  } catch {
    return { id: "quick-clay", label: "Quick clay", inZone: null, detail: "Lookup failed (NVE not reachable).", severity: "unknown" };
  }
}

async function quickClayAt(lng, lat) {
  const base = { id: "quick-clay", label: "Quick clay" };
  const unknown = (detail) => ({ ...base, inZone: null, detail, severity: "unknown" });
  const keys = Object.keys(QC_SOURCES);
  const settled = await Promise.allSettled(keys.map((k) => identify(QC_SOURCES[k].service, lng, lat, QC_SOURCES[k].layers)));
  const got = Object.fromEntries(keys.map((k, i) => [k, settled[i].status === "fulfilled" ? settled[i].value : null]));

  // A mapped zone stands even if another source failed.
  const rated = got.zones ? qcRated(got.zones) : [];
  const areas = got.svv ? svvAreas(got.svv) : [];
  if (rated.length || areas.length) {
    const degrees = rated.map((r) => QC_DEGREE[attr(r, "faregrad")]);
    return {
      ...base,
      inZone: true,
      detail: quickClayZoneDetail(rated, areas),
      severity: "high",
      degree: degrees.length ? degrees.reduce((a, b) => (QC_RANK[b] > QC_RANK[a] ? b : a)) : null,
      // Which sources hit, so the PDF close-up knows which part of the map
      // must show a zone (lib/layers.js partKeys).
      sources: [rated.length ? "nve" : null, areas.length ? "svv" : null].filter(Boolean),
    };
  }
  const failed = keys.filter((k) => !got[k]);
  if (failed.length === keys.length) return unknown("Lookup failed (NVE not reachable).");
  if (got.zones == null || got.svv == null) {
    return unknown("Only partly checked. One of the NVE sources did not answer, so a zone could be missed.");
  }
  if (got.aware == null) {
    return unknown(
      "Only partly checked. NVE's 2024 susceptibility map did not answer, so whether quick clay may be here is unknown."
    );
  }

  const inAware = qcAware(got.aware).length > 0;
  const boreholes = svvBoreholes(got.svv).length > 0;
  const safe = qcSafe(got.zones);
  // An empty answer is only believed if the same source still finds its own
  // control zone. A hit on the susceptibility map needs no such proof.
  const [nearest, trusted] = await Promise.all([
    nearestZoneM(NEAREST["quick-clay"], lng, lat),
    Promise.all([
      qcControlAnswers(QC_SOURCES.zones),
      qcControlAnswers(QC_SOURCES.svv),
      inAware ? true : qcControlAnswers(QC_SOURCES.aware),
    ]).then((oks) => oks.every(Boolean)),
  ]);
  if (!trusted) return unknown(UNTRUSTED_NVE);

  // Kept short: this row is the longest on page 1 of the PDF, and one line
  // more pushed Havnegata 11 in Sandnes onto a third Letter page.
  const possible = inAware || boreholes;
  const lines = [];
  if (possible) {
    const why = [
      inAware ? "Inside NVE's 2024 quick-clay susceptibility map" : null,
      boreholes ? `${inAware ? "and " : ""}Statens vegvesen found quick clay in a borehole right by the site` : null,
    ].filter(Boolean);
    lines.push(`${why.join(", ")}, though no hazard zone is mapped here.`);
  } else {
    lines.push("No quick-clay hazard zone at this point, and it is outside NVE's 2024 susceptibility map.");
  }
  // No zone name here: the largest of these zones cover whole municipalities
  // (1 037 km² of Kvinnherad) and are simply called "Område uten fare".
  if (safe.length) lines.push("NVE has assessed the ground here and rates its quick-clay hazard as none.");
  if (possible) lines.push("Quick clay may be in the ground, so have it assessed before building.");
  lines.push(nearestPhrase(nearest));
  return {
    ...base,
    inZone: false,
    possible: possible || undefined,
    detail: lines.join(" "),
    severity: possible ? "possible" : "none",
    nearestM: nearest.m,
  };
}

// ---------------------------------------------------------------------------
// Storm surge and sea level rise (Kartverket).
//
// The scenario matters as much as the location: a site can sit above today's
// 200-year surge and below the same surge once 2100 sea level is added. The
// caller picks, and the answer names the scenario it used.
// ---------------------------------------------------------------------------
const KV_STORMFLO = "https://wms.geonorge.no/skwms1/wms.stormflo_havniva";

/**
 * GetFeatureInfo GML from a MapServer WMS, or a throw. Kartverket and NGU both
 * wrap every real answer, empty or not, in <msGMLOutput>. Errors arrive as HTTP
 * 400 or as a 200 ServiceExceptionReport, and either one used to parse as "no
 * features here", which the checks then reported as no hazard.
 */
async function gmlText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`http ${res.status}`);
  const t = await res.text();
  if (!t.includes("<msGMLOutput")) throw new Error("not a GetFeatureInfo answer");
  return t;
}

/** Surge zone water levels (cm above NN2000) at a point, and the raw GML. */
async function surgeAt(sc, lng, lat) {
  const m = lngLatToMeters(lng, lat);
  const d = 60; // surge zones follow an elevation contour, so keep the probe tight
  const u =
    `${KV_STORMFLO}?service=WMS&version=1.3.0&request=GetFeatureInfo` +
    `&layers=${sc.id}&query_layers=${sc.id}&crs=EPSG:3857` +
    `&bbox=${m.x - d},${m.y - d},${m.x + d},${m.y + d}` +
    `&width=101&height=101&i=50&j=50&info_format=application/vnd.ogc.gml&feature_count=5`;
  const t = await gmlText(u);
  const levels = [...t.matchAll(/<vannstandovernn2000>(-?\d+)<\/vannstandovernn2000>/g)].map((x) => parseInt(x[1], 10));
  return { t, levels };
}

async function fetchSeaLevel(lng, lat, scenarioId) {
  const sc = seaScenario(scenarioId);
  const base = { id: "sea-level", label: "Storm surge & sea level" };
  try {
    const { t, levels } = await surgeAt(sc, lng, lat);
    if (!levels.length) {
      // The zones include the sea, so the Oslofjord control is inside every
      // scenario. If it comes back empty too, so could this answer.
      const ctl = await surgeAt(sc, CONTROLS.sea.lng, CONTROLS.sea.lat).catch(() => null);
      if (!ctl || !ctl.levels.length) {
        return {
          ...base,
          inZone: null,
          detail:
            "Not checked properly. Kartverket also returned nothing for a test point in the sea, so its answer here cannot be trusted.",
          severity: "unknown",
          scenario: sc.id,
          scenarioLabel: sc.label,
          note: sc.what,
        };
      }
      return {
        ...base,
        inZone: false,
        detail: `Above the ${sc.label.toLowerCase()} line at this point.`,
        severity: "none",
        scenario: sc.id,
        scenarioLabel: sc.label,
        note: sc.what,
      };
    }
    // vannstandovernn2000 is centimetres above the NN2000 height datum.
    const cm = Math.max(...levels);
    const cls = (t.match(/<sikkerhetsklasseflom>([^<]+)<\/sikkerhetsklasseflom>/) || [])[1];
    const clsBit = cls ? ` Kartverket files this zone under TEK17 flood safety class ${cls.trim()}.` : "";
    return {
      ...base,
      inZone: true,
      detail:
        `Inside the ${sc.label.toLowerCase()} zone. The water reaches ` +
        `${(cm / 100).toFixed(2)} m above NN2000 here.${clsBit}`,
      severity: "high",
      scenario: sc.id,
      scenarioLabel: sc.label,
      // NN2000 needs saying once a height is quoted, or the number is unreadable.
      note: `${sc.what} NN2000 is Norway's height reference, close to mean sea level.`,
      levelM: cm / 100,
      safetyClass: cls ? cls.trim() : null,
    };
  } catch {
    return {
      ...base,
      inZone: null,
      detail: "Lookup failed (Kartverket not reachable).",
      severity: "unknown",
      scenario: sc.id,
      scenarioLabel: sc.label,
      note: sc.what,
    };
  }
}

// ---- contextual (non-hazard-zone) info: weather, climate, earthquakes ----
function wmo(code) {
  const m = {
    0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "rime fog",
    51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 61: "light rain", 63: "rain", 65: "heavy rain",
    66: "freezing rain", 67: "freezing rain", 71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains",
    80: "rain showers", 81: "rain showers", 82: "violent showers", 85: "snow showers", 86: "snow showers",
    95: "thunderstorm", 96: "thunderstorm w/ hail", 99: "thunderstorm w/ hail",
  };
  return m[code] || "unclear conditions";
}
async function fetchWeather(lng, lat) {
  try {
    // timezone=auto so the observation time is local to the site, not UTC —
    // a weather reading is meaningless without knowing when it was taken.
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,weather_code&wind_speed_unit=ms&timezone=auto`;
    const j = await (await fetch(u, { signal: AbortSignal.timeout(12000) })).json();
    const c = j.current;
    if (!c) return null;
    const rain = c.precipitation > 0 ? `, ${c.precipitation} mm/h now` : "";
    const gust = c.wind_gusts_10m != null ? ` (gusts ${Math.round(c.wind_gusts_10m)})` : "";
    const text = `${Math.round(c.temperature_2m)}°C, ${wmo(c.weather_code)}, wind ${Math.round(c.wind_speed_10m)}${gust} m/s${rain}.`;
    // c.time is local wall-clock ("2026-08-22T12:30") in j.timezone.
    let observedAt = null;
    if (c.time) {
      const [d, t] = String(c.time).split("T");
      observedAt = `${d} ${(t || "").slice(0, 5)}${j.timezone_abbreviation ? " " + j.timezone_abbreviation : ""}`;
    }
    return { text, observedAt, timezone: j.timezone || null };
  } catch {
    return null;
  }
}
async function fetchClimate(lng, lat) {
  try {
    const end = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
    const start = new Date(Date.now() - 370 * 86400000).toISOString().slice(0, 10);
    const u = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}&start_date=${start}&end_date=${end}&daily=precipitation_sum`;
    const d = (await (await fetch(u, { signal: AbortSignal.timeout(15000) })).json()).daily;
    const vals = (d?.precipitation_sum || []).filter((x) => x != null);
    if (!vals.length) return null;
    const total = Math.round(vals.reduce((a, b) => a + b, 0));
    return `About ${total.toLocaleString("en-US")} mm of rain and snow.`;
  } catch {
    return null;
  }
}
/** "24 Aug 1995" reads faster than "1995-08-24" in prose. */
function fmtDay(ms) {
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371, toR = (x) => (x * Math.PI) / 180;
  const dLat = toR(lat2 - lat1), dLon = toR(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toR(lat1)) * Math.cos(toR(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
async function fetchQuakes(lng, lat, fromMs) {
  try {
    const startDate = new Date(fromMs).toISOString().slice(0, 10);
    // Phrase the window the same way the earthquake timeline does.
    const days = (Date.now() - fromMs) / 86400000;
    const since = days <= 400 ? "in the past 12 months" : `since ${new Date(fromMs).getFullYear()}`;
    const u = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=${lat}&longitude=${lng}&maxradiuskm=50&starttime=${startDate}&minmagnitude=2`;
    const f = (await (await fetch(u, { signal: AbortSignal.timeout(15000) })).json()).features || [];
    if (!f.length) return `Nothing of magnitude 2 or above within 50 km ${since}.`;
    // Report the MOST RECENT event (not the nearest): "has anything happened
    // here lately" is the question a reader actually has.
    let latest = null;
    for (const x of f) {
      const t = x.properties.time;
      if (!latest || t > latest.time) {
        const [lo, la] = x.geometry.coordinates;
        latest = { time: t, mag: x.properties.mag, km: haversineKm(lat, lng, la, lo) };
      }
    }
    const when = fmtDay(latest.time);
    return (
      `${f.length} of magnitude 2 or above within 50 km ${since}. ` +
      `The most recent was M${latest.mag}, ${Math.round(latest.km)} km away, on ${when}.`
    );
  } catch {
    return null;
  }
}

// The NGU class names are opaque unless you read Norwegian, so gloss them.
// Keys are matched loosely because the register is not perfectly consistent.
function radonGloss(besk) {
  const t = (besk || "").toLowerCase();
  if (t.includes("særlig")) return "particularly high";
  if (t.includes("høy")) return "high";
  if (t.includes("moderat")) return "moderate to low";
  if (t.includes("usikker")) return "uncertain, not surveyed in detail";
  return null;
}

// Radon: NGU WMS exposes GetFeatureInfo but not attributes, so we detect
// presence (a feature is returned only when the point is inside a radon
// susceptibility polygon). The class itself is visible via the map layer.
function lngLatToMeters(lng, lat) {
  const R = 6378137;
  return { x: (R * lng * Math.PI) / 180, y: R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) };
}
/** NGU's radon classes at a point, or a throw if NGU did not really answer. */
async function radonAt(lng, lat) {
  const m = lngLatToMeters(lng, lat);
  const d = 250;
  const bbox = `${m.x - d},${m.y - d},${m.x + d},${m.y + d}`;
  const u =
    `https://geo.ngu.no/mapserver/RadonWMS2?service=WMS&version=1.1.1&request=GetFeatureInfo` +
    `&layers=Radon_aktsomhet&query_layers=Radon_aktsomhet&srs=EPSG:3857&bbox=${bbox}` +
    `&width=101&height=101&x=50&y=50&info_format=application/vnd.ogc.gml`;
  const t = await gmlText(u);
  // Every area gets a class: aktsomhetgrad 0=Usikker, 1=Moderat til lav,
  // 2=Høy, 3=Særlig høy. Only 2–3 (høy) are an actual radon concern — being
  // inside a "moderat til lav" (1) or "usikker" (0) polygon is NOT a hazard.
  return {
    grads: [...t.matchAll(/<aktsomhetgrad>(\d+)<\/aktsomhetgrad>/g)].map((x) => parseInt(x[1], 10)),
    besks: [...t.matchAll(/<aktsomhetgrad_besk>([^<]+)<\/aktsomhetgrad_besk>/g)].map((x) => x[1].trim()),
  };
}

async function fetchRadon(lng, lat) {
  const failed = (detail) => ({ id: "radon", label: "Radon", inZone: null, detail, severity: "unknown" });
  try {
    const { grads, besks } = await radonAt(lng, lat);
    if (!grads.length && !besks.length) {
      // NGU maps land only, so a lake or a fjord really has no class. A fault
      // looks the same, so the control point (Oslo, always classed) decides.
      const ctl = await radonAt(CONTROLS.radon.lng, CONTROLS.radon.lat).catch(() => null);
      if (!ctl || !ctl.grads.length) {
        return failed(
          "Not checked properly. NGU also returned nothing for a test point it always classes, so its answer here cannot be trusted."
        );
      }
      return { id: "radon", label: "Radon", inZone: false, detail: "No radon susceptibility mapped at this point.", severity: "none" };
    }
    const maxGrad = grads.length ? Math.max(...grads) : -1;
    const cls = besks[grads.indexOf(maxGrad)] || besks[0] || "unknown class";
    const elevated = maxGrad >= 2;
    return {
      id: "radon",
      label: "Radon",
      inZone: elevated,
      detail: elevated
        ? `Inside a "${cls}" area (${radonGloss(cls) || "elevated"}). Measure radon before building or buying.`
        : `${cls}${radonGloss(cls) ? ` (${radonGloss(cls)})` : ""}.`,
      severity: elevated ? "high" : "none",
    };
  } catch {
    return failed("Lookup failed (NGU not reachable).");
  }
}

// Which Norwegian municipality/county is this point in? Empty = outside Norway.
async function fetchCounty(lng, lat) {
  try {
    const k = await (
      await fetch(`https://api.kartverket.no/kommuneinfo/v1/punkt?nord=${lat}&ost=${lng}&koordsys=4326`, {
        signal: AbortSignal.timeout(12000),
      })
    ).json();
    return k && k.fylkesnavn ? { county: k.fylkesnavn, municipality: k.kommunenavn } : null;
  } catch {
    return null;
  }
}

// Live Varsom danger levels (flood + landslide) for an already-resolved county.
const LEVELS = { 1: "green", 2: "yellow", 3: "orange", 4: "red" };
async function fetchWarnings(lng, lat) {
  const here = await fetchCounty(lng, lat);
  const county = here && here.county;
  if (!county) return null; // kommuneinfo down or offshore — skip warnings (fail-open)
  try {
    const today = new Date().toISOString().slice(0, 10);
    const levelFor = async (kind, ver) => {
      try {
        const arr = await (
          await fetch(`https://api01.nve.no/hydrology/forecast/${kind}/${ver}/api/Warning/All/1/${today}/${today}`, {
            signal: AbortSignal.timeout(12000),
          })
        ).json();
        let lvl = 1;
        for (const w of arr || []) {
          const cs = w.CountyList || [];
          if (cs.some((c) => (c.Name || "").toLowerCase() === county.toLowerCase()))
            lvl = Math.max(lvl, parseInt(w.ActivityLevel) || 1);
        }
        return lvl;
      } catch {
        return null;
      }
    };
    const [flood, landslide] = await Promise.all([levelFor("flood", "v1.0.10"), levelFor("landslide", "v1.0.6")]);
    return { county, flood: flood ? LEVELS[flood] : null, landslide: landslide ? LEVELS[landslide] : null };
  } catch {
    return null;
  }
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const lng = parseFloat(searchParams.get("lng"));
  const lat = parseFloat(searchParams.get("lat"));
  if (!isFinite(lng) || !isFinite(lat)) {
    return Response.json({ error: "lng and lat required" }, { status: 400 });
  }
  // Earthquake window start (epoch ms); defaults to the last 12 months.
  const fromMs = parseInt(searchParams.get("from"), 10) || Date.now() - 365 * 86400000;
  // Which storm-surge scenario to score against (see SEA_SCENARIOS).
  const seaId = searchParams.get("sea") || SEA_DEFAULT;

  // Gate: this map only has Norwegian data. Outside Norway → bail early.
  // The offline outline answers most points; islands and coastal waters it
  // misses are confirmed with Kartverket (lib/norway-border.js). If Kartverket
  // cannot be asked, say the lookup failed rather than "outside Norway".
  const inside = await locateInNorway(lng, lat);
  if (inside === null) return Response.json({ error: "Could not check whether this point is in Norway. Try again." }, { status: 503 });
  if (!inside) {
    return Response.json({ lng, lat, outside: true });
  }

  const hazardsP = Promise.all(
    CHECKS.map(async (c) => {
      try {
        const settled = await Promise.allSettled(c.services.map((s) => identify(s, lng, lat)));
        const all = [];
        let failed = 0;
        settled.forEach((r, i) => {
          if (r.status === "fulfilled") all.push(...r.value.map((x) => ({ ...x, _svc: c.services[i] })));
          else failed++;
        });
        const named = layerNameOf;
        const hits = all.filter((r) => isZoneHit(c, r));
        // A hit from one source stands even if another source failed.
        if (hits.length > 0) {
          return { id: c.id, label: c.label, inZone: true, detail: detailFor(c.id, hits, all), severity: "high" };
        }
        // No hit, but not every source answered: that is not a clear.
        if (failed) {
          return {
            id: c.id,
            label: c.label,
            inZone: null,
            detail:
              failed === c.services.length
                ? "Lookup failed (NVE not reachable)."
                : "Only partly checked. One of the NVE sources did not answer, so a zone could be missed.",
            severity: "unknown",
          };
        }
        // Clear of the zone, if the services can be believed. The control
        // lookups run alongside the distance query, so they add no wait.
        // Distance is what turns "not in a flood zone" into something a buyer
        // can act on.
        const specs = NEAREST[c.id];
        const [nearest, trusted] = await Promise.all([
          specs ? nearestZoneM(specs, lng, lat) : null,
          Promise.all(c.services.map((s) => controlStillAnswers(s, c))).then((oks) => oks.every(Boolean)),
        ]);
        if (!trusted) {
          return { id: c.id, label: c.label, inZone: null, detail: UNTRUSTED_NVE, severity: "unknown" };
        }
        // Dropping the buildings layer from the verdict should not drop the
        // signal. The two datasets genuinely disagree in places: at Drammen a
        // flood-exposed building sits within 50 m of a point whose nearest
        // mapped zone is 1.9 km away, so this is reported as its own fact rather
        // than folded into the distance.
        const exposed = c.id === "flood" && all.some((r) => /^Flomutsatte_bygg/i.test(named(r)));
        return {
          id: c.id,
          label: c.label,
          inZone: false,
          detail:
            `No mapped ${c.label.toLowerCase()} hazard at this point.` +
            (nearest ? ` ${nearestPhrase(nearest)}` : "") +
            (exposed
              ? " NVE separately records flood-exposed buildings at this spot, so the local flood study is worth reading even though no zone reaches it."
              : ""),
          severity: "none",
          nearestM: nearest ? nearest.m : null,
          exposedBuildings: exposed || undefined,
        };
      } catch (e) {
        return { id: c.id, label: c.label, inZone: null, detail: "Lookup failed (NVE not reachable).", severity: "unknown" };
      }
    })
  );

  // Hazard checks (incl. radon) and contextual info all run in parallel.
  const [nveHazards, quickClay, radon, sea, weather, climate, quakes, warnings, height] = await Promise.all([
    hazardsP,
    fetchQuickClay(lng, lat),
    fetchRadon(lng, lat),
    fetchSeaLevel(lng, lat, seaId),
    fetchWeather(lng, lat),
    fetchClimate(lng, lat),
    fetchQuakes(lng, lat, fromMs),
    fetchWarnings(lng, lat),
    // Context, not a hazard check, so a failure here never touches the verdict.
    pointHeight(lng, lat).catch(() => ({ kind: "failed", m: null })),
  ]);

  // Quick clay sits next to landslide, so the two read together.
  const at = nveHazards.findIndex((h) => h.id === "landslide") + 1;
  const hazards = [...nveHazards.slice(0, at), quickClay, ...nveHazards.slice(at), radon, sea];
  const hitCount = hazards.filter((h) => h.inZone === true).length;
  // "clear" is only earned when every check answered. Otherwise the verdict is
  // "incomplete", and the client says how many checks are missing.
  const unknownCount = hazards.filter((h) => h.inZone === null).length;
  // Not a mapped zone, so not a hit, and the verdict can still be "clear".
  const possibleCount = hazards.filter((h) => h.possible).length;
  return Response.json({
    lng,
    lat,
    hazards,
    overall: hitCount > 0 ? "at-risk" : unknownCount > 0 ? "incomplete" : "clear",
    hitCount,
    unknownCount,
    possibleCount,
    warnings,
    height,
    context: { weather, climate, quakes },
  });
}

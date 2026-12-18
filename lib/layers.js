// ---------------------------------------------------------------------------
// Data sources for the Norway natural-hazard map.
//
// All hazard layers come from NVE (Norges vassdrags- og energidirektorat),
// served from their public ArcGIS REST servers. We use each service's
// `export` operation, which renders ALL visible sub-layers of the service as a
// single transparent PNG for a given bounding box. This avoids having to know
// the exact internal WMS layer names — one endpoint = one toggleable overlay.
//
// MapLibre fills in {bbox-epsg-3857} per raster tile request.
//
// To add a hazard: copy a block below and change `id`, `label`, `color`, and
// the service in NVE_SERVICES. To find more services, browse:
//   https://kart.nve.no/enterprise/rest/services
// ---------------------------------------------------------------------------

// NVE serves its maps from two ArcGIS servers and moves services between them
// without redirects. By December 2026 Skredfaresoner3, SnoskredAktsomhet and
// Fjellskred1 were gone from gis3, which answers HTTP 200 with
// {"error":{"code":404,"message":"Service not found"}} for each of them, so the
// map layers went blank and every check read "no hazard here". They now live on
// kart.nve.no, with rock avalanche renamed Fjellskred2 (same layer ids). The
// flood and SVV quick-clay services are still read from gis3. kart.nve.no has
// copies of both (Flomsoner2 and Mapservices/SVVkvikkleire), not used yet.
//
// The routes and map layers all read their URLs from here, so the next move is
// a one-line change. (The old nve.geodataonline.no host no longer resolves.)
const NVE_GIS3 = "https://gis3.nve.no/map/rest/services";
const NVE_KART = "https://kart.nve.no/enterprise/rest/services";

export const NVE_SERVICES = {
  flood: `${NVE_GIS3}/Mapservices/FlomsoneKart2/MapServer`,
  landslide: `${NVE_KART}/Skredfaresoner3/MapServer`,
  // Quick clay has three sources. NVE's mapped quick-clay zones, each rated
  // Ingen, Lav, Middels or Høy (layer 0, KvikkleireFaregrad).
  quickClay: `${NVE_KART}/SkredKvikkleire2/MapServer`,
  // The quick-clay areas (layer 1) and borehole finds (layer 0) from Statens
  // vegvesen's road projects. A separate dataset, not a subset of NVE's zones.
  quickClaySvv: `${NVE_GIS3}/Mapservices/SVV_kvikkleireomrade/MapServer`,
  // NVE's national susceptibility map from 2024 (layer 0): where quick clay may
  // be, judged from marine deposits and terrain. Not a mapped hazard zone.
  quickClayAware: `${NVE_KART}/KvikkleireskredAktsomhet/MapServer`,
  snow: `${NVE_KART}/SnoskredAktsomhet/MapServer`,
  rock: `${NVE_KART}/Fjellskred2/MapServer`,
};

// The quick-clay degrees that make a hazard. NVE also maps zones it rates
// "Ingen" (none): assessed and found not to be a hazard, so they never count.
export const QUICK_CLAY_HAZARD_WHERE = "faregrad IN ('Lav','Middels','Høy')";

/** Build an ArcGIS MapServer `export` tile URL template for MapLibre.
 * Most NVE services have ALL sublayers defaultVisibility=false, so without an
 * explicit `layers=show:<ids>` the export renders nothing. Pass the hazard
 * polygon layer ids to force them on. `layerDefs` ({ id: where }) leaves out
 * the features a layer should not draw. */
function nveExport(serviceUrl, show, layerDefs) {
  return (
    `${serviceUrl}/export` +
    `?bbox={bbox-epsg-3857}` +
    `&bboxSR=3857&imageSR=3857` +
    `&size=512,512` +
    `&dpi=96` +
    `&format=png32` +
    `&transparent=true` +
    (show ? `&layers=show:${show}` : "") +
    (layerDefs ? `&layerDefs=${encodeURIComponent(JSON.stringify(layerDefs))}` : "") +
    `&f=image`
  );
}

/**
 * Every tile template a hazard layer draws, bottom first. Most layers have one;
 * quick clay stacks NVE's zones and Statens vegvesen's areas, which live on
 * different servers, under one switch.
 */
export function layerTiles(layer) {
  return [layer.tiles, ...(layer.moreTiles || [])];
}

/**
 * One id per tile source of a layer, in the same order: the layer's own id,
 * then "<id>--1" and so on. The map uses them as its layer ids, and
 * /api/mapimage names a part that failed or came back empty by them.
 */
export function layerPartIds(layer) {
  return layerTiles(layer).map((_, i) => (i ? `${layer.id}--${i}` : layer.id));
}

// ---------------------------------------------------------------------------
// Kartverket "Stormflo og havnivå" (storm surge and sea level rise).
//
// A plain WMS, so it rides the same {bbox-epsg-3857} raster mechanism as the
// NVE exports. Unlike the NVE layers this one has SCENARIOS rather than a
// single extent: a return period (20 / 200 / 1000-year surge) crossed with a
// climate year (today / 2100 / 2150). They are listed in roughly increasing
// severity so the picker reads as a progression.
//
// `wfs` is the matching WFS feature-type name, used for area counting. The
// spelling differs from the WMS layer name (Å, Ø, å) and is not derivable from
// it, so both are recorded here.
//
// NOTE: the service also publishes a `dekningsomrade` (coverage) layer. It
// returns a feature even at Lillehammer, far inland, so it means "inside the
// national product" and NOT "surge reaches here". It is deliberately absent.
// ---------------------------------------------------------------------------
const KV_STORMFLO = "https://wms.geonorge.no/skwms1/wms.stormflo_havniva";

// `group` drives the <optgroup> headings, and `what` is the plain-language
// meaning shown under the picker and carried into the report. A label like
// "Upper estimate, 2150" tells a buyer nothing on its own.
//
// The TEK17 classes below are not guesses: the service returns
// `sikkerhetsklasseflom` per zone, and it reads F1 on the 20-year layer, F2 on
// the 200-year and F3 on the 1000-year. Mean high water and the upper estimates
// carry no class, because neither is a regulatory threshold.
export const SEA_SCENARIOS = [
  {
    id: "middelhoyvann_klimaarna",
    wfs: "Middelh\u00f8yvann_Klima\u00c5rN\u00e5",
    label: "Mean high water, today",
    group: "Normal high tide",
    what: "The average daily high tide as things stand. Ground below this line is already tidal, not at risk of becoming so.",
  },
  {
    id: "middelhoyvann_klimaar2100",
    wfs: "Middelh\u00f8yvann_Klima\u00c5r2100",
    label: "Mean high water, 2100",
    group: "Normal high tide",
    what: "Where the ordinary daily high tide is projected to sit in 2100. No storm involved.",
  },
  {
    id: "middelhoyvann_klimaar2150",
    wfs: "Middelh\u00f8yvann_Klima\u00c5r2150",
    label: "Mean high water, 2150",
    group: "Normal high tide",
    what: "Where the ordinary daily high tide is projected to sit in 2150. No storm involved.",
  },
  {
    id: "stormflo20ar_klimaarna",
    wfs: "Stormflo20\u00c5r_Klima\u00c5rN\u00e5",
    label: "20-year surge, today",
    group: "Storm surge at today's sea level",
    what: "A storm surge with roughly a 1-in-20 chance of being reached in any year. TEK17 safety class F1, the bar used for garages and outbuildings.",
  },
  {
    id: "stormflo200ar_klimaarna",
    wfs: "Stormflo200\u00c5r_Klima\u00c5rN\u00e5",
    label: "200-year surge, today",
    group: "Storm surge at today's sea level",
    what: "A storm surge with roughly a 1-in-200 chance in any year. TEK17 safety class F2, the bar that applies to housing.",
  },
  {
    id: "stormflo1000ar_klimaarna",
    wfs: "Stormflo1000\u00c5r_Klima\u00c5rN\u00e5",
    label: "1000-year surge, today",
    group: "Storm surge at today's sea level",
    what: "A storm surge with roughly a 1-in-1000 chance in any year. TEK17 safety class F3, the bar for hospitals and emergency buildings.",
  },
  {
    id: "stormflo200ar_klimaar2100",
    wfs: "Stormflo200\u00c5r_Klima\u00c5r2100",
    label: "200-year surge, 2100",
    group: "Storm surge plus sea level rise",
    what: "The 1-in-200 storm surge with sea level rise to 2100 added. This is the case new housing is normally planned against, so it is the default here.",
  },
  {
    id: "stormflo1000ar_klimaar2100",
    wfs: "Stormflo1000\u00c5r_Klima\u00c5r2100",
    label: "1000-year surge, 2100",
    group: "Storm surge plus sea level rise",
    what: "The 1-in-1000 storm surge with sea level rise to 2100 added. Class F3 buildings are held to this.",
  },
  {
    id: "stormfloovreestimat_klimaar2100",
    wfs: "Stormflo\u00d8vreEstimat_Klima\u00c5r2100",
    label: "Upper estimate, 2100",
    group: "Precautionary upper estimate",
    what: "The high end of Kartverket's sea level rise range for 2100 rather than the central figure. A worst-case sanity check, not a regulatory line.",
  },
  {
    id: "stormfloovreestimat_klimaar2150",
    wfs: "Stormflo\u00d8vreEstimat_Klima\u00c5r2150",
    label: "Upper estimate, 2150",
    group: "Precautionary upper estimate",
    what: "The high end of the sea level rise range for 2150. The most pessimistic line the service publishes.",
  },
];

// Groups in picker order, derived so the list and the headings cannot drift.
export const SEA_GROUPS = [...new Set(SEA_SCENARIOS.map((s) => s.group))];

// TEK17 puts most housing in flood safety class F2, i.e. the 200-year event,
// and planning is expected to allow for sea level rise. That makes the
// 200-year surge in 2100 the scenario a buyer or builder actually needs.
export const SEA_DEFAULT = "stormflo200ar_klimaar2100";

export function seaScenario(id) {
  return SEA_SCENARIOS.find((s) => s.id === id) || SEA_SCENARIOS.find((s) => s.id === SEA_DEFAULT);
}

/** WMS GetMap template for one surge scenario. EPSG:3857 is projected, so
 *  1.3.0 keeps x,y axis order here and the bbox needs no flipping. */
export function seaTiles(scenarioId) {
  const s = seaScenario(scenarioId);
  return (
    `${KV_STORMFLO}?service=WMS&version=1.3.0&request=GetMap` +
    `&layers=${s.id}&styles=&crs=EPSG:3857&bbox={bbox-epsg-3857}` +
    `&width=512&height=512&format=image/png&transparent=true`
  );
}

// ---------------------------------------------------------------------------
// Hazard overlays. `color` is only used for the legend swatch — the actual
// rendering colors come from NVE's own cartography in the returned images.
//
// `minZoom` is where the service starts drawing, measured rather than guessed.
// NVE and Kartverket gate their layers by scale (`maxScale` here), and they
// work the scale out in Web Mercator metres with no latitude correction. A
// 512 px tile at zoom z is then at 1:295 828 764 / 2^z whatever the latitude,
// so 1:160 000 first draws at zoom 11 and 1:80 000 at zoom 12. The map hides a
// layer below its minZoom, which also saves requests that could only come back
// blank (or as HTTP 500, which Skredfaresoner3 returns for country-wide tiles).
// ---------------------------------------------------------------------------
export const HAZARD_LAYERS = [
  {
    id: "flood-zones",
    provider: "NVE", // named in the report when its map cannot be drawn
    label: "Flood zones",
    sublabel: "Modelled flood extents for 10 to 1000-year floods, from NVE's flomsonekart",
    color: "#2563eb",
    // Flomsone_* zone polygons (10/20/50/100/200/500/1000-yr + 200-klima).
    tiles: nveExport(NVE_SERVICES.flood, "6,10,14,18,22,26,30,34"),
    defaultOn: true,
    minZoom: 11, // minScale 1:160 000: zoom 10 tiles are 1:288 895 and blank
    // NVE suppresses these sublayers above this scale, so a wide extent renders
    // an empty PNG. PDF detail thumbnails shrink their extent to clear it.
    maxScale: 160000,
  },
  {
    id: "landslide-zones",
    provider: "NVE", // named in the report when its map cannot be drawn
    label: "Landslide hazard zones",
    sublabel: "Mapped landslide hazard zones in steep terrain (skredfaresoner)",
    color: "#b45309",
    // Skredfaresone_100 / _1000 / _5000 only. Rendered without `show`, the
    // service also draws its study-area outline and slide-type markers, which
    // read as hazards on a map.
    tiles: nveExport(NVE_SERVICES.landslide, "6,7,8"),
    defaultOn: true,
    // The zones carry NVE minScale 1:160 000, same as flood. Only the study-area
    // outline used to draw when zoomed out, which is why this once looked like
    // an all-zoom layer.
    minZoom: 11,
    maxScale: 160000,
  },
  {
    id: "quick-clay",
    provider: "NVE", // named in the report when its map cannot be drawn
    label: "Quick-clay zones",
    sublabel: "Quick-clay zones mapped by NVE, by hazard degree, and Statens vegvesen's quick-clay areas",
    color: "#ca8a04",
    // KvikkleireFaregrad only, without the zones rated "Ingen": those were
    // assessed and found safe, and NVE draws them in the same hatching as the
    // others, just grey. Statens vegvesen's areas (purple) on top.
    tiles: nveExport(NVE_SERVICES.quickClay, "0", { 0: QUICK_CLAY_HAZARD_WHERE }),
    moreTiles: [nveExport(NVE_SERVICES.quickClaySvv, "1")],
    // Which source each tile part draws, matching `sources` in the /api/risk
    // answer and `focus.source` in /api/area. A close-up checks only the part
    // the hit came from for ink: Statens vegvesen's areas are sparse, so their
    // part is empty in most frames.
    partKeys: ["nve", "svv"],
    defaultOn: true,
    minZoom: 11, // both services: minScale 1:160 000, the same gate as flood
    maxScale: 160000,
  },
  {
    id: "quick-clay-susceptibility",
    provider: "NVE", // named in the report when its map cannot be drawn
    label: "Quick-clay susceptibility (2024)",
    sublabel: "Where quick clay may be, from NVE's 2024 national map (aktsomhetskart). Not a mapped hazard zone",
    color: "#0284c7",
    tiles: nveExport(NVE_SERVICES.quickClayAware, "0"),
    defaultOn: false,
    // It covers whole valleys, so it is drawn under every other hazard layer
    // rather than over the zones it surrounds.
    z: -1,
    minZoom: 12, // NVE minScale 1:80 000
    maxScale: 80000,
  },
  {
    id: "snow-avalanche",
    provider: "NVE", // named in the report when its map cannot be drawn
    label: "Snow avalanche susceptibility",
    sublabel: "Areas where a snow avalanche can start or run out (aktsomhetsområde)",
    color: "#7c3aed",
    // S2/S3 snøskred aktsomhetsområde polygons.
    tiles: nveExport(NVE_SERVICES.snow, "1,2,3"),
    defaultOn: false,
    minZoom: 12, // NVE minScale 1:80 000: zoom 11 tiles are 1:144 447 and blank
    maxScale: 80000,
  },
  {
    id: "rock-avalanche",
    provider: "NVE", // named in the report when its map cannot be drawn
    label: "Rock avalanche",
    sublabel: "Run-out and tsunami zones below unstable rock slopes (fjellskred)",
    color: "#6b7280",
    // Id 7 is only the group (Faresoner_fjellskred) holding 8, the combined
    // run-out zones, and 9, the tsunami zones. Both are gated at 1:320 000, so
    // nothing draws below zoom 10.
    tiles: nveExport(NVE_SERVICES.rock, "7,8,9"),
    defaultOn: false,
    minZoom: 10,
    maxScale: 320000,
  },
  {
    // NGU radon susceptibility (different host/standard: a WMS GetMap, not the
    // NVE ArcGIS export — but it plugs into the same {bbox-epsg-3857} raster
    // mechanism, so it's just another hazard layer here).
    id: "radon",
    provider: "NGU", // named in the report when its map cannot be drawn
    label: "Radon susceptibility",
    sublabel: "Radon susceptibility from NGU, based on bedrock and soil",
    color: "#db2777",
    tiles:
      "https://geo.ngu.no/mapserver/RadonWMS2?service=WMS&version=1.1.1&request=GetMap" +
      "&layers=Radon_aktsomhet&styles=&srs=EPSG:3857&bbox={bbox-epsg-3857}" +
      "&width=512&height=512&format=image/png&transparent=true",
    defaultOn: false,
  },
  {
    // Kartverket storm surge / sea level rise. Scenario-driven: `tiles` is only
    // the default, and the client swaps it with seaTiles() via setTiles().
    id: "sea-level",
    provider: "Kartverket", // named in the report when its map cannot be drawn
    label: "Storm surge & sea level",
    sublabel: "Storm surge and sea level rise from Kartverket (stormflo og havniv\u00e5)",
    color: "#0891b2",
    tiles: seaTiles(SEA_DEFAULT),
    defaultOn: false,
    minZoom: 12, // WMS MaxScaleDenominator 80 000, same gate as snow avalanche
    maxScale: 80000,
    scenarios: SEA_SCENARIOS,
    defaultScenario: SEA_DEFAULT,
  },
];

// ---------------------------------------------------------------------------
// Basemaps. Both keyless, which is the whole requirement here.
//
// The default stacks two rasters. Kartverket's topograatone is the Norwegian
// national map and by far the most detailed inside Norway, but it only covers
// Norway: ask for a tile over Stockholm or Helsinki and it returns 200 with a
// fully transparent PNG. On its own that leaves every neighbouring country
// blank, which reads as a broken map rather than a national one.
//
// Because those out-of-coverage tiles are transparent rather than white, the fix
// is to draw a global layer underneath. Norway keeps its detail, and Sweden,
// Finland and Denmark get context. Inside Norway the Kartverket tiles are also
// ~23% transparent over water, so the global layer shows through there and gives
// the sea a tone instead of a hole.
//
// CARTO's light_all used to be the default. It now stamps "API KEY REQUIRED /
// carto.com/basemaps/apikey" diagonally across every tile while still answering
// 200 with a valid PNG, so nothing throws and no console warning appears. It is
// removed rather than left as a broken option.
// ---------------------------------------------------------------------------
const ESRI_GRAY =
  "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}";
const KARTVERKET_GRAY =
  "https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png";

export const BASEMAPS = {
  kartverket: {
    label: "Kartverket + global context",
    short: "Kartverket",
    hint: "Kartverket's detailed map of Norway, over a world map for the neighbouring countries",
    // `under` renders beneath `tiles`, filling in everything outside Norway.
    under: [ESRI_GRAY],
    tiles: [KARTVERKET_GRAY],
    attribution: "\u00a9 Kartverket, \u00a9 Esri, \u00a9 OpenStreetMap contributors",
  },
  esri: {
    label: "Global only (Esri Light Gray)",
    short: "World only",
    hint: "Esri's light gray world map, less detailed inside Norway",
    tiles: [ESRI_GRAY],
    attribution: "\u00a9 Esri, HERE, Garmin, \u00a9 OpenStreetMap contributors",
  },
};

// Centered on Norway, zoomed out to show the whole mainland.
export const INITIAL_VIEW = {
  center: [13.5, 64.5], // lng, lat — roughly central Norway
  zoom: 4.2,
  minZoom: 3,
  maxZoom: 17,
};

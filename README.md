# Norway Hazard Map

An interactive map for checking whether a Norwegian property sits in a natural
hazard zone: flood, landslide, quick clay, avalanche, rockfall, radon or coastal
storm surge.

Norwegian building rules (TEK17 §7) require you to assess natural hazard
exposure before you build, and the state publishes all of that data for free.
This puts it on one map, so "is this plot safe to build on" takes a few seconds
instead of an afternoon of separate map portals.

Everything runs on open data. There are no API keys anywhere.

Live at https://norway-hazzard-map.vercel.app

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:3000.

## What it does

Search an address or click the map, and you get a verdict for seven hazard types
at that exact point, plus the ground height, today's official warning level for
the county, the current weather, yearly rainfall and nearby earthquake history.

When a hazard misses, the report says by how much. "No flood zone here" and "no
flood zone here, the nearest is 350 m away" are very different facts about a
plot, and only one of them is worth acting on.

Quick clay can also come back as "Possible". NVE's 2024 susceptibility map marks
where quick clay may be in the ground, judged from marine deposits and terrain,
and it covers much of the lowlands, Stavanger and Bergen's Bryggen included. A
site inside it with no mapped zone, or next to a borehole where Statens vegvesen
found quick clay, gets that third answer. It is listed with the advice to have
the ground assessed before building, but it is not counted as a hazard zone in
the verdict.

The result opens in a card beside the map rather than over it, so the spot you
clicked stays in view, and the hazards that were found are listed first. On a
small screen the card slides up from the bottom instead, and the sidebar folds
away to make room.

Switch to Area mode to drop a circle of up to 50 km and count how many mapped
hazard zones fall inside it.

Either report can be exported to PDF. It opens in an overlay and hands itself to
the browser's print dialog, so Save as PDF is the whole flow and there is no
pop-up to unblock. The report looks like the result card: a header coloured by
the verdict, tiles for the coordinates, ground height, today's warnings and the
surge scenario, and the checks with the hazards found first. Beside the checks
sit a small location map and, under it, the conditions, so the first page answers
the question on its own, and a clean site usually fits on one A4 page. Page 2 has a close-up for
each hazard that was found, each with a scale bar and a key to the provider's own
map symbols, then the data sources. Every page is numbered.

Each report has a QR code and a link back to the live map. They open the app on
the same spot, or the same circle in an area report, with the surge scenario the
report used:

```
/?lat=58.85152&lng=5.74435                    a point check
/?lat=59.74412&lng=10.20377&r=10              a 10 km circle
...&sea=stormflo1000ar_klimaar2100            a scenario other than the default
```

The app removes the parameters from the address bar once it has read them.

Storm surge is scenario driven rather than a single extent. Pick a return period
and a climate year, and the whole report re-scores against it. A site in Sandnes
sits above today's 200-year surge and inside the same surge once 2100 sea level
rise is added, which is the difference TEK17 expects you to plan for.

On the map itself you can toggle the eight hazard layers plus live precipitation
radar, satellite snow cover and recorded earthquakes. The radar, snow and
earthquake layers each have their own timeline, so you can scrub the radar
through the last two hours while earthquakes sit parked in 1994.

The hazard layers only draw once you are zoomed in far enough, so a meter under
the zoom buttons shows the current zoom and turns amber while a layer you
switched on is still too far out. Hover the map and the corner shows the
coordinates and the height under the cursor. The sidebar folds away into a
small bar when you want the whole map, and starts folded on a phone.

Clicks outside Norway say so, rather than reporting "no hazards found" and
implying the site is safe. Islands, harbours and coastal waters count as
Norway, and so do Svalbard (Bjørnøya included) and Jan Mayen.

## Data sources

| Layer | Source |
| --- | --- |
| Flood zones, landslide, snow avalanche, rock avalanche | NVE (`kart.nve.no`, `gis3.nve.no`) |
| Quick-clay zones and the 2024 quick-clay susceptibility map | NVE (`kart.nve.no`) |
| Quick-clay areas and boreholes from road projects | Statens vegvesen, published by NVE (`gis3.nve.no`) |
| Radon susceptibility | NGU (`geo.ngu.no`) |
| Storm surge and sea level rise | Kartverket (`wms.geonorge.no`, `wfs.geonorge.no`) |
| Ground height | Kartverket (`ws.geonorge.no/hoydedata`) |
| Daily flood and landslide warnings | NVE Varsom (`api01.nve.no`) |
| Earthquakes | USGS |
| Weather and rainfall | Open-Meteo |
| Precipitation radar | RainViewer |
| Snow cover | NASA GIBS (MODIS) |
| Addresses and place names | Kartverket |
| Base map | Kartverket topograatone over Esri Light Gray |

## Layout

```
app/
  page.js, layout.js, globals.css   page shell and all styling
  api/risk/          point verdict: 7 hazards + warnings + weather/quakes
  api/area/          circle screening: zone counts, quakes, radon sampling
  api/elevation/     height at one point, for the cursor readout
  api/mapimage/      flattens base map + overlays into one PNG for the PDF
  api/placename/     reverse geocode a point to a place name
  api/geocode/       address search
  api/weather/       radar frame list
  api/earthquakes/   quake history
components/HazardMap.jsx   the map and the UI; gathers the data for a report
components/ResultCards.jsx the point and area result cards
components/MapReadouts.jsx zoom meter and cursor readout
components/Icon.jsx        the sidebar's line icons
lib/layers.js              every layer definition lives here
lib/elevation.js           height lookup and how to word it
lib/controls.js            one known-positive point per data source
lib/report.js              the printable site and area reports
lib/warnings.js            how today's Varsom warnings are worded
lib/legend-swatches.json   map key symbols, made by scripts/legend-swatches.mjs
lib/norway-border.js       is a point in Norway: offline outline, then Kartverket
```

To add or fix a hazard layer, `lib/layers.js` is the only file you need.

## Gotchas

These cost me real time, so they are written down.

**NVE moves services between servers, and a missing one still answers 200.**
NVE's maps are split between `kart.nve.no/enterprise/rest/services` and
`gis3.nve.no/map/rest/services`. In late 2026 the landslide, snow avalanche and
rock avalanche services left gis3, which now answers HTTP 200 with
`{"error":{"code":404,"message":"Service not found"}}` in the body. Check for that
`error` field, not the status. Every NVE URL the app uses is in `NVE_SERVICES` in
`lib/layers.js`, so the next move is a one-line fix. Older tutorials point at
`nve.geodataonline.no`, which no longer resolves at all.

**A failed lookup is not a clear.** Taken at face value, that 200 reads as "no
hazard here", and it made the live site call snow avalanche zones clear. So every
check throws when it cannot get a real answer, reports itself as unknown, and
turns the verdict into "not cleared" instead of "no hazards". The surge and radon
WMS services need the same care: an error comes back as a 400 or as a 200
`ServiceExceptionReport`, while a real answer, even an empty one, is wrapped in
`<msGMLOutput>`.

**An overloaded server can answer "nothing here" too.** On 10 December 2026 the
live site said Havnegata 11 in Sandnes had no flood hazard and nothing mapped
within 5 km, though it sits inside a 200-year flood zone. NVE's gis3 server was
struggling, and both the identify and the distance query came back as valid JSON
with empty lists, which none of the checks above can catch. So every source has
a control point in `lib/controls.js`: a place well inside one of its own zones,
such as the Glomma at Elverum for flood. Before a check reports clear, it asks
the same service the same question about its control point, and if that comes
back empty as well, the check reports "not cleared" instead. The extra request
only happens when the answer would otherwise be clear, and for the NVE checks it
runs alongside the distance lookup, so it adds no wait. If a provider ever
redraws a zone so a control point falls outside it, that check turns "not
cleared" everywhere, which is loud rather than wrong.

**NVE sublayers are invisible by default.** Most hazard MapServers ship with
every sublayer set to `defaultVisibility=false`, so an `export` request renders
a blank PNG unless you pass `layers=show:<ids>`. `Skredfaresoner3` renders
without it, but then it also draws its study-area outlines, which look like
hazards on a map, so it gets an explicit list too.

**NVE layers are scale gated.** Flood, landslide and quick clay stop drawing
above 1:160 000, rock avalanche above 1:320 000, and snow avalanche, the 2024
quick-clay map and storm surge above 1:80 000, so a wide extent returns an empty image even where the data exists.
The servers work that scale out in Web Mercator metres with no correction for
latitude, so a 512 px tile at zoom z is always 1:295 828 764 / 2^z. Flood
therefore first draws at zoom 11, not the zoom 9 you get by allowing for
Norway's latitude, and the map said "zoom 9" until someone fetched the tiles
and counted pixels. Each layer now carries its measured zoom, and the map does
not request it below that. The PDF close-ups shrink their own extent until they
clear the threshold. For counting zones across an area, query the features
instead of measuring pixels, since a query ignores scale entirely.

**A mapped area is not a hazard.** Several services include coverage polygons
(`Dekningskart`, `Kartleggingsomrade`, `Analyseomrade`, `PotensieltSkredfareOmr`)
that only mean "somebody surveyed here". `PotensieltSkredfareOmr` covers most of
the country including open sea. Counting those makes every click report an
avalanche risk. `Skredfaresoner3` also has `Pavirkningsomrade`, a study's
influence area, which spans square kilometres around zones of a few thousand
square metres. So the landslide check only counts `Skredfaresone_*` layers.

**Quick clay has degrees, and some zones are safe.** Each of NVE's quick-clay
zones is rated Ingen, Lav, Middels or Høy, and Ingen means the zone was assessed
and found not to be a hazard. The largest Ingen zones cover whole municipalities
(1 037 km² of Kvinnherad, named "Område uten fare"), so counting every zone
would flag them all. The checks, the area counts, the distance and the map all
filter on `faregrad`. The point lookup reads the fields through `identify`,
which returns their aliases (`faregrad`, `skrdOmrNvn`, `objType`), not the field
names the `query` operation uses (`skredomrnavn`, `objekttype`).

**One NVE layer will not page a circle query.** Ask `SkredKvikkleire2` for the
zones within a distance of a point with `resultRecordCount` set, and it answers
with no features and `exceededTransferLimit: true`, so the 172 zones within 5 km
of Ask in Gjerdrum came back as none. Without the limit, or with an envelope
instead of a point and distance, it answers properly. The area route spots the
empty answer and asks for the matching ids instead, then fetches the first few
shapes by id.

**The offline border is the mainland only.** The outline in
`lib/norway-border.js` keeps the border check free of a network call, but it
left out Røst, Værøy, Utsira, Fedje, Træna, Myken and the harbour in Moss, so
those clicks said "Outside Norway". A point it rejects near Norway now goes to
Kartverket's `kommuneinfo`, which names the municipality for any Norwegian
point, coastal waters included, and answers 404 with an HTML page for open sea
and for Sweden, Finland and Russia. Svalbard and Jan Mayen have no municipality
there, so they keep their boxes. If Kartverket cannot be reached, the check
reports a failed lookup instead of "Outside Norway", since that would be wrong
for an island.

**The height service answers at sea with the depth.** Kartverket's `hoydedata`
returns a `z` for most of the country, but what it means depends on
`datakilde`. `dtm1` is ground height, `innsjohoyde` is a lake's water level (123
for Mjøsa), and `dybdekurver` is the sea floor, so the Oslofjord comes back as
-92.9. Printed raw, that reads "92.9 m below sea level" for open water. Outside
Norway, and on Svalbard, `z` is null, and the answer is still a 200.

**Radon needs the class, not the presence.** Every piece of land in Norway sits
in some radon polygon. Only `aktsomhetgrad` 2 and 3 (Høy, Særlig høy) are worth
flagging. Water has no polygon at all, so Mjøsa or a fjord answers empty for
real, which is why the radon check needs its control point too.

**PDF maps are composited on the server for a reason.** Chrome's print
rasterizer can render a translucent, rounded, transformed overlay as its own
layer without the backdrop behind it, which paints a white hole over the map in
the saved PDF while the same page looks perfect on screen. `api/mapimage`
flattens the base map, overlays and markers into one opaque PNG, which the
report then embeds as a data URI. The bug does not reproduce in headless Chrome,
so a screenshot is not enough to test this.

**A hazard map with its zones missing reads as "no hazard".** When NVE is slow,
`api/mapimage` still returns the base map, just without the overlay. Printed as
it was, that put a "Flood zones" close-up with nothing on it beside a "Found"
verdict. The route now lists every overlay that failed in `X-Overlays-Dropped`
and every one that came back without a single visible pixel in
`X-Overlays-Blank`, since a struggling server can send an empty image as easily
as an empty answer. It also stops caching such an image, so the CDN does not
serve the incomplete map for a day. The report then prints a note in place of
that close-up, and the app suggests trying again. A blank overlay only counts as
a fault when the close-up is centred on a point inside the zone; an area
close-up without a focus point can legitimately have the zone out of view.

**Save as PDF names the file after the page, not the report.** The report lives
in an iframe with its own `<title>`, but Chrome takes the file name from the top
page, so every report used to save under the app's title. While a report is
open, the page title is set to something like "Site report, Havnegata 11,
Sandnes, 2026-12-14", and it is put back when the report closes. To test the
real print path without clicking through the dialog, start Chrome with
`--kiosk-printing` and a throwaway profile whose saved print destination is
Save as PDF. It writes the file straight to disk.

**The map key has to use the providers' symbols, not the sidebar colours.**
The report maps are NVE's, NGU's and Kartverket's own renderings, so flood is
light blue, landslide zones are striped and snow avalanche areas are dotted. The
colour dots in the sidebar are only labels. `scripts/legend-swatches.mjs` fetches
NVE's legend symbols (20 px PNGs from each service's `legend` operation), reads
the radon and surge squares out of the WMS legend images, blends them at the 75%
opacity the maps use, and writes `lib/legend-swatches.json`. The file is checked
in, so a report never waits for a legend. Run the script again if a provider
changes its symbols.

**Chrome prints its own header and footer unless the page fills those boxes.**
With "Headers and footers" ticked in the print dialog, Chrome adds the date, the
title, the URL and its own page numbers. The report defines CSS page margin
boxes instead: the place and "Page 1 of 2" at the bottom, and an empty box at the
top. Any defined top box, even an empty one, stops Chrome's header from printing.

**Safari prints the report differently from Chrome.** Three things differ.
WebKit cannot split a flex container across pages, so a flex column that does
not fit moves to the next page whole; the report's lists are plain blocks for
that reason. Safari on iOS prints about 22% larger than Chrome, measured on a
Letter PDF from an iPhone, which pushed a clean report onto three pages; a
rule that only iOS matches (`@supports (-webkit-touch-callout:none)`) zooms the
report back. A print media query cannot do it, because WebKit compares print
widths against the window rather than the paper. And WebKit ignores CSS page
margin boxes, so Safari prints its own URL, date and page numbers instead of
the report's footer. To check WebKit's page breaks on a Mac, print through a
`WKWebView` with `printOperation(with:)`; set the operation's view frame to the
paper size, or it writes pages until the disk fills.

**A flood zone's return period is in the layer name, not its attributes.** The
`gjentaksinterval` field holds the climate year on the climate-adjusted layer, so
`Flomsone_200ar_klima` reports 2100 and reads as a 2100-year flood, which is not
a thing. Parse `Flomsone_(\d+)ar` from the layer name instead.

**Flood-exposed buildings are not a flood zone.** The same service publishes
`Flomutsatte_bygg_*`, the individual buildings that flood, as points. Letting
those set the verdict reports "inside a flood zone" for sites outside every zone.
They are still worth mentioning separately, because the two datasets disagree: at
Drammen a flood-exposed building sits within 50 m of a point whose nearest mapped
zone is 1.9 km away.

**Screen an area with a true circle, and keep the focus point inside it.** A
bounding box over-counts badly (flood 120 zones versus 77, landslide 100 versus
34) and returns features that only clip a corner. ArcGIS takes a point plus
`distance`, which is the real circle. Aiming a detail map needs more care again:
these polygons run far past the query area, so a centroid or a first vertex lands
outside the circle. Measure to the polygon's line segments, since a polygon can
cross the circle with every vertex outside it.

**The storm surge service has its own traps.** `dekningsomrade` returns a feature
at Lillehammer, far inland, so it means "inside the national product" rather than
"surge reaches here". On the WFS, a `urn:ogc:def:crs:EPSG::4326` bbox is lat,lon
and swapping it silently returns zero everywhere. Set `srsName` too: one feature
came back as 1.6 MB in the native CRS and 2.7 KB in 4326.

**This WFS ignores DWithin instead of rejecting it.** The service advertises the
operator, accepts the request and returns all 125 209 features, so a distance
filter looks like it worked while doing nothing. BBOX and Intersects are applied
properly, so screen a circle by polygonising it and using Intersects. A bounding
box is not a substitute: its corners reach r times root two, and at a 5 km radius
near Sandnes the box matched 7 surge polygons where the circle matched none.

**Basemap tiles can fail without failing.** CARTO's keyless `light_all` now
stamps "API KEY REQUIRED" across every tile while still answering 200 with a
valid PNG, so nothing throws, no console warning appears, and the watermark
simply shows up on the map. Kartverket fails the opposite way: outside Norway it
answers 200 with a fully transparent tile, which leaves every neighbouring
country blank. Because those tiles are transparent rather than white, the default
basemap draws Esri's global gray underneath and Kartverket on top, so Norway
keeps its detail and Sweden and Finland still exist.

**Do not open the report in a pop-up.** `window.open` loses to pop-up blockers,
to extensions, and to embedded browsers, and Chrome's transient user activation
expires about 5 seconds after the click, so a slow map composite forfeits the
right to open a window at all. An iframe needs no permission and cannot be
blocked: the report's own script calls `window.print()` inside the frame, so the
dialog covers the frame's document rather than the app around it.

**Kartverket may be unreachable from outside Europe.** From Bangladesh it needs
a Norway VPN. Address search and the daily warnings fail open when it is down,
so everything else keeps working.

**Clear `.next` if edits do not show up.** `next build` and `next dev` share
that directory, and a stale cache serves old chunks.

## Ideas

- Distance to the nearest zone for radon, which needs a different approach since
  every point in Norway is already inside some radon polygon
- Reconcile flood-exposed buildings that no published zone covers

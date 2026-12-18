// Control points: one place per data source where the answer must be "yes".
//
// A struggling ArcGIS or MapServer service can answer with a well-formed but
// empty list, which reads exactly like "nothing mapped here". On 2026-12-10 the
// live site said Havnegata 11 in Sandnes had no flood hazard and nothing mapped
// within 5 km, while it sits inside a 200-year flood zone. NVE's gis3 server was
// overloaded at the time, and both the identify and the distance query came back
// empty but valid.
//
// So before a check reports "clear", it asks the same service the same question
// about that service's control point. If the control comes back empty as well,
// the service is not answering properly and the check reports "unknown". The
// extra request is only made when the answer would otherwise be "clear".
//
// Each point sits well inside a large, long-standing zone (the distance to the
// zone's edge was measured on 2026-12-10). If a provider redraws a zone so the
// point falls outside, that check turns "not cleared" everywhere, which is loud
// rather than wrong. Pick a replacement the same way: a point deep inside a big
// zone, confirmed with both the identify call and a count query.

import { NVE_SERVICES } from "./layers";

export const CONTROLS = {
  // FlomsoneKart2: in the Glomma at Elverum, 176 m inside the 10-year zone and
  // so inside the 200-year zone (the area count's layer 22) too. Measured on
  // NVE's copy of the same zones in kart.nve.no Flomsoner2, since gis3 was down.
  flood: { lng: 11.54869, lat: 60.8707, where: "Glomma at Elverum" },
  // Skredfaresoner3: 549 m inside Skredfaresone_100 and _1000, above Geiranger.
  landslide: { lng: 7.20115, lat: 62.11392, where: "Geiranger" },
  // SkredKvikkleire2: 523 m inside Rosten, a quick-clay zone rated Høy and
  // mapped in 2004, the second largest of the zones rated Lav or higher.
  quickClay: { lng: 12.28761, lat: 64.45296, where: "Rosten, Grong" },
  // SVV_kvikkleireomrade: 541 m inside SVV's largest quick-clay area (Klett,
  // Trondheim). Measured on NVE's copy of the same layer in kart.nve.no
  // Mapservices/SVVkvikkleire, since gis3 was down.
  quickClaySvv: { lng: 10.31289, lat: 63.32282, where: "Klett, Trondheim" },
  // KvikkleireskredAktsomhet: 1.3 km inside one of the largest susceptibility
  // areas (114 km²), in Nannestad west of Gardermoen.
  quickClayAware: { lng: 11.0156, lat: 60.19849, where: "Nannestad" },
  // SnoskredAktsomhet: 1.1 km inside the S2 and S3 susceptibility areas.
  snow: { lng: 7.24285, lat: 62.21837, where: "Sunnmøre, north of Geiranger" },
  // Fjellskred2: 293 m inside Faresoner_fjellskred_sammensat, below Åknes.
  rock: { lng: 6.99541, lat: 62.17372, where: "Åknes" },
  // NGU radon: Oslo centre, class 3 (særlig høy). NGU maps land only, so a lake
  // or fjord answers empty for real; the control tells that apart from a fault.
  radon: { lng: 10.7522, lat: 59.9139, where: "Oslo centre" },
  // Kartverket storm surge: the zones include the sea, and this point in the
  // Oslofjord (93 m deep) is inside all ten scenarios, mean high water today
  // included, for both the point lookup and the area count.
  sea: { lng: 10.62, lat: 59.85, where: "Oslofjord" },
};

/** The control point for an NVE service URL, or null if it has none. */
export function controlForService(serviceUrl) {
  const key = Object.keys(NVE_SERVICES).find((k) => NVE_SERVICES[k] === serviceUrl);
  return key ? CONTROLS[key] || null : null;
}

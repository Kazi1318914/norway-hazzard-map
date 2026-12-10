// Height above sea level from Kartverket's height service (hoydedata). One point
// per call, about a second each. Heights are in NN2000, Norway's height datum,
// which sits close to mean sea level.
//
// The service answers for more than land, and the number means something
// different depending on what is under the point:
//   dtm1 (or another dtm*)  ground height from the terrain model
//   innsjohoyde             the water level of a mapped lake (Mjøsa: 123)
//   dybdekurver             sea depth, as a negative number (Oslofjord: -92.9)
//   null, with z null       no data: Sweden, open sea, Svalbard
// A raw "z" would print the Oslofjord as "-92.9 m above sea level", so every
// caller goes through heightPhrase().

const HOYDEDATA = "https://ws.geonorge.no/hoydedata/v1/punkt";

// Mainland Norway with a margin. Outside it the service only ever says "no
// data", so there is no point asking.
export function inHeightCoverage(lng, lat) {
  return lat >= 57.5 && lat <= 71.5 && lng >= 4 && lng <= 31.5;
}

/**
 * Height at a point. Resolves to { kind, m }, where kind is "ground", "lake",
 * "sea" (m is then the depth, positive) or "none" (no data, m is null).
 * Throws when the service cannot be reached or answers with something else, so
 * a caller can tell "no data here" apart from "lookup failed".
 */
export async function pointHeight(lng, lat, { timeoutMs = 8000 } = {}) {
  if (!inHeightCoverage(lng, lat)) return { kind: "none", m: null };
  const url = `${HOYDEDATA}?nord=${lat}&ost=${lng}&koordsys=4258&geojson=false`;
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  if (!res.ok) throw new Error(`hoydedata http ${res.status}`);
  const j = await res.json();
  const p = j && Array.isArray(j.punkter) ? j.punkter[0] : null;
  if (!p) throw new Error("hoydedata: no punkter in answer");
  const z = typeof p.z === "number" && isFinite(p.z) ? p.z : null;
  if (z == null) return { kind: "none", m: null };
  const src = String(p.datakilde || "").toLowerCase();
  if (src === "dybdekurver") return { kind: "sea", m: Math.max(0, -z) };
  if (src === "innsjohoyde") return { kind: "lake", m: z };
  return { kind: "ground", m: z };
}

// One decimal for low ground, where a few tenths matter against a surge level.
// Whole metres for mountains and for lake levels, which come as whole numbers.
function metres(v) {
  const a = Math.abs(v);
  return a >= 100 || Number.isInteger(v) ? `${Math.round(a)} m` : `${a.toFixed(1)} m`;
}

/**
 * Plain wording for a pointHeight() result, or for { kind: "failed" }.
 * `long` adds "height" to the ground phrase, for places where it stands alone.
 */
export function heightPhrase(h, { long = false } = {}) {
  if (!h || h.kind === "failed") return "Height lookup failed";
  if (h.kind === "none" || h.m == null) return "No height data here";
  if (h.kind === "sea") return h.m >= 1 ? `Sea, about ${Math.round(h.m)} m deep` : "Sea";
  if (h.kind === "lake") return `Lake surface ${metres(h.m)} above sea level`;
  const word = long ? "Ground height" : "Ground";
  return `${word} ${metres(h.m)} ${h.m < 0 ? "below" : "above"} sea level`;
}

/**
 * The same answer split for a fact tile: a short label, the number, and a
 * caption under it. Kept beside heightPhrase() so the two cannot drift apart.
 */
export function heightParts(h) {
  if (!h || h.kind === "failed") return { label: "Height", value: "Unavailable", caption: "the lookup failed" };
  if (h.kind === "none" || h.m == null) return { label: "Height", value: "No data", caption: "Kartverket has no height here" };
  if (h.kind === "sea")
    return { label: "Sea depth", value: h.m >= 1 ? `${Math.round(h.m)} m` : "Shallow", caption: "this point is on the sea" };
  if (h.kind === "lake") return { label: "Lake surface", value: metres(h.m), caption: "above sea level" };
  return { label: "Ground height", value: metres(h.m), caption: h.m < 0 ? "below sea level" : "above sea level" };
}

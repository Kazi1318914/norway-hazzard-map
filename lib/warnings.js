// Varsom's daily flood and landslide warnings, as the card and the report show
// them.
//
// These are a forecast for the whole county, made from the weather, and they
// have nothing to do with the mapped hazard zones. Shown as "Flood: green" in
// a green pill, they read like the "Clear" result of the flood check, so a site
// inside a flood zone looked cleared. They are written out in words instead:
// green is Varsom's level for "no warning issued".

/** One line per warning that has a level, e.g. { level: "green", text: "No flood warning" }. */
export function warningLines(w) {
  if (!w) return [];
  return [
    ["flood", w.flood],
    ["landslide", w.landslide],
  ]
    .filter(([, level]) => level)
    .map(([kind, level]) => ({
      level,
      text: level === "green" ? `No ${kind} warning` : `${level[0].toUpperCase()}${level.slice(1)} ${kind} warning`,
    }));
}

/** The caption under the lines, which says what kind of warning this is. */
export function warningCaption(w) {
  return `Daily forecast for ${w.county}`;
}

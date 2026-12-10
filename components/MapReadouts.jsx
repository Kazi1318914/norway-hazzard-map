"use client";

// Small live readouts that sit in MapLibre's own control corners: the zoom
// meter under the zoom buttons, and the cursor position and height above the
// scale bar. Each one subscribes to the map itself, so a mouse move re-renders
// only the readout and not the whole map component.

import { useEffect, useState } from "react";
import { heightPhrase, inHeightCoverage } from "../lib/elevation";

/**
 * An empty MapLibre control that React renders into through a portal. Using
 * the control API keeps the readouts in MapLibre's own corner stacks, so they
 * line up with the zoom buttons and the scale bar instead of guessing offsets.
 */
export class PortalControl {
  constructor(className) {
    this.el = document.createElement("div");
    this.el.className = `maplibregl-ctrl ${className}`;
  }
  onAdd() {
    return this.el;
  }
  onRemove() {
    this.el.remove();
  }
}

// map.getZoom() can land a hair under a whole number after an animation.
const wholeZoom = (z) => Math.floor(z + 1e-6);

/**
 * Current zoom, rounded down. Rounded down on purpose: flood zones are hidden
 * until zoom 11, and at 10.7 a rounded "11" would say they should be showing.
 * Turns amber while a layer that is switched on is still too far out to draw.
 */
export function ZoomMeter({ map, gated }) {
  const [z, setZ] = useState(() => map.getZoom());
  useEffect(() => {
    let raf = 0;
    const onZoom = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setZ(map.getZoom());
      });
    };
    map.on("zoom", onZoom);
    return () => {
      map.off("zoom", onZoom);
      cancelAnimationFrame(raf);
    };
  }, [map]);

  const zi = wholeZoom(z);
  const waiting = gated.filter((g) => zi < g.minZoom);
  const need = waiting.length ? Math.min(...waiting.map((g) => g.minZoom)) : null;
  const title = waiting.length
    ? `Zoom ${z.toFixed(1)}. ${waiting.map((g) => g.label).join(", ")} ${waiting.length > 1 ? "show" : "shows"} from zoom ${need}.`
    : `Zoom ${z.toFixed(1)}`;
  return (
    <div className={"zoom-meter" + (waiting.length ? " warn" : "")} title={title}>
      <span className="zm-label">zoom</span>
      <span className="zm-val">{zi}</span>
      {need != null && <span className="zm-need">{need}+</span>}
    </div>
  );
}

export function coordText(lng, lat) {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lng >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(5)} ${ns}, ${Math.abs(lng).toFixed(5)} ${ew}`;
}

const HOVER_QUERY = "(hover: hover) and (pointer: fine)";
const PAUSE_MS = 250; // ask for a height once the cursor rests this long
const CACHE_MAX = 500;

/**
 * Coordinates under the mouse, and the height there once the cursor pauses.
 * Mouse only: a touch screen has no hover, and the tapped spot gets its height
 * in the result card anyway.
 */
export function CursorReadout({ map }) {
  const [pos, setPos] = useState(null);
  const [height, setHeight] = useState(null); // null while moving or loading

  useEffect(() => {
    if (!window.matchMedia(HOVER_QUERY).matches) return;
    const cache = new Map();
    let raf = 0;
    let timer = 0;
    let ctrl = null;
    let last = null; // { lng, lat, key } of the latest cursor position

    const keyOf = (lng, lat) => `${lat.toFixed(5)},${lng.toFixed(5)}`;

    function lookup(p) {
      if (!inHeightCoverage(p.lng, p.lat)) {
        setHeight({ kind: "none", m: null });
        return;
      }
      if (ctrl) ctrl.abort();
      const mine = (ctrl = new AbortController());
      fetch(`/api/elevation?lat=${p.lat.toFixed(5)}&lng=${p.lng.toFixed(5)}`, { signal: mine.signal })
        .then((r) => r.json())
        .then((d) => {
          const h = d && d.height ? d.height : { kind: "failed", m: null };
          if (h.kind !== "failed") {
            cache.set(p.key, h);
            if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
          }
          if (last && last.key === p.key) setHeight(h);
        })
        .catch((e) => {
          if (e.name !== "AbortError" && last && last.key === p.key) setHeight({ kind: "failed", m: null });
        });
    }

    function onMove(e) {
      const { lng, lat } = e.lngLat.wrap();
      last = { lng, lat, key: keyOf(lng, lat) };
      clearTimeout(timer);
      if (ctrl) {
        ctrl.abort();
        ctrl = null;
      }
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          if (!last) return;
          setPos({ lng: last.lng, lat: last.lat });
          setHeight(cache.get(last.key) || null);
        });
      }
      if (cache.has(last.key)) return;
      const p = last;
      timer = setTimeout(() => lookup(p), PAUSE_MS);
    }

    function onOut() {
      last = null;
      clearTimeout(timer);
      if (ctrl) ctrl.abort();
      cancelAnimationFrame(raf);
      raf = 0;
      setPos(null);
    }

    map.on("mousemove", onMove);
    map.on("mouseout", onOut);
    return () => {
      map.off("mousemove", onMove);
      map.off("mouseout", onOut);
      onOut();
    };
  }, [map]);

  if (!pos) return null;
  return (
    <div className="cursor-readout">
      <span className="cr-coord">{coordText(pos.lng, pos.lat)}</span>
      <span className={"cr-height" + (height ? "" : " wait")}>{height ? heightPhrase(height) : "Height…"}</span>
    </div>
  );
}

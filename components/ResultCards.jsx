"use client";

// The point result card and the area card. On a wide screen they dock to the
// right, beside the zoom buttons, so the clicked spot in the middle of the map
// stays visible. On a narrow one they become a bottom sheet (globals.css).

import Icon from "./Icon";
import { coordText } from "./MapReadouts";
import { heightParts } from "../lib/elevation";
import { warningLines, warningCaption } from "../lib/warnings";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function Controls({ pdf, pdfBusy, minimized, onToggleMin, onClose }) {
  return (
    <div className="rc-actions">
      {pdf && (
        <button type="button" className="rc-pdf" onClick={pdf} disabled={pdfBusy} title="Export as PDF">
          {pdfBusy ? <span className="spinner dark" /> : <Icon name="download" size={14} />}
          PDF
        </button>
      )}
      {onToggleMin && (
      <button
        type="button"
        className="rc-icon"
        onClick={onToggleMin}
        title={minimized ? "Expand" : "Minimize"}
        aria-label={minimized ? "Expand" : "Minimize"}
        aria-expanded={!minimized}
      >
        <Icon name={minimized ? "restore" : "minus"} size={15} />
      </button>
      )}
      <button type="button" className="rc-icon" onClick={onClose} title="Close" aria-label="Close">
        <Icon name="close" size={15} />
      </button>
    </div>
  );
}

/** Coloured header with the verdict, and a body that scrolls on its own. */
function Card({ tone, badge, title, sub, note, controls, minimized, children, label }) {
  return (
    <section className={`rcard tone-${tone}` + (minimized ? " min" : "")} aria-label={label}>
      <header className="rc-head">
        <span className="rc-badge" aria-hidden="true">
          {badge}
        </span>
        <div className="rc-titles" aria-live="polite">
          <h2 className="rc-title">{title}</h2>
          {sub && <p className="rc-sub">{sub}</p>}
          {note && <p className="rc-note">{note}</p>}
        </div>
        {controls}
      </header>
      {!minimized && children && <div className="rc-body">{children}</div>}
    </section>
  );
}

function Skeleton() {
  return (
    <div className="rc-skel" aria-hidden="true">
      {[88, 64, 76, 58, 82, 70].map((w, i) => (
        <span key={i} className="sk-line" style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}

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

const STATE_ICON = { hit: "alert", possible: "alert", unk: "question", clear: "check" };

/** A check's state from /api/risk (inZone) or /api/area (present). */
const siteState = (h) => (h.inZone === true ? "hit" : h.inZone === null ? "unk" : h.possible ? "possible" : "clear");
const areaState = (h) => (h.present === true ? "hit" : h.present === null ? "unk" : h.possible ? "possible" : "clear");

/** "Quick clay may be present here, though no zone is mapped." for the header. */
function possibleNote(list, where) {
  const names = list.map((h) => h.label);
  if (!names.length) return null;
  const joined = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  return `${joined} may be present ${where}, though no zone is mapped.`;
}

/** Spelled out, since a new state cannot be read off the icon alone. */
const POSSIBLE_TAG = <span className="hz-tag">Possible</span>;

function HazardRow({ st, label, detail, note, count }) {
  return (
    <li className={"hz-row " + st}>
      <span className="hz-ic" aria-hidden="true">
        <Icon name={STATE_ICON[st]} size={12} />
      </span>
      <div className="hz-text">
        <div className="hz-top">
          <span className="hz-label">{label}</span>
          {count}
        </div>
        {detail && <span className="hz-detail">{detail}</span>}
        {note && <span className="hz-note">{note}</span>}
      </div>
    </li>
  );
}

const FOOT = "Screening only. Confirm with a geotechnical assessment before you build.";

export function RiskCard({ risk, minimized, onToggleMin, onClose, onPdf, pdfBusy, pdfErr }) {
  const where = isFinite(risk.lng) && isFinite(risk.lat) ? coordText(risk.lng, risk.lat) : null;
  // Cards with no body (error, outside Norway) get no minimize button.
  const ctl = (pdf, canMin = true) => (
    <Controls
      pdf={pdf}
      pdfBusy={pdfBusy}
      minimized={minimized}
      onToggleMin={canMin ? onToggleMin : null}
      onClose={onClose}
    />
  );

  if (risk.loading) {
    return (
      <Card
        tone="busy"
        badge={<span className="spinner dark" />}
        title="Checking this spot"
        sub={where}
        controls={ctl(null)}
        minimized={minimized}
        label="Hazard check"
      >
        <Skeleton />
      </Card>
    );
  }
  if (risk.error) {
    return (
      <Card
        tone="unk"
        badge={<Icon name="alert" size={17} />}
        title="Lookup failed"
        sub="Click the spot again to retry."
        controls={ctl(null, false)}
        minimized
        label="Hazard check"
      />
    );
  }
  if (risk.outside) {
    return (
      <Card
        tone="info"
        badge={<Icon name="pin" size={17} />}
        title="Outside Norway"
        sub="This map only covers Norwegian hazard data."
        controls={ctl(null, false)}
        minimized
        label="Hazard check"
      />
    );
  }

  const unk = risk.unknownCount || 0;
  const tone = risk.overall === "at-risk" ? "bad" : risk.overall === "incomplete" ? "unk" : "ok";
  const title =
    risk.overall === "at-risk"
      ? `${plural(risk.hitCount, "hazard")} here`
      : risk.overall === "incomplete"
      ? "Not cleared"
      : "No mapped hazards here";
  const maybe = possibleNote((risk.hazards || []).filter((h) => siteState(h) === "possible"), "here");
  const note =
    [
      risk.overall === "at-risk" && unk
        ? `${plural(unk, "other check")} failed, so there could be more.`
        : risk.overall === "incomplete"
        ? `${plural(unk, "check")} could not run. The ones that ran found no mapped zone.`
        : null,
      maybe,
    ]
      .filter(Boolean)
      .join(" ") || null;
  const badge = <Icon name={tone === "bad" ? "alert" : tone === "unk" ? "question" : "check"} size={17} />;

  const w = risk.warnings;
  const hasWarn = !!(w && (w.flood || w.landslide));
  const hp = risk.height ? heightParts(risk.height) : null;
  const c = risk.context || {};
  const rows = byState(risk.hazards || [], siteState);

  return (
    <Card
      tone={tone}
      badge={badge}
      title={title}
      sub={where}
      note={note}
      controls={ctl(onPdf)}
      minimized={minimized}
      label="Hazard check"
    >
      {(hp || hasWarn) && (
        <div className="rc-facts">
          {hp && (
            <div className="fact">
              <span className="fact-k">
                <Icon name="height" size={13} /> {hp.label}
              </span>
              <span className="fact-v">{hp.value}</span>
              <span className="fact-c">{hp.caption}</span>
            </div>
          )}
          {hasWarn && (
            <div className="fact">
              <span className="fact-k">
                <Icon name="bolt" size={13} /> Warnings today
              </span>
              {/* Words and small dots rather than coloured pills, so a green
                  level is not read as a cleared check (lib/warnings.js). */}
              <span className="warns">
                {warningLines(w).map((l) => (
                  <span key={l.text} className="warn">
                    <i className={"dot lvl-" + l.level} aria-hidden="true" />
                    {l.text}
                  </span>
                ))}
              </span>
              <span className="fact-c">{warningCaption(w)}</span>
            </div>
          )}
        </div>
      )}

      <h3 className="rc-h">Hazard zones</h3>
      <ul className="hz">
        {rows.map(({ h, st }) => (
          <HazardRow
            key={h.id}
            st={st}
            label={h.label}
            detail={h.detail}
            note={h.note}
            count={st === "possible" ? POSSIBLE_TAG : null}
          />
        ))}
      </ul>

      {(c.weather || c.climate || c.quakes) && (
        <>
          <h3 className="rc-h">Conditions</h3>
          <ul className="cond">
            {c.weather && (
              <li>
                <Icon name="cloud" size={15} />
                <span>
                  <b>Weather {c.weather.observedAt ? `at ${c.weather.observedAt}` : "now"}.</b> {c.weather.text}
                </span>
              </li>
            )}
            {c.climate && (
              <li>
                <Icon name="drop" size={15} />
                <span>
                  <b>Past year.</b> {c.climate}
                </span>
              </li>
            )}
            {c.quakes && (
              <li>
                <Icon name="pulse" size={15} />
                <span>
                  <b>Earthquakes.</b> {c.quakes}
                </span>
              </li>
            )}
          </ul>
        </>
      )}
      {pdfErr && <p className="pdf-err">{pdfErr}</p>}
      <p className="rc-foot">{FOOT}</p>
    </Card>
  );
}

export function AreaCard({ area, centre, minimized, onToggleMin, onClose, onPdf, pdfBusy, pdfErr }) {
  // Cards with no body (error, outside Norway) get no minimize button.
  const ctl = (pdf, canMin = true) => (
    <Controls
      pdf={pdf}
      pdfBusy={pdfBusy}
      minimized={minimized}
      onToggleMin={canMin ? onToggleMin : null}
      onClose={onClose}
    />
  );
  const c = centre || (isFinite(area.lng) ? [area.lng, area.lat] : null);
  const around = c ? `${area.radius} km around ${coordText(c[0], c[1])}` : null;

  if (area.loading) {
    return (
      <Card
        tone="busy"
        badge={<span className="spinner dark" />}
        title={`Screening a ${area.radius} km circle`}
        sub={around}
        controls={ctl(null)}
        minimized={minimized}
        label="Area screening"
      >
        <Skeleton />
      </Card>
    );
  }
  if (area.error) {
    return (
      <Card
        tone="unk"
        badge={<Icon name="alert" size={17} />}
        title="Lookup failed"
        sub="Click the map again to retry."
        controls={ctl(null, false)}
        minimized
        label="Area screening"
      />
    );
  }
  if (area.outside) {
    return (
      <Card
        tone="info"
        badge={<Icon name="pin" size={17} />}
        title="Outside Norway"
        sub="Area screening only covers Norway."
        controls={ctl(null, false)}
        minimized
        label="Area screening"
      />
    );
  }

  const list = area.hazards || [];
  const found = list.filter((h) => h.present === true).length;
  const failed = list.filter((h) => h.present === null).length;
  const maybe = possibleNote(list.filter((h) => areaState(h) === "possible"), "in the circle");
  const note =
    (found
      ? `${found} of ${list.length} hazard types have mapped zones inside the circle.`
      : failed
      ? "No mapped zones found by the checks that ran."
      : "No mapped hazard zones inside the circle.") +
    (failed ? ` ${plural(failed, "check")} failed.` : "") +
    (maybe ? ` ${maybe}` : "");
  const rows = byState(list, areaState);

  return (
    <Card
      tone="info"
      badge={<Icon name="area" size={17} />}
      title={`Area screening, ${area.radius} km`}
      sub={around}
      note={note}
      controls={ctl(onPdf)}
      minimized={minimized}
      label="Area screening"
    >
      <h3 className="rc-h">Mapped zones in the circle</h3>
      <ul className="hz">
        {rows.map(({ h, st }) => (
          <HazardRow
            key={h.id}
            st={st}
            label={h.label}
            detail={st === "unk" ? "Lookup failed." : st === "clear" ? "None in this area." : h.detail || null}
            count={
              st === "hit" ? <span className="hz-count">{plural(h.count, "zone")}</span> : st === "possible" ? POSSIBLE_TAG : null
            }
          />
        ))}
      </ul>
      {(area.quakes || area.radon) && (
        <>
          <h3 className="rc-h">Conditions</h3>
          <ul className="cond">
            {area.quakes && (
              <li>
                <Icon name="pulse" size={15} />
                <span>
                  <b>Earthquakes.</b> {area.quakes.text}
                </span>
              </li>
            )}
            {area.radon && (
              <li>
                <Icon name="home" size={15} />
                <span>
                  <b>Radon.</b> {area.radon.text}
                </span>
              </li>
            )}
          </ul>
        </>
      )}
      {pdfErr && <p className="pdf-err">{pdfErr}</p>}
      <p className="rc-foot">Counts are mapped zones that reach into the circle. {FOOT}</p>
    </Card>
  );
}

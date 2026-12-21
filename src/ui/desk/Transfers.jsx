import { useState } from "react";
import { fmtBytes, fmtDuration } from "../../util.js";
import { state, ui, peerRoute, setHistQuery, downloadMany, clearHistory, hasCopy } from "../../app.js";
import { Tile, Empty, ROUTE_LABEL } from "../parts.jsx";
import { WeekBars, SplitBar, dailyCounts } from "../charts.jsx";
import { HistRow, TransferRow, QueuedRow } from "../rows.jsx";
import { IconClock, IconSearch, IconArrowUp, IconArrowDown } from "../icons.jsx";
import { PaneHead, CardHead, dayLabel } from "./common.jsx";

const DIRS = [{ id: "all", label: "All" }, { id: "sent", label: "Sent" }, { id: "received", label: "Received" }];

function ActiveCard({ t }) {
  const sent = t.dir === "sent";
  const done = sent ? (t.sent || 0) : Math.round(((t.progress || 0) / 100) * (t.size || 0));
  const speed = t.speed > 0 ? t.speed : 0;
  const eta = speed && t.progress >= 3 ? Math.max(0, (t.size || 0) - done) / speed : 0;
  const route = peerRoute.get(sent ? t.to : t.from);
  const Arrow = sent ? IconArrowUp : IconArrowDown;
  return (
    <Tile className="dk-card dk-active" aria-label={(sent ? "Sending " : "Receiving ") + t.name}>
      <div className="dk-active-top">
        <span className={"dk-dir " + (sent ? "sent" : "recv")}><Arrow /></span>
        <div className="dk-active-text">
          <strong title={t.name}>{t.name}</strong>
          <span>{sent ? "Sending to " : "Receiving from "}{t.peer} · {fmtBytes(done)} of {fmtBytes(t.size || 0)}</span>
        </div>
        <span className="dk-pct">{t.confirming ? "Confirming" : (t.progress || 0) + "%"}</span>
      </div>
      <div className="track dk-track"><i style={{ width: (t.progress || 0) + "%" }} /></div>
      <div className="dk-active-foot">
        <span>
          {route && ROUTE_LABEL[route] ? ROUTE_LABEL[route] + " · " : ""}
          {speed ? fmtBytes(speed) + "/s" : "Measuring speed…"}
          {t.resumeFrom ? " · resumed from " + fmtBytes(t.resumeFrom) : ""}
        </span>
        <span>{eta > 1 && isFinite(eta) ? "About " + fmtDuration(eta) + " left" : ""}</span>
      </div>
    </Tile>
  );
}

function group(list) {
  const out = [];
  for (const h of list) {
    const label = dayLabel(h.ts);
    const last = out[out.length - 1];
    if (last && last.label === label) last.items.push(h); else out.push({ label, items: [h] });
  }
  return out;
}

export function DeskTransfers() {
  const [dir, setDir] = useState("all");
  const h = state.history;
  const q = ui.histQuery.toLowerCase();
  const list = h.filter((x) => (dir === "all" || (dir === "sent") === (x.dir === "sent"))
    && (!q || String(x.name || "").toLowerCase().includes(q) || String(x.peer || "").toLowerCase().includes(q)));
  const transfers = [...state.transfers.values()];
  const live = transfers.filter((t) => t.status === "sending" || t.status === "receiving");
  const other = transfers.filter((t) => !live.includes(t));
  const sent = h.filter((x) => x.dir === "sent").length;
  const onKey = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = DIRS[(DIRS.findIndex((d) => d.id === dir) + step + DIRS.length) % DIRS.length].id;
    setDir(next);
    requestAnimationFrame(() => e.currentTarget?.querySelector('[aria-checked="true"]')?.focus());
  };
  return (
    <>
      <PaneHead title="Transfers" sub="Watch transfers in progress and browse your history.">
        {list.filter(hasCopy).length > 1 && <button className="btn ghost" onClick={() => downloadMany(list)}>Download all</button>}
        {h.length > 0 && <button className="btn" onClick={clearHistory}>Clear history</button>}
      </PaneHead>
      {(transfers.length > 0 || state.outbox.length > 0) && (
        <section className="dk-section" aria-labelledby="dkActiveTitle">
          <h2 className="dk-sec-title" id="dkActiveTitle">Active transfers</h2>
          {live.map((t) => <ActiveCard key={t.id} t={t} />)}
          {(other.length > 0 || state.outbox.length > 0) && (
            <Tile className="dk-card">
              <div className="rows">
                {state.outbox.map((q2) => <QueuedRow key={q2.id} q={q2} />)}
                {other.map((t) => <TransferRow key={t.id} t={t} />)}
              </div>
            </Tile>
          )}
        </section>
      )}
      <section className="dk-section" aria-labelledby="dkHistTitle">
        <h2 className="dk-sec-title" id="dkHistTitle">Transfer history</h2>
        <div className="dk-filter">
          <label className="search inline dk-search">
            <IconSearch />
            <input type="search" placeholder="Search by file or device" aria-label="Search transfer history" value={ui.histQuery} onChange={(e) => setHistQuery(e.target.value)} />
          </label>
          <div className="seg-pills" role="radiogroup" aria-label="Direction" onKeyDown={onKey}>
            {DIRS.map((d) => (
              <button key={d.id} type="button" role="radio" aria-checked={dir === d.id} tabIndex={dir === d.id ? 0 : -1}
                className={dir === d.id ? "active" : ""} onClick={() => setDir(d.id)}>{d.label}</button>
            ))}
          </div>
        </div>
        <Tile className="dk-card dk-hist">
          {list.length ? group(list).map((g) => (
            <div className="dk-day" key={g.label}>
              <h3>{g.label}</h3>
              <div className="rows">{g.items.map((x) => <HistRow key={x.id} h={x} />)}</div>
            </div>
          )) : (
            <Empty icon={IconClock} title={q || dir !== "all" ? "No matches" : "No history yet"}>
              {q ? 'Nothing in history matches "' + ui.histQuery + '".' : dir !== "all" ? "Nothing " + dir + " yet." : "Finished transfers are listed here, newest first."}
            </Empty>
          )}
          <p className="notice">History stays on this device. It is scrambled with your network key, which keeps it from casual reading but not from someone with full access to this device. Received files can be downloaded again for the <strong>{state.settings.downloadableCopies}</strong> most recent only.</p>
        </Tile>
      </section>
      {h.length > 0 && (
        <section className="dk-section dk-stats" aria-label="Statistics">
          <Tile className="dk-card chart-tile">
            <CardHead title="Last 7 days" sub="Files sent and received each day" />
            <WeekBars days={dailyCounts(h)} />
          </Tile>
          <Tile className="dk-card chart-tile">
            <CardHead title="Direction" sub={h.length + " file" + (h.length === 1 ? "" : "s") + " in history"} />
            <SplitBar sent={sent} received={h.length - sent} />
          </Tile>
        </section>
      )}
    </>
  );
}

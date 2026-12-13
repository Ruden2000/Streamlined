import { motion } from "motion/react";
import { fmtBytes } from "../util.js";
import { state, ui, historyView, setHistQuery, downloadMany, clearHistory, hasCopy } from "../app.js";
import { Tile, Empty, rise } from "./parts.jsx";
import { WeekBars, SplitBar, dailyCounts } from "./charts.jsx";
import { HistRow, TransferRow, QueuedRow } from "./rows.jsx";
import { IconClock, IconSearch } from "./icons.jsx";

function Stat({ label, value, sub }) {
  return (
    <Tile className="stat span-3">
      <span className="muted">{label}</span>
      <p className="big-num">{value}</p>
      {sub && <span className="muted small">{sub}</span>}
    </Tile>
  );
}

export function Transfers() {
  const h = state.history;
  const sent = h.filter((x) => x.dir === "sent"), received = h.filter((x) => x.dir !== "sent");
  const bytes = h.reduce((n, x) => n + (x.size || 0), 0);
  const { older } = historyView();
  const list = ui.histQuery ? older : h;
  const live = state.transfers.size + state.outbox.length;
  return (
    <>
      <motion.div variants={rise} className="pane-title">
        <h1>Transfers</h1>
        <div className="head-acts">
          {list.filter(hasCopy).length > 1 && <button className="btn ghost sm" onClick={() => downloadMany(list)}>Download all</button>}
          <button className="btn ghost sm" onClick={clearHistory}>Clear history</button>
        </div>
      </motion.div>
      <div className="grid">
        <Stat label="Sent" value={sent.length} sub={fmtBytes(sent.reduce((n, x) => n + (x.size || 0), 0))} />
        <Stat label="Received" value={received.length} sub={fmtBytes(received.reduce((n, x) => n + (x.size || 0), 0))} />
        <Stat label="Total moved" value={fmtBytes(bytes)} sub={"across " + h.length + " file" + (h.length === 1 ? "" : "s")} />
        <Stat label="Blocked" value={state.incidents.length} sub="by safety scanning" />
        <Tile className="span-8 chart-tile">
          <div className="tile-head"><h2>Last 7 days</h2></div>
          <WeekBars days={dailyCounts(h)} />
        </Tile>
        <Tile className="span-4 chart-tile">
          <div className="tile-head"><h2>Direction</h2></div>
          <p className="big-num">{h.length}<span>in history</span></p>
          <SplitBar sent={sent.length} received={received.length} />
        </Tile>
        {live > 0 && (
          <Tile className="span-12">
            <div className="tile-head"><h2>In flight</h2></div>
            <div className="rows">
              {state.outbox.map((q) => <QueuedRow key={q.id} q={q} />)}
              {[...state.transfers.values()].map((t) => <TransferRow key={t.id} t={t} />)}
            </div>
          </Tile>
        )}
        <Tile className="span-12">
          <div className="tile-head">
            <h2>History</h2>
            <label className="search inline">
              <IconSearch />
              <input type="search" placeholder="Search by file or device" aria-label="Search transfer history" value={ui.histQuery} onChange={(e) => setHistQuery(e.target.value)} />
            </label>
          </div>
          {list.length
            ? <div className="rows">{list.map((x) => <HistRow key={x.id} h={x} />)}</div>
            : <Empty icon={IconClock} title={ui.histQuery ? "No matches" : "No history yet"}>
                {ui.histQuery ? 'Nothing in history matches "' + ui.histQuery + '".' : "Finished transfers are listed here."}
              </Empty>}
          <p className="notice">History stays on this device. It is scrambled with your network key, which keeps it from casual reading but not from someone with full access to this device. Received files can be downloaded again for the <strong>{state.settings.downloadableCopies}</strong> most recent only.</p>
        </Tile>
      </div>
    </>
  );
}

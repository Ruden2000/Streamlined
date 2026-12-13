import { fmtBytes } from "../util.js";
import { peerRoute, deviceName, rateText, hasCopy, folderSaveAvailable, removeQueued, retryTransfer, dismissTransfer, previewHistory, downloadHistory, openSaved, revealSaved } from "../app.js";
import { clock, fileExt, ROUTE_LABEL, ROUTE_TITLE } from "./parts.jsx";

function statusOf(t) {
  const bad = t.status === "failed" || t.status === "error";
  const live = t.status === "sending" || t.status === "receiving";
  const text = t.status === "done" ? (t.dir === "sent" ? "Delivered" : "Arrived")
    : t.status === "blocked" ? "Blocked"
    : t.status === "declined" ? "Declined"
    : bad ? "Failed"
    : t.status === "awaiting" ? "Waiting"
    : t.confirming ? "Confirming"
    : t.dir === "sent" ? "Sending" : "Receiving";
  const tone = bad || t.status === "blocked" ? "danger" : t.status === "done" ? "good" : live ? "live" : "idle";
  return { bad, live, text, tone };
}

function Route({ route }) {
  return ROUTE_LABEL[route] ? <span className="route" title={ROUTE_TITLE[route]}>{ROUTE_LABEL[route]}</span> : null;
}

export function QueuedRow({ q }) {
  return (
    <div className="row">
      <span className="ext">{fileExt(q.file.name)}</span>
      <div className="row-main">
        <span className="row-name">{q.file.name}</span>
        <span className="row-sub">{q.to && q.to !== "*" ? "Waits for " + deviceName(q.to) : "Waits until a device comes online"} (kept until this app closes) · {fmtBytes(q.file.size)}</span>
      </div>
      <span className="chip idle">Queued</span>
      <div className="row-acts"><button className="btn ghost sm" aria-label={"Remove " + q.file.name + " from queue"} onClick={() => removeQueued(q.id)}>Remove</button></div>
    </div>
  );
}

export function TransferRow({ t }) {
  const s = statusOf(t);
  const sub = s.bad ? (t.error || "The transfer stopped.")
    : t.status === "awaiting" ? "Waiting for " + t.peer + " to accept · " + fmtBytes(t.size)
    : (t.dir === "sent" ? "To " : "From ") + t.peer + " · " + fmtBytes(t.size);
  const width = t.status === "blocked" || s.bad ? 100 : t.progress;
  return (
    <div className={"row transfer " + s.tone}>
      <span className="ext">{fileExt(t.name)}</span>
      <div className="row-main">
        <span className="row-name">{t.name}</span>
        <span className="row-sub">{sub}{s.live && " · " + rateText(t)}</span>
        <div className="bar"><i style={{ width: width + "%" }} /></div>
      </div>
      <Route route={peerRoute.get(t.dir === "sent" ? t.to : t.from)} />
      <span className={"chip " + s.tone}>{s.text}{s.live && " " + t.progress + "%"}</span>
      {s.bad && (
        <div className="row-acts">
          {t.dir === "sent" && t._buffer && <button className="btn ghost sm" onClick={() => retryTransfer(t.id)}>Retry</button>}
          <button className="btn ghost sm" onClick={() => dismissTransfer(t.id)}>Dismiss</button>
        </div>
      )}
    </div>
  );
}

export function HistRow({ h }) {
  const scan = h.scan === "unscanned" ? " · not scanned" : "";
  const saved = h.savedPath && folderSaveAvailable();
  const copy = hasCopy(h);
  return (
    <div className="row">
      <span className="ext">{fileExt(h.name)}</span>
      <div className="row-main">
        <span className="row-name">{h.name}</span>
        <span className="row-sub">{(h.dir === "sent" ? "To " : "From ") + h.peer + " · " + fmtBytes(h.size) + scan}</span>
      </div>
      <Route route={h.route} />
      <span className="row-time" title={new Date(h.ts).toLocaleString()}>{clock(h.ts)}</span>
      <span className="chip good">{h.dir === "sent" ? "Delivered" : "Arrived"}</span>
      {(saved || copy) && (
        <div className="row-acts">
          {saved && <button className="btn ghost sm" title={h.savedPath} onClick={() => openSaved(h.savedPath)}>Open</button>}
          {saved && <button className="btn ghost sm" title="Show in folder" onClick={() => revealSaved(h.savedPath)}>Show</button>}
          {copy && <button className="btn ghost sm" onClick={() => previewHistory(h.id)}>View</button>}
          {copy && <button className="btn ghost sm" onClick={() => downloadHistory(h.id)}>Download</button>}
        </div>
      )}
    </div>
  );
}

import { useRef, useState } from "react";
import { motion } from "motion/react";
import { fmtBytes } from "../util.js";
import { state, ui, MAX_DEVICES, DAY_MS, peerRoute, rateText, targetOptions, currentTarget, chooseTarget, historyView, sendSelected, addFiles, filesFromDrop, withPathName, removeSelected, clearSelected, setSetting, setActiveTab, startPairing, downloadMany, hasCopy } from "../app.js";
import { Tile, Toggle, Empty, rise, fileExt, ROUTE_LABEL } from "./parts.jsx";
import { Sparkline, hourlyBytes } from "./charts.jsx";
import { QueuedRow, TransferRow, HistRow } from "./rows.jsx";
import { IconSend, IconUpload, IconFolder, IconX, IconClock, IconLink, IconLock, DeviceIcon } from "./icons.jsx";

export function Pickers() {
  const opts = targetOptions();
  const sel = currentTarget();
  if (!opts.length) {
    const all = [...state.devices.values()];
    const unconfirmed = all.some((d) => !d.me && d.online && !d.verified && !d.rejected);
    const anyLinked = all.some((d) => !d.me);
    return (
      <div className="pick-none">
        <span>{unconfirmed ? "Compare the code on each device before sending. Files you send now wait."
          : anyLinked ? "No devices online. Files you send now wait for one." : "No devices linked yet."}</span>
        {unconfirmed && <button className="btn ghost sm" onClick={() => setActiveTab("devices")}>Compare codes</button>}
      </div>
    );
  }
  const onKey = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = opts.findIndex((o) => o.id === sel);
    const next = opts[(i + step + opts.length) % opts.length].id;
    chooseTarget(next);
    requestAnimationFrame(() => e.currentTarget?.querySelector('[aria-checked="true"]')?.focus());
  };
  return (
    <div className="seg-pills" role="radiogroup" aria-label="Send to" onKeyDown={onKey}>
      {opts.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === sel} tabIndex={o.id === sel ? 0 : -1}
          className={o.id === sel ? "active" : ""} onClick={() => chooseTarget(o.id)}>{o.name}</button>
      ))}
    </div>
  );
}

export function Staged() {
  if (!state.selected.length) return null;
  const total = state.selected.reduce((n, f) => n + f.size, 0);
  return (
    <>
      <div className="filelist">
        {state.selected.map((f, i) => (
          <div className="file" key={f.name + i}>
            <span className="ext">{fileExt(f.name)}</span>
            <span className="file-name">{f.name}</span>
            <span className="file-size">{fmtBytes(f.size)}</span>
            <button className="icon-btn sm" aria-label={"Remove " + f.name} onClick={() => removeSelected(i)}><IconX /></button>
          </div>
        ))}
      </div>
      <div className="send-row">
        <button className="btn primary" onClick={sendSelected}><IconSend />Send {state.selected.length} file{state.selected.length > 1 ? "s" : ""} · {fmtBytes(total)}</button>
        <button className="btn ghost" onClick={clearSelected}>Clear</button>
      </div>
    </>
  );
}

function SendTile({ fileRef, folderRef }) {
  const [drag, setDrag] = useState(false);
  return (
    <Tile className="send span-7 tall" aria-labelledby="sendTitle">
      <div className="tile-head">
        <h2 id="sendTitle">Send</h2>
        <Pickers />
      </div>
      <div className={"dropzone" + (drag ? " drag" : "")} tabIndex={0} role="button" aria-label="Choose files to send"
        onClick={() => fileRef.current.click()}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileRef.current.click(); } }}
        onDragEnter={(e) => { e.preventDefault(); setDrag(true); }} onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={(e) => { e.preventDefault(); setDrag(false); }}
        onDrop={async (e) => { e.preventDefault(); setDrag(false); if (!e.dataTransfer) return; const files = await filesFromDrop(e.dataTransfer); if (files.length) addFiles(files); }}>
        <span className="dz-icon"><IconUpload /></span>
        <p className="dz-title"><strong>Drop files here</strong> or click to choose</p>
        <p className="muted">Any type and size, several at once. Or press <kbd>Ctrl</kbd> <kbd>V</kbd> to send what you copied.</p>
      </div>
      <div className="row-btns">
        <button className="btn" onClick={() => fileRef.current.click()}><IconUpload />Choose files</button>
        <button className="btn" onClick={() => folderRef.current.click()}><IconFolder />Send a folder</button>
      </div>
      <Staged />
    </Tile>
  );
}

function NowMoving() {
  const live = [...state.transfers.values()].filter((t) => t.status === "sending" || t.status === "receiving");
  const t = live[0];
  const last = state.history[0];
  if (!t) {
    return (
      <Tile className="player span-5">
        <div className="tile-head"><h2>Now moving</h2><span className="chip idle">Idle</span></div>
        {last ? (
          <>
            <p className="player-name">{last.name}</p>
            <p className="muted">Last {last.dir === "sent" ? "sent to" : "received from"} {last.peer} · {fmtBytes(last.size)}</p>
            <div className="track"><i style={{ width: "100%" }} /></div>
            <div className="track-labels"><span>{last.dir === "sent" ? "Delivered" : "Arrived"}</span><span>{fmtBytes(last.size)}</span></div>
          </>
        ) : <p className="muted">Nothing on the move. Files you send or receive play out here.</p>}
      </Tile>
    );
  }
  const done = t.dir === "sent" ? (t.sent || 0) : Math.round((t.progress / 100) * t.size);
  const route = peerRoute.get(t.dir === "sent" ? t.to : t.from);
  return (
    <Tile className="player span-5 active">
      <div className="tile-head"><h2>Now moving</h2><span className="chip live">{t.confirming ? "Confirming" : t.dir === "sent" ? "Sending" : "Receiving"}</span></div>
      <p className="player-name">{t.name}</p>
      <p className="muted">{t.dir === "sent" ? "To " : "From "}{t.peer}{route ? " · " + ROUTE_LABEL[route] : ""}{live.length > 1 ? " · +" + (live.length - 1) + " more" : ""}</p>
      <div className="track"><i style={{ width: t.progress + "%" }} /></div>
      <div className="track-labels"><span>{fmtBytes(done)}</span><span>{t.progress}% · {rateText(t)}</span><span>{fmtBytes(t.size)}</span></div>
    </Tile>
  );
}

function OnlineTile() {
  const others = [...state.devices.values()].filter((d) => !d.me);
  const online = others.filter((d) => d.online);
  return (
    <Tile className="online span-5">
      <div className="tile-head"><span className={"live-tag" + (online.length ? " on" : "")}><i />Live</span><button className="btn ghost sm" onClick={() => setActiveTab("devices")}>Devices</button></div>
      <p className="big-num">{String(online.length).padStart(2, "0")}<span>of {others.length} online</span></p>
      <div className="dots">
        {others.map((d) => (
          <span key={d.id} className={"dot-dev" + (d.online ? " on" : "") + (d.online && !d.verified ? " wait" : "")} title={d.name + (d.online ? (d.verified ? " · online" : " · compare code") : " · offline")}>
            <DeviceIcon type={d.type} />
          </span>
        ))}
        {others.length + 1 < MAX_DEVICES && <button className="dot-dev add" aria-label="Link a device" onClick={() => startPairing("create")}>+</button>}
      </div>
    </Tile>
  );
}

function MovedTile() {
  const now = Date.now();
  const day = state.history.filter((h) => now - h.ts < DAY_MS);
  const bytes = day.reduce((n, h) => n + (h.size || 0), 0);
  return (
    <Tile className="moved span-6">
      <div className="tile-head"><h2>Moved today</h2><span className="muted">{day.length} file{day.length === 1 ? "" : "s"}</span></div>
      <p className="big-num">{fmtBytes(bytes)}</p>
      <Sparkline values={hourlyBytes(state.history, now)} label="Bytes moved per hour over the last 24 hours" />
    </Tile>
  );
}

function SwitchTile({ title, desc, k }) {
  return (
    <Tile className="switch-tile span-3">
      <div><h3>{title}</h3><p className="muted">{desc}</p></div>
      <Toggle on={!!state.settings[k]} label={title} onChange={(v) => setSetting(k, v)} />
    </Tile>
  );
}

function ClipTile() {
  const has = !!state.clip.text;
  return (
    <Tile className="clip-tile span-6">
      <div className="tile-head"><h2>Synced clipboard</h2><span className="lock"><IconLock />Encrypted</span></div>
      <p className="clip-snip">{has ? state.clip.text.slice(0, 140) : "Copy text on one device and it shows up on all of them."}</p>
      <button className="btn on-green sm" onClick={() => setActiveTab("clipboard")}>{has ? "Open clipboard" : "Write something"}</button>
    </Tile>
  );
}

function Board() {
  const { recent } = historyView();
  const recentDl = recent.filter(hasCopy);
  const busy = state.transfers.size || state.outbox.length;
  return (
    <Tile className="board span-12" aria-labelledby="boardTitle">
      <div className="tile-head">
        <h2 id="boardTitle">Last 24 hours</h2>
        <div className="head-acts">
          {recentDl.length > 1 && <button className="btn ghost sm" onClick={() => downloadMany(recent)}>Download all</button>}
          <button className="btn ghost sm" onClick={() => setActiveTab("history")}>All transfers</button>
        </div>
      </div>
      {busy > 0 && (
        <div className="rows">
          {state.outbox.map((q) => <QueuedRow key={q.id} q={q} />)}
          {[...state.transfers.values()].map((t) => <TransferRow key={t.id} t={t} />)}
        </div>
      )}
      {recent.length
        ? <div className="rows">{recent.map((h) => <HistRow key={h.id} h={h} />)}</div>
        : !busy && <Empty icon={IconClock} title="Nothing yet today">Files you send or receive show up here.</Empty>}
    </Tile>
  );
}

export function Hero() {
  return (
    <Tile className="hero span-12" aria-labelledby="heroTitle">
      <div className="hero-copy">
        <span className="eyebrow"><IconLink />Private by design</span>
        <h1 id="heroTitle">Link your devices</h1>
        <p className="lede">Make a pairing code here and enter it on your other device, or enter a code you already have. After that, files go straight from one device to the other.</p>
        <div className="row-btns">
          <button className="btn primary lg" onClick={() => startPairing("create")}>Create a code</button>
          <button className="btn lg" onClick={() => startPairing("join")}>Enter a code</button>
        </div>
        <p className="muted">Up to 6 devices. No account. Files never wait on a server.</p>
      </div>
      <div className="hero-route" aria-hidden="true">
        <div className="stop here"><DeviceIcon type={state.device.type} /><strong>{state.device.name}</strong><span>You are here</span></div>
        <div className="wire"><i /></div>
        <div className="stop next"><span className="ghost-dev">+</span><strong>Your next device</strong><span>Phone, tablet or computer</span></div>
      </div>
    </Tile>
  );
}

export function FileInputs({ fileRef, folderRef }) {
  return (
    <>
      <input type="file" id="fileInput" ref={fileRef} multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
      <input type="file" ref={folderRef} webkitdirectory="" directory="" multiple hidden
        onChange={(e) => { const files = [...e.target.files].map((f) => withPathName(f, f.webkitRelativePath || f.name)); if (files.length) addFiles(files, { noPrompt: true }); e.target.value = ""; }} />
    </>
  );
}

export function Overview() {
  const fileRef = useRef(null), folderRef = useRef(null);
  return (
    <>
      <FileInputs fileRef={fileRef} folderRef={folderRef} />
      <motion.div variants={rise} className="pane-title"><h1>{state.network ? "Overview" : "Welcome"}</h1></motion.div>
      <div className="grid">
        {!state.network ? <Hero /> : (
          <>
            <SendTile fileRef={fileRef} folderRef={folderRef} />
            <NowMoving />
            <OnlineTile />
            <MovedTile />
            <ClipTile />
            <SwitchTile k="autoAccept" title="Auto-accept" desc="Take files from every device without asking." />
            <SwitchTile k="scanning" title="Safety scanning" desc="Check files here before they're encrypted." />
            <SwitchTile k="notifications" title="Alerts" desc="Notify this device when a file is on its way." />
            <SwitchTile k="sound" title="Chime" desc="A soft sound when a transfer finishes." />
            <Board />
          </>
        )}
      </div>
    </>
  );
}

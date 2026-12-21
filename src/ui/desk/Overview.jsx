import { useEffect, useRef, useState } from "react";
import { state, MAX_DEVICES, historyView, hasCopy, canSendTo, countActive, sortedDevices, sendFilesTo, addFiles, filesFromDrop, setActiveTab, openLinkModal, downloadMany } from "../../app.js";
import { Tile, Empty } from "../parts.jsx";
import { FileInputs, Pickers, Staged, Hero } from "../Overview.jsx";
import { QueuedRow, TransferRow, HistRow } from "../rows.jsx";
import { IconUpload, IconFolder, IconPlus, IconClock, IconChevron, DeviceIcon } from "../icons.jsx";
import { PaneHead, CardHead, devStatus } from "./common.jsx";

const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘" : "Ctrl";

function dropHandlers(setOver, onFiles) {
  return {
    onDragEnter: (e) => { e.preventDefault(); setOver(true); },
    onDragOver: (e) => { e.preventDefault(); setOver(true); },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: async (e) => {
      e.preventDefault();
      setOver(false);
      if (!e.dataTransfer) return;
      const files = await filesFromDrop(e.dataTransfer);
      if (files.length) onFiles(files);
    }
  };
}

function SendCard({ fileRef, folderRef }) {
  const [over, setOver] = useState(false);
  return (
    <Tile className="dk-card dk-send" aria-labelledby="dkSendTitle">
      <CardHead id="dkSendTitle" title="Send files" sub="Send directly to a linked device.">
        <div className="dk-to"><span className="dk-label">To</span><Pickers /></div>
      </CardHead>
      <div className={"dropzone dk-drop" + (over ? " drag" : "")} tabIndex={0} role="button" aria-label="Choose files to send"
        onClick={() => fileRef.current.click()}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileRef.current.click(); } }}
        {...dropHandlers(setOver, (files) => addFiles(files))}>
        <span className="dz-icon"><IconUpload /></span>
        <p className="dz-title">Drop files or folders here</p>
        <p className="muted">or paste what you copied</p>
        <p className="dk-keys"><span><kbd>{MOD}</kbd> + <kbd>V</kbd> paste</span><span><kbd>{MOD}</kbd> + <kbd>O</kbd> choose files</span></p>
      </div>
      <div className="row-btns">
        <button className="btn primary" onClick={() => fileRef.current.click()}><IconUpload />Choose files</button>
        <button className="btn" onClick={() => folderRef.current.click()}><IconFolder />Send folder</button>
      </div>
      <Staged />
    </Tile>
  );
}

function DeviceRow({ d, onPick }) {
  const [over, setOver] = useState(false);
  const can = canSendTo(d);
  const s = devStatus(d);
  return (
    <li className={"dk-dev" + (d.me || d.online ? "" : " off") + (over ? " over" : "")} data-drop={"Drop to send to " + d.name}
      {...(can ? dropHandlers(setOver, (files) => sendFilesTo(d.id, files)) : {})}>
      <span className="dk-dev-ic"><DeviceIcon type={d.type} /></span>
      <div className="dk-dev-text">
        <strong title={d.name}>{d.name}</strong>
        <span className={"dk-dot " + s.tone}>{s.text}</span>
      </div>
      {can && <button className="btn sm dk-sendto" onClick={() => onPick(d.id)} title={"Choose files to send to " + d.name}>Send to</button>}
      {s.confirming && <button className="btn sm ghost" onClick={() => setActiveTab("devices")}>Compare</button>}
    </li>
  );
}

function DevicesCard({ onPick }) {
  const list = sortedDevices();
  return (
    <Tile className="dk-card dk-devs" aria-labelledby="dkDevTitle">
      <CardHead id="dkDevTitle" title="Linked devices" sub={countActive() + " of " + MAX_DEVICES + " devices"}>
        <button className="btn ghost sm" onClick={() => setActiveTab("devices")}>Manage</button>
      </CardHead>
      <ul className="dk-devlist">{list.map((d) => <DeviceRow key={d.id} d={d} onPick={onPick} />)}</ul>
      {list.length > 1 && list.some(canSendTo) && <p className="dk-hint">Drop files on an online device to send them straight away.</p>}
      {countActive() < MAX_DEVICES && <button className="btn dk-link" onClick={openLinkModal}><IconPlus />Link a device</button>}
    </Tile>
  );
}

function ActivityCard() {
  const { recent } = historyView();
  const busy = state.transfers.size + state.outbox.length;
  const now = Date.now();
  return (
    <Tile className="dk-card dk-activity" aria-labelledby="dkActTitle">
      <CardHead id="dkActTitle" title="Recent activity" sub="The last 24 hours">
        <div className="head-acts">
          {recent.filter(hasCopy).length > 1 && <button className="btn ghost sm" onClick={() => downloadMany(recent)}>Download all</button>}
          <button className="dk-textlink" onClick={() => setActiveTab("history")}>View history<IconChevron /></button>
        </div>
      </CardHead>
      {busy || recent.length ? (
        <div className="rows">
          {state.outbox.map((q) => <QueuedRow key={q.id} q={q} />)}
          {[...state.transfers.values()].map((t) => <TransferRow key={t.id} t={t} />)}
          {recent.map((h) => (
            <div key={h.id} className={"dk-fresh" + (now - h.ts < 6000 ? " new" : "")}><HistRow h={h} /></div>
          ))}
        </div>
      ) : (
        <Empty icon={IconClock} title="Nothing has moved today">Files you send or receive appear here, with their progress while they travel.</Empty>
      )}
    </Tile>
  );
}

export function DeskOverview() {
  const fileRef = useRef(null), folderRef = useRef(null), quickRef = useRef(null), quickTo = useRef("");
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "o" && state.network) {
        e.preventDefault();
        fileRef.current?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const pick = (id) => { quickTo.current = id; quickRef.current.click(); };
  return (
    <>
      <FileInputs fileRef={fileRef} folderRef={folderRef} />
      <input type="file" ref={quickRef} multiple hidden
        onChange={(e) => { const files = [...e.target.files]; e.target.value = ""; if (files.length) sendFilesTo(quickTo.current, files); }} />
      <PaneHead title={state.network ? "Overview" : "Welcome"} sub={state.network ? "Your devices and transfers at a glance." : "Link this device to your others to start sending."} />
      {!state.network ? <div className="grid"><Hero /></div> : (
        <div className="dk-ov">
          <SendCard fileRef={fileRef} folderRef={folderRef} />
          <DevicesCard onPick={pick} />
          <ActivityCard />
        </div>
      )}
    </>
  );
}

import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { fmtBytes } from "../util.js";
import { QR } from "../qr.js";
import { SITE_URL } from "../config.js";
import { ui, setSeg, createFreshCode, doJoin, copyCode, beginScan, startScan, stopScan, scanSupported, answerOffer, settleRename, answerStartup, openLink, closeModal } from "../app.js";
import { Modal } from "./parts.jsx";
import { IconCopy, IconScan } from "./icons.jsx";

function QrCode({ code }) {
  const canvas = useRef(null);
  useEffect(() => {
    if (!code || !canvas.current) return;
    try { QR.render(canvas.current, SITE_URL + "/#?join=" + code, { scale: 5, dark: "#0f1729", light: "#ffffff" }); }
    catch (e) { console.warn("QR render failed", e); }
  }, [code]);
  return <div className="qr-wrap"><canvas ref={canvas} width="180" height="180" aria-label="Pairing QR code" /></div>;
}

function ScanVideo() {
  const video = useRef(null);
  useEffect(() => { startScan(video.current); return stopScan; }, []);
  return (
    <div className="scan-wrap">
      <video ref={video} playsInline muted />
      <button className="btn block" onClick={stopScan}>Stop scanning</button>
    </div>
  );
}

function LinkModal() {
  const [code, setCode] = useState("");
  const create = ui.seg === "create";
  return (
    <Modal title="Link a device" sub="Up to 6 devices share one private network." closable backdropClose labelId="linkTitle">
      <div className="seg-pills wide" role="tablist" aria-label="Create or enter a code">
        <button role="tab" aria-selected={create} className={create ? "active" : ""} onClick={() => { setSeg("create"); createFreshCode(); }}>Create code</button>
        <button role="tab" aria-selected={!create} className={!create ? "active" : ""} onClick={() => { setSeg("join"); requestAnimationFrame(() => document.querySelector(".code-input")?.focus()); }}>Enter code</button>
      </div>
      {create ? (
        <div>
          <div className="code-display">{ui.code || "––––––"}</div>
          <QrCode code={ui.code} />
          <button className="btn block" onClick={copyCode}><IconCopy />Copy code</button>
          <p className="notice">On your other device, open Streamlined, choose <strong>Enter code</strong> and type this code, or scan the QR code with its camera. The code never goes to a server; each device uses it to set up the shared key.</p>
        </div>
      ) : (
        <div>
          <label className="field">
            <span>Pairing code</span>
            <input data-autofocus className="code-input" maxLength={6} placeholder="ABC123" autoComplete="off" value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === "Enter") doJoin(code); }} />
          </label>
          <button className="btn primary block" onClick={() => doJoin(code)}>Link this device</button>
          {scanSupported() && !ui.scanning && <button className="btn block" onClick={beginScan}><IconScan />Scan QR code</button>}
          {ui.scanning && <ScanVideo />}
          <p className="notice">Testing on one computer? Open a second browser tab and enter the same code there.</p>
        </div>
      )}
    </Modal>
  );
}

function RenameModal() {
  const [value, setValue] = useState(ui.rename ? ui.rename.value : "");
  const input = useRef(null);
  useEffect(() => { input.current?.select(); }, []);
  return (
    <Modal title="Name this file?" sub={ui.rename?.sub} labelId="renameTitle">
      <label className="field">
        <span>File name</span>
        <input ref={input} data-autofocus autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") settleRename(value); }} />
      </label>
      <div className="modal-actions">
        <button className="btn block" onClick={() => settleRename(null)}>Keep default</button>
        <button className="btn primary block" onClick={() => settleRename(value)}>Rename</button>
      </div>
    </Modal>
  );
}

function PreviewModal() {
  const p = ui.preview;
  if (!p) return null;
  return (
    <Modal title={p.title} wide closable labelId="previewTitle">
      <div className="preview-body">
        {p.kind === "image" && <img src={p.url} alt={p.title} />}
        {p.kind === "video" && <video src={p.url} controls />}
        {p.kind === "audio" && <audio src={p.url} controls />}
        {p.kind === "pdf" && <iframe src={p.url} title={"Preview of " + p.title} />}
        {p.kind === "text" && <pre className="preview-text">{p.text}</pre>}
        {p.kind === "none" && <div className="empty">No preview available for this file type. Use Download to open it.</div>}
      </div>
    </Modal>
  );
}

function RollbackModal() {
  const r = ui.rollback;
  return (
    <Modal title="Roll back" sub="Pick an earlier version to reinstall." closable labelId="rollbackTitle">
      {!r || r.loading ? <p className="notice">Loading earlier versions…</p>
        : r.error ? <p className="notice">Couldn't load the release list. Check your connection and try again.</p>
        : !r.rels.length ? <p className="notice">No earlier versions are available to roll back to.</p>
        : <div className="rows">{r.rels.map((rel) => (
            <div className="rb-row" key={rel.tag}>
              <div><strong>{rel.tag}</strong><div className="muted small">{rel.date}</div></div>
              <button className="btn ghost sm" onClick={() => { openLink(rel.url); closeModal(); }}>Get this version</button>
            </div>
          ))}</div>}
    </Modal>
  );
}

export function Modals() {
  return (
    <AnimatePresence>
      {ui.modal === "link" && <LinkModal key="link" />}
      {ui.modal === "incoming" && ui.offer && (
        <Modal key="incoming" title="Incoming file" sub={'"' + ui.offer.name + '" (' + fmtBytes(ui.offer.size) + ") from " + ui.offer.from} labelId="incTitle">
          <div className="modal-actions">
            <button className="btn block" onClick={() => answerOffer(false)}>Decline</button>
            <button className="btn primary block" onClick={() => answerOffer(true)}>Accept</button>
          </div>
        </Modal>
      )}
      {ui.modal === "rename" && <RenameModal key="rename" />}
      {ui.modal === "preview" && <PreviewModal key="preview" />}
      {ui.modal === "rollback" && <RollbackModal key="rollback" />}
      {ui.modal === "startup" && (
        <Modal key="startup" title="Open Streamlined at startup?" sub="Launch automatically when you sign in, so your other devices can always reach this PC." labelId="startupTitle">
          <p className="notice">It starts quietly in the system tray and uses <strong>very little memory</strong>. The window stays closed and only a tiny background helper listens for incoming files. You can change this anytime in Settings.</p>
          <div className="modal-actions">
            <button className="btn block" onClick={() => answerStartup(false)}>Not now</button>
            <button className="btn primary block" onClick={() => answerStartup(true)}>Enable</button>
          </div>
        </Modal>
      )}
    </AnimatePresence>
  );
}

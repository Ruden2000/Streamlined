import { useEffect, useRef, useState } from "react";
import { fmtTime } from "../../util.js";
import { state, ui, sortedDevices, canSendTo, setClipLocal, openLink } from "../../app.js";
import { Tile } from "../parts.jsx";
import { IconLock, IconCopy, DeviceIcon } from "../icons.jsx";
import { PaneHead, CardHead, TYPE_LABEL } from "./common.jsx";

const LINKS = /https?:\/\/[^\s<>"']+/gi;

export function DeskClipboard() {
  const [text, setText] = useState(state.clip.text);
  const [copied, setCopied] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (document.activeElement !== box.current) setText(state.clip.text);
  }, [state.clip.ts, state.clip.text]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const edit = (v) => { setText(v); setClipLocal(v); };
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); } catch {} };
  const others = sortedDevices().filter((d) => !d.me);
  const reach = others.filter(canSendTo).length;
  const links = [...new Set(String(text || "").match(LINKS) || [])].slice(0, 6);
  const meta = !state.clip.text ? "Nothing synced yet"
    : ui.clipFrom && state.clip.fromName ? "From " + state.clip.fromName + " · " + fmtTime(state.clip.ts)
    : state.clip.ts ? "Updated " + fmtTime(state.clip.ts) : "";
  return (
    <>
      <PaneHead title="Clipboard" sub="Share text across your linked devices." />
      <Tile className="dk-card dk-clip" aria-labelledby="dkClipTitle">
        <CardHead id="dkClipTitle" title="Synced clipboard" sub="Type or paste text. It appears on every confirmed device.">
          <div className="head-acts">
            <span className={"chip " + (reach ? "good" : "")}>{reach ? "Syncing to " + reach + " device" + (reach === 1 ? "" : "s") : "No devices online"}</span>
            <span className="lock"><IconLock />End-to-end encrypted</span>
          </div>
        </CardHead>
        <textarea ref={box} className="clip-input dk-clip-input" rows={10} aria-label="Synced clipboard text" value={text}
          placeholder="Paste or type here. It appears on every linked device." onChange={(e) => edit(e.target.value)} />
        {links.length > 0 && (
          <div className="dk-links">
            <span className="dk-label">Links</span>
            {links.map((u) => <button key={u} className="dk-textlink" title={u} onClick={() => openLink(u)}>{u.replace(/^https?:\/\//, "").slice(0, 48)}</button>)}
          </div>
        )}
        <div className="dk-clip-foot">
          <span className="muted">{meta}</span>
          <div className="row-btns">
            <button className="btn" onClick={() => edit("")} disabled={!text}>Clear</button>
            <button className="btn primary" onClick={copy} disabled={!text}><IconCopy />{copied ? "Copied" : "Copy text"}</button>
          </div>
        </div>
      </Tile>
      <Tile className="dk-card" aria-labelledby="dkDestTitle">
        <CardHead id="dkDestTitle" title="Sync destinations" sub="Text goes to each confirmed device over its own encrypted connection." />
        {others.length ? (
          <div className="dk-dests">
            {others.map((d) => {
              const on = canSendTo(d);
              return (
                <div key={d.id} className={"dk-dest" + (on ? "" : " off")}>
                  <span className="dk-dev-ic"><DeviceIcon type={d.type} /></span>
                  <div className="dk-dev-text">
                    <strong title={d.name}>{d.name}</strong>
                    <span className={"dk-dot " + (on ? "good" : "idle")}>{on ? "Online · receives updates" : d.online ? "Online · confirm codes first" : "Offline · " + (TYPE_LABEL[d.type] || "Device")}</span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : <p className="muted">Link another device to share text with it.</p>}
      </Tile>
    </>
  );
}

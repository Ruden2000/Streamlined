import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { state, ui, APP_VERSION, setSetting, renameDevice, folderSaveAvailable, chooseSaveFolder, clearSaveFolder, setStartup, checkForUpdates, applyUpdate, openRollbackList } from "../app.js";
import { Tile, Toggle, rise } from "./parts.jsx";
import { DeviceIcon } from "./icons.jsx";

export function Row({ label, desc, children }) {
  return (
    <div className="setting">
      <div className="s-meta"><div className="s-label">{label}</div>{desc && <div className="s-desc">{desc}</div>}</div>
      {children}
    </div>
  );
}

export function Switch({ k, label, desc }) {
  return <Row label={label} desc={desc}><Toggle on={!!state.settings[k]} label={label} onChange={(v) => setSetting(k, v)} /></Row>;
}

export function Range({ k, label, desc, min, max }) {
  const v = state.settings[k];
  return (
    <Row label={label} desc={desc}>
      <div className="range">
        <input type="range" min={min} max={max} step={1} value={v} aria-label={label} onChange={(e) => setSetting(k, +e.target.value)} />
        <span className="rangeval">{v}</span>
      </div>
    </Row>
  );
}

export function Settings() {
  const [name, setName] = useState(state.device.name);
  useEffect(() => setName(state.device.name), [state.device.name]);
  const u = ui.update;
  return (
    <>
      <motion.div variants={rise} className="pane-title"><h1>Settings</h1></motion.div>
      <div className="grid">
        <Tile className="span-4 profile">
          <span className="avatar xl"><DeviceIcon type={state.device.type} /></span>
          <label className="field">
            <span>This device's name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => renameDevice(name)}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
          </label>
          <p className="muted">Your other devices see this name.</p>
          <div className="version">
            <span className="muted">Version</span><strong>v{APP_VERSION}</strong>
            <p className="notice">{u.status}</p>
            <div className="row-btns">
              {!u.store && <button className="btn ghost sm" onClick={() => checkForUpdates(true)}>Check now</button>}
              {!u.store && u.latest && <button className="btn primary sm" onClick={applyUpdate}>Update now</button>}
              {!u.store && u.rollback && <button className="btn ghost sm" onClick={openRollbackList}>Roll back</button>}
            </div>
          </div>
        </Tile>
        <Tile className="span-8">
          <div className="tile-head"><h2>Receiving</h2></div>
          <Switch k="autoAccept" label="Auto-accept incoming" desc="Receive files from every device without asking. To trust just one device, use Trust on the Devices screen." />
          <Switch k="autoSave" label="Save received files automatically" desc="Send finished files straight to your downloads location." />
          {folderSaveAvailable() && (
            <Row label="Save files to" desc={state.settings.saveFolder || "Your default Downloads folder"}>
              <div className="row-btns">
                <button className="btn ghost sm" onClick={chooseSaveFolder}>Choose…</button>
                {state.settings.saveFolder && <button className="btn ghost sm" onClick={clearSaveFolder}>Reset</button>}
              </div>
            </Row>
          )}
          <Switch k="notifications" label="Incoming-file notifications" desc="Alert this device when a linked device sends a file." />
          <Switch k="sound" label="Sound on complete" desc="Play a soft chime when a transfer finishes." />
        </Tile>
        <Tile className="span-6">
          <div className="tile-head"><h2>Sending</h2></div>
          <Switch k="scanning" label="Content safety scanning" desc="Check files on this device before they're encrypted and sent. Turning this off isn't recommended." />
          <Switch k="shrinkImages" label="Shrink large photos" desc="Resize big images before sending. Much faster, and the original stays untouched on this device." />
          {ui.startup.available && <Row label="Launch at startup" desc="Start quietly in the tray when you sign in. Uses very little memory."><Toggle on={ui.startup.on} label="Launch at startup" onChange={setStartup} /></Row>}
        </Tile>
        <Tile className="span-6">
          <div className="tile-head"><h2>Memory</h2></div>
          <Range k="recentInMemory" label="Recent files in memory" desc="How many history entries to keep (5–20)." min={5} max={20} />
          <Range k="downloadableCopies" label="Downloadable copies" desc="Keep copies of the most recent received files so you can download them again (up to 20, space permitting)." min={0} max={20} />
        </Tile>
      </div>
    </>
  );
}

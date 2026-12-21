import { useEffect, useState } from "react";
import { state, ui, APP_VERSION, renameDevice, folderSaveAvailable, chooseSaveFolder, clearSaveFolder, setStartup, checkForUpdates, applyUpdate, openRollbackList, toggleTheme } from "../../app.js";
import { Tile, Toggle } from "../parts.jsx";
import { Row, Switch, Range } from "../Settings.jsx";
import { DeviceIcon } from "../icons.jsx";
import { PaneHead, CardHead } from "./common.jsx";

function ThemePick() {
  const cur = state.settings.theme === "light" ? "light" : "dark";
  const opts = [{ id: "dark", label: "Dark" }, { id: "light", label: "Light" }];
  const set = (id) => { if (id !== cur) toggleTheme(); };
  return (
    <div className="seg-pills" role="radiogroup" aria-label="Theme"
      onKeyDown={(e) => { if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) { e.preventDefault(); toggleTheme(); requestAnimationFrame(() => e.currentTarget?.querySelector('[aria-checked="true"]')?.focus()); } }}>
      {opts.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={cur === o.id} tabIndex={cur === o.id ? 0 : -1}
          className={cur === o.id ? "active" : ""} onClick={() => set(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}

export function DeskSettings() {
  const [name, setName] = useState(state.device.name);
  useEffect(() => setName(state.device.name), [state.device.name]);
  const u = ui.update;
  return (
    <>
      <PaneHead title="Settings" sub="Preferences for this device. They stay on this device." />
      <div className="dk-settings">
        <Tile className="dk-card" aria-labelledby="dkSetDevice">
          <CardHead id="dkSetDevice" title="This device" sub="How your other devices see it." />
          <div className="dk-profile">
            <span className="dk-dev-ic lg"><DeviceIcon type={state.device.type} /></span>
            <label className="field">
              <span>Device name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => renameDevice(name)}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
            </label>
          </div>
          <Row label={"Version " + APP_VERSION} desc={u.status}>
            <div className="row-btns">
              {!u.store && <button className="btn ghost sm" onClick={() => checkForUpdates(true)}>Check now</button>}
              {!u.store && u.latest && <button className="btn primary sm" onClick={applyUpdate}>Update now</button>}
              {!u.store && u.rollback && <button className="btn ghost sm" onClick={openRollbackList}>Roll back</button>}
            </div>
          </Row>
        </Tile>
        <Tile className="dk-card" aria-labelledby="dkSetLook">
          <CardHead id="dkSetLook" title="Appearance and startup" />
          <Row label="Theme" desc="Applies to this device only."><ThemePick /></Row>
          {ui.startup.available
            ? <Row label="Launch at startup" desc="Start quietly in the tray when you sign in. Uses very little memory."><Toggle on={ui.startup.on} label="Launch at startup" onChange={setStartup} /></Row>
            : <Row label="Launch at startup" desc="Available in the Windows app." />}
        </Tile>
        <Tile className="dk-card" aria-labelledby="dkSetNotify">
          <CardHead id="dkSetNotify" title="Notifications" />
          <Switch k="notifications" label="Incoming-file notifications" desc="Alert this device when a linked device sends a file, even when the app is closed." />
          <Switch k="sound" label="Sound on complete" desc="Play a soft chime when a transfer finishes." />
        </Tile>
        <Tile className="dk-card" aria-labelledby="dkSetRecv">
          <CardHead id="dkSetRecv" title="Receiving" />
          <Switch k="autoAccept" label="Auto-accept from every device" desc="Receive without asking. To skip the prompt for one device only, trust it on the Devices screen." />
          <Switch k="autoSave" label="Save received files automatically" desc="Send finished files straight to your downloads location." />
          {folderSaveAvailable() && (
            <Row label="Save files to" desc={state.settings.saveFolder || "Your default Downloads folder"}>
              <div className="row-btns">
                <button className="btn ghost sm" onClick={chooseSaveFolder}>Choose…</button>
                {state.settings.saveFolder && <button className="btn ghost sm" onClick={clearSaveFolder}>Reset</button>}
              </div>
            </Row>
          )}
        </Tile>
        <Tile className="dk-card" aria-labelledby="dkSetSend">
          <CardHead id="dkSetSend" title="Sending" />
          <Switch k="scanning" label="Content safety scanning" desc="Check files on this device before they're encrypted and sent. Turning this off isn't recommended." />
          <Switch k="shrinkImages" label="Shrink large photos" desc="Resize big images before sending. The original stays untouched on this device." />
        </Tile>
        <Tile className="dk-card" aria-labelledby="dkSetStore">
          <CardHead id="dkSetStore" title="History and storage" />
          <Range k="recentInMemory" label="Recent files in memory" desc="How many history entries to keep (5–20)." min={5} max={20} />
          <Range k="downloadableCopies" label="Downloadable copies" desc="Keep copies of the most recent received files so you can download them again (up to 20, space permitting)." min={0} max={20} />
        </Tile>
      </div>
    </>
  );
}

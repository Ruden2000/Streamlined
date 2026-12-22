import { useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { state, sortedDevices, canSendTo, isTrusted, confirmPair, toggleTrust, forgetDevice, leaveNetwork, openLinkModal, sendFilesTo, clipShared, toggleDevicePref, folderSaveAvailable, ownFolderFor } from "../../app.js";
import { Tile, Empty, Toggle, EASE, ROUTE_LABEL, ROUTE_TITLE } from "../parts.jsx";
import { Row } from "../Settings.jsx";
import { IconPlus, IconLink, IconSend, DeviceIcon } from "../icons.jsx";
import { PaneHead, CardHead, devStatus, TYPE_LABEL } from "./common.jsx";

const ROW = 64, GAP = 12, ME_H = 132;

function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(160);
  useLayoutEffect(() => {
    if (!ref.current || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(1, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function NetworkMap({ me, others, sel, onSel }) {
  const [box, w] = useWidth();
  const n = Math.max(others.length, 1);
  const list = n * ROW + (n - 1) * GAP;
  const h = Math.max(list, ME_H);
  const top = (h - list) / 2;
  const mid = h / 2;
  const y = (i) => top + i * (ROW + GAP) + ROW / 2;
  const si = others.findIndex((d) => d.id === sel);
  const sd = others[si];
  const sRoute = sd && sd.online ? devStatus(sd).route : null;
  return (
    <Tile className="dk-card" aria-labelledby="dkNetTitle">
      <CardHead id="dkNetTitle" title="Device network" sub="Select a device to see its connection and settings.">
        <span className="chip">{others.length + 1} device{others.length ? "s" : ""}</span>
      </CardHead>
      <div className="dk-map">
        <div className="dk-map-me" style={{ height: h }}>
          <div className="dk-node me">
            <span className="dk-node-ic"><DeviceIcon type={me.type} /></span>
            <div className="dk-node-text"><strong title={me.name}>{me.name}</strong><span className="dk-dot good">This device · {TYPE_LABEL[me.type] || "Device"}</span></div>
          </div>
        </div>
        <div className="dk-wirebox" ref={box} style={{ height: h }} aria-hidden="true">
          <svg className="dk-wires" viewBox={"0 0 " + w + " " + h} width={w} height={h}>
            {others.map((d, i) => {
              const p = "M0 " + mid + " C " + w / 2 + " " + mid + ", " + w / 2 + " " + y(i) + ", " + w + " " + y(i);
              const live = d.online && !d.banned;
              return (
                <g key={d.id}>
                  <path className="wire-base" d={p} />
                  <motion.path className={"wire-on" + (d.id === sel ? " sel" : "") + (d.verified ? "" : " wait")} d={p}
                    initial={false} animate={{ pathLength: live ? 1 : 0, opacity: live ? 1 : 0 }} transition={{ duration: 0.22, ease: EASE }} />
                </g>
              );
            })}
          </svg>
          {sRoute && ROUTE_LABEL[sRoute] && <span className="dk-wire-label" style={{ top: (mid + y(si)) / 2 }}>{ROUTE_LABEL[sRoute]} link</span>}
        </div>
        <div className="dk-nodes" role="group" aria-label="Linked devices" style={{ paddingTop: top }}>
          {others.length ? others.map((d) => {
            const s = devStatus(d);
            return (
              <button key={d.id} className={"dk-node" + (d.online ? "" : " off")} aria-pressed={d.id === sel} onClick={() => onSel(d.id)} style={{ height: ROW }}>
                <span className="dk-node-ic"><DeviceIcon type={d.type} /></span>
                <span className="dk-node-text"><strong title={d.name}>{d.name}</strong><span className={"dk-dot " + s.tone}>{s.text}</span></span>
              </button>
            );
          }) : (
            <button className="dk-node add" style={{ height: ROW }} onClick={openLinkModal}><span className="dk-node-ic"><IconPlus /></span><span className="dk-node-text"><strong>Link a device</strong><span>Phone, tablet or computer</span></span></button>
          )}
        </div>
      </div>
    </Tile>
  );
}

function Details({ d, onSend }) {
  const s = devStatus(d);
  const trusted = isTrusted(d.id);
  const receiving = state.settings.autoAccept ? "Accept automatically (every device)" : trusted ? "Accept automatically" : "Ask before accepting";
  const confirmed = !!d.pinnedIk && !d.identityChanged && !d.insecure;
  const verify = d.insecure ? "Couldn't be verified" : confirmed ? "Codes confirmed" : s.confirming ? "Waiting for you" : d.rejected ? "Codes didn't match" : "Not confirmed yet";
  return (
    <Tile className="dk-card dk-detail" aria-labelledby="dkDetTitle">
      <CardHead id="dkDetTitle" title={d.name} sub={(TYPE_LABEL[d.type] || "Device") + " · device details"}>
        {canSendTo(d) && <button className="btn primary" onClick={onSend}><IconSend />Send files</button>}
      </CardHead>
      {s.confirming && (
        <div className="dk-verify">
          <div className="sas"><small>Pair code</small><span>{d.digits.slice(0, 3)}<b /> {d.digits.slice(3)}</span></div>
          <div>
            <p><strong>Check that {d.name} shows the same six digits.</strong> Nothing transfers until you confirm. If they differ, something is relaying your connection.</p>
            <div className="row-btns">
              <button className="btn primary sm" onClick={() => confirmPair(d.id, true)}>They match</button>
              <button className="btn ghost sm" onClick={() => confirmPair(d.id, false)}>They don't match</button>
            </div>
          </div>
        </div>
      )}
      <dl className="dk-facts">
        <div>
          <dt>Connection</dt>
          <dd><span className={"dk-dot " + (d.online ? "good" : "idle")}>{d.online ? "Online" + (s.route && ROUTE_LABEL[s.route] ? " · " + ROUTE_LABEL[s.route] : "") : "Offline"}</span>
            <small>{s.route ? ROUTE_TITLE[s.route] : d.online ? "Connecting…" : "Still linked. It reconnects when it opens Streamlined."}</small></dd>
        </div>
        <div>
          <dt>Verification</dt>
          <dd>{verify}<small>{d.insecure ? "Reopen Streamlined on both devices. If it keeps happening, try another Wi-Fi network." : confirmed ? "Streamlined warns you if its identity ever changes." : "Compare the six digits on both devices once."}</small></dd>
        </div>
        <div>
          <dt>Receiving from it</dt>
          <dd>{receiving}<small>{state.settings.autoAccept ? "Auto-accept is on in Settings." : trusted ? "Trusted devices send without a prompt." : "Trust it to skip the prompt."}</small></dd>
        </div>
      </dl>
      {!s.confirming && !d.banned && !d.rejected && <DevicePrefs d={d} trusted={trusted} />}
      <div className="dk-detail-acts">
        {d.online
          ? <span className="dk-hint">To forget this device, wait until it's offline.</span>
          : <button className="btn danger" title={"Remove " + d.name + " from this network"} onClick={() => forgetDevice(d.id)}>Forget device</button>}
      </div>
    </Tile>
  );
}

function DevicePrefs({ d, trusted }) {
  const folder = ownFolderFor(d.id);
  const own = (state.settings.ownFolder || []).includes(d.id);
  const canFolder = folderSaveAvailable() && !!state.settings.saveFolder;
  return (
    <section className="dk-prefs" aria-labelledby="dkPrefsTitle">
      <h3 id="dkPrefsTitle" className="dk-label">Device settings</h3>
      <Row label="Accept files automatically" desc={state.settings.autoAccept ? "Auto-accept is on for every device in Settings." : "Files from " + d.name + " arrive without asking first."}>
        <Toggle on={trusted || !!state.settings.autoAccept} disabled={!!state.settings.autoAccept} label={"Accept files from " + d.name + " automatically"} onChange={() => toggleTrust(d.id)} />
      </Row>
      <Row label="Share clipboard" desc={"Synced clipboard text goes to and comes from " + d.name + "."}>
        <Toggle on={clipShared(d.id)} label={"Share the clipboard with " + d.name} onChange={() => toggleDevicePref("clipOff", d.id)} />
      </Row>
      <Row label="Save to its own folder"
        desc={!folderSaveAvailable() ? "Available in the Windows app." : !state.settings.saveFolder ? "Choose a save folder in Settings first." : own ? "Files go into " + folder.slice(0, -1) + " inside your save folder." : "Files from " + d.name + " go into a folder named after it."}>
        {folderSaveAvailable() && <Toggle on={own && canFolder} disabled={!canFolder} label={"Save files from " + d.name + " to their own folder"} onChange={() => toggleDevicePref("ownFolder", d.id)} />}
      </Row>
    </section>
  );
}

export function DeskDevices() {
  const [sel, setSel] = useState(null);
  const quick = useRef(null);
  const list = sortedDevices();
  const me = list.find((d) => d.me) || state.device;
  const others = list.filter((d) => !d.me);
  const pick = others.find((d) => d.id === sel) || others.find((d) => devStatus(d).confirming) || others.find((d) => d.online) || others[0];
  return (
    <>
      <input type="file" ref={quick} multiple hidden
        onChange={(e) => { const files = [...e.target.files]; e.target.value = ""; if (files.length && pick) sendFilesTo(pick.id, files); }} />
      <PaneHead title="Devices" sub="Manage your linked devices and how they connect.">
        {state.network && <button className="btn danger ghost" onClick={leaveNetwork}>Leave network</button>}
        <button className="btn primary" onClick={openLinkModal}><IconPlus />Link a device</button>
      </PaneHead>
      {!state.network
        ? <Tile className="dk-card"><Empty icon={IconLink} title="Not linked yet">Create or enter a pairing code to start your private network.</Empty></Tile>
        : <>
            <NetworkMap me={me} others={others} sel={pick && pick.id} onSel={setSel} />
            {pick && <Details d={pick} onSend={() => quick.current.click()} />}
          </>}
    </>
  );
}

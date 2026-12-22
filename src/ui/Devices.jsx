import { motion } from "motion/react";
import { state, MAX_DEVICES, peerRoute, sortedDevices, countActive, isTrusted, confirmPair, toggleTrust, forgetDevice, leaveNetwork, openLinkModal } from "../app.js";
import { PROTO } from "../handshake.js";
import { Tile, Empty, rise, ROUTE_LABEL, ROUTE_TITLE } from "./parts.jsx";
import { IconLink, IconPlus, DeviceIcon } from "./icons.jsx";

function statusOf(d) {
  const confirming = !d.me && d.online && !d.verified && !!d.digits;
  const text = d.banned ? "Quarantined" : d.me ? "This device"
    : d.online && d.insecure ? "Not secure"
    : d.online && d.rejected ? "Codes didn't match"
    : d.online && d.identityChanged ? "Identity changed"
    : confirming ? "Compare code"
    : d.online && !d.verified ? (d.proto < PROTO ? "Needs update" : "Connecting…")
    : d.online ? "Online" : "Offline, still linked";
  const tone = d.banned || d.insecure || d.rejected || d.identityChanged ? "danger" : confirming ? "warn" : d.me || (d.online && d.verified) ? "good" : "idle";
  return { confirming, text, tone };
}

function DeviceCard({ d }) {
  const s = statusOf(d);
  const off = !d.me && !d.online;
  const route = !d.me && d.online && peerRoute.get(d.id);
  const trusted = !d.me && isTrusted(d.id);
  return (
    <Tile className={"device span-4" + (off ? " off" : "") + (s.confirming ? " confirm" : "")}>
      <div className="dev-top">
        <span className="dev-ic"><DeviceIcon type={d.type} /></span>
        <span className={"chip " + s.tone}>{s.text}</span>
      </div>
      <h3 className="dev-name">{d.name}</h3>
      <p className="muted">
        {d.type.charAt(0).toUpperCase() + d.type.slice(1)}
        {route && <> · <span title={ROUTE_TITLE[route]}>{ROUTE_LABEL[route]}</span></>}
        {trusted && " · Trusted"}
      </p>
      {!d.me && d.online && d.digits && (
        <div className="sas" title="Both devices show these digits for this pair. If they differ, something is relaying your connection.">
          <small>Pair code</small>
          <span>{d.digits.slice(0, 3)}<b /> {d.digits.slice(3)}</span>
        </div>
      )}
      <div className="dev-acts">
        {s.confirming && <>
          <button className="btn primary sm" title={"The same " + d.digits + " shows on " + d.name} onClick={() => confirmPair(d.id, true)}>They match</button>
          <button className="btn ghost sm" onClick={() => confirmPair(d.id, false)}>They don't match</button>
        </>}
        {!s.confirming && !d.me && !d.banned && !d.rejected && (
          <button className={"btn sm" + (trusted ? " primary" : " ghost")} aria-pressed={trusted}
            title={trusted ? "Stop auto-accepting files from " + d.name : "Auto-accept files from " + d.name + " without a prompt"}
            onClick={() => toggleTrust(d.id)}>{trusted ? "Trusted" : "Trust"}</button>
        )}
        {off && <button className="btn ghost sm" title={"Remove " + d.name + " from this network"} onClick={() => forgetDevice(d.id)}>Forget</button>}
      </div>
    </Tile>
  );
}

export function Devices() {
  return (
    <>
      <motion.div variants={rise} className="pane-title">
        <h1>Linked devices <span className="count">{countActive()}/{MAX_DEVICES}</span></h1>
        <div className="head-acts">
          {state.network && <button className="btn danger ghost" onClick={leaveNetwork}>Leave network</button>}
          <button className="btn primary" onClick={openLinkModal}><IconPlus />Link a device</button>
        </div>
      </motion.div>
      <div className="grid">
        {!state.network
          ? <Tile className="span-12"><Empty icon={IconLink} title="Not linked yet">Create or enter a pairing code to start a network.</Empty></Tile>
          : sortedDevices().map((d) => <DeviceCard key={d.id} d={d} />)}
      </div>
    </>
  );
}

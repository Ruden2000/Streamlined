import { motion } from "motion/react";
import { fmtTime } from "../util.js";
import { state } from "../app.js";
import { Tile, Empty, rise } from "./parts.jsx";
import { IconLock, IconShield, IconCheck, IconWarn } from "./icons.jsx";

const FACTS = [
  { icon: IconLock, title: "What leaves this device", body: "Files are encrypted here before they're sent, with a key made fresh for each session and shared only by your linked devices. They travel device to device. If a direct path isn't possible, they go through an encrypted relay, still as ciphertext." },
  { icon: IconShield, title: "What the server sees", body: "The signalling server introduces your devices to each other. It also passes on \"file incoming\" alerts, which include the file's name and size, so a closed app can still notify you. It never receives file contents." },
  { icon: IconCheck, title: "Checking a connection", body: "The first time two devices link, both show the same six-digit code on the Devices screen. Check that it matches and tap They match; nothing transfers until you do. After that the device is remembered, and Streamlined warns you if it ever shows up with a different identity." }
];

export function Security() {
  return (
    <>
      <motion.div variants={rise} className="pane-title"><h1>Security &amp; privacy</h1></motion.div>
      <div className="grid">
        {FACTS.map((f) => (
          <Tile key={f.title} className="span-4 fact">
            <span className="fact-ic"><f.icon /></span>
            <h2>{f.title}</h2>
            <p>{f.body}</p>
          </Tile>
        ))}
        <Tile className="span-12">
          <div className="tile-head"><h2>Blocked files</h2><span className={"chip " + (state.incidents.length ? "danger" : "good")}>{state.incidents.length || "None"}</span></div>
          {state.incidents.length ? (
            <div className="rows">
              {state.incidents.map((inc) => (
                <div className="incident" key={inc.id}>
                  <div className="i-name"><IconWarn />{inc.name}</div>
                  <ul>{inc.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                  <div className="muted small">Device: {inc.peer} · quarantined · {fmtTime(inc.ts)}</div>
                </div>
              ))}
            </div>
          ) : <Empty icon={IconShield} title="No blocked files">Files stopped by content safety scanning are listed here.</Empty>}
          <p className="notice">Content safety scanning runs on this device, before encryption. When it blocks a file, the file never leaves, and this device is blocked from sending until the app restarts.</p>
        </Tile>
      </div>
    </>
  );
}

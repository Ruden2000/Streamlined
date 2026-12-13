import { useEffect, useState } from "react";
import { motion, MotionConfig, AnimatePresence } from "motion/react";
import { useApp, ui } from "./store.js";
import { state, isLive, setActiveTab, toggleTheme, setHistQuery, openLinkModal, closeTabNotice, dismissDownloadBox } from "../app.js";
import { Crypto } from "../crypto.js";
import { rise, stagger } from "./parts.jsx";
import { IconOverview, IconDevices, IconTransfers, IconClipboard, IconSettings, IconShield, IconSearch, IconSun, IconMoon, IconPlus, IconX, IconCheck, IconWarn, IconInfo, DeviceIcon } from "./icons.jsx";
import { Overview } from "./Overview.jsx";
import { Devices } from "./Devices.jsx";
import { Transfers } from "./Transfers.jsx";
import { Clipboard } from "./Clipboard.jsx";
import { Settings } from "./Settings.jsx";
import { Security } from "./Security.jsx";
import { Modals } from "./Modals.jsx";

const TABS = [
  { id: "overview", label: "Overview", icon: IconOverview, pane: Overview },
  { id: "devices", label: "Devices", icon: IconDevices, pane: Devices },
  { id: "history", label: "Transfers", icon: IconTransfers, pane: Transfers },
  { id: "clipboard", label: "Clipboard", icon: IconClipboard, pane: Clipboard },
  { id: "settings", label: "Settings", icon: IconSettings, pane: Settings },
  { id: "incidents", label: "Security", icon: IconShield, pane: Security }
];

function badgeFor(id) {
  if (id === "devices") return [...state.devices.values()].filter((d) => !d.me && d.online && !d.verified && d.digits).length;
  if (id === "history") return [...state.transfers.values()].filter((t) => t.status === "sending" || t.status === "receiving").length;
  if (id === "incidents") return state.incidents.length;
  return 0;
}

function onTabKey(e, prefix) {
  const i = TABS.findIndex((t) => t.id === ui.tab);
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  let j = step ? (i + step + TABS.length) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
  if (j < 0) return;
  e.preventDefault();
  setActiveTab(TABS[j].id);
  requestAnimationFrame(() => document.getElementById(prefix + TABS[j].id)?.focus());
}

function TabButtons({ className, prefix }) {
  return (
    <div className={className} role="tablist" aria-label="Sections" onKeyDown={(e) => onTabKey(e, prefix)}>
      {TABS.map((t) => {
        const on = ui.tab === t.id, n = badgeFor(t.id);
        return (
          <button key={t.id} id={prefix + t.id} role="tab" aria-selected={on} aria-controls="pane" tabIndex={on ? 0 : -1}
            className={"tab" + (on ? " active" : "")} onClick={() => setActiveTab(t.id)} title={t.label}>
            <t.icon />
            <span className="tab-label">{t.label}</span>
            {n > 0 && <span className={"badge" + (t.id === "incidents" ? " danger" : "")}>{n}</span>}
          </button>
        );
      })}
    </div>
  );
}

function Logo() {
  const [img, setImg] = useState(true);
  return (
    <span className="logo">
      {img
        ? <img src="logo.png" alt="" onError={() => setImg(false)} />
        : <svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#d42a20" /><path d="M8 16h16" stroke="#fff" strokeWidth="3" /><circle cx="8" cy="16" r="4.5" fill="#fff" /><circle cx="24" cy="16" r="3.5" fill="#d42a20" stroke="#fff" strokeWidth="2.5" /></svg>}
    </span>
  );
}

function TopBar() {
  const net = state.network, live = net && isLive();
  const others = [...state.devices.values()].filter((d) => !d.me);
  const online = others.filter((d) => d.online).length;
  return (
    <motion.header variants={rise} className="topbar">
      <div className="who">
        <span className="avatar"><DeviceIcon type={state.device.type} /></span>
        <div className="who-text">
          <strong>{state.device.name}</strong>
          <span>{net ? "Network " + net.code + " · " + online + " of " + others.length + " online" : "Not linked yet"}</span>
        </div>
      </div>
      <label className="search">
        <IconSearch />
        <input type="search" placeholder="Search transfers" aria-label="Search transfers" value={ui.histQuery}
          onChange={(e) => { setHistQuery(e.target.value); if (e.target.value && ui.tab !== "history") setActiveTab("history"); }} />
      </label>
      <div className="top-actions">
        <span className={"net" + (net ? (live ? " live" : " retry") : "")}>
          <i />{net ? (live ? "Linked" : "Reconnecting") : "Not linked"}
        </span>
        <button className="icon-btn" onClick={toggleTheme} aria-label="Switch light or dark" title="Switch light or dark">
          {state.settings.theme === "dark" ? <IconMoon /> : <IconSun />}
        </button>
        <button className="btn primary" onClick={openLinkModal}><IconPlus /><span className="lbl">Link a device</span></button>
      </div>
    </motion.header>
  );
}

const TOAST_ICON = { good: IconCheck, danger: IconWarn, warn: IconWarn, info: IconInfo };

function Toasts() {
  return (
    <div className="toasts" role="status" aria-live="polite">
      <AnimatePresence initial={false}>
        {ui.toasts.map((t) => {
          const I = TOAST_ICON[t.kind] || IconInfo;
          return (
            <motion.div key={t.id} layout className={"toast " + (t.kind || "")}
              initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
              <I /><div><div className="t-title">{t.title}</div><div className="t-msg">{t.msg}</div></div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

function DownloadBoxes() {
  return (
    <div className="dlboxes">
      {ui.dlboxes.map((b) => {
        const t = state.transfers.get(b.tid);
        const pct = b.status === "receiving" ? (t ? t.progress : 0) : 100;
        const sub = b.status === "done" ? "Complete" : b.status === "blocked" ? "Blocked by content safety" : b.status === "failed" ? "Failed" : "Receiving · " + pct + "%";
        return (
          <div key={b.tid} className={"dlbox " + b.status}>
            <div className="dl-head"><span className="dl-name">{b.name}</span>
              <button className="icon-btn sm" aria-label="Dismiss download notification" onClick={() => dismissDownloadBox(b.tid)}><IconX /></button>
            </div>
            <div className="bar"><i style={{ width: pct + "%" }} /></div>
            <div className="dl-sub">{sub}</div>
          </div>
        );
      })}
    </div>
  );
}

export function App() {
  useApp();
  const [booted, setBooted] = useState(false);
  useEffect(() => setBooted(true), []);
  const tab = TABS.find((t) => t.id === ui.tab) || TABS[0];
  const Pane = tab.pane;
  return (
    <MotionConfig reducedMotion="user">
      <div className="backdrop" aria-hidden="true"><i className="b1" /><i className="b2" /><i className="b3" /><i className="b4" /></div>
      <motion.div className="app" initial={booted ? false : "hidden"} animate="show" variants={stagger}>
        <motion.nav variants={rise} className="rail" aria-label="Sections">
          <Logo />
          <TabButtons className="rail-tabs" prefix="tab-" />
          <button className="fab" onClick={() => { setActiveTab("overview"); requestAnimationFrame(() => document.getElementById("fileInput")?.click()); }} aria-label="Send files" title="Send files"><IconPlus /></button>
        </motion.nav>
        <main className="main">
          <TopBar />
          {!Crypto.ok && <motion.div variants={rise} className="banner danger">Encryption isn't available on this page (it was probably opened from a file). Linking devices needs a secure origin, so run the local server (see the README) and open <code>http://localhost:8080</code>.</motion.div>}
          {ui.tabNotice && (
            <div className="banner" role="status">
              <span><strong>Linked in this browser tab.</strong> If Streamlined is also installed on this device, the installed app keeps its own separate data and is <em>not</em> linked yet. Open the app, tap <strong>Link a device</strong>, then <strong>Scan QR code</strong>, or enter <strong>{ui.tabNotice}</strong>.</span>
              <button className="icon-btn sm" aria-label="Dismiss this notice" onClick={closeTabNotice}><IconX /></button>
            </div>
          )}
          <motion.div variants={stagger} id="pane" role="tabpanel" aria-labelledby={"tab-" + tab.id} className={"pane pane-" + tab.id} key={tab.id}>
            <Pane />
          </motion.div>
        </main>
        <nav className="dock" aria-label="Sections">
          <TabButtons className="dock-tabs" prefix="dock-" />
        </nav>
      </motion.div>
      <Modals />
      <DownloadBoxes />
      <Toasts />
    </MotionConfig>
  );
}

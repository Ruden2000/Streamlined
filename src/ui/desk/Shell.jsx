import { motion } from "motion/react";
import { state, ui, isLive, setActiveTab, toggleTheme } from "../../app.js";
import { rise, stagger, badgeFor, Logo, Banners, EASE } from "../parts.jsx";
import { IconOverview, IconDevices, IconTransfers, IconClipboard, IconSettings, IconShield, IconSun, IconMoon, DeviceIcon } from "../icons.jsx";
import { Security } from "../Security.jsx";
import { DeskOverview } from "./Overview.jsx";
import { DeskDevices } from "./Devices.jsx";
import { DeskTransfers } from "./Transfers.jsx";
import { DeskClipboard } from "./Clipboard.jsx";
import { DeskSettings } from "./Settings.jsx";

const NAV = [
  { id: "overview", label: "Overview", icon: IconOverview, pane: DeskOverview },
  { id: "devices", label: "Devices", icon: IconDevices, pane: DeskDevices },
  { id: "history", label: "Transfers", icon: IconTransfers, pane: DeskTransfers },
  { id: "clipboard", label: "Clipboard", icon: IconClipboard, pane: DeskClipboard },
  { id: "settings", label: "Settings", icon: IconSettings, pane: DeskSettings, gap: true },
  { id: "incidents", label: "Security & privacy", icon: IconShield, pane: Security }
];

function onNavKey(e) {
  const i = NAV.findIndex((t) => t.id === ui.tab);
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  const j = step ? (i + step + NAV.length) % NAV.length : e.key === "Home" ? 0 : e.key === "End" ? NAV.length - 1 : -1;
  if (j < 0) return;
  e.preventDefault();
  setActiveTab(NAV[j].id);
  requestAnimationFrame(() => document.getElementById("nav-" + NAV[j].id)?.focus());
}

function connection() {
  if (!state.network) return { cls: "", text: "Not linked" };
  return isLive() ? { cls: "live", text: "Network connected" } : { cls: "retry", text: "Reconnecting…" };
}

export function DeskShell({ booted }) {
  const tab = NAV.find((t) => t.id === ui.tab) || NAV[0];
  const Pane = tab.pane;
  const conn = connection();
  return (
    <motion.div className="dk" initial={booted ? false : "hidden"} animate="show" variants={stagger}>
      <motion.header variants={rise} className="dk-header">
        <div className="dk-brand"><Logo /><span>Streamlined</span></div>
        <div className="dk-header-acts">
          <span className={"dk-status " + conn.cls} role="status"><i />{conn.text}</span>
          <button className="dk-icon-btn" onClick={toggleTheme} aria-label="Switch light or dark" title="Switch light or dark">
            {state.settings.theme === "dark" ? <IconMoon /> : <IconSun />}
          </button>
        </div>
      </motion.header>
      <motion.nav variants={rise} className="dk-side" aria-label="Sections">
        <div className="dk-side-label">Workspace</div>
        <div className="dk-nav" role="tablist" aria-orientation="vertical" aria-label="Sections" onKeyDown={onNavKey}>
          {NAV.map((t) => {
            const on = ui.tab === t.id, n = badgeFor(t.id);
            return (
              <button key={t.id} id={"nav-" + t.id} role="tab" aria-selected={on} aria-controls="pane" tabIndex={on ? 0 : -1}
                className={"dk-nav-item" + (t.gap ? " gap" : "")} onClick={() => setActiveTab(t.id)} title={t.label}>
                {on && <motion.span layoutId="dk-nav-ind" className="dk-nav-ind" transition={{ duration: 0.18, ease: EASE }} />}
                <t.icon />
                <span className="dk-nav-label">{t.label}</span>
                {n > 0 && <span className={"badge" + (t.id === "incidents" ? " danger" : "")}>{n}</span>}
              </button>
            );
          })}
        </div>
        <div className="dk-me">
          <span className="dk-me-ic"><DeviceIcon type={state.device.type} /></span>
          <div className="dk-me-text">
            <small>This device</small>
            <strong title={state.device.name}>{state.device.name}</strong>
            <span className={"dk-dot " + (conn.cls === "live" ? "good" : conn.cls === "retry" ? "warn" : "idle")}>{conn.cls === "live" ? "Online" : conn.cls === "retry" ? "Reconnecting" : "Not linked"}</span>
          </div>
        </div>
      </motion.nav>
      <main className="dk-main">
        <Banners />
        <motion.div variants={stagger} id="pane" role="tabpanel" aria-labelledby={"nav-" + tab.id} className={"dk-pane pane-" + tab.id} key={tab.id}>
          <Pane />
        </motion.div>
      </main>
    </motion.div>
  );
}

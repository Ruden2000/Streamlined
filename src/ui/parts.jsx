import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { state, ui, dismissModal, closeTabNotice } from "../app.js";
import { Crypto } from "../crypto.js";
import { IconX } from "./icons.jsx";

export const EASE = [0.22, 1, 0.36, 1];

export const rise = {
  hidden: { opacity: 0, y: 14, filter: "blur(6px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.6, ease: EASE } }
};

export const stagger = { show: { transition: { staggerChildren: 0.055, delayChildren: 0.04 } } };

export function Tile({ className = "", children, ...rest }) {
  return <motion.section variants={rise} className={"tile " + className} {...rest}>{children}</motion.section>;
}

export function Toggle({ on, onChange, label, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      className={"toggle" + (on ? " on" : "")} onClick={() => onChange(!on)}>
      <span className="toggle-text">{on ? "On" : "Off"}</span>
      <span className="knob" />
    </button>
  );
}

export function Empty({ icon: I, title, children }) {
  return (
    <div className="empty">
      {I && <I />}
      <div className="empty-title">{title}</div>
      <div>{children}</div>
    </div>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({ title, sub, wide, closable, backdropClose, children, labelId }) {
  const box = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    const f = [...box.current.querySelectorAll(FOCUSABLE)].filter((n) => !n.classList.contains("modal-x"));
    (box.current.querySelector("[data-autofocus]") || f[0] || box.current).focus();
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); dismissModal(); return; }
      if (e.key !== "Tab") return;
      const all = [...box.current.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!all.length) return;
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (prev && typeof prev.focus === "function") prev.focus();
    };
  }, []);
  return (
    <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
      onMouseDown={(e) => { if (backdropClose && e.target === e.currentTarget) dismissModal(); }}>
      <motion.div ref={box} tabIndex={-1} className={"modal" + (wide ? " wide" : "")} role="dialog" aria-modal="true" aria-labelledby={labelId}
        initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.22, ease: EASE }}>
        {closable && <button className="icon-btn modal-x" aria-label="Close" onClick={dismissModal}><IconX /></button>}
        <h3 id={labelId}>{title}</h3>
        {sub && <p className="sub">{sub}</p>}
        {children}
      </motion.div>
    </motion.div>
  );
}

export const clock = (ts) => {
  if (!ts) return "";
  const d = new Date(ts);
  return new Date().toDateString() === d.toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
};

export const ROUTE_LABEL = { direct: "Direct", relay: "Relay", local: "This browser" };
export const ROUTE_TITLE = {
  direct: "Straight from device to device",
  relay: "Through the encrypted relay because a direct path wasn't possible. Still end-to-end encrypted.",
  local: "Between tabs of this browser"
};

export const fileExt = (n) => { const m = /\.([a-z0-9]+)$/i.exec(n || ""); return m ? m[1].slice(0, 4) : "?"; };

export function badgeFor(id) {
  if (id === "devices") return [...state.devices.values()].filter((d) => !d.me && d.online && !d.verified && d.digits).length;
  if (id === "history") return [...state.transfers.values()].filter((t) => t.status === "sending" || t.status === "receiving").length;
  if (id === "incidents") return state.incidents.length;
  return 0;
}

export function Logo() {
  const [img, setImg] = useState(true);
  return (
    <span className="logo">
      {img
        ? <img src="logo.png" alt="" onError={() => setImg(false)} />
        : <svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#d42a20" /><path d="M8 16h16" stroke="#fff" strokeWidth="3" /><circle cx="8" cy="16" r="4.5" fill="#fff" /><circle cx="24" cy="16" r="3.5" fill="#d42a20" stroke="#fff" strokeWidth="2.5" /></svg>}
    </span>
  );
}

export function Banners() {
  return (
    <>
      {!Crypto.ok && <motion.div variants={rise} className="banner danger">Encryption isn't available on this page (it was probably opened from a file). Linking devices needs a secure origin, so run the local server (see the README) and open <code>http://localhost:8080</code>.</motion.div>}
      {ui.tabNotice && (
        <div className="banner" role="status">
          <span><strong>Linked in this browser tab.</strong> If Streamlined is also installed on this device, the installed app keeps its own separate data and is <em>not</em> linked yet. Open the app, tap <strong>Link a device</strong>, then <strong>Scan QR code</strong>, or enter <strong>{ui.tabNotice}</strong>.</span>
          <button className="icon-btn sm" aria-label="Dismiss this notice" onClick={closeTabNotice}><IconX /></button>
        </div>
      )}
    </>
  );
}

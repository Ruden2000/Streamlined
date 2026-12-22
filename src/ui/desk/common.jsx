import { motion } from "motion/react";
import { peerRoute } from "../../app.js";
import { PROTO } from "../../handshake.js";
import { rise, ROUTE_LABEL } from "../parts.jsx";

export const TYPE_LABEL = { desktop: "Desktop", laptop: "Laptop", mobile: "Phone", tablet: "Tablet" };

export function PaneHead({ title, sub, children }) {
  return (
    <motion.div variants={rise} className="dk-head">
      <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {children && <div className="head-acts">{children}</div>}
    </motion.div>
  );
}

export function CardHead({ id, title, sub, children }) {
  return (
    <div className="dk-card-head">
      <div><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div>
      {children}
    </div>
  );
}

export function devStatus(d) {
  const type = TYPE_LABEL[d.type] || "Device";
  const route = !d.me && d.online ? peerRoute.get(d.id) : null;
  const confirming = !d.me && d.online && !d.verified && !!d.digits;
  if (d.me) return { text: "This device · " + type, tone: "good", confirming, route };
  if (d.banned) return { text: "Quarantined", tone: "danger", confirming, route };
  if (d.online && d.insecure) return { text: "Not secure", tone: "danger", confirming, route };
  if (d.online && d.rejected) return { text: "Codes didn't match", tone: "danger", confirming, route };
  if (d.online && d.identityChanged) return { text: "Identity changed", tone: "danger", confirming, route };
  if (confirming) return { text: "Compare code", tone: "warn", confirming, route };
  if (d.online && !d.verified) return { text: d.proto < PROTO ? "Needs update" : "Connecting…", tone: d.proto < PROTO ? "warn" : "idle", confirming, route };
  if (d.online) return { text: "Online · " + type + (route && ROUTE_LABEL[route] ? " · " + ROUTE_LABEL[route] : ""), tone: "good", confirming, route };
  return { text: "Offline · " + type, tone: "idle", confirming, route };
}

export function dayLabel(ts) {
  const d = new Date(ts), today = new Date();
  const y = new Date(today); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
}

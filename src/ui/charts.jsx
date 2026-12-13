import { useState } from "react";
import { fmtBytes } from "../util.js";

const HOUR = 3600 * 1000;

export function hourlyBytes(history, now = Date.now()) {
  const bins = Array(24).fill(0);
  for (const h of history) {
    const age = Math.floor((now - h.ts) / HOUR);
    if (age >= 0 && age < 24) bins[23 - age] += h.size || 0;
  }
  return bins;
}

export function Sparkline({ values, label }) {
  const [hover, setHover] = useState(-1);
  const W = 240, H = 56, max = Math.max(1, ...values);
  const x = (i) => (i / (values.length - 1)) * W;
  const y = (v) => H - 4 - (v / max) * (H - 10);
  const line = values.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join(" ");
  const hoursAgo = hover >= 0 ? values.length - 1 - hover : 0;
  return (
    <div className="spark" onMouseLeave={() => setHover(-1)}>
      <svg viewBox={"0 0 " + W + " " + H} preserveAspectRatio="none" role="img" aria-label={label}>
        <path d={line + " L" + W + " " + H + " L0 " + H + " Z"} className="spark-fill" />
        <path d={line} className="spark-line" vectorEffect="non-scaling-stroke" />
        {hover >= 0 && <line x1={x(hover)} x2={x(hover)} y1="0" y2={H} className="spark-cross" vectorEffect="non-scaling-stroke" />}
        {values.map((_, i) => (
          <rect key={i} x={x(i) - W / values.length / 2} y="0" width={W / values.length} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      {hover >= 0 && (
        <span className="tip" style={{ left: (hover / (values.length - 1)) * 100 + "%" }}>
          {fmtBytes(values[hover])} · {hoursAgo ? hoursAgo + "h ago" : "this hour"}
        </span>
      )}
    </div>
  );
}

export function dailyCounts(history, days = 7, now = new Date()) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    out.push({ key: d.toDateString(), label: d.toLocaleDateString([], { weekday: "short" }), sent: 0, received: 0 });
  }
  const byKey = new Map(out.map((o) => [o.key, o]));
  for (const h of history) {
    const o = byKey.get(new Date(h.ts).toDateString());
    if (o) o[h.dir === "sent" ? "sent" : "received"]++;
  }
  return out;
}

export function WeekBars({ days }) {
  const [hover, setHover] = useState(-1);
  const W = 600, H = 170, base = H - 22, max = Math.max(1, ...days.flatMap((d) => [d.sent, d.received]));
  const slot = W / days.length, bw = Math.min(14, slot / 3.2);
  const bar = (v, x, cls) => {
    if (!v) return null;
    const h = Math.max(4, (v / max) * (base - 12));
    const r = Math.min(4, h / 2);
    return <path className={cls} d={"M" + x + " " + base + "V" + (base - h + r) + "Q" + x + " " + (base - h) + " " + (x + r) + " " + (base - h) + "H" + (x + bw - r) + "Q" + (x + bw) + " " + (base - h) + " " + (x + bw) + " " + (base - h + r) + "V" + base + "Z"} />;
  };
  return (
    <div className="bars" onMouseLeave={() => setHover(-1)}>
      <div className="legend"><span><i className="sw sent" />Sent</span><span><i className="sw recv" />Received</span></div>
      <svg viewBox={"0 0 " + W + " " + H} role="img" aria-label="Files sent and received on each of the last seven days">
        <line x1="0" x2={W} y1={base} y2={base} className="axis" />
        {days.map((d, i) => {
          const cx = i * slot + slot / 2;
          return (
            <g key={d.key} onMouseEnter={() => setHover(i)}>
              <rect x={i * slot} y="0" width={slot} height={H} fill="transparent" />
              {hover === i && <rect x={i * slot + 4} y="4" width={slot - 8} height={base - 4} rx="10" className="hover-band" />}
              {bar(d.sent, cx - bw - 1, "b-sent")}
              {bar(d.received, cx + 1, "b-recv")}
              <text x={cx} y={H - 6} textAnchor="middle" className="tick">{d.label}</text>
            </g>
          );
        })}
      </svg>
      {hover >= 0 && (
        <span className="tip" style={{ left: ((hover + 0.5) / days.length) * 100 + "%" }}>
          {days[hover].label}: {days[hover].sent} sent · {days[hover].received} received
        </span>
      )}
    </div>
  );
}

export function SplitBar({ sent, received }) {
  const total = sent + received;
  const ps = total ? Math.round((sent / total) * 100) : 0;
  return (
    <div className="split">
      <div className="split-track" role="img" aria-label={sent + " sent and " + received + " received"}>
        {total > 0 && sent > 0 && <i className="b-sent" style={{ flexGrow: sent }} title={sent + " sent"} />}
        {total > 0 && received > 0 && <i className="b-recv" style={{ flexGrow: received }} title={received + " received"} />}
      </div>
      <div className="split-labels">
        <span><i className="sw sent" />Sent <strong>{sent}</strong>{total ? " · " + ps + "%" : ""}</span>
        <span><i className="sw recv" />Received <strong>{received}</strong>{total ? " · " + (100 - ps) + "%" : ""}</span>
      </div>
    </div>
  );
}

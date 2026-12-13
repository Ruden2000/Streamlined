import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { fmtTime, linkify } from "../util.js";
import { state, ui, setClipLocal, openLink } from "../app.js";
import { Tile, rise } from "./parts.jsx";
import { IconLock } from "./icons.jsx";

export function Clipboard() {
  const [text, setText] = useState(state.clip.text);
  const box = useRef(null);
  useEffect(() => {
    if (document.activeElement !== box.current) setText(state.clip.text);
  }, [state.clip.ts, state.clip.text]);
  const edit = (v) => { setText(v); setClipLocal(v); };
  return (
    <>
      <motion.div variants={rise} className="pane-title">
        <h1>Synced clipboard</h1>
        <div className="head-acts"><button className="btn ghost sm" onClick={() => edit("")}>Clear</button></div>
      </motion.div>
      <div className="grid">
        <Tile className="span-7">
          <div className="tile-head"><h2>Write</h2><span className="lock"><IconLock />End-to-end encrypted</span></div>
          <textarea ref={box} className="clip-input" rows={9} aria-label="Synced clipboard text" value={text}
            placeholder="Paste or type here. It appears on every linked device." onChange={(e) => edit(e.target.value)} />
          <p className="notice">Text goes to your confirmed devices over the direct connection, encrypted for each one. Links you paste become clickable everywhere.</p>
        </Tile>
        <Tile className="span-5 clip-tile">
          <div className="tile-head"><h2>On every device</h2></div>
          {state.clip.text ? (
            <>
              {ui.clipFrom && state.clip.fromName && <p className="clip-meta">from {state.clip.fromName} · {fmtTime(state.clip.ts)}</p>}
              <div className="clip-view" aria-live="polite"
                onClick={(e) => { const a = e.target.closest("a"); if (!a) return; e.preventDefault(); openLink(a.href); }}
                dangerouslySetInnerHTML={{ __html: linkify(state.clip.text) }} />
            </>
          ) : <p className="clip-snip">Nothing synced yet.</p>}
        </Tile>
      </div>
    </>
  );
}

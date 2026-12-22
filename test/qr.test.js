import { describe, it, expect } from "vitest";
import jsQR from "jsqr";
import { QR } from "../src/qr.js";
import { SITE_URL } from "../src/config.js";

/* The pairing QR is produced by our own from-scratch encoder. It had only ever
   been compared against another render from the SAME encoder, which says
   nothing about whether a phone can read it. These decode it with an
   independent library, exactly as a camera would. */

// Just enough of a canvas for QR.render: records fillRect into an RGBA buffer.
function fakeCanvas() {
  const c = { width: 0, height: 0, _px: null };
  c.getContext = () => {
    const ctx = { fillStyle: "#000000" };
    ctx.fillRect = (x, y, w, h) => {
      if (!c._px || c._px.length !== c.width * c.height * 4) {
        c._px = new Uint8ClampedArray(c.width * c.height * 4).fill(255);
      }
      const hex = ctx.fillStyle.replace("#", "");
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
        const o = (yy * c.width + xx) * 4;
        c._px[o] = r; c._px[o + 1] = g; c._px[o + 2] = b; c._px[o + 3] = 255;
      }
    };
    return ctx;
  };
  return c;
}

function decode(text, scale = 5) {
  const canvas = fakeCanvas();
  QR.render(canvas, text, { scale, dark: "#0f1729", light: "#ffffff" });
  const res = jsQR(canvas._px, canvas.width, canvas.height);
  return res ? res.data : null;
}

describe("pairing QR is readable by an independent decoder", () => {
  it("decodes the real pairing link (version 3)", () => {
    const link = SITE_URL + "/#?join=Z6UXYR";
    expect(decode(link)).toBe(link);
  });

  it("decodes across every code shape the app can generate", () => {
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    for (let n = 0; n < 40; n++) {
      let code = "";
      for (let i = 0; i < 6; i++) code += A[(n * 7 + i * 13 + n * i) % A.length];
      const link = SITE_URL + "/#?join=" + code;
      expect(decode(link), "code " + code).toBe(link);
    }
  });

  it("decodes each supported version (1-4)", () => {
    for (const len of [10, 17, 25, 32, 40, 53, 60, 78]) {
      const text = "x".repeat(len - 1) + "!";
      expect(decode(text), "length " + len).toBe(text);
    }
  });

  it("still decodes at the small scale used on narrow screens", () => {
    const link = SITE_URL + "/#?join=AB2CD3";
    expect(decode(link, 3)).toBe(link);
  });
});

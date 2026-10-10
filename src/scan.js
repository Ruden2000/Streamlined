/* ====================================================================
   scan.js — reading a pairing QR with the device camera.
   --------------------------------------------------------------------
   Why this exists: a pairing QR scanned with the phone's stock camera opens
   the link in the phone's BROWSER. An installed copy of the app (Home Screen
   web app, or the Android build) keeps storage that is completely separate
   from the browser's, so a link made in that tab is invisible to the
   installed app — it looked as though scanned devices "weren't saved".
   Scanning from inside the app puts the link where the app can keep it.

   The platform BarcodeDetector is used where it exists. iOS has none, so a
   bundled decoder is the fallback there; it is imported only when the
   scanner is actually opened, keeping it out of the main bundle.
   ==================================================================== */

/* Accepts either the pairing link (…?join=ABC123) or a bare 6-character code. */
export function codeFromScan(raw) {
  if (!raw) return null;
  const text = String(raw);
  const m = /[?&]join=([A-Z0-9]{6})(?![A-Z0-9])/i.exec(text) || /^\s*([A-Z0-9]{6})\s*$/i.exec(text);
  return m ? m[1].toUpperCase() : null;
}

export function cameraAvailable() {
  return typeof navigator !== "undefined" &&
    !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");
}

/* Returns an async function that yields the text of every QR code currently
   visible in `source` (a playing <video>, or a canvas). */
export async function makeQrReader(source) {
  if (typeof window !== "undefined" && typeof window.BarcodeDetector === "function") {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes("qr_code")) {
        const det = new window.BarcodeDetector({ formats: ["qr_code"] });
        return async () => (await det.detect(source)).map((h) => h.rawValue);
      }
    } catch { /* fall through to the bundled decoder */ }
  }

  const mod = await import("jsqr");
  const jsQR = mod.default || mod;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return async () => {
    const w = source.videoWidth || source.width, h = source.videoHeight || source.height;
    if (!w || !h) return [];                       // camera not delivering frames yet
    const k = Math.min(1, 720 / Math.max(w, h));   // ample for a QR, and far quicker to scan
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
    return hit && hit.data ? [hit.data] : [];
  };
}

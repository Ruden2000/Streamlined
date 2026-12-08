// Generates every Streamlined icon from one vector mark: two stations on one line,
// white on signal red. The geometry matches the inline SVG in index.html (#brandLogo).
// Outputs: public/logo.png, assets/icon.png (input to `npx tauri icon`), the PWA icons,
// and the Android launcher mipmaps. Each PNG carries its provenance as XMP.
import sharp from "sharp";

const RED = "#d42a20";
const glyph = (s) =>
  `<g transform="translate(16 16) scale(${s}) translate(-16 -16)">` +
  `<path d="M8 16h16" stroke="#fff" stroke-width="3"/>` +
  `<circle cx="8" cy="16" r="4.5" fill="#fff"/>` +
  `<circle cx="24" cy="16" r="3.5" fill="${RED}" stroke="#fff" stroke-width="2.5"/></g>`;
// tile: "round" = rounded square, "bleed" = full square (platform masks it), "circle", "none" = transparent
const svg = ({ tile = "round", scale = 1 } = {}) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
  (tile === "round" ? `<rect width="32" height="32" rx="4" fill="${RED}"/>` : "") +
  (tile === "bleed" ? `<rect width="32" height="32" fill="${RED}"/>` : "") +
  (tile === "circle" ? `<circle cx="16" cy="16" r="16" fill="${RED}"/>` : "") +
  (scale ? glyph(scale) : "") + `</svg>`;

const XMP =
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
  `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">` +
  `<xmp:CreatorTool>scripts/gen-pwa-icons.mjs (sharp)</xmp:CreatorTool>` +
  `<dc:source>Vector mark drawn in code; no image generation, no third-party artwork</dc:source>` +
  `<dc:rights>Streamlined</dc:rights></rdf:Description></rdf:RDF></x:xmpmeta>`;

const render = (size, out, opts) =>
  sharp(Buffer.from(svg(opts)), { density: (72 * size) / 32 })
    .resize(size, size).png().withXmp(XMP).toFile(out);

await render(512, "public/logo.png");
await render(1024, "assets/icon.png");
await render(192, "public/pwa-192.png");
await render(512, "public/pwa-512.png");
// maskable: launchers crop to a circle of 80% diameter, so bleed the red and shrink the mark
await render(512, "public/pwa-maskable-512.png", { tile: "bleed", scale: 0.8 });

// Android: legacy square + round icons, and adaptive layers (background is plain red)
const RES = "android/app/src/main/res/mipmap-";
const DENS = { ldpi: 0.75, mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(DENS)) {
  await render(48 * k, `${RES}${d}/ic_launcher.png`);
  await render(48 * k, `${RES}${d}/ic_launcher_round.png`, { tile: "circle", scale: 0.9 });
  await render(108 * k, `${RES}${d}/ic_launcher_foreground.png`, { tile: "none" });
  await render(108 * k, `${RES}${d}/ic_launcher_background.png`, { tile: "bleed", scale: 0 });
}

console.log("Icons generated. Next: npx tauri icon assets/icon.png");

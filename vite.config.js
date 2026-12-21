import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base: "./" emits relative asset paths — required so the built app loads
// correctly from a file:// origin inside the Capacitor (iOS/Android) and
// Tauri (Windows/Mac) native shells.
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: { port: 8080, watch: { ignored: ["**/src-tauri/target/**", "**/android/**/build/**"] } },
  build: { outDir: "dist", target: "es2020" }
});

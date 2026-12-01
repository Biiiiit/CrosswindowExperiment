import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The base path only applies to production builds (GitHub Pages serves the site
// from /<repository-name>/). Dev server and Playwright tests keep using "/".
export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === "build" ? (process.env.BASE_PATH ?? "/") : "/",
  server: { port: 5173 },
}));

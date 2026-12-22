import { readFileSync } from "node:fs";
import { defineConfig, transformWithEsbuild, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const SW_SOURCE = "public/workers/sw.ts";

/**
 * Serves the service worker as /sw.js, in dev and in the build.
 * A service worker only controls pages below its own URL, so the file has to
 * sit at the root of the site, not in /assets/ with the hashed files. That is
 * why it is compiled here instead of imported like the shared worker.
 */
function serviceWorker(): Plugin {
  let base = "/";
  const compile = async () =>
    (
      await transformWithEsbuild(readFileSync(SW_SOURCE, "utf8"), SW_SOURCE, {
        loader: "ts",
        format: "iife",
        target: "es2020",
      })
    ).code;

  return {
    name: "service-worker",
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? "").split("?")[0];
        if (path !== "/sw.ts" && path !== `${base}sw.js`) return next();
        try {
          res.setHeader("Content-Type", "text/javascript");
          res.setHeader("Cache-Control", "no-cache");
          res.end(await compile());
        } catch (error) {
          next(error);
        }
      });
    },
    async generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "sw.ts",
        source: await compile(),
      });
    },
  };
}

// The base path only applies to production builds (GitHub Pages serves the site
// from /<repository-name>/). Dev server and Playwright tests keep using "/".
export default defineConfig(({ command }) => ({
  plugins: [react(), serviceWorker()],
  base: command === "build" ? (process.env.BASE_PATH ?? "/") : "/",
  server: { port: 5173 },
}));

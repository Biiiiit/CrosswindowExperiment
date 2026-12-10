# Cross-window communication test bench

React + TypeScript + Vite. One page per mechanism from the research document.

    npm install
    npm run dev          # http://localhost:5173
    npm run dev:cross    # same, but also reachable as http://127.0.0.1:5173 (a second origin)
    npm run build
    npx playwright install --with-deps
    npm run test

## A second origin

postMessage is only interesting when the two windows really are different origins. The
test bench finds a second origin in one of two ways:

1. **Locally:** run `npm run dev:cross`. The same server is then also reachable as
   `127.0.0.1`, which the browser treats as another origin than `localhost`.
2. **Deployed:** deploy the same repository to a second host (Cloudflare Pages, Netlify or
   Vercel, free tiers work). Then give the GitHub Pages build its address:
   Settings > Secrets and variables > Actions > Variables > `PARTNER_URL`, for example
   `https://crosswindow.pages.dev/`. On the second host, set the build variable
   `VITE_PARTNER_URL` to the GitHub Pages address, so the link works in both directions.

Without a second origin the pages fall back to a sandboxed iframe, whose origin is "null".

Netlify uses `public/_redirects` for client-side routes. Cloudflare Pages needs nothing.
Vercel needs a `vercel.json` with a rewrite of `/(.*)` to `/index.html`.

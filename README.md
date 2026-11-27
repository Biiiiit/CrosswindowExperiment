# Cross-window communication test bench

React + TypeScript + Vite. One placeholder page per mechanism from the research document.

    npm install
    npm run dev      # http://localhost:5173
    npm run build

Add a mechanism by adding an entry to `src/pocs.ts`. Replace the placeholder for a
route by adding a page component and pointing its route in `src/App.tsx` at it.

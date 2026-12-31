# The site

Vite, React, TypeScript and three.js. It builds to static files in `web/dist` and deploys to Vercel with `web/` as the project root.

```bash
cd web
npm install
npm run dev      # local site
npm test         # simulator engine tests
npm run build    # type check and production build
```

- `src/field/scene.ts` draws the 3D field. Lighting is painted into textures, drawing stops when no field section is on screen, and resolution drops if frames run long.
- `src/lib/engine.ts` re-scores the race when someone changes the season, and finds each player's path to first.
- `src/sections/` holds one file per part of the page.

`python scripts/update.py` writes the data straight to `public/data/dashboard_data.json`. The format is in [`docs/SCHEMA.md`](../docs/SCHEMA.md).

The site follows the device's reduced-motion setting and has its own switch in the menu.

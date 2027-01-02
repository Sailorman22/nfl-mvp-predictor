# The site

Vite, React and TypeScript. It builds to static files in `web/dist` and deploys to Vercel with `web/` as the project root.

```bash
cd web
npm install
npm run dev      # local site
npm test         # simulator engine tests
npm run build    # type check and production build
```

- `src/board/formation.ts` lines the players up and gives each one route for the whole page.
- `src/board/board.ts` draws a play: routes, magnets, yard lines and the defender. It only redraws while something moves.
- `src/lib/engine.ts` re-scores the race when someone changes the season, and finds each player's path to first.
- `src/sections/` holds one file per part of the page.

`python scripts/update.py` writes the data straight to `public/data/dashboard_data.json`. The format is in [`docs/SCHEMA.md`](../docs/SCHEMA.md).

The site follows the device's reduced-motion setting and has its own switch in the menu.

Visits are counted with Vercel Web Analytics. When testing the live site, open it with `?nocount` so the visit stays out of the numbers. That browser is then skipped until it opens `?count`. A fresh browser profile needs `?nocount` again.

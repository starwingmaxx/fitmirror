# FitMirror

FitMirror is an AI virtual fitting room for the **Try-On Commerce** track at HackTheFashion Global ’26. Choose a studio model and a piece from the garment rack, or upload your own images with adult consent. Reveal the before and after with a slider, compare two looks, and download your favorites.

The built-in portraits are each labeled **AI-generated model**. Results are labeled **AI-generated try-on**. An uploaded model photo requires confirmation that the subject is an adult and has consented. Lookbook metadata is stored in localStorage. Downloadable result images are cached in IndexedDB when available, and the original service links expire after 24 hours.

## Run locally

Use Node.js 22 or later. The build expects the sibling `assets/` directory with the demo JPEGs and `design-system/fitmirror/tokens.css`. There are no npm dependencies.

```sh
npm run build
npm test
node scripts/smoke-local.mjs --serve
```

Open http://127.0.0.1:8788 to preview the interface. Preview mode serves `dist/` and runs the Worker routes with no service credential.

`npm run smoke` tests the local root, health endpoint, and the real credits endpoint. The credits check costs zero credits. `node scripts/real-tryon-test.mjs` runs the budgeted live test and saves the result to `../verification/tryon-01-result.jpg`. Both test commands read the service credential from `~/.clothsy/credentials`. If the live test already printed a try-on ID, pass that ID as an argument to resume polling or downloading the same job.

Add future presets to `src/garments.json`, put their JPEGs in the sibling `assets/` folder, and rebuild.

## Deploy to Cloudflare Pages

Run `npm run build`, configure `CLOTHSY_API_KEY` as a Pages runtime secret, and upload `dist/` to the target Pages project. Pages uses `dist/_worker.js` in advanced mode and provides the `ASSETS` binding for static files. Check `/health` and `/api/credits` on the deployed URL.

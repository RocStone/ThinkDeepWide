# ThinkDeepWide Website

Pure-static bilingual marketing and documentation site for the open-source ThinkDeepWide desktop app.

- **Default English**: `/` (`dist/index.html`)
- **Chinese**: `/zh/` (`dist/zh/index.html`)
- **Privacy Policy**: `/privacy/` and `/zh/privacy/`
- **Downloads**: direct links to [GitHub Releases](https://github.com/RocStone/ThinkDeepWide/releases/latest)
- **Zero backend required**: deploy `dist/` directly to GitHub Pages, Cloudflare Pages/Assets, Vercel, or Netlify.

## Build and Verify

```bash
npm run build   # Generates dist/ with EN/ZH pages, privacy pages, sitemap.xml, and _headers
npm run check   # Syntax checks, page/video validation, and all unit/cleanliness tests
npm run preview # Serves dist/ locally at http://127.0.0.1:4173
```

## Optional Release & Security Update Subscription

By default, `SUBSCRIPTION_API_ORIGIN` is unset:

- `dist/_headers` enforces a strict `connect-src 'self'` CSP.
- The optional email update form stays hidden and makes zero network requests.

To connect a self-hosted instance of `../cloud/`, pass its exact HTTPS origin at build time:

```bash
SUBSCRIPTION_API_ORIGIN="https://updates.example.com" npm run build
```

When set, the build validates the origin, injects it into `<meta name="tdw-subscription-api-origin">` and adds only that origin to `connect-src` in `dist/_headers`. For runtime injection without rebuilding (for example in local tests), an external script can set `window.TDW_SUBSCRIPTION_API_ORIGIN` before `app.js` executes.

## Static Cloudflare Hosting Example

Copy `wrangler.example.jsonc` to `wrangler.jsonc`, add your own custom domain routes if desired, and deploy `./dist` as pure static assets (no Worker script required).

# Vendored: Sveltia CMS 0.227.2

`sveltia-cms-0.227.2.js` is `dist/sveltia-cms.js` from the npm package `@sveltia/cms@0.227.2`, unmodified
(MIT, see `sveltia-cms.LICENSE.txt`), with `chunks/react-dom.js`, the file it loads beside itself. It is served with the museum, so the curator's page, which holds a
GitHub token, runs no script from a third-party host.

To upgrade: `npm pack @sveltia/cms@<version>`, copy `dist/sveltia-cms.js` here under the new version name,
point `public/admin/index.html` at it, check `/admin` loads and an entry saves, then delete the old file.
Put both scripts' SHA-256 in `scripts/lib/shipped.ts`: the check of `public/` passes over them only while they match.

Sveltia fetches a few optional pieces from unpkg only when a feature is used (the map widget, image format encoders). The editor, sign-in and saving need none of them.

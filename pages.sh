#!/bin/sh
# Cloudflare Pages: sh pages.sh, output directory dist. Start in a clean checkout.
set -eu
mkdir dist
cp -R _headers index.html offline.html manifest.webmanifest asset-manifest.json assets engine icons models ort pieces vision dist/
printf '%s\n' 'Not found' > dist/404.html
# Pages redirects HTML paths. Fetch their canonical URLs while retaining hash checks.
grep -q 'await fetch(url, {' sw.js
sed "s@await fetch(url, {@await fetch(asset.path === 'index.html' ? scope.href : asset.path === 'offline.html' ? new URL('offline', scope).href : url, {@" sw.js > dist/sw.js
node --check dist/sw.js

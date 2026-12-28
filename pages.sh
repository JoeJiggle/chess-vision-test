#!/bin/sh
# Cloudflare Pages: sh pages.sh, output directory dist. Start in a clean checkout.
set -eu
mkdir dist
cp -R _headers index.html offline.html manifest.webmanifest asset-manifest.json assets engine icons models ort pieces vision dist/
printf '%s\n' 'Not found' > dist/404.html
# Pages redirects HTML paths. Fetch their canonical URLs while retaining hash checks.
grep -q 'await fetch(url, {' sw.js
sed "s@await fetch(url, {@await fetch(asset.path === 'index.html' ? scope.href : asset.path === 'offline.html' ? new URL('offline', scope).href : url, {@" sw.js > dist/sw.js
node prepare-opencv.cjs
node --check dist/vision/generated/opencv.mjs
# The Pages-specific worker body must also identify its own cache version.
node <<'JS'
const fs = require('node:fs')
const hash = data => require('node:crypto').createHash('sha256').update(data).digest('hex')
const { schemaVersion, assets, totalBytes } = require('./dist/asset-manifest.json')
const worker = fs.readFileSync('dist/sw.js', 'utf8')
const body = worker.slice(worker.indexOf('\n') + 1)
const descriptor = { schemaVersion, workerSha256: hash(body), assets }
const build = { ...descriptor, version: hash(JSON.stringify(descriptor)), totalBytes }
fs.writeFileSync('dist/sw.js', 'const BUILD = ' + JSON.stringify(build) + ';\n' + body)
fs.writeFileSync('dist/asset-manifest.json', JSON.stringify(build, null, 2) + '\n')
JS
node --check dist/sw.js

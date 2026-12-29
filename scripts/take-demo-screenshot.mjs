#!/usr/bin/env node
// Screenshot the repository-local gallery demos into the repo.
//
// Reads scripts/demo-gallery.json, and for every demo pinned to the local
// channel (an entry with `projectPath`/`imagePath`) boots the built web app,
// opens the in-repo .geolibre project through the ?url= deep link, and writes
// a PNG to the entry's imagePath. No share.geolibre.app upload involved.
//
// Usage: node scripts/take-demo-screenshot.mjs        # needs apps/geolibre-desktop/dist
//        (build first: npm run build; chromium once: npx playwright install chromium)
//
// The preview server is a ~30-line static server over dist/ with one mapping:
// /demos/... -> <repo>/demos/..., so the project file resolves same-origin the
// way the mkdocs site will once pages.yml copies demos/ into site/.

import { createServer } from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "apps/geolibre-desktop/dist");
if (!existsSync(join(dist, "index.html"))) {
  console.error(`${dist}/index.html missing — run: npm run build`);
  process.exit(1);
}

const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".geojson": "application/geo+json",
  ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".wasm": "application/wasm", ".woff2": "font/woff2", ".ico": "image/x-icon",
};

const server = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  // /demos/... is served from the repo root, everything else from dist/.
  const file = pathname.startsWith("/demos/")
    ? join(root, pathname)
    : join(dist, pathname === "/" ? "index.html" : pathname);
  if (!existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const gallery = JSON.parse(readFileSync(join(root, "scripts/demo-gallery.json"), "utf8"));
const local = gallery.demos.filter((d) => d.projectPath && d.imagePath);
if (!local.length) {
  console.log("No repository-local demos in scripts/demo-gallery.json — nothing to do.");
  server.close();
  process.exit(0);
}

const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader"], // software WebGL, like CI
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
try {
  for (const demo of local) {
    // The web deep link normalizes to absolute http(s) URLs only, so pass the
    // preview server's own absolute URL rather than a root-relative path.
    const projectUrl = `${base}/${demo.projectPath}`;
    const url = `${base}/?url=${projectUrl}`;
    console.log(`screenshot ${demo.slug}: ${url}`);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("canvas", { timeout: 30_000 });
    // Headless MapLibre renders on demand: nudge it with a pointer move, let
    // the basemap tiles and the project's own features draw, then flush a
    // couple of animation frames so the canvas holds the finished map.
    await page.mouse.move(640, 400);
    await page.waitForTimeout(8_000);
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    const out = join(root, demo.imagePath);
    await page.screenshot({ path: out });
    console.log(`wrote ${demo.imagePath}`);
  }
} finally {
  await browser.close();
  server.close();
}
#!/usr/bin/env node
// Screenshot the repository-local gallery demos into the repo.
//
// Two output families, both driven from the repo, no share.geolibre.app upload:
//
// 1. Gallery thumbnails — for every demo pinned to the local channel (a
//    scripts/demo-gallery.json entry with `projectPath`/`imagePath`), boot the
//    built web app, open the in-repo .geolibre project through the ?url= deep
//    link, and write the PNG to the entry's imagePath.
//
// 2. Layout-spec figures — if a demo directory carries a figures.json, each
//    figure is rendered to a 版式 preset instead of the bare viewport:
//      * preset fixes viewport CSS size + deviceScaleFactor (2x for hi-DPI):
//        report A4 portrait/landscape at fixed 1600/2000 px output width,
//        16:9 slide, square social;
//      * title / subtitle / 数据来源 footnotes and the layer legend compose
//        INTO the image (white figure bands around a uniform margin);
//      * app chrome (toolbar, panels, status bar, maplibre controls) is hidden;
//      * mode "map" may retarget the camera (focus) and open a feature popup;
//      * mode "chart" replaces the map surface with an inline SVG bar chart
//        built from a GeoJSON slice (the 金额带双峰 histogram data).
//
// Usage: node scripts/take-demo-screenshot.mjs               # gallery + figures
//        node scripts/take-demo-screenshot.mjs --only=figures
//        node scripts/take-demo-screenshot.mjs --only=gallery
//        node scripts/take-demo-screenshot.mjs --demo=gongwang-liability-discount
// Needs apps/geolibre-desktop/dist (run: npm run build) and chromium once
// (npx playwright install chromium).

import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "apps/geolibre-desktop/dist");
if (!existsSync(join(dist, "index.html"))) {
  console.error(`${dist}/index.html missing — run: npm run build`);
  process.exit(1);
}

// ---- 版式 presets -----------------------------------------------------------------
// Output device pixels = CSS size × deviceScaleFactor. A4 = 210:297.
const A4_RATIO = 297 / 210;
const PRESETS = {
  "report-a4-portrait-1600": { width: 800, height: Math.round(800 * A4_RATIO), scale: 2 }, // 1600×2263
  "report-a4-portrait-2000": { width: 1000, height: Math.round(1000 * A4_RATIO), scale: 2 }, // 2000×2828
  "report-a4-landscape-1600": { width: Math.round(800 * A4_RATIO), height: 800, scale: 2 }, // 2263×1600
  "report-a4-landscape-2000": { width: Math.round(1000 * A4_RATIO), height: 1000, scale: 2 }, // 2828×2000
  "slide-16x9": { width: 960, height: 540, scale: 2 }, // 1920×1080
  "social-square": { width: 540, height: 540, scale: 2 }, // 1080×1080
};

// ---- preview server (dist/ + /demos -> repo, with optional project override) ------
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".geojson": "application/geo+json",
  ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".wasm": "application/wasm", ".woff2": "font/woff2", ".ico": "image/x-icon",
};
// figures.json focus/popup needs may retarget a project's camera for one shot;
// the override is a plain object merged over the on-disk project JSON.
let projectOverride = null;

const server = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const isProject = pathname.endsWith(".geolibre.json") || pathname.endsWith(".geolibre");
  const file = pathname.startsWith("/demos/") ? join(root, pathname) : join(dist, pathname === "/" ? "index.html" : pathname);
  if (!existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end("not found");
    return;
  }
  if (isProject && projectOverride) {
    const project = JSON.parse(readFileSync(file, "utf8"));
    Object.assign(project, projectOverride);
    const body = Buffer.from(JSON.stringify(project));
    res.writeHead(200, { "content-type": "application/json", "content-length": body.length });
    res.end(body);
    return;
  }
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---- shared page helpers ----------------------------------------------------------
const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader"], // software WebGL, like CI
});

/**
 * Hide the app chrome so only the map remains: walk from the maplibre canvas up
 * to #root hiding every sibling off the ancestor chain (toolbar, side panels,
 * comments rail, status bar, floating buttons), then hide maplibre's own nav /
 * attribution controls. Popups live inside the map container, so they survive.
 */
async function hideAppChrome(page) {
  await page.evaluate(() => {
    const canvas = document.querySelector("canvas.maplibregl-canvas");
    if (!canvas) return;
    const mapEl = canvas.closest(".maplibregl-map");
    const chain = new Set();
    for (let el = mapEl; el && el.id !== "root"; el = el.parentElement) chain.add(el);
    for (const el of chain) {
      for (const sib of el.parentElement.children) {
        if (sib === el || chain.has(sib)) continue;
        if (["SCRIPT", "STYLE", "NOSCRIPT"].includes(sib.tagName)) continue;
        sib.style.display = "none";
      }
    }
    for (const c of mapEl.querySelectorAll('[class*="maplibregl-ctrl-"]')) {
      if (/maplibregl-ctrl-(top|bottom|left|right)/.test(String(c.className))) c.style.display = "none";
    }
    document.documentElement.style.background = "#ffffff";
    document.body.style.background = "#ffffff";
  });
}

/** Locate a point feature's on-screen position by scanning the map canvas for
 *  its fill color. Returns CSS px relative to the viewport, or null. */
async function findPinCssPoint(page, hex) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return page.evaluate(({ rgb }) => {
    const canvas = document.querySelector("canvas.maplibregl-canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) return null;
    const dpr = canvas.width / canvas.getBoundingClientRect().width;
    const px = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < canvas.height; y += 2) {
      for (let x = 0; x < canvas.width; x += 2) {
        const i = (y * canvas.width + x) * 4;
        if (Math.abs(px[i] - rgb[0]) <= 12 && Math.abs(px[i + 1] - rgb[1]) <= 12 && Math.abs(px[i + 2] - rgb[2]) <= 12) {
          sx += x; sy += y; n++;
        }
      }
    }
    if (!n) return null;
    const rect = canvas.getBoundingClientRect();
    return { x: rect.x + (sx / n) / dpr, y: rect.y + rect.height - (sy / n) / dpr };
  }, { rgb });
}

/** Headless MapLibre renders on demand: nudge it and flush a couple of frames. */
async function settleMap(page, waitMs = 8_000) {
  await page.mouse.move(640, 400);
  await page.waitForTimeout(waitMs);
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Compose the figure into the loaded page: white bands leave a uniform margin
 * around the map; the top band carries title+subtitle, the bottom band the
 * legend and the 数据来源 footnote. Returns the map window rect so callers can
 * click inside it (popups).
 */
async function composeFigure(page, { preset, figure, legendHtml }) {
  const margin = Math.max(32, Math.round(Math.min(preset.width, preset.height) * 0.05));
  const titleH = 92; // title + subtitle band head-room
  const footerH = 76; // legend + source band
  // Un-isolate <main> so an Identify popup (z-index 1000 inside the map) can
  // paint OVER the figure bands (z-index 900), and drop the popup's edit
  // buttons — the figure shows data, not editing affordances.
  await page.addStyleTag({
    content: "main { isolation: auto; } .geolibre-identify-edit-actions { display: none; }",
  });
  const html = `
<div id="gw-figure" style="position:fixed;inset:0;z-index:900;pointer-events:none;font-family:-apple-system,'PingFang SC','Noto Sans CJK SC','Helvetica Neue',Arial,sans-serif;">
  <div style="position:absolute;left:0;right:0;top:0;height:${margin + titleH}px;background:#ffffff;border-bottom:1px solid #e5e7eb;"></div>
  <div style="position:absolute;left:0;right:0;bottom:0;height:${margin + footerH}px;background:#ffffff;border-top:1px solid #e5e7eb;"></div>
  <div style="position:absolute;left:0;width:${margin}px;top:${margin + titleH}px;bottom:${margin + footerH}px;background:#ffffff;"></div>
  <div style="position:absolute;right:0;width:${margin}px;top:${margin + titleH}px;bottom:${margin + footerH}px;background:#ffffff;"></div>
  <div style="position:absolute;left:${margin}px;right:${margin}px;top:${margin}px;">
    <div style="font-size:${Math.round(margin * 0.44)}px;font-weight:700;color:#111827;line-height:1.25;">${esc(figure.title)}</div>
    ${figure.subtitle ? `<div style="font-size:${Math.round(margin * 0.26)}px;color:#4b5563;margin-top:4px;line-height:1.35;">${esc(figure.subtitle)}</div>` : ""}
  </div>
  <div style="position:absolute;left:${margin}px;right:${margin}px;bottom:${margin}px;display:flex;justify-content:space-between;align-items:flex-end;gap:24px;">
    <div style="flex:0 1 auto;">${legendHtml ?? ""}</div>
    <div style="flex:1 1 auto;text-align:right;font-size:${Math.round(margin * 0.22)}px;color:#6b7280;line-height:1.4;">${esc(figure.source)}</div>
  </div>
</div>`;
  await page.evaluate((h) => {
    document.getElementById("gw-figure")?.remove();
    const div = document.createElement("div");
    div.innerHTML = h;
    document.body.appendChild(div.firstElementChild);
  }, html);
  return { margin, windowTop: margin + titleH, windowBottom: preset.height - (margin + footerH) };
}

/** Graduated legend from a layer's `vectorStyleExpression` (step stops), or a
 *  single-symbol legend from its fillColor. */
function legendFromProject(project, legendSpec) {
  if (!legendSpec) return "";
  // A proportional-symbol legend is not a step expression: figures.json states
  // the size steps and the script draws them to scale (circle r ∝ √value).
  if (Array.isArray(legendSpec.sizeSteps)) {
    const color = legendSpec.color || "#111827";
    const circles = legendSpec.sizeSteps
      .map((s) => {
        const r = Math.max(4, 2.6 * Math.sqrt(s.value));
        return `<div style="text-align:center;font-size:12px;color:#111827;">
          <svg width="${2 * r + 4}" height="${2 * r + 4}"><circle cx="${r + 2}" cy="${r + 2}" r="${r}" fill="${color}" fill-opacity="0.55" stroke="${color}" stroke-width="1.5"/></svg>
          <div style="margin-top:6px;">${esc(s.label)}</div>
        </div>`;
      })
      .join("");
    return `<div style="background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:10px 14px;display:inline-block;"><div style="font-size:12px;font-weight:600;color:#111827;margin-bottom:8px;">${esc(legendSpec.title ?? "符号尺寸")}</div>
      <div style="display:flex;gap:16px;align-items:flex-end;justify-content:center;">${circles}</div></div>`;
  }
  const layer = project.layers.find((l) => l.id === legendSpec.fromLayer);
  const swatch = (color, label) =>
    `<span style="display:inline-block;width:14px;height:14px;background:${color};border:1px solid #9ca3af;vertical-align:-2px;margin-right:5px;"></span>` +
    `<span style="font-size:12px;color:#374151;margin-right:12px;white-space:nowrap;">${esc(label)}</span>`;
  const heading = `<div style="font-size:12px;font-weight:600;color:#111827;margin-bottom:6px;">${esc(legendSpec.title)}</div>`;
  if (!layer) return heading;
  const expr = layer.style?.vectorStyleExpression;
  if (expr) {
    try {
      const parsed = JSON.parse(expr);
      if (Array.isArray(parsed) && parsed[0] === "step") {
        const noData = parsed[2];
        const stops = [];
        for (let i = 3; i + 1 < parsed.length; i += 2) stops.push([parsed[i], parsed[i + 1]]);
        const fmt = (v) => (Number.isInteger(v) ? String(v) : String(Number(v.toFixed(3))));
        const items = stops.map(([v, c], i) =>
          i === 0
            ? swatch(c, `< ${fmt(v)}`)
            : i === stops.length - 1
              ? swatch(c, `≥ ${fmt(v)}`)
              : swatch(c, `${fmt(stops[i - 1][0])}–${fmt(v)}`),
        );
        if (noData) items.push(swatch(noData, "无数据"));
        return heading + `<div style="display:flex;flex-wrap:wrap;max-width:640px;">${items.join("")}</div>`;
      }
    } catch { /* fall through to single-symbol legend */ }
  }
  // Single-symbol legend (point layers): swatch + title, no duplicate heading.
  return swatch(layer.style?.fillColor ?? "#dc2626", legendSpec.title);
}

/** Inline HTML/CSS two-panel bar chart for mode "chart" (the 金额带双峰 data). */
function chartHtml(geojsonPath) {
  const slice = JSON.parse(readFileSync(join(root, geojsonPath), "utf8"));
  const rows = slice.features.map((f) => f.properties);
  const bins = rows.filter((r) => String(r["分组"]).startsWith("折价率区间"));
  const bands = rows.filter((r) => String(r["分组"]).startsWith("金额带"));
  const maxCount = Math.max(...rows.map((r) => r["件数"]));
  const maxRate = Math.max(...rows.map((r) => r["折价率中位"] ?? 0));
  const BAR_AREA = 300; // px, identical across columns so baselines align
  const col = (r, color, valueKey, max, fmtV) => {
    const shown = fmtV(r[valueKey]);
    const h = Math.max(1.5, (Number(shown) / max) * 100);
    const label = String(r["标签"]).replace(/^(折价率|金额带)/, "");
    return `
    <div style="flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;">
      <div style="height:${BAR_AREA}px;width:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;border-bottom:2px solid #d1d5db;">
        <div style="font-size:14px;color:#374151;margin-bottom:6px;">${esc(String(shown))}</div>
        <div style="width:62%;height:${h}%;background:${color};border-radius:3px 3px 0 0;"></div>
      </div>
      <div style="font-size:12px;color:#6b7280;margin-top:8px;text-align:center;line-height:1.25;white-space:nowrap;">${esc(label)}</div>
    </div>`;
  };
  const panel = (title, note, data, color, valueKey, max, fmtV) => `
    <div style="flex:1 1 0;min-width:0;">
      <div style="font-size:15px;font-weight:600;color:#111827;">${esc(title)}</div>
      <div style="font-size:12px;color:#6b7280;margin:3px 0 10px;">${esc(note)}</div>
      <div style="display:flex;gap:6px;align-items:flex-start;background:#fafafa;border:1px solid #e5e7eb;border-radius:6px;padding:16px 12px 8px;">
        ${data.map((r) => col(r, color, valueKey, max, fmtV)).join("")}
      </div>
    </div>`;
  return `
<div style="display:flex;flex-direction:column;gap:30px;align-items:stretch;width:100%;">
  ${panel("折价率 7 档区间 · 件数（双峰）", "经公臂 998 件；<0.3 与 ≥1.2 两峰", bins, "#f59e0b", "件数", maxCount, (v) => String(v))}
  ${panel("各区间 / 金额带 · 折价率中位数", "金额带越低协议折价越狠；实赔与基线单位：元", bands, "#2563eb", "折价率中位", maxRate, (v) => Number(v).toFixed(3))}
</div>`;
}

/** Full-page white figure for mode "chart": no map surface at all. */
async function composeChartFigure(page, { figure, legendHtml }) {
  const html = `
<div id="gw-figure" style="position:fixed;inset:0;z-index:900;background:#ffffff;font-family:-apple-system,'PingFang SC','Noto Sans CJK SC','Helvetica Neue',Arial,sans-serif;display:flex;flex-direction:column;box-sizing:border-box;padding:48px;">
  <div>
    <div style="font-size:24px;font-weight:700;color:#111827;line-height:1.3;">${esc(figure.title)}</div>
    ${figure.subtitle ? `<div style="font-size:13px;color:#4b5563;margin-top:6px;line-height:1.4;">${esc(figure.subtitle)}</div>` : ""}
  </div>
  <div style="flex:1 1 auto;display:flex;align-items:center;margin:16px 0;">${figure.chartHtml}</div>
  <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:24px;border-top:1px solid #e5e7eb;padding-top:10px;">
    <div>${legendHtml ?? ""}</div>
    <div style="font-size:11px;color:#6b7280;line-height:1.4;text-align:right;flex:1 1 auto;">${esc(figure.source)}</div>
  </div>
</div>`;
  await page.evaluate((h) => {
    document.getElementById("gw-figure")?.remove();
    const div = document.createElement("div");
    div.innerHTML = h;
    document.body.appendChild(div.firstElementChild);
  }, html);
}

// ---- one figure ---------------------------------------------------------------------
async function takeFigure(browser, base, projectPath, figure) {
  const preset = PRESETS[figure.preset];
  if (!preset) throw new Error(`figure ${figure.id}: unknown preset ${figure.preset}`);
  const pg = await browser.newPage({
    viewport: { width: preset.width, height: preset.height },
    deviceScaleFactor: preset.scale,
  });
  try {
    if (figure.mode === "chart") {
      await pg.goto(base + "/", { waitUntil: "domcontentloaded" });
      await pg.waitForTimeout(1_500); // let the app boot so nothing paints over the figure
      const chartContent = chartHtml(figure.chart.geojson);
      await composeChartFigure(pg, { figure: { ...figure, chartHtml: chartContent }, legendHtml: "" });
    } else {
      const project = JSON.parse(readFileSync(join(root, projectPath), "utf8"));
      // Per-figure camera retarget and Identify wiring ride the same on-the-fly
      // project override: map clicks only pop up for the layer(s) named in
      // interaction.identify (or "all"), applied when the project opens.
      const override = {};
      if (figure.focus) {
        Object.assign(override, {
          mapView: { ...project.mapView, center: figure.focus.center, zoom: figure.focus.zoom },
        });
      }
      if (figure.openPopup && figure.legend?.fromLayer) {
        override.interaction = { identify: [figure.legend.fromLayer] };
      }
      // Per-figure layer visibility: the 件数 symbol layer must stay out of the
      // 折价率 figure and vice versa — each figure composes the page it asks
      // for while the saved project keeps every layer on.
      const toggles = [
        ...(Array.isArray(figure.hideLayerIds) ? figure.hideLayerIds.map((id) => [id, false]) : []),
        ...(Array.isArray(figure.showLayerIds) ? figure.showLayerIds.map((id) => [id, true]) : []),
      ];
      if (toggles.length) {
        for (const [id, visible] of toggles) {
          const layer = project.layers.find((l) => l.id === id);
          if (layer) layer.visible = visible;
        }
        override.layers = project.layers;
      }
      projectOverride = Object.keys(override).length ? override : null;
      const url = `${base}/?url=${base}/${projectPath}`;
      await pg.goto(url, { waitUntil: "domcontentloaded" });
      await pg.waitForSelector("canvas.maplibregl-canvas", { timeout: 30_000 });
      projectOverride = null;
      await hideAppChrome(pg);
      await pg.waitForTimeout(1_000); // let the resize settle
      await settleMap(pg);
      const rect = await composeFigure(pg, {
        preset,
        figure,
        legendHtml: legendFromProject(project, figure.legend),
      });
      if (figure.openPopup) {
        // Find the pin by its fill color on the canvas and click exactly there
        // (the circle is only a few CSS px; blind center clicks miss when the
        // map sits offset). Retry a few times while tiles settle.
        const layer = project.layers.find((l) => l.id === figure.legend?.fromLayer);
        const pinColor = layer?.style?.fillColor ?? "#dc2626";
        let target = null;
        for (let attempt = 0; attempt < 5 && !target; attempt++) {
          target = await findPinCssPoint(pg, pinColor);
          if (!target) await pg.waitForTimeout(700);
        }
        if (!target) {
          // Pixel scan came up empty (drawing buffer cleared?): fall back to
          // the map window's center — after hideAppChrome the focus camera's
          // feature sits at the viewport center.
          target = { x: preset.width / 2, y: (rect.windowTop + rect.windowBottom) / 2 };
          console.warn(`figure ${figure.id}: pin scan empty, clicking window center`);
        }
        await pg.mouse.click(target.x, target.y);
        const opened = (await pg.locator(".maplibregl-popup").count()) > 0;
        if (!opened) console.warn(`figure ${figure.id}: popup did not open`);
        if (opened) {
          // The annotation popup is tall; drag the map down so it clears the
          // title band (the popup is lnglat-anchored, so it follows the pin).
          await pg.waitForTimeout(400);
          await pg.mouse.move(target.x, target.y);
          await pg.mouse.down();
          await pg.mouse.move(target.x, target.y + 140, { steps: 10 });
          await pg.mouse.up();
        }
        await pg.waitForTimeout(2_500);
        await pg.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
      }
    }
    const dir = join(root, dirname(projectPath), "figures");
    mkdirSync(dir, { recursive: true });
    const out = join(dir, `${figure.id}.png`);
    await pg.screenshot({ path: out });
    console.log(`figure ${figure.id} (${figure.preset}, ${figure.mode}) -> ${out.slice(root.length + 1)}`);
  } finally {
    await pg.close();
    projectOverride = null;
  }
}

// ---- run ------------------------------------------------------------------------------
const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const only = arg("only"); // gallery | figures (default: both)
const demoFilter = arg("demo");

const gallery = JSON.parse(readFileSync(join(root, "scripts/demo-gallery.json"), "utf8"));
const local = gallery.demos.filter((d) => d.projectPath && d.imagePath);
const targets = demoFilter ? local.filter((d) => d.slug === demoFilter) : local;
if (!targets.length) {
  console.log(demoFilter ? `No local-channel demo matches "${demoFilter}".` : "No repository-local demos — nothing to do.");
  await browser.close();
  server.close();
  process.exit(0);
}

try {
  if (only !== "figures") {
    for (const demo of targets) {
      const pg = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        const projectUrl = `${base}/${demo.projectPath}`;
        console.log(`screenshot ${demo.slug}: ${projectUrl}`);
        await pg.goto(`${base}/?url=${projectUrl}`, { waitUntil: "domcontentloaded" });
        await pg.waitForSelector("canvas.maplibregl-canvas", { timeout: 30_000 });
        await pg.mouse.move(640, 400);
        await pg.waitForTimeout(8_000);
        await pg.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        await pg.screenshot({ path: join(root, demo.imagePath) });
        console.log(`wrote ${demo.imagePath}`);
      } finally {
        await pg.close();
      }
    }
  }
  if (only !== "gallery") {
    for (const demo of targets) {
      const figuresFile = join(root, dirname(demo.projectPath), "figures.json");
      if (!existsSync(figuresFile)) continue;
      const { figures } = JSON.parse(readFileSync(figuresFile, "utf8"));
      for (const figure of figures) await takeFigure(browser, base, demo.projectPath, figure);
    }
  }
} finally {
  await browser.close();
  server.close();
}
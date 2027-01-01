#!/usr/bin/env node
/**
 * Renders every screen in a codebase's .handoff/screens.json and writes the ZIP Handoff imports.
 *
 *   node capture.mjs --check                                     which routes the list leaves out (no rendering)
 *   node capture.mjs --out /tmp/screens.zip --preview /tmp/look  render everything and write the package
 *   node capture.mjs --only id,id --preview /tmp/look            render a few screens while fixing them
 *
 * Also: --config FILE (default .handoff/screens.json), --base-url URL, --force (package even if nothing changed).
 *
 * Prints a JSON summary. If a screen fails or a route isn't covered it exits 1 and writes no package: a
 * screen left out of a version is reported to reviewers as removed.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { readConfig } from "./config.mjs";
import { readLayers } from "./layers.mjs";
import { buildPackage, canonicalJson, layoutScreens, sha256 } from "./package.mjs";
import { discoverRoutes, findGone, findMissing, findUnseenOverlays, findUnseenStates } from "./routes.mjs";

const maxLayers = 2500;
/** Each screen has its own browser context, so they don't affect each other. */
const parallelScreens = 3;

async function loadChromium() {
  try {
    return (await import("playwright")).chromium;
  } catch {
    throw new Error(`Playwright isn't installed. Run: npm install --prefix "${path.resolve(import.meta.dirname, "..")}"`);
  }
}

function pngSize(png) {
  return { pixelWidth: png.readUInt32BE(16), pixelHeight: png.readUInt32BE(20) };
}

async function runAction(page, action, configDirectory) {
  const [[kind, value]] = Object.entries(action);
  try {
    await performAction(page, kind, value, configDirectory);
  } catch (error) {
    throw new Error(`The action ${JSON.stringify(action)} didn't work: ${error.message.split("\n")[0]}`);
  }
}

// A small grey picture, for forms that need a file before they go on.
const samplePicture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGM4AQAAygDJ3nEQ4wAAAABJRU5ErkJggg==", "base64");

async function performAction(page, kind, value, configDirectory) {
  if (kind === "click") await page.locator(value).first().click();
  else if (kind === "hover") await page.locator(value).first().hover();
  else if (kind === "fill") await page.locator(value[0]).first().fill(String(value[1]));
  else if (kind === "select") await page.locator(value[0]).first().selectOption(String(value[1]));
  else if (kind === "upload") {
    const [selector, file] = [value].flat();
    await page.locator(selector).first().setInputFiles(file ? path.resolve(configDirectory, file) : { name: "sample.png", mimeType: "image/png", buffer: samplePicture });
  } else if (kind === "press") await page.keyboard.press(value);
  else if (kind === "wait") await page.waitForTimeout(Math.min(Number(value) || 0, 10_000));
  else if (kind === "waitFor") await page.locator(value).first().waitFor({ state: "visible" });
}

/** Apps may move to another page or reload by themselves while loading; start the step again on the page they end on. */
async function throughNavigation(page, step) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await step();
    } catch (error) {
      if (!/Execution context was destroyed|because of a navigation/.test(error.message)) throw error;
      if (attempt === 5) throw new Error("The page keeps reloading itself.");
      await page.waitForLoadState("load");
    }
  }
}

const settle = (page) => throughNavigation(page, async () => {
  // Pages that poll never go idle; a few seconds of waiting is enough for the rest.
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter((image) => !image.complete).map((image) => new Promise((resolve) => {
      image.addEventListener("load", resolve, { once: true });
      image.addEventListener("error", resolve, { once: true });
      setTimeout(resolve, 5000);
    })));
  });
});

/** Scrolls through the page once, so lazy images and reveal-on-scroll content are there. */
async function revealAll(page) {
  await page.evaluate(async () => {
    const step = Math.max(200, innerHeight * 0.8);
    for (let y = 0; y < document.documentElement.scrollHeight && y < 30_000; y += step) {
      scrollTo({ top: y, behavior: "instant" });
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    scrollTo({ top: 0, behavior: "instant" });
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
}

async function shootWhenStill(page, shoot) {
  let png = await shoot();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await page.waitForTimeout(250);
    const next = await shoot();
    if (next.equals(png)) return { png, steady: true };
    png = next;
  }
  return { png, steady: false };
}

/**
 * Gets a page ready for one tall picture, the way a designer would draw it: content that scrolls inside
 * the app's own layout is opened up, and bars fixed to the bottom of the window sit at the page's end
 * instead of floating over the middle. With a dialog open, the window is the picture.
 */
async function fitWholePage(page, screen, maxHeight) {
  const coveredByOverlay = () => page.evaluate(() => {
    for (let element = document.elementFromPoint(innerWidth / 2, innerHeight / 2); element; element = element.parentElement) {
      if (getComputedStyle(element).position !== "fixed" || element.offsetParent) continue;
      const box = element.getBoundingClientRect();
      const modal = element.matches('[role="dialog"],[role="alertdialog"],[aria-modal="true"]') || element.querySelector('[role="dialog"],[role="alertdialog"],[aria-modal="true"]');
      return Boolean(modal || (box.width >= innerWidth * 0.95 && box.height >= innerHeight * 0.95));
    }
    return false;
  });
  const pageHeight = () => page.evaluate(() => Math.max(document.documentElement.scrollHeight, innerHeight));
  if (await coveredByOverlay()) return { height: screen.viewport.height, fullPage: false };

  // Actions may have scrolled down to what they clicked.
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(100);

  // An app that fills the window and scrolls inside: make the window tall enough to show it all.
  let windowHeight = screen.viewport.height;
  for (let attempt = 0; attempt < 3 && windowHeight < maxHeight; attempt += 1) {
    const hidden = await page.evaluate(() => {
      if (document.documentElement.scrollHeight > innerHeight + 8) return 0;
      return Math.max(0, ...[...document.querySelectorAll("body *")].filter((element) => /auto|scroll/.test(getComputedStyle(element).overflowY) && element.clientWidth * element.clientHeight > innerWidth * innerHeight * 0.4).map((element) => element.scrollHeight - element.clientHeight));
    });
    if (hidden < 8) break;
    windowHeight = Math.min(maxHeight, windowHeight + hidden);
    await page.setViewportSize({ width: screen.viewport.width, height: windowHeight });
    await settle(page);
  }

  const full = await pageHeight();
  const height = Math.min(full, maxHeight);
  await page.evaluate((shift) => {
    if (shift <= 0) return;
    for (const element of document.querySelectorAll("body *")) {
      const style = getComputedStyle(element);
      if (style.position === "sticky" && style.bottom !== "auto" && style.top === "auto") {
        element.style.setProperty("position", "relative", "important");
        element.style.setProperty("bottom", "auto", "important");
      } else if (style.position === "fixed" && !element.offsetParent && element.getBoundingClientRect().top > innerHeight / 2) {
        const [x = "0px", y = "0px"] = style.translate === "none" ? [] : style.translate.split(" ");
        element.style.setProperty("transition", "none", "important");
        element.style.setProperty("translate", `${x} calc(${y} + ${shift}px)`, "important");
      }
    }
  }, height - windowHeight);
  return { height, fullPage: true, cut: full > height ? full : 0 };
}

async function captureScreen(browser, config, screen, configDirectory) {
  const warnings = [];
  const context = await browser.newContext({
    viewport: screen.viewport, deviceScaleFactor: config.scale, colorScheme: screen.colorScheme, reducedMotion: "reduce",
    locale: config.locale, timezoneId: config.timezone, serviceWorkers: "block", isMobile: Boolean(screen.mobile), hasTouch: Boolean(screen.mobile),
    ...(screen.storageState ? { storageState: path.resolve(configDirectory, screen.storageState) } : {}),
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(config.timeoutMs);
    page.on("pageerror", (error) => warnings.push(`Script error: ${String(error.message).split("\n")[0].slice(0, 200)}`));
    // The same clock and "random" numbers every time, so only real changes show up between versions.
    await page.clock.setFixedTime(new Date(config.time));
    await page.addInitScript(({ storage, session, origin }) => {
      let seed = 42;
      Math.random = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
      };
      // Codes and IDs made from the crypto API are random too.
      const draw = () => Math.floor(Math.random() * 256);
      crypto.getRandomValues = (array) => {
        const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
        for (let index = 0; index < bytes.length; index += 1) bytes[index] = draw();
        return array;
      };
      crypto.randomUUID = () => [..."xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"].map((character) => character === "x" ? (draw() >> 4).toString(16) : character).join("");
      if (location.origin !== origin) return;
      const text = (value) => typeof value === "string" ? value : JSON.stringify(value);
      for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, text(value));
      for (const [key, value] of Object.entries(session)) sessionStorage.setItem(key, text(value));
    }, { storage: screen.localStorage, session: screen.sessionStorage, origin: new URL(config.baseUrl).origin });
    // Playwright tries the last route first, so the screen's own mocks are added last.
    for (const mock of [...screen.mocks].reverse()) {
      await page.route(mock.url, async (route) => {
        if (mock.method && route.request().method() !== mock.method.toUpperCase()) return route.fallback();
        if (mock.hang) return; // Never answered: the screen stays in its loading state.
        await route.fulfill(mock.json !== undefined ? { status: mock.status ?? 200, json: mock.json } : { status: mock.status ?? 200, contentType: mock.contentType ?? "text/plain", body: mock.body ?? "" });
      });
    }

    const response = await page.goto(screen.url, { waitUntil: "load" });
    const status = response?.status() ?? 0;
    if (status >= 400 && status !== screen.expectStatus) throw new Error(`The page answered HTTP ${status}.`);
    await settle(page);
    if (screen.waitFor) await page.locator(screen.waitFor).first().waitFor({ state: "visible" });
    const landed = new URL(page.url());
    if (landed.pathname.replace(/\/$/, "") !== new URL(screen.url).pathname.replace(/\/$/, "") && !screen.allowRedirect) {
      throw new Error(`It went to ${landed.pathname} instead of ${screen.path}. If it needs sign-in, set "storageState"; if the redirect is right, use that path or set "allowRedirect": true.`);
    }
    if (screen.fullPage) await throughNavigation(page, () => revealAll(page));
    for (const action of screen.actions) await runAction(page, action, configDirectory);
    // A button that was just clicked shouldn't look hovered, but a hover the list asks for stays.
    if (screen.actions.some((action) => "click" in action) && !("hover" in screen.actions.at(-1))) await page.mouse.move(0, 0);
    await settle(page);

    const errorOverlay = await page.evaluate(() => Boolean(document.querySelector("vite-error-overlay") || document.querySelector("nextjs-portal")?.shadowRoot?.querySelector('[data-nextjs-dialog], [role="dialog"]')));
    if (errorOverlay) throw new Error(`The dev server is showing an error page.${warnings.length ? ` ${warnings[0]}` : ""}`);
    await page.addStyleTag({ content: `nextjs-portal{display:none!important}*{caret-color:transparent!important}` });
    for (const selector of screen.hide) {
      const hidden = await page.locator(selector).evaluateAll((elements) => elements.map((element) => element.style.setProperty("visibility", "hidden", "important")).length);
      if (!hidden) warnings.push(`Nothing matches "${selector}" in "hide".`);
    }

    // One dialog may still be making way for another, which would be measured as neither.
    await shootWhenStill(page, () => page.screenshot({ animations: "disabled", caret: "hide", scale: "css" }));
    const width = screen.viewport.width;
    const { height, fullPage, cut } = screen.fullPage ? await fitWholePage(page, screen, config.maxHeight) : { height: screen.viewport.height, fullPage: false };
    if (cut) warnings.push(`The page is ${cut}px tall; only the first ${height}px are captured.`);

    const cutOff = fullPage ? 0 : await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('[role="dialog"], [role="dialog"] *, [aria-modal="true"] *')]
      .filter((element) => /auto|scroll/.test(getComputedStyle(element).overflowY) && element.clientHeight > 150).map((element) => element.scrollHeight - element.clientHeight)));
    if (cutOff > 24) warnings.push(`The dialog scrolls, and ${cutOff}px of it can't be seen. Give this screen a taller "viewport" if that part matters.`);

    const shoot = () => page.screenshot({ fullPage, animations: "disabled", caret: "hide", clip: { x: 0, y: 0, width, height } });
    const { png, steady } = await shootWhenStill(page, shoot);
    if (!steady) warnings.push("It keeps changing while it is captured, so it may show as changed in every version. Hide the moving part with \"hide\", or mock its data.");

    const { nodes, dropped, rendered, opened } = await page.evaluate(readLayers, { frameId: screen.id, width, height, maxLayers });
    if (nodes.length < 2) throw new Error("The page is blank.");
    const links = await page.evaluate(() => [...document.querySelectorAll("a[href]:not([download])")]
      .filter((link) => link.origin === location.origin && !/\.[a-z0-9]{2,5}$/i.test(link.pathname) && !link.pathname.startsWith("/api/"))
      .map((link) => link.pathname + (/^#!?\//.test(link.hash) ? link.hash : "")));
    if (dropped) warnings.push(`It has more than ${maxLayers} layers; ${dropped} branches can't be inspected.`);
    return { screen: { id: screen.id, name: screen.name, group: screen.group, path: screen.path, width, height, png, ...pngSize(png), nodes, links, rendered, opened }, warnings: [...new Set(warnings)] };
  } finally {
    await context.close();
  }
}

/** One picture of the whole canvas, which Handoff shows when zoomed out. */
async function renderOverview(browser, screens, layout) {
  const { canvas, positions } = layout;
  const scale = Math.min(1, 8192 / canvas.width, 8192 / canvas.height, Math.sqrt(16_000_000 / (canvas.width * canvas.height)));
  const width = Math.max(1, Math.ceil(canvas.width * scale));
  const height = Math.max(1, Math.ceil(canvas.height * scale));
  const page = await browser.newPage({ viewport: { width, height } });
  try {
    await page.route("http://overview.invalid/**", (route) => {
      const index = Number(new URL(route.request().url()).pathname.slice(1));
      return Number.isInteger(index) && screens[index] ? route.fulfill({ contentType: "image/png", body: screens[index].png }) : route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
    });
    await page.goto("http://overview.invalid/page");
    await page.setContent(`<style>body{margin:0;background:#f7f8fa;overflow:hidden}img{position:absolute}</style>${screens.map((screen, index) => {
      const { x, y } = positions.get(screen.id);
      return `<img src="/${index}" style="left:${(x - canvas.x) * scale}px;top:${(y - canvas.y) * scale}px;width:${screen.width * scale}px;height:${screen.height * scale}px">`;
    }).join("")}`, { waitUntil: "load" });
    await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
    return { png: await page.screenshot(), width, height };
  } finally {
    await page.close();
  }
}

const layersHash = (screen) => sha256(Buffer.from(canonicalJson(screen.nodes)));

/**
 * Runs in a page. Two pictures are the same if each pixel of one has its like in the other, at most one
 * pixel away: text may be drawn a fraction of a pixel to the side.
 */
export async function sameToTheEye(sources) {
  const [a, b] = await Promise.all(sources.map(async (source) => {
    const bitmap = await createImageBitmap(await (await fetch(source)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, bitmap.width, bitmap.height);
  }));
  if (a.width !== b.width || a.height !== b.height) return false;
  const near = (from, to, index) => {
    const pixel = index >> 2, x = pixel % a.width, y = (pixel - x) / a.width;
    let low = 255, high = 0;
    for (let row = Math.max(0, y - 1); row <= Math.min(a.height - 1, y + 1); row += 1) {
      for (let column = Math.max(0, x - 1); column <= Math.min(a.width - 1, x + 1); column += 1) {
        const value = to.data[(row * a.width + column) * 4 + (index & 3)];
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
    return from.data[index] >= low - 24 && from.data[index] <= high + 24;
  };
  return a.data.every((value, index) => Math.abs(value - b.data[index]) <= 24 || (near(a, b, index) && near(b, a, index)));
}

/**
 * The browser doesn't draw a page exactly the same every time: edges, shadows and text differ slightly. Where
 * the layers are the same as in the last push and no pixel differs visibly, that push's picture is used
 * again, so that Handoff doesn't report a change nobody made.
 */
async function reuseUnchangedImages(browser, screens, previous) {
  const page = await browser.newPage();
  try {
    for (const screen of screens) {
      const before = previous.screens[screen.id];
      if (!before || before.image === sha256(screen.png) || before.layers !== layersHash(screen)) continue;
      const old = await previous.readImage(before.image);
      if (!old) continue;
      const same = await page.evaluate(sameToTheEye, [old, screen.png].map((png) => `data:image/png;base64,${png.toString("base64")}`));
      if (same) Object.assign(screen, { png: old });
    }
  } finally {
    await page.close();
  }
}

/** Labelled sheets of screens, so a whole app can be looked over in a few pictures. Tall pages show their top. */
async function renderContactSheets(browser, screens) {
  const sheets = [];
  const phones = screens.filter((screen) => screen.width < 700).length > screens.length / 2;
  const [columns, perSheet, rowHeight] = phones ? [6, 12, 520] : [3, 9, 340];
  const page = await browser.newPage({ viewport: { width: 1560, height: 1000 } });
  try {
    for (let start = 0; start < screens.length; start += perSheet) {
      const shown = screens.slice(start, start + perSheet);
      await page.setContent(`<style>body{margin:0;padding:16px;background:#d5d7de;font:600 14px system-ui;display:grid;grid-template-columns:repeat(${columns},minmax(0,1fr));gap:16px}figure{margin:0}figcaption{padding:0 0 6px;overflow-wrap:anywhere;height:36px;overflow:hidden}div{height:${rowHeight}px;overflow:hidden}img{display:block;width:100%}</style>${shown.map(() => "<figure><figcaption></figcaption><div><img></div></figure>").join("")}`);
      for (const [index, screen] of shown.entries()) {
        await page.locator("figure").nth(index).evaluate(async (figure, { name, source }) => {
          figure.querySelector("figcaption").textContent = name;
          const image = figure.querySelector("img");
          image.src = source;
          await image.decode();
        }, { name: `${screen.name} (${screen.id})${screen.height * (1560 / columns) / screen.width > rowHeight * 1.1 ? ` — top of ${screen.height}px` : ""}`, source: `data:image/png;base64,${screen.png.toString("base64")}` });
      }
      sheets.push(await page.screenshot({ fullPage: true }));
    }
    return sheets;
  } finally {
    await page.close();
  }
}

/** What differs from the last pushed version, as recorded by record.mjs. Null when that can't be told. */
export function compareWithPushed(pushed, fingerprints) {
  if (!pushed?.screens || pushed.renderer !== fingerprints.renderer || pushed.scale !== fingerprints.scale) return null;
  const now = fingerprints.screens;
  const same = (id) => pushed.screens[id].image === now[id].image && pushed.screens[id].layers === now[id].layers && pushed.screens[id].name === now[id].name;
  const ids = Object.keys(now);
  return {
    since: pushed.label ?? null,
    changed: ids.filter((id) => pushed.screens[id] && !same(id)),
    added: ids.filter((id) => !pushed.screens[id]),
    removed: Object.keys(pushed.screens).filter((id) => !now[id]),
    unchanged: ids.filter((id) => pushed.screens[id] && same(id)).length,
  };
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`Couldn't read ${file}: ${error.message}`);
  }
}

/** The commit the screens were rendered from, marked when there are uncommitted changes. */
export function gitRevision(directory) {
  const git = (...args) => execFileSync("git", args, { cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    return `${git("rev-parse", "--short=12", "HEAD")}${git("status", "--porcelain") ? "-modified" : ""}`;
  } catch {
    return null;
  }
}

export async function capture({ config, configDirectory, routes = [], overlays = [], states = [], only = null, preview = false, previous = null, log = () => undefined }) {
  const chromium = await loadChromium();
  const wantedScreens = (list) => only ? list.filter((screen) => only.includes(screen.id)) : list;
  // Another port must not show in the pictures (QR codes, links), so the app keeps the address in the list.
  const listed = new URL(config.ownBaseUrl ?? config.baseUrl);
  const running = new URL(config.baseUrl);
  const moved = listed.host !== running.host && listed.protocol === "http:" && running.protocol === "http:";
  if (moved) config = { ...config, baseUrl: listed.origin, screens: config.screens.map((screen) => ({ ...screen, url: screen.url.replace(running.origin, listed.origin) })) };
  const wanted = wantedScreens(config.screens);
  const port = (url) => url.port || "80";
  const browser = await chromium.launch({ args: [
    "--disable-partial-raster", "--disable-lcd-text", "--force-color-profile=srgb",
    ...(moved ? [`--host-resolver-rules=MAP ${listed.hostname}:${port(listed)} ${running.hostname}:${port(running)}`] : []),
  ] });
  try {
    const attempt = (screen) => captureScreen(browser, config, screen, configDirectory)
      .catch((error) => ({ failure: { id: screen.id, name: screen.name, message: error.message.split("\n")[0] } }));
    const outcomes = new Array(wanted.length);
    let next = 0;
    const worker = async () => {
      while (next < wanted.length) {
        const index = next++;
        const screen = wanted[index];
        log(`${index + 1}/${wanted.length} ${screen.name}`);
        outcomes[index] = await attempt(screen);
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallelScreens, wanted.length) }, worker));
    // A dev server compiles each page on its first visit, which can take too long when several wait at once.
    for (const [index, outcome] of outcomes.entries()) {
      if (!outcome.failure) continue;
      log(`Trying ${wanted[index].name} again`);
      outcomes[index] = await attempt(wanted[index]);
    }
    const captured = outcomes.flatMap((outcome) => outcome.screen ? [outcome.screen] : []);
    const failed = outcomes.flatMap((outcome) => outcome.failure ? [outcome.failure] : []);
    const warnings = outcomes.flatMap((outcome, index) => (outcome.warnings ?? []).map((message) => ({ id: wanted[index].id, message })));
    if (previous) await reuseUnchangedImages(browser, captured, previous);
    const images = new Map();
    for (const screen of captured) {
      const twin = images.get(sha256(screen.png));
      if (twin) warnings.push({ id: screen.id, message: `It looks exactly like "${twin}". Check that it shows the state it is named after.` });
      else images.set(sha256(screen.png), screen.name);
    }
    const sheets = preview ? await renderContactSheets(browser, captured) : [];
    const links = captured.flatMap((screen) => screen.links.map((href) => ({ href, from: screen.id })));
    const rendered = captured.flatMap((screen) => screen.rendered);
    const missing = only ? [] : [
      ...findMissing({ screens: config.screens, routes, skip: config.skip, links, basePath: config.basePath }),
      // Without component names (not React, or a production build) nothing can be told from the capture.
      ...(rendered.length ? findUnseenStates({ states, rendered, screens: config.screens, skip: config.skip }) : []),
      ...(rendered.length ? findUnseenOverlays({ overlays, rendered, opened: captured.flatMap((screen) => screen.opened), screens: config.screens, skip: config.skip }) : []),
    ];
    const fingerprints = {
      renderer: browser.version(), scale: config.scale,
      screens: Object.fromEntries(captured.map((screen) => [screen.id, { name: screen.name, image: sha256(screen.png), layers: layersHash(screen) }])),
    };
    const result = { captured, failed, missing, warnings, sheets, fingerprints, zip: null };
    if (failed.length || missing.length || only) return result;
    const layout = layoutScreens(captured);
    const overview = await renderOverview(browser, captured, layout);
    let zip;
    try {
      zip = buildPackage({ app: config.app, screens: captured, overview, layout, revision: gitRevision(configDirectory), renderer: `chromium ${browser.version()}` });
    } catch (error) {
      return { ...result, problem: error.message };
    }
    return { ...result, zip };
  } finally {
    await browser.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: { config: { type: "string", default: ".handoff/screens.json" }, out: { type: "string" }, "base-url": { type: "string" }, preview: { type: "string" }, only: { type: "string" }, check: { type: "boolean" }, force: { type: "boolean" } } });
  const print = (summary) => process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  const configPath = path.resolve(values.config);
  const configDirectory = path.dirname(configPath);
  const input = await readJson(configPath);
  const found = await discoverRoutes(path.resolve(configDirectory, input?.root ?? ".."));
  if (values.check) {
    // Works before the list exists: then every route is missing.
    const config = input ? readConfig(input) : { screens: [], skip: [], basePath: "" };
    const missing = findMissing({ screens: config.screens, routes: found.routes, skip: config.skip, basePath: config.basePath });
    const pushed = await readJson(path.join(configDirectory, "pushed.json"));
    const gone = findGone({ screens: config.screens, routes: found.routes, redirects: found.redirects, basePath: config.basePath });
    print({ ok: missing.length === 0, missing, gone, ...(pushed?.revision ? { lastPush: { label: pushed.label, revision: pushed.revision } } : {}), routes: found.routes.length, screens: config.screens.length, skipped: config.skip, redirects: found.redirects, overlays: found.overlays.map(({ file }) => file), states: found.states, hints: found.hints });
    if (missing.length) process.exitCode = 1;
    return;
  }
  if (!input) throw new Error(`${configPath} doesn't exist yet. Run with --check to see the routes it should cover.`);
  if (!values.out && !values.only) throw new Error("Pass --out with the path of the ZIP to write.");
  const config = readConfig(input, values["base-url"] ? { baseUrl: values["base-url"] } : {});
  const only = values.only?.split(",").map((id) => id.trim());
  const unknown = only?.filter((id) => !config.screens.some((screen) => screen.id === id)) ?? [];
  if (unknown.length) throw new Error(`No screen has the id ${unknown.join(", ")}.`);
  await fetch(config.baseUrl, { redirect: "manual", signal: AbortSignal.timeout(60_000) })
    .catch(() => { throw new Error(`Nothing answers at ${config.baseUrl}. Start the app first, or pass --base-url.`); });
  const pushed = config.handoff?.handoffId ? await readJson(path.join(configDirectory, "pushed.json")) : null;
  const lastPush = pushed?.handoffId === config.handoff?.handoffId ? pushed : null;
  const previous = lastPush ? { screens: lastPush.screens, readImage: (hash) => readFile(path.join(configDirectory, "cache", `${hash}.png`)).catch(() => null) } : null;
  const result = await capture({ config, configDirectory, routes: found.routes, overlays: found.overlays, states: found.states, only, preview: Boolean(values.preview), previous, log: (line) => process.stderr.write(`${line}\n`) });

  const summary = {
    ok: result.failed.length === 0 && result.missing.length === 0 && !result.problem,
    ...(result.problem ? { problem: result.problem } : {}),
    failed: result.failed, missing: result.missing, skipped: config.skip, warnings: result.warnings,
  };
  if (values.preview) {
    const folder = path.resolve(values.preview);
    await mkdir(folder, { recursive: true });
    for (const screen of result.captured) await writeFile(path.join(folder, `${screen.id.replace(/[^a-z0-9_.-]+/gi, "-")}.png`), screen.png);
    summary.contactSheets = [];
    for (const [index, sheet] of result.sheets.entries()) {
      const file = path.join(folder, `_sheet-${index + 1}.png`);
      await writeFile(file, sheet);
      summary.contactSheets.push(file);
    }
  }
  if (!only && !result.failed.length) {
    summary.changes = compareWithPushed(lastPush, result.fingerprints);
  }
  if (result.zip) {
    const { changes } = summary;
    summary.upToDate = Boolean(changes && !changes.changed.length && !changes.added.length && !changes.removed.length);
    if (!summary.upToDate || values.force) {
      const file = path.resolve(values.out);
      await writeFile(file, result.zip);
      summary.package = { file, sizeBytes: result.zip.length, sha256: sha256(result.zip) };
      await mkdir(`${file}.images`, { recursive: true });
      for (const screen of result.captured) await writeFile(path.join(`${file}.images`, `${sha256(screen.png)}.png`), screen.png);
      await writeFile(`${file}.json`, JSON.stringify({ sha256: summary.package.sha256, revision: gitRevision(configDirectory), ...result.fingerprints }));
    }
  }
  // Last, as it is long.
  summary.screens = result.captured.map(({ id, name, width, height, nodes }) => `${id}: ${name}, ${width}x${height}, ${nodes.length} layers`);
  print(summary);
  if (!summary.ok) process.exitCode = 1;
}

// The skill folder may be a symlink, so compare real paths.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(import.meta.filename)) {
  main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import test, { after } from "node:test";
import { importSnapshotPackage } from "../../../apps/web/src/server/services/import-snapshot.ts";
import { diffSnapshots } from "../../../apps/web/src/server/services/diff.ts";
import { readConfig } from "../scripts/config.mjs";
import { capture } from "../scripts/capture.mjs";

// The script's browser is installed on its own (see SKILL.md), so these tests run only where it is.
const ready = await import("playwright").then(({ chromium }) => chromium.launch()).then((browser) => browser.close()).then(() => true, () => false);
const skip = ready ? false : "Playwright's browser isn't installed for the skill";

const page = (body) => `<!doctype html><style>:root{--brand:#3f7e36;--ink:#222}body{margin:0;font:16px sans-serif;color:var(--ink)}
.btn{background-color:var(--brand);color:#fff;padding:12px 16px;border:0;border-radius:8px}header{display:flex;gap:12px;padding:16px}</style>${body}`;
const header = '<header><a href="/">Home</a><a href="/orders">Orders</a></header>';
const orders = '<main><h1>Orders</h1><p id="when"></p><div id="list">Loading</div><script>when.textContent=new Date().toISOString()+" "+Math.random();fetch("/api/orders").then(r=>r.json()).then(o=>{list.textContent=o.length?o.join(", "):"No orders yet"})</script></main>';
const versions = {
  1: { "/": page(`${header}<main><h1>Welcome</h1><p>First line</p><button class="btn">Continue</button></main>`), "/orders": page(header + orders) },
  // A promo is added above everything, the button's text and color change.
  2: { "/": page(`<div data-testid="promo">Sale on now</div>${header}<main><h1>Welcome</h1><p>First line</p><button class="btn" style="background-color:#112233">Pay now</button></main>`), "/orders": page(header + orders) },
};
let version = 1;
const server = createServer((request, response) => {
  if (request.url === "/api/orders") return response.setHeader("content-type", "application/json").end('["A1","A2"]');
  if (request.url === "/account") return response.writeHead(302, { location: "/" }).end();
  const body = versions[version][request.url];
  response.writeHead(body ? 200 : 404, { "content-type": "text/html" }).end(body ?? "Not found");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
after(() => server.close());

const screens = [
  { id: "home", name: "Home", path: "/", group: "Shop" },
  { id: "orders", name: "Orders", path: "/orders", group: "Shop" },
  { id: "orders.empty", name: "Orders · Empty", path: "/orders", group: "Shop", mocks: [{ url: "**/api/orders", json: [] }], waitFor: "text=No orders yet" },
];
const run = (list) => capture({ config: readConfig({ app: "Shop", baseUrl: `http://127.0.0.1:${server.address().port}`, viewport: { width: 400, height: 600 }, scale: 1, timeoutMs: 5000, screens: list }), configDirectory: tmpdir() });
const snapshotOf = async (result) => {
  assert.deepEqual(result.failed, []);
  return (await importSnapshotPackage(new Uint8Array(result.zip))).snapshot;
};

test("two captures of the same app are the same, and an edit shows up as just that edit", { skip }, async () => {
  const first = await snapshotOf(await run(screens));
  const again = await snapshotOf(await run(screens));
  const diff = (after) => diffSnapshots({ versionId: "a", snapshot: first }, { versionId: "b", snapshot: after });
  assert.deepEqual(diff(again).frames.map((frame) => frame.status), ["unchanged", "unchanged", "unchanged"]);

  const button = first.frames[0].nodes.find((node) => node.name === "Button");
  assert.equal(button.fills[0].color, "#3F7E36");
  assert.equal(button.tokens.find((token) => token.bindingPath === "fills[0]").name, "brand");
  assert.ok(first.frames[2].nodes.some((node) => node.typography?.content === "No orders yet"));

  version = 2;
  const edited = await snapshotOf(await run(screens));
  const changes = diff(edited);
  assert.deepEqual(changes.frames.map((frame) => [frame.name, frame.status]), [["Home", "changed"], ["Orders", "unchanged"], ["Orders · Empty", "unchanged"]]);
  const added = changes.changes.filter((change) => change.path === "node" && change.before === undefined).map((change) => change.sourceNodeName);
  const removed = changes.changes.filter((change) => change.path === "node" && change.after === undefined);
  assert.deepEqual(added, ["Sale on now"]);
  assert.deepEqual(removed, []);
  assert.ok(changes.changes.some((change) => change.before === "Continue" && change.after === "Pay now"), "the button's text is an edit, not a new layer");
  assert.ok(!changes.changes.some((change) => change.sourceNodeName === "First line" && /content|characters/.test(change.path)));
});

test("tall pages: a bottom bar sits at the end, inner scrolling is opened up, a dialog keeps the window", { skip }, async () => {
  version = 1;
  versions[1]["/tall"] = page('<div style="height:1500px">Long</div><footer id="bar" style="position:fixed;bottom:0;left:0;right:0;height:50px;background:#123456">Bar</footer>');
  versions[1]["/scrolled"] = page('<header style="position:fixed;top:0">Top</header><div style="height:1200px">Long</div><button onclick="this.textContent=\'Done\'">More</button>');
  versions[1]["/late"] = page('<div style="height:1500px">Long</div><script>setTimeout(()=>document.body.insertAdjacentHTML("beforeend","<div role=dialog style=\\"position:fixed;inset:0;background:#fff\\">Late</div>"),900)</script>');
  versions[1]["/upload"] = page('<input type="file" onchange="out.textContent=this.files[0].name+this.files[0].size"><p id="out"></p>');
  versions[1]["/shell"] = page('<div style="height:100vh;overflow:auto"><div style="height:1300px">Inner</div></div>');
  versions[1]["/dialog"] = page('<div style="height:1500px">Long</div><div style="position:fixed;inset:0;background:#0008"><div role="dialog">Sure?</div></div>');
  const snapshot = await snapshotOf(await run(["tall", "shell", "dialog", "scrolled", "late", "upload"].map((id) => ({ id, name: id, path: `/${id}`, actions: id === "scrolled" ? [{ click: "text=More" }] : id === "upload" ? [{ upload: "input" }] : [] }))));
  const [tall, shell, dialog, scrolled, late, upload] = snapshot.frames;
  assert.equal(tall.bounds.height.value, 1500);
  assert.equal(tall.nodes.find((node) => node.name === "Footer").bounds.y.value, 1450);
  assert.equal(shell.bounds.height.value, 1300);
  assert.equal(dialog.bounds.height.value, 600);
  assert.ok(upload.nodes.some((node) => /^sample\.png\d+$/.test(node.typography?.content ?? "")));
  assert.equal(late.bounds.height.value, 600);
  assert.equal(scrolled.nodes.find((node) => node.name === "Header").bounds.y.value, 0);
  assert.ok(scrolled.nodes.some((node) => node.typography?.content === "Done"));
});

test("drawing noise isn't a change, a visible difference is, and another port doesn't show", { skip }, async () => {
  version = 1;
  const noise = (shade) => page(`<div style="width:300px;height:300px;background-image:linear-gradient(rgb(${shade},100,100),rgb(${shade},100,100))"></div><p id="at"></p><script>at.textContent=location.origin+crypto.randomUUID()</script>`);
  const list = [{ id: "noise", name: "Noise", path: "/noise" }];
  const port = server.address().port;
  const shot = (previous) => capture({ config: readConfig({ app: "Shop", baseUrl: "http://localhost:5999", viewport: { width: 400, height: 600 }, scale: 1, timeoutMs: 5000, screens: list }, { baseUrl: `http://127.0.0.1:${port}` }), configDirectory: tmpdir(), previous });
  versions[1]["/noise"] = noise(100);
  const first = await shot(null);
  assert.deepEqual(first.failed, []);
  assert.ok(first.captured[0].nodes.some((node) => node.typography?.content?.startsWith("http://localhost:5999")));
  // The same layers as far as they are recorded, but another shade in the picture.
  const previous = { screens: first.fingerprints.screens, readImage: async () => first.captured[0].png };
  const again = async (shade) => {
    versions[1]["/noise"] = noise(shade);
    const result = await shot(null);
    previous.screens = { noise: { ...first.fingerprints.screens.noise, layers: result.fingerprints.screens.noise.layers } };
    return (await shot(previous)).fingerprints.screens.noise.image === first.fingerprints.screens.noise.image;
  };
  assert.equal(await again(103), true);
  assert.equal(await again(180), false);
});

test("a screen that fails or redirects stops the package", { skip }, async () => {
  version = 1;
  const result = await run([...screens, { id: "gone", name: "Gone", path: "/gone" }, { id: "account", name: "Account", path: "/account" }]);
  assert.equal(result.zip, null);
  assert.deepEqual(result.failed.map((screen) => screen.id), ["gone", "account"]);
  assert.match(result.failed[0].message, /HTTP 404/);
  assert.match(result.failed[1].message, /went to \/ instead of \/account/);
});

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { compareWithPushed } from "../scripts/capture.mjs";
import { discoverRoutes, findGone, findMissing, findUnseenOverlays, findUnseenStates, routeFor, screenAddress } from "../scripts/routes.mjs";

async function app(files, run) {
  const root = await mkdtemp(path.join(tmpdir(), "handoff-routes-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, name)), { recursive: true });
      await writeFile(path.join(root, name), typeof content === "string" ? content : JSON.stringify(content));
    }
    await run(await discoverRoutes(root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
const page = "export default function Page() { return <main /> }";
const names = (found) => found.routes.map(({ route }) => route).sort();

test("Next.js routes, without groups, slots, overlays, private folders and pages that only redirect", async () => {
  await app({
    "package.json": { dependencies: { next: "16" } },
    "src/app/page.tsx": page, "src/app/(shop)/orders/[id]/page.tsx": page, "src/app/docs/[[...slug]]/page.tsx": page,
    "src/app/@modal/(.)orders/page.tsx": page, "src/app/_parts/page.tsx": page, "src/app/orders/route.ts": "export const GET = 1",
    "src/app/old/page.tsx": 'import { redirect } from "next/navigation";\nexport default async function Page({ params }: { params: Promise<{ id: string }> }) { redirect("/") }',
  }, (found) => {
    assert.deepEqual(names(found), ["/", "/docs/*slug?", "/orders/:id"]);
    assert.deepEqual(found.redirects.map(({ route }) => route), ["/old"]);
  });
  await app({ "package.json": { dependencies: { next: "14" } }, "pages/index.js": page, "pages/blog/[slug].js": page, "pages/_app.js": page, "pages/api/x.js": page }, (found) => assert.deepEqual(names(found), ["/", "/blog/:slug"]));
});

test("routes written in code: React Router, JSX routes and TanStack", async () => {
  await app({
    "package.json": { dependencies: { "react-router": "7" } },
    "src/router.tsx": 'import { createBrowserRouter } from "react-router";\n// { path: "/gone" }\ncreateBrowserRouter([{ path: "/", children: [{ path: "orders/:id" }, { path: "*" }] }]);',
    "src/old.tsx": 'import { Route } from "react-router-dom";\nconst x = <Route element={<A />} path="/login" />;',
    "src/file.tsx": 'import { createFileRoute } from "@tanstack/react-router";\nexport const Route = createFileRoute("/_app/teams/$teamId")({});',
    "src/other.ts": 'const file = { path: "not/a/route" };',
  }, (found) => assert.deepEqual(names(found), ["/", "/login", "/teams/:teamId", "…/orders/:id"]));
});

test("a dialog in use has to be seen open, be named by a screen, or be skipped", async () => {
  const dialog = (name) => `export function ${name}() { return <div role="dialog" /> }`;
  await app({
    "package.json": { dependencies: { vite: "6" } },
    "src/App.tsx": 'import { ShareDialog } from "./ShareDialog";\nimport { CartDrawer } from "./cart-drawer";\nimport { PayModal } from "./PayModal.tsx";\nimport { Dialog } from "./ui/dialog";\nimport { HelpSheet } from "./HelpSheet";',
    "src/ShareDialog.tsx": dialog("ShareDialog"), "src/cart-drawer.tsx": dialog("CartDrawer"), "src/PayModal.tsx": dialog("PayModal"),
    "src/HelpSheet.tsx": dialog("HelpSheet"), "src/OldDialog.tsx": dialog("OldDialog"), "src/ui/dialog.tsx": dialog("Dialog"),
  }, ({ overlays }) => {
    assert.equal(overlays.length, 4, "not the unused one or the building block");
    const unseen = findUnseenOverlays({ overlays, rendered: ["App", "ShareDialog", "CartDrawer"], opened: ["ShareDialog"], screens: [{ shows: ["src/PayModal.tsx"] }], skip: [{ route: "src/HelpSheet.tsx", why: "x" }] });
    assert.deepEqual(unseen, [{ overlay: "CartDrawer", file: "src/cart-drawer.tsx" }]);
  });
});

test("states a component is named after have to be seen too", async () => {
  await app({
    "package.json": { dependencies: { vite: "6" } },
    "src/Form.tsx": "function SuccessScreen() { return <p /> }\nconst EmptyState = () => <p />;\nfunction OldStep() {}\ntype ViewState = string;\nexport function Form() { return sent ? <SuccessScreen /> : <EmptyState/> }",
    "src/App.tsx": 'import { Form } from "./Form";', "src/Form 2.tsx": "function OldScreen() {}\nexport const Old = () => <OldScreen />;",
  }, ({ states }) => {
    assert.deepEqual(states, ["src/Form.tsx#SuccessScreen", "src/Form.tsx#EmptyState"]);
    assert.deepEqual(findUnseenStates({ states, rendered: ["Form", "EmptyState"], screens: [] }), [{ state: "src/Form.tsx#SuccessScreen" }]);
    assert.deepEqual(findUnseenStates({ states, rendered: [], screens: [], skip: [{ route: "src/Form.tsx", why: "x" }] }), []);
  });
});

test("a screen covers only the route that would answer its address", () => {
  const routes = ["/orders/new", "/orders/:id", "…/events", "…/events/:eventId"];
  assert.equal(routeFor(routes, "/orders/new"), "/orders/new");
  assert.equal(routeFor(routes, "/orders/7"), "/orders/:id");
  assert.equal(routeFor(routes, "/passport/events"), "…/events");
  assert.equal(screenAddress("/app/orders/?tab=a", "/app"), "/orders");
  assert.equal(screenAddress("/#/orders?x=1"), "/orders");
});

test("missing screens: routes nobody lists and links to unknown places, unless skipped with a reason", () => {
  const input = {
    screens: [{ path: "/" }, { path: "/orders/new" }, { path: "/items/12" }],
    routes: ["/", "/orders/new", "/orders/:id", "/admin", "/admin/users"].map((route) => ({ route, file: "x.tsx" })),
    links: [{ href: "/items/13", from: "home" }, { href: "/help", from: "home" }, { href: "/help", from: "orders" }, { href: "/orders/4", from: "home" }],
    skip: [{ route: "/admin/*", why: "Internal" }],
  };
  assert.deepEqual(findMissing(input), [{ route: "/orders/:id", file: "x.tsx" }, { route: "/help", linkedFrom: "home" }]);
});

test("screens whose page was deleted are pointed out", () => {
  const screens = [{ id: "a", path: "/orders/1" }, { id: "b", path: "/roles?x=1" }, { id: "c", path: "/nope", expectStatus: 404 }];
  assert.deepEqual(findGone({ screens, routes: [{ route: "/orders/:id" }] }), [{ id: "b", path: "/roles?x=1" }]);
  assert.deepEqual(findGone({ screens, routes: [] }), []);
});

test("a capture is compared with the last push", () => {
  const screen = (image) => ({ name: "A", image, layers: "l" });
  const pushed = { label: "1.0", renderer: "1", scale: 2, screens: { a: screen("1"), b: screen("1"), c: screen("1") } };
  assert.deepEqual(compareWithPushed(pushed, { renderer: "1", scale: 2, screens: { a: screen("1"), b: screen("2"), d: screen("1") } }), { since: "1.0", changed: ["b"], added: ["d"], removed: ["c"], unchanged: 1 });
  assert.equal(compareWithPushed(pushed, { renderer: "2", scale: 2, screens: {} }), null, "another browser version draws everything a little differently");
});

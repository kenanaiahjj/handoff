import assert from "node:assert/strict";
import test from "node:test";
import { assignSlugs, assignVersionSlugs, findBySlug, findVersionBySlug, isUuid, slugify } from "./route-slugs.ts";

test("slugify makes readable lowercase addresses", () => {
  assert.equal(slugify("Tripket Mobile App"), "tripket-mobile-app");
  assert.equal(slugify("Refunds & cancellations"), "refunds-and-cancellations");
  assert.equal(slugify("Home & profile"), "home-and-profile");
  assert.equal(slugify("Café Señor's  Menu!"), "cafe-senors-menu");
  assert.equal(slugify("  --Trailing--  "), "trailing");
  assert.equal(slugify("日本語"), "");
});

test("siblings with the same slug get an id suffix; empty slugs fall back to the id", () => {
  const slugs = assignSlugs([
    { id: "aaaaaaaa-1111-4111-8111-111111111111", name: "Checkout" },
    { id: "bbbbbbbb-2222-4222-8222-222222222222", name: "checkout" },
    { id: "cccccccc-3333-4333-8333-333333333333", name: "Profile" },
    { id: "dddddddd-4444-4444-8444-444444444444", name: "日本語" },
  ]);
  assert.equal(slugs.get("aaaaaaaa-1111-4111-8111-111111111111"), "checkout-aaaaaa");
  assert.equal(slugs.get("bbbbbbbb-2222-4222-8222-222222222222"), "checkout-bbbbbb");
  assert.equal(slugs.get("cccccccc-3333-4333-8333-333333333333"), "profile");
  assert.equal(slugs.get("dddddddd-4444-4444-8444-444444444444"), "dddddd");
});

test("findBySlug resolves slugs and old id links", () => {
  const items = [
    { id: "c37b76f9-293c-4437-b947-32066e3e1f4a", name: "Tripket Mobile App" },
    { id: "11111111-2222-4333-8444-555555555555", name: "Maayo Ferries" },
  ];
  assert.equal(findBySlug(items, "tripket-mobile-app")?.name, "Tripket Mobile App");
  assert.equal(findBySlug(items, "Maayo-Ferries")?.name, "Maayo Ferries");
  assert.equal(findBySlug(items, "c37b76f9-293c-4437-b947-32066e3e1f4a")?.name, "Tripket Mobile App");
  assert.equal(findBySlug(items, "missing"), null);
  assert.equal(isUuid("c37b76f9-293c-4437-b947-32066e3e1f4a"), true);
  assert.equal(isUuid("tripket-mobile-app"), false);
});

test("versions use their number; the oldest keeps it when later versions share it", () => {
  const versions = [
    { id: "dddddddd-4444-4444-8444-444444444444", versionLabel: "2.0.5 · Schedules - edits", createdAt: "2026-12-04T00:00:00.000Z" },
    { id: "cccccccc-3333-4333-8333-333333333333", versionLabel: "2.0.5 · Required fields", createdAt: "2026-12-03T00:00:00.000Z" },
    { id: "bbbbbbbb-2222-4222-8222-222222222222", versionLabel: "v1.9", createdAt: "2026-12-02T00:00:00.000Z" },
    { id: "aaaaaaaa-1111-4111-8111-111111111111", versionLabel: "Sprint 4", createdAt: "2026-12-01T00:00:00.000Z" },
    { id: "eeeeeeee-5555-4555-8555-555555555555", versionLabel: "日本語", createdAt: "2026-12-05T00:00:00.000Z" },
  ];
  const slugs = assignVersionSlugs(versions);
  assert.equal(slugs.get("cccccccc-3333-4333-8333-333333333333"), "2.0.5");
  assert.equal(slugs.get("dddddddd-4444-4444-8444-444444444444"), "2.0.5-schedules-edits");
  assert.equal(slugs.get("bbbbbbbb-2222-4222-8222-222222222222"), "v1.9");
  assert.equal(slugs.get("aaaaaaaa-1111-4111-8111-111111111111"), "sprint-4");
  assert.equal(slugs.get("eeeeeeee-5555-4555-8555-555555555555"), "eeeeee");

  assert.equal(findVersionBySlug(versions, "2.0.5")?.id, "cccccccc-3333-4333-8333-333333333333");
  assert.equal(findVersionBySlug(versions, "V1.9")?.id, "bbbbbbbb-2222-4222-8222-222222222222");
  assert.equal(findVersionBySlug(versions, "AAAAAAAA-1111-4111-8111-111111111111")?.id, "aaaaaaaa-1111-4111-8111-111111111111");
  assert.equal(findVersionBySlug(versions, "3.0"), null);
  assert.equal(findVersionBySlug(versions, ""), null);
});

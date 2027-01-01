#!/usr/bin/env node
/**
 * Remembers a finished push next to the screens list, so the next one adds a version to the same handoff
 * and can tell which screens changed.
 *
 *   node record.mjs --package /tmp/screens.zip --project ID --handoff ID --version ID --label 1.0
 */
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { sha256 } from "./package.mjs";

const { values } = parseArgs({ options: { config: { type: "string", default: ".handoff/screens.json" }, package: { type: "string" }, project: { type: "string" }, handoff: { type: "string" }, version: { type: "string" }, label: { type: "string" } } });
try {
  for (const name of ["package", "project", "handoff", "version", "label"]) if (!values[name]) throw new Error(`Pass --${name}.`);
  const receipt = JSON.parse(await readFile(`${values.package}.json`, "utf8"));
  if (receipt.sha256 !== sha256(await readFile(values.package))) throw new Error("The package isn't the one that was captured last. Capture again.");
  const config = JSON.parse(await readFile(values.config, "utf8"));
  config.handoff = { ...config.handoff, projectId: values.project, handoffId: values.handoff };
  const { renderer, scale, revision, screens } = receipt;
  await writeFile(values.config, `${JSON.stringify(config, null, 2)}\n`);
  await writeFile(path.join(path.dirname(values.config), "pushed.json"), `${JSON.stringify({ handoffId: values.handoff, versionId: values.version, label: values.label, revision, renderer, scale, screens }, null, 2)}\n`);
  // This push's pictures, for telling drawing noise from real changes next time. Large, so git leaves them out.
  const folder = path.dirname(values.config);
  const cache = path.join(folder, "cache");
  await rm(cache, { recursive: true, force: true });
  await mkdir(cache, { recursive: true });
  for (const { image } of Object.values(screens)) await copyFile(path.join(`${values.package}.images`, `${image}.png`), path.join(cache, `${image}.png`));
  const ignoreFile = path.join(folder, ".gitignore");
  const ignored = await readFile(ignoreFile, "utf8").catch(() => "");
  const missing = ["cache/", "session*.json"].filter((line) => !ignored.split(/\r?\n/).includes(line));
  if (missing.length) await writeFile(ignoreFile, `${ignored}${ignored && !ignored.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
  process.stdout.write(`Recorded ${values.label}: ${Object.keys(screens).length} screens.\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}

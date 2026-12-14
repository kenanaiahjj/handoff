// Runs node --test with the repo's loader. Node reads test paths as glob patterns, so a Next.js
// route path like app/[workspaceId]/route.test.mjs matched nothing; brackets become "?" here
// (any one character), which still matches the real file.
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2).map((arg) => (arg.startsWith("-") ? arg : arg.replace(/[[\]]/g, "?")));
const result = spawnSync(
  process.execPath,
  ["--experimental-transform-types", "--loader", "./scripts/node-esm-loader.mjs", "--test", ...args],
  { stdio: "inherit" },
);
process.exit(result.status ?? 1);

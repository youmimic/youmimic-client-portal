// Runs a command with another site's environment file layered on top of the
// usual .env / .env.local. Used for the Canadian site, which in production is
// its own Vercel project with its own variables (lib/market.ts):
//
//   node scripts/with-env.mjs .env.canada -- next dev -p 3100
//   node scripts/with-env.mjs .env.canada -- prisma migrate deploy
//
// Values from the file go into process.env before the command starts. Next.js
// (@next/env) and dotenv never overwrite a variable that is already set, so
// these win over .env and .env.local. Anything the file leaves out still falls
// back to the Australian value, which is fine for shared keys (HeyGen,
// OpenRouter, Stripe secret key) but must never happen for the database,
// file storage or login secret. Those are checked before anything runs: each
// must be in the file, not empty, and different from the Australian value.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const MUST_DIFFER = ["DATABASE_URL", "DIRECT_URL", "BLOB_READ_WRITE_TOKEN", "NEXTAUTH_SECRET"];

const [file, separator, ...command] = process.argv.slice(2);
if (!file || separator !== "--" || command.length === 0) {
  console.error("Usage: node scripts/with-env.mjs <env file> -- <command> [args...]");
  process.exit(1);
}
if (!existsSync(file)) {
  console.error(`${file} not found. Create it first (see HANDOFF.md, Canadian site environment).`);
  process.exit(1);
}

const read = (path) => (existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {});
const overrides = read(file);
// Compared against both files separately: .env.local can hold a different
// (dev) database than .env, and neither may leak into the other site.
const australianFiles = [read(".env"), read(".env.local")];

const problems = [];
for (const key of MUST_DIFFER) {
  const value = overrides[key];
  if (!value) problems.push(`${key} is missing or empty in ${file}`);
  else if (australianFiles.some((env) => env[key] === value)) problems.push(`${key} in ${file} is the same as an Australian value (.env or .env.local)`);
}
if (overrides.NEXT_PUBLIC_MARKET !== "CA" && overrides.NEXT_PUBLIC_MARKET !== "AU") {
  problems.push(`NEXT_PUBLIC_MARKET must be set to CA or AU in ${file}`);
}
if (problems.length > 0) {
  console.error(`Not starting: ${file} would let this run use the Australian site's data.`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

// One quoted command line through the shell, so npm's node_modules/.bin
// commands (next, prisma) resolve on Windows too, and arguments with spaces
// stay whole.
const quote = (arg) => (/^[\w./:=@-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`);
const child = spawn(command.map(quote).join(" "), {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, ...overrides },
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});

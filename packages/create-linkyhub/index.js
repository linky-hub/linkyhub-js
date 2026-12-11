#!/usr/bin/env node
// npm create linkyhub [dir] [-- --template nextjs|express]: copies a public quickstart repo.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, mkdirSync } from "node:fs";
import { createInterface } from "node:readline/promises";

const TEMPLATES = { nextjs: "linky-hub/linkyhub-nextjs-quickstart", express: "linky-hub/linkyhub-express-quickstart" };
const args = process.argv.slice(2);
const flag = args.indexOf("--template");
let template = flag >= 0 ? args[flag + 1] : undefined;
const dir = args.filter((x, i) => !x.startsWith("--") && i !== flag + 1)[0] ?? "linkyhub-app";

if (!template) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question("Template: (1) Next.js  (2) Express  [1] ")).trim();
  rl.close();
  template = a === "2" || a === "express" ? "express" : "nextjs";
}
if (!TEMPLATES[template]) { console.error(`Unknown template "${template}". Use: ${Object.keys(TEMPLATES).join(", ")}`); process.exit(1); }
if (existsSync(dir) && readdirSync(dir).length) { console.error(`${dir} is not empty.`); process.exit(1); }

mkdirSync(dir, { recursive: true });
const tar = `https://codeload.github.com/${TEMPLATES[template]}/tar.gz/HEAD`;
execFileSync("sh", ["-c", 'curl -fsSL "$1" | tar -xz -C "$2" --strip-components=1', "sh", tar, dir], { stdio: "inherit" });
rmSync(`${dir}/.github`, { recursive: true, force: true });

console.log(`\nDone: ${dir} (${template}).\n\n  cd ${dir}\n  cp .env.example .env   # add LINKYHUB_API_KEY from Dashboard → Developers → API keys\n  npm install\n  npm run dev\n`);

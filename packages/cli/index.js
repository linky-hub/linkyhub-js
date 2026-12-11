#!/usr/bin/env node
// linkyhub <command>. Key from LINKYHUB_API_KEY or `linkyhub login`.
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const BASE = (process.env.LINKYHUB_API_URL ?? "https://linkyhub.net/api/v3").replace(/\/$/, "");
const dir = join(homedir(), ".config", "linkyhub");
const file = join(dir, "credentials.json");
const savedKey = () => { try { return JSON.parse(readFileSync(file, "utf8")).apiKey; } catch { return undefined; } };
const key = () => process.env.LINKYHUB_API_KEY ?? savedKey();
const die = (m) => { process.stderr.write(m + "\n"); process.exit(1); };

async function call(method, path, body) {
  const k = key();
  if (!k) die("Not signed in. Run `linkyhub login <api key>` or set LINKYHUB_API_KEY.");
  const res = await fetch(BASE + (path.startsWith("/") ? path : "/" + path), {
    method,
    headers: { authorization: `Bearer ${k}`, ...(body ? { "content-type": "application/json" } : {}), ...(method !== "GET" ? { "idempotency-key": randomUUID() } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let out; try { out = JSON.parse(text); } catch { out = text; }
  process.stdout.write((typeof out === "string" ? out : JSON.stringify(out, null, 2)) + "\n");
  if (!res.ok) process.exit(1);
}
const parse = (s) => { if (s === undefined) return undefined; try { return JSON.parse(s); } catch { die(`Body must be JSON: ${s}`); } };

const HELP = `linkyhub: Linky Hub from the terminal

  login <api key>             save a key (Dashboard → Developers → API keys)
  logout                      forget it
  whoami                      your account
  get|post|put|patch|delete <path> [json]
                              any API call, e.g. linkyhub get /links
  site                        proxy and embed setups for your own website
  site set <url>              your page's address on your site (Pro)
  docs                        API reference

API: ${BASE}  ·  Reference: https://linkyhub.net/docs`;

const [cmd, ...a] = process.argv.slice(2);
switch (cmd) {
  case "login":
    if (!a[0]) die("Usage: linkyhub login <api key>");
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify({ apiKey: a[0] }), { mode: 0o600 });
    chmodSync(file, 0o600);
    await call("GET", "/me");
    break;
  case "logout": writeFileSync(file, "{}", { mode: 0o600 }); console.log("Signed out."); break;
  case "whoami": await call("GET", "/me"); break;
  case "get": case "post": case "put": case "patch": case "delete":
    if (!a[0]) die(`Usage: linkyhub ${cmd} <path> [json]`);
    await call(cmd.toUpperCase(), a[0], parse(a[1])); break;
  case "site":
    if (a[0] === "set") { if (!a[1]) die("Usage: linkyhub site set <url>"); await call("PUT", "/site", { siteUrl: a[1] }); }
    else await call("GET", "/site");
    break;
  case "docs": console.log("https://linkyhub.net/docs"); break;
  default: console.log(HELP); if (cmd && cmd !== "help" && cmd !== "--help" && cmd !== "-h") process.exit(1);
}

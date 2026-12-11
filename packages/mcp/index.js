#!/usr/bin/env node
// stdio ⇄ Linky Hub's hosted MCP endpoint (streamable HTTP). Auth: LINKYHUB_API_KEY.
import { createInterface } from "node:readline";

const url = process.env.LINKYHUB_MCP_URL ?? "https://linkyhub.net/api/mcp";
const key = process.env.LINKYHUB_API_KEY;
if (!key) {
  process.stderr.write("Set LINKYHUB_API_KEY (Dashboard → Developers → API keys).\n");
  process.exit(1);
}
let session;
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");

async function forward(line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: line,
    });
    session = res.headers.get("mcp-session-id") ?? session;
    const text = await res.text();
    if (!text) return;
    if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
      for (const l of text.split("\n")) if (l.startsWith("data:")) { const d = l.slice(5).trim(); if (d) send(JSON.parse(d)); }
    } else send(JSON.parse(text));
  } catch (e) {
    if (msg.id !== undefined) send({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: `Linky Hub unreachable: ${e.message}` } });
  }
}
createInterface({ input: process.stdin }).on("line", (l) => { if (l.trim()) forward(l); });

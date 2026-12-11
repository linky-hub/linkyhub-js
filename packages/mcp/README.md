# @linkyhub/mcp

Linky Hub's tools (pages, links, products, analytics, domains…) in any MCP client.

```json
{ "mcpServers": { "linkyhub": { "command": "npx", "args": ["-y", "@linkyhub/mcp"], "env": { "LINKYHUB_API_KEY": "ak_…" } } } }
```

Get a key in **Dashboard → Developers → API keys**. Clients that speak remote MCP can skip this package and use `https://linkyhub.net/api/mcp` directly (OAuth).

This package is a stdio bridge to the hosted endpoint, so new tools (such as `pages_export`, `pages_plan` and `pages_apply`) appear as soon as the server offers them, with no update here.

import { describe, expect, it } from "vitest";
import { linkyhubMiddleware, proxyPage, PROXY_HEADER } from "../src/proxy.js";

function fakeFetch(seen: { url?: string; init?: RequestInit }) {
  return (async (url: URL, init: RequestInit) => {
    seen.url = String(url);
    seen.init = init;
    return new Response("<html>page</html>", {
      status: 200,
      headers: { "content-type": "text/html", "content-encoding": "gzip", "x-keep": "1" },
    });
  }) as unknown as typeof fetch;
}

describe("proxy", () => {
  it("fetches the page with the proxy header and the query, and drops encoding headers", async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const res = await proxyPage(new Request("https://mysite.com/links?lang=fr", { headers: { cookie: "s=1" } }), {
      username: "crossly",
      fetch: fakeFetch(seen),
    });
    expect(seen.url).toBe("https://linkyhub.net/crossly?lang=fr");
    const sent = new Headers(seen.init!.headers);
    expect(sent.get(PROXY_HEADER)).toBe("1");
    expect(sent.get("cookie")).toBeNull();
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("x-keep")).toBe("1");
    expect(await res.text()).toBe("<html>page</html>");
  });

  it("keeps a redirect to the page on your own path", async () => {
    const redirecting = (async () =>
      new Response(null, { status: 308, headers: { location: "https://linkyhub.net/crossly?lang=fr" } })) as unknown as typeof fetch;
    const res = await proxyPage(new Request("https://mysite.com/links/"), { username: "crossly", fetch: redirecting });
    expect(res.headers.get("location")).toBe("/links/?lang=fr");
  });

  it("middleware only answers its own path", async () => {
    const seen: { url?: string } = {};
    const mw = linkyhubMiddleware({ username: "crossly", path: "links/", fetch: fakeFetch(seen) });
    expect(mw(new Request("https://mysite.com/about"))).toBeUndefined();
    expect((await mw(new Request("https://mysite.com/links")))!.status).toBe(200);
  });
});

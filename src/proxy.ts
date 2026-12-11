/**
 * Serve your Linky Hub page on your own site, at any path, with no DNS changes.
 * Works anywhere with the Fetch API: Next.js middleware, Cloudflare Workers, Bun, Deno, Hono.
 *
 *   // Cloudflare Worker (route: yoursite.com/links)
 *   export default linkyhubWorker({ username: "you" });
 *
 *   // Next.js middleware.ts
 *   export const middleware = linkyhubMiddleware({ username: "you", path: "/links" });
 */

/** Tells Linky Hub the page is served through your site, so its scripts call Linky Hub directly. */
export const PROXY_HEADER = "x-linkhub-proxy";

export interface ProxyOptions {
  /** Your Linky Hub username. */
  username: string;
  /** Linky Hub's origin. Default https://linkyhub.net. */
  origin?: string;
  /** fetch to use (tests, custom agents). */
  fetch?: typeof fetch;
}

// Hop-by-hop, plus encoding: fetch has already decoded the body, so these would describe bytes that aren't there.
const DROP_RESPONSE = ["content-encoding", "content-length", "transfer-encoding", "connection"];

/** Fetches your page from Linky Hub for this request (keeping its query, e.g. ?lang=fr) and returns it as-is. */
export async function proxyPage(request: Request, opts: ProxyOptions): Promise<Response> {
  const origin = (opts.origin ?? "https://linkyhub.net").replace(/\/+$/, "");
  const target = new URL(`${origin}/${encodeURIComponent(opts.username)}`);
  target.search = new URL(request.url).search;

  const headers = new Headers(request.headers);
  headers.set(PROXY_HEADER, "1");
  for (const h of ["host", "cookie", "connection", "content-length"]) headers.delete(h);

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const res = await (opts.fetch ?? fetch)(target, {
    method: request.method,
    headers,
    body: hasBody ? await request.arrayBuffer() : undefined,
    redirect: "manual",
  });

  const out = new Headers(res.headers);
  for (const h of DROP_RESPONSE) out.delete(h);
  // A redirect to the page itself (e.g. a language switch) stays on your path, not /<username> on your host.
  const location = out.get("location");
  if (location) {
    const to = new URL(location, target);
    if (to.origin === new URL(origin).origin && to.pathname.replace(/\/+$/, "") === target.pathname) {
      const here = new URL(request.url);
      out.set("location", `${here.pathname}${to.search}`);
    }
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}

/** A Cloudflare Worker (or any `{ fetch }` handler: Bun.serve, Deno.serve) serving your page. */
export function linkyhubWorker(opts: ProxyOptions) {
  return { fetch: (request: Request) => proxyPage(request, opts) };
}

/**
 * Next.js middleware serving your page at `path`. Other paths pass through untouched.
 * Already have middleware? Call `proxyPage(request, { username })` from it for your path instead.
 */
export function linkyhubMiddleware(opts: ProxyOptions & { path: string }) {
  const path = `/${opts.path.replace(/^\/+|\/+$/g, "")}`.replace(/^\/$/, "/");
  return (request: Request): Promise<Response> | undefined =>
    new URL(request.url).pathname === path ? proxyPage(request, opts) : undefined;
}

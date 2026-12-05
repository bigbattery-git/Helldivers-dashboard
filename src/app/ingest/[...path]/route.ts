// cacheComponents forbids the `dynamic` segment config. Reading request.url keeps this
// handler at request time anyway.
const API_HOST = "https://us.i.posthog.com";
const ASSET_HOST = "https://us-assets.i.posthog.com";
// next.config rewrites would forward every request header (cookies included) to an outside host,
// so only these are passed on. x-forwarded-for is the visitor IP set by NPM, used for geo lookup.
const REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "content-type",
  "content-encoding",
  "user-agent",
  "x-forwarded-for",
];
// Public unauthenticated path: cap the body so large uploads cannot exhaust memory
// (PostHog event batches are far smaller).
const MAX_BODY_BYTES = 1024 * 1024;
// fetch already decompressed the body, and PostHog cookies are never set on this site.
const DROPPED_RESPONSE_HEADERS = [
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "set-cookie",
];

/** Reads the body up to the cap. Returns null when it is larger. */
async function readLimited(request: Request): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** Relays PostHog capture and script requests through the same origin (/ingest). */
async function proxy(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // Uses pathname instead of params to keep trailing slashes (/e/ and the like).
  const path = url.pathname.slice("/ingest".length);
  const host = /^\/(static|array)\//.test(path) ? ASSET_HOST : API_HOST;
  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  // App Router routes HEAD to the GET handler, and fetch allows no body on GET/HEAD.
  let body: Uint8Array | undefined;
  if (!["GET", "HEAD"].includes(request.method)) {
    const read = await readLimited(request);
    if (!read) return new Response("Payload Too Large", { status: 413 });
    body = read;
  }
  let upstream: Response;
  try {
    upstream = await fetch(`${host}${path}${url.search}`, {
      method: request.method,
      headers,
      body: body as BodyInit | undefined,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return new Response("Bad Gateway", { status: 502 });
  }
  const responseHeaders = new Headers(upstream.headers);
  for (const name of DROPPED_RESPONSE_HEADERS) responseHeaders.delete(name);
  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export { proxy as GET, proxy as POST };

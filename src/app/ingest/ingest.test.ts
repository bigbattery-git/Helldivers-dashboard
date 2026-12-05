import { afterEach, expect, test } from "vitest";
import { GET, POST } from "./[...path]/route";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function fakeFetch(response: () => Response = () => new Response("ok")) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return response();
  }) as typeof fetch;
  return calls;
}

test("drops cookies, forwards picked headers, keeps trailing slash and query", async () => {
  const calls = fakeFetch(
    () => new Response("{}", { headers: { "set-cookie": "a=1", "x-ok": "1" } }),
  );
  const res = await POST(
    new Request("http://localhost/ingest/e/?ip=0", {
      method: "POST",
      headers: {
        cookie: "mvp_admin=secret",
        authorization: "x",
        "content-type": "text/plain",
        "x-forwarded-for": "1.2.3.4",
      },
      body: "data",
    }),
  );
  expect(calls[0].url).toBe("https://us.i.posthog.com/e/?ip=0");
  const sent = calls[0].init.headers as Headers;
  expect(sent.get("cookie")).toBeNull();
  expect(sent.get("authorization")).toBeNull();
  expect(sent.get("content-type")).toBe("text/plain");
  expect(sent.get("x-forwarded-for")).toBe("1.2.3.4");
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(res.headers.get("x-ok")).toBe("1");
});

test("sends static/array to the assets host and GET without a body", async () => {
  const calls = fakeFetch();
  await GET(new Request("http://localhost/ingest/static/array.js"));
  await GET(new Request("http://localhost/ingest/array/phc_x/config.js"));
  expect(calls[0].url).toBe("https://us-assets.i.posthog.com/static/array.js");
  expect(calls[1].url).toBe(
    "https://us-assets.i.posthog.com/array/phc_x/config.js",
  );
  expect(calls[0].init.body).toBeUndefined();
});

test("returns 413 for bodies over 1 MiB and 502 on upstream errors", async () => {
  const calls = fakeFetch();
  const big = await POST(
    new Request("http://localhost/ingest/e/", {
      method: "POST",
      body: new Uint8Array(1024 * 1024 + 1),
    }),
  );
  expect(big.status).toBe(413);
  expect(calls).toHaveLength(0);
  globalThis.fetch = (async () => {
    throw new Error("down");
  }) as typeof fetch;
  const bad = await POST(
    new Request("http://localhost/ingest/e/", { method: "POST", body: "x" }),
  );
  expect(bad.status).toBe(502);
});

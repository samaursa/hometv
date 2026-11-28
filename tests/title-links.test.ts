import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveTitleLinks, validateTitleLink } from "../src/title-links";
import type { Title } from "../src/types";
const title = { kind: "movie", tmdbId: 603 } as Title;

test("manual destinations accept official title pages and preserve the supplied URL", () => {
  for (const [provider, url] of [
    [8, "https://www.netflix.com/ca/title/70105136?trackId=123"],
    [119, "https://www.primevideo.com/detail/0ABC123456789?ref_=atv"],
    [119, "https://www.amazon.ca/gp/video/detail/B012345678"],
    [337, "https://www.disneyplus.com/en-ca/movies/a-movie/AbCdEf123456"],
    [
      337,
      "https://www.disneyplus.com/browse/entity-df393e0c-d900-480a-b451-c8d5677b47d4",
    ],
  ] as const)
    assert.equal(validateTitleLink(provider, url), url);
});
test("reject home/search pages, foreign providers and unsafe or deceptive links", () => {
  for (const [provider, url] of [
    [8, "https://www.netflix.com/"],
    [8, "https://www.netflix.com/search?q=a"],
    [8, "https://www.netflix.com.evil.test/title/123"],
    [8, "https://evil.test@netflix.com/title/123"],
    [8, "https://netflix.com:444/title/123"],
    [8, "javascript:alert(1)"],
    [8, "https://netflix.com/title/123\n"],
    [8, "http://netflix.com/title/123"],
    [119, "https://amazon.ca/s?k=movie"],
    [337, "https://disneyplus.com/"],
    [8, "https://disneyplus.com/movies/film/AbCdEf123456"],
  ] as const)
    assert.equal(validateTitleLink(provider, url), null, url);
});
test("foreground lookup uses exact TMDB identity, Canadian subscriptions and verbatim safe URLs", async () => {
  const original = globalThis.fetch;
  const netflix = "https://www.netflix.com/title/12345678?trackId=42";
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/v1/title/movie-603/sources/");
    assert.equal(url.searchParams.get("regions"), "CA");
    assert.equal(url.searchParams.get("apiKey"), "test-key");
    assert.equal(init?.cache, "no-store");
    return Response.json([
      { region: "CA", type: "sub", web_url: netflix },
      { region: "CA", type: "sub", web_url: netflix },
      {
        region: "US",
        type: "sub",
        web_url: "https://primevideo.com/detail/0ABC123456789",
      },
      {
        region: "CA",
        type: "rent",
        web_url: "https://primevideo.com/detail/0ABC123456789",
      },
      { region: "CA", type: "sub", web_url: "https://netflix.com/" },
      null,
    ]);
  };
  try {
    assert.deepEqual(
      await resolveTitleLinks(
        title,
        "CA",
        "test-key",
        new AbortController().signal,
      ),
      [{ provider: 8, url: netflix }],
    );
  } finally {
    globalThis.fetch = original;
  }
});
test("no requests for missing key, unsupported region, invalid title or cancellation", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("Unexpected fetch");
  };
  try {
    await assert.rejects(
      resolveTitleLinks(title, "CA", "", new AbortController().signal),
      /key/,
    );
    await assert.rejects(
      resolveTitleLinks(title, "US", "key", new AbortController().signal),
      /Canada/,
    );
    await assert.rejects(
      resolveTitleLinks(
        { ...title, tmdbId: 0 },
        "CA",
        "key",
        new AbortController().signal,
      ),
      /identity/,
    );
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(resolveTitleLinks(title, "CA", "key", abort.signal), {
      name: "AbortError",
    });
  } finally {
    globalThis.fetch = original;
  }
});
test("API failures expose actionable messages without exposing key URLs", async () => {
  const original = globalThis.fetch;
  try {
    for (const [status, message] of [
      [401, /rejected/],
      [429, /credit limit/],
      [503, /503/],
    ] as const) {
      globalThis.fetch = async () => new Response("", { status });
      await assert.rejects(
        resolveTitleLinks(
          title,
          "CA",
          "private-key",
          new AbortController().signal,
        ),
        message,
      );
    }
    globalThis.fetch = async () => Response.json({ error: "bad" });
    await assert.rejects(
      resolveTitleLinks(
        title,
        "CA",
        "private-key",
        new AbortController().signal,
      ),
      /unexpected/,
    );
  } finally {
    globalThis.fetch = original;
  }
});

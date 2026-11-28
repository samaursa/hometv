import type { Title } from "./types";

/** Accept only official title destinations. This validates shape, not availability or identity. */
export function validateTitleLink(
  provider: number,
  value: string,
): string | null {
  if (typeof value !== "string" || /[\s\\\u0000-\u001f\u007f]/.test(value))
    return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    return null;
  const host = url.hostname;
  const path = url.pathname;
  let valid = false;
  if (provider === 8 && ["netflix.com", "www.netflix.com"].includes(host))
    valid = /^\/(?:ca(?:-en|-fr)?\/)?title\/\d+\/?$/.test(path);
  if (provider === 119) {
    if (["primevideo.com", "www.primevideo.com"].includes(host))
      valid =
        /^\/(?:region\/na\/)?(?:[a-z]{2}(?:_[A-Z]{2})?\/)?detail\/(?:[A-Za-z0-9-]+\/)?[A-Z0-9]{10,32}\/?$/.test(
          path,
        );
    if (
      ["amazon.ca", "www.amazon.ca", "amazon.com", "www.amazon.com"].includes(
        host,
      )
    )
      valid = /^\/(?:gp\/video\/detail|dp)\/[A-Z0-9]{10,32}\/?$/.test(path);
  }
  if (
    provider === 337 &&
    ["disneyplus.com", "www.disneyplus.com"].includes(host)
  ) {
    const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
    valid =
      new RegExp(
        `^/(?:en-ca/|fr-ca/)?(?:movies|series)/[A-Za-z0-9-]+/[A-Za-z0-9]{8,32}/?$`,
      ).test(path) ||
      new RegExp(
        `^/(?:en-ca/|fr-ca/)?(?:browse/entity-|video/)${uuid}/?$`,
        "i",
      ).test(path);
  }
  // Preserve supplied links, including provider attribution/tracking parameters, verbatim.
  return valid ? value : null;
}

/** Explicit, foreground lookup only. No scraping, guessed service IDs, or persistent API cache. */
export async function resolveTitleLinks(
  title: Title,
  region: string,
  key: string,
  signal: AbortSignal,
): Promise<{ provider: number; url: string }[]> {
  if (signal.aborted) throw new DOMException("Lookup cancelled", "AbortError");
  if (!key.trim())
    throw new Error("Add your Watchmode API key in Settings first.");
  if (region.toUpperCase() !== "CA")
    throw new Error("Title links currently support Canada only.");
  if (
    !["movie", "tv"].includes(title.kind) ||
    !Number.isSafeInteger(title.tmdbId) ||
    title.tmdbId <= 0
  )
    throw new Error("This title has no valid TMDB identity.");
  const url = new URL(
    `https://api.watchmode.com/v1/title/${title.kind}-${title.tmdbId}/sources/`,
  );
  url.searchParams.set("apiKey", key.trim());
  url.searchParams.set("regions", "CA");
  let response: Response;
  try {
    response = await fetch(url, {
      signal,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch (error) {
    if (signal.aborted)
      throw new DOMException("Lookup cancelled", "AbortError");
    throw new Error(
      "Watchmode could not be reached. Check your connection and browser access.",
    );
  }
  if (!response.ok) {
    if ([401, 403].includes(response.status))
      throw new Error(
        "Watchmode rejected the key or Canada access. Check your API account.",
      );
    if (response.status === 429)
      throw new Error(
        "Watchmode's request or monthly credit limit was reached. Try later or check your account.",
      );
    throw new Error(
      `Watchmode lookup failed (${response.status}). Try again later.`,
    );
  }
  const rows: unknown = await response.json();
  if (signal.aborted) throw new DOMException("Lookup cancelled", "AbortError");
  if (!Array.isArray(rows))
    throw new Error("Watchmode returned an unexpected response.");
  const result: { provider: number; url: string }[] = [];
  for (const row of rows) {
    if (
      !row ||
      row.region !== "CA" ||
      row.type !== "sub" ||
      typeof row.web_url !== "string"
    )
      continue;
    // Classify the official URL rather than assuming Watchmode source IDs equal TMDB provider IDs.
    for (const provider of [8, 119, 337]) {
      const link = validateTitleLink(provider, row.web_url);
      if (link && !result.some((item) => item.provider === provider))
        result.push({ provider, url: link });
    }
  }
  return result;
}

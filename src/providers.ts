/**
 * Stable service IDs plus verified TMDB aliases. Official public response example:
 * https://developer.themoviedb.org/openapi/tmdb-api.json /3/watch/providers/movie.
 * Prime 119 includes CA; 9 represents AT/DE/GB/JP/US. Netflix Kids/Ads are 175/1796.
 * A provider match never implies regional availability: query/watch offers by region.
 * Excludes stores (Amazon Video 10 / Apple 2), add-on channels, and unverified 2100.
 */
export const providers = [
  {
    id: 8,
    name: "Netflix",
    separateWindow: true,
    url: "https://www.netflix.com/ca/",
    color: "#e50914",
    aliases: [8, 175, 1796],
  },
  {
    id: 119,
    name: "Prime Video",
    separateWindow: true,
    url: "https://www.primevideo.com/",
    color: "#12a8e0",
    aliases: [119, 9],
  },
  {
    id: 337,
    name: "Disney+",
    separateWindow: true,
    url: "https://www.disneyplus.com/en-ca",
    color: "#2d55ef",
  },
  { id: 73, name: "Tubi", url: "https://tubitv.com/", color: "#f5dc27" },
  { id: 538, name: "Plex", url: "https://watch.plex.tv/", color: "#e6ac25" },
  { id: 300, name: "Pluto TV", url: "https://pluto.tv/ca/", color: "#d8df45" },
  { id: 314, name: "CBC Gem", url: "https://gem.cbc.ca/", color: "#e33249" },
  {
    id: 192,
    name: "YouTube",
    url: "https://www.youtube.com/",
    color: "#ff3434",
  },
  { id: 230, name: "Crave", url: "https://www.crave.ca/", color: "#18b6db" },
  {
    id: 350,
    name: "Apple TV+",
    url: "https://tv.apple.com/ca",
    color: "#e4e6eb",
  },
  {
    id: 531,
    name: "Paramount+",
    url: "https://www.paramountplus.com/ca/",
    color: "#2477ff",
  },
];

/** Normalize at ingestion and when loading older cache/preferences, retaining unknown IDs. */
export function canonicalProviderId(id: number): number {
  return (
    providers.find((p) => p.id === id || p.aliases?.includes(id))?.id ?? id
  );
}

/** Always pair these ORed discovery IDs with the configured watch_region. */
export function discoveryProviderIds(selected: number[]): number[] {
  return [
    ...new Set(
      selected.flatMap((id) => {
        const provider = providers.find(
          (p) => p.id === canonicalProviderId(id),
        );
        return provider ? (provider.aliases ?? [provider.id]) : [];
      }),
    ),
  ];
}

export type Kind = "movie" | "tv";
export type Offer = "flatrate" | "free" | "ads" | "rent" | "buy";
export interface Title {
  id: string;
  tmdbId: number;
  kind: Kind;
  name: string;
  date: string;
  synopsis: string;
  poster: string;
  backdrop: string;
  genres: string[];
  runtime: number | null;
  cast: string[];
  language: string;
  popularity: number;
  tmdb: number | null;
  tmdbVotes: number;
  imdbId: string;
  imdb: number | null;
  imdbVotes: number | null;
  rt: number | null;
  meta: number | null;
  trailer: string;
  offers: { provider: number; type: Offer }[];
  region: string;
  availabilityAt: number;
  added: number;
  detailsAt: number;
  ratingsAt: number;
}
export interface Config {
  region: string;
  tmdb: string;
  omdb: string;
  watchmode?: string;
  providers: number[];
  metadataDays: number;
  availabilityDays: number;
  ratingsDays: number;
  maxTitles: number;
  omdbIndexAllowed?: boolean;
}

import type { Config, Title } from "./types";

export interface Prefs {
  watchlist: string[];
  watched: string[];
  favorites: string[];
  recent: string[];
  rails: string[];
  hidden: string[];
  filters: Record<string, any>;
  setup: boolean;
  scale: number;
  repeatMs: number;
}
export interface Context {
  trending: string[];
  root: HTMLElement;
  page: string;
  titles: Title[];
  config: Config;
  prefs: Prefs;
  selected: string;
  go: (page: string, selected?: string) => void;
  back: () => void;
  returnToPoster: () => void;
  refresh: () => void;
  save: () => Promise<void>;
  notice: (message: string) => void;
  runSync: () => Promise<void>;
  status: string;
  install: () => Promise<void>;
  resetCache: () => Promise<void>;
}

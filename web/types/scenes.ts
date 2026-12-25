export interface SceneIndexEntry {
  date: string;
  locale: string;
  fortuneId: string;
  category: string;
  cow: string;
  think?: boolean;
  styleVersion?: string;
  assetPrefix?: string;
  alt?: string;
}

export interface SceneManifest extends SceneIndexEntry {
  version?: number;
  fortune: string;
  shakeBeat?: number | null;
  frames?: Array<{ index: number; file: string; bytes: number }>;
}

export interface GrowingFilters {
  effectiveLocale: string;
  locales: string[];
  dates: string[];
  cows: string[];
  categories: string[];
  totalInLocale: number;
  showDateFilter: boolean;
  showCowFilter: boolean;
  showCategoryFilter: boolean;
  showSurprise: boolean;
}

export interface AppliedFilters {
  cow: string;
  category: string;
}

export interface SceneSelection {
  scene: SceneIndexEntry | null;
  filters: GrowingFilters;
  matchingScenes: SceneIndexEntry[];
  prevScene: SceneIndexEntry | null;
  nextScene: SceneIndexEntry | null;
  legacyFallback: boolean;
  appliedFilters: AppliedFilters;
}

export interface PlayerState {
  playing: boolean;
  reducedMotion: boolean;
  hasScene: boolean;
  eligible: boolean;
}

export interface PlayerTime {
  elapsedMs: number;
  durationMs: number;
  beatIndex: number;
}

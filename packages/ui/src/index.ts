/**
 * @endpaper/ui — shared components, stores, theming.
 */

export const UI_VERSION = "0.0.0";

// Cover image cache (SPEC §8).
export {
  type CacheLike,
  type CacheStorageLike,
  COVER_CACHE_NAME,
  type CoverCache,
  WebCoverCache,
} from "./covers/coverCache.js";
// Library grid + its pure layout / query-key helpers (SPEC §8, M2-8).
export { CoverImage, type CoverImageProps } from "./library/CoverImage.js";
export { LibraryGrid, type LibraryGridProps } from "./library/LibraryGrid.js";
export { bookQueryKeys, type ListBooksArgs } from "./library/queryKeys.js";
export {
  type BuildRowsOptions,
  buildLibraryRows,
  type CoverRow,
  groupBySeries,
  type HeaderRow,
  type LibraryRow,
} from "./library/sections.js";
export type { LibraryItem } from "./library/types.js";
export {
  applyThemeVars,
  type ResolvedTheme,
  resolveTheme,
  THEME_VARS,
  type ThemeVars,
} from "./theme.js";
export type { ReaderTheme } from "./types.js";

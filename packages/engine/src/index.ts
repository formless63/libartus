/**
 * @libartus/engine — foliate-js/pdf.js hosts, panelizer, sandboxed iframe
 * management. Framework-free: no React, no imports from ui/connectors/data.
 */

export const ENGINE_VERSION = "0.0.0";

export {
  type CreateEngineOptions,
  createEngine,
  PDF_MIME,
} from "./create-engine.js";
export {
  EngineError,
  EngineNotReadyError,
  NotImplementedError,
  PageError,
  type PageErrorCode,
  UnsupportedFormatError,
} from "./errors.js";
export {
  decodeImageBitmap,
  type ImageDecoder,
} from "./foliate/decode-image.js";
export {
  FoliateHost,
  type FoliateHostOptions,
} from "./foliate/foliate-host.js";
export {
  buildRelocation,
  cfiFor,
  compareCfi,
  isCfi,
  type RelocationInput,
  resolveCfi,
  resolveLocator,
} from "./foliate/locator.js";
export {
  type ComicLoader,
  DEFAULT_MAX_PAGE_BYTES,
  type PageProviderOptions,
  providerComicLoader,
  sniffImageType,
} from "./foliate/page-provider.js";
export {
  isPanelHost,
  PanelNavigator,
  type PanelNavigatorDeps,
  type PanelPageSource,
} from "./foliate/panel-nav.js";
export {
  FOLIATE_MIME_EXTENSIONS,
  isComicMime,
  isFoliateMime,
  isPageProvider,
  looksLikeZip,
  readSourceBytes,
  toFoliateFile,
} from "./foliate/source.js";
export {
  DEFAULT_HIGHLIGHT_COLOR,
  highlightColor,
  isSafeColor,
} from "./highlight.js";
export {
  ALGO_VERSION,
  type ImageDataLike,
  PANELIZE_DEFAULTS,
  type PanelizeOptions,
  type PanelizeResult,
  type PanelRect,
  panelCacheKey,
  panelize,
  type ReadingMode,
} from "./panelizer/index.js";
export {
  loadPdfjs,
  PdfHost,
  type PdfHostOptions,
  SAFE_DOCUMENT_PARAMETERS,
} from "./pdf/index.js";
export {
  assertNoInternalSubset,
  CONTENT_SANDBOX,
  type ContentPolicyOptions,
  contentSecurityPolicy,
  findUnsandboxedIframes,
  guardBookResources,
  guardedContentType,
  hardenIframe,
  injectContentSecurityPolicy,
  installSandboxGuard,
  isContentSandbox,
  isSandboxGuarded,
  LOCAL_ONLY_CSP,
  REMOTE_ALLOWED_CSP,
  toGuardedContentUrl,
} from "./sandbox/index.js";
export type * from "./types.js";
export {
  type Archive,
  ArchiveBudget,
  type ArchiveEntry,
  ArchiveError,
  type ArchiveErrorCode,
  type ArchiveLimits,
  assertSafeEntryPath,
  DEFAULT_ARCHIVE_LIMITS,
  isDirectoryEntry,
  isSafeEntryPath,
  openArchive,
  RATIO_FLOOR_BYTES,
  repackArchive,
  scanArchive,
} from "./zip/index.js";

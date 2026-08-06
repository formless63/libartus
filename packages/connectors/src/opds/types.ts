/**
 * OPDS 1.2 (Atom) typed feed model — SPEC §6.2.
 * Pure data shapes; no parsing logic lives here.
 */

/** Well-known OPDS acquisition relation prefix (rel values may extend past the base). */
export const OPDS_ACQUISITION_REL_PREFIX = "http://opds-spec.org/acquisition";

/** Cover / thumbnail image relations. */
export const OPDS_IMAGE_REL = "http://opds-spec.org/image";
export const OPDS_IMAGE_THUMBNAIL_REL = "http://opds-spec.org/image/thumbnail";

/** OpenSearch description document relation (search discovery), SPEC §6.2. */
export const OPENSEARCH_DESCRIPTION_TYPE =
  "application/opensearchdescription+xml";

export interface OpdsAuthor {
  name?: string;
  uri?: string;
  email?: string;
}

export interface OpdsCategory {
  term?: string;
  label?: string;
  scheme?: string;
}

/**
 * A single <link>. `rel` and `href` are the only fields OPDS 1.2 requires;
 * everything else is optional and feeds in the wild omit it freely.
 */
export interface OpdsLink {
  rel: string;
  href: string;
  type?: string;
  title?: string;
  /** opds:facetGroup, when this link is a facet. */
  facetGroup?: string;
  /** opds:activeFacet="true" on the currently-selected facet link. */
  activeFacet?: boolean;
  /** pse:count, when present on an OPDS-PSE (page streaming) acquisition link. */
  pseCount?: number;
  /** pse:lastRead, when present (OPDS-PSE v1.2). */
  pseLastRead?: number;
}

/** A link whose rel identifies it as an OPDS acquisition link. */
export interface OpdsAcquisitionLink extends OpdsLink {
  /** Suffix after the acquisition base rel, e.g. "borrow", "buy", "open-access", "" for the bare rel. */
  acquisitionKind: string;
}

export interface OpdsEntry {
  id?: string;
  title?: string;
  updated?: string;
  published?: string;
  summary?: string;
  content?: string;
  language?: string;
  publisher?: string;
  issued?: string;
  identifier?: string;
  authors: OpdsAuthor[];
  contributors: OpdsAuthor[];
  categories: OpdsCategory[];
  links: OpdsLink[];
  acquisitionLinks: OpdsAcquisitionLink[];
  coverUrl?: string;
  thumbnailUrl?: string;
}

export interface OpdsPagination {
  self?: string;
  first?: string;
  prev?: string;
  next?: string;
  last?: string;
}

export interface OpdsFeed {
  id?: string;
  title?: string;
  updated?: string;
  icon?: string;
  authors: OpdsAuthor[];
  links: OpdsLink[];
  entries: OpdsEntry[];
  pagination: OpdsPagination;
  /** href of a rel="search" link with an OpenSearch description type, when present. */
  searchDescriptionUrl?: string;
  /** Distinct opds:facetGroup names discovered among this feed's links. */
  facetGroups: string[];
}

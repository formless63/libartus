/**
 * OPDS 2.0 (JSON) wire shapes — SPEC §6.3.
 *
 * OPDS 2.0 builds on the Readium Web Publication Manifest: a catalog is a JSON
 * object with `metadata`, `links`, and any of `navigation`, `publications`,
 * `groups`, `facets`. Fields are widely optional and several (title, author,
 * series, subject) are polymorphic in the wild — hence the permissive shapes
 * here; `parse.ts` normalizes them.
 */

/** The OPDS 2.0 catalog content-type used for content-type routing (§6.3). */
export const OPDS2_MEDIA_TYPE = "application/opds+json";
/** Publication (single Readium manifest) content-type. */
export const OPDS2_PUBLICATION_MEDIA_TYPE = "application/opds-publication+json";

/** A localizable string: a plain string or a BCP-47 → string map. */
export type Opds2LocalizedString =
  | string
  | { [languageTag: string]: string | undefined };

/** A contributor: a bare name, an object, or a list of either. */
export type Opds2Contributor =
  | string
  | { name?: Opds2LocalizedString; sortAs?: string; identifier?: string }
  | Array<string | { name?: Opds2LocalizedString }>;

export interface Opds2Link {
  href?: string;
  /** OPDS 2.0 `rel` may be a single value or an array. */
  rel?: string | string[];
  type?: string;
  title?: string;
  /** `true` when `href` is a URI Template (e.g. a search endpoint). */
  templated?: boolean;
  /** Extension bag: OPDS-PSE `count`, indirect acquisition, etc. */
  properties?: {
    count?: number;
    numberOfItems?: number;
    [key: string]: unknown;
  };
}

export interface Opds2Metadata {
  "@type"?: string;
  title?: Opds2LocalizedString;
  identifier?: string;
  author?: Opds2Contributor;
  numberOfItems?: number;
  belongsTo?: {
    series?:
      | string
      | { name?: Opds2LocalizedString; position?: number }
      | Array<string | { name?: Opds2LocalizedString; position?: number }>;
  };
  [key: string]: unknown;
}

export interface Opds2Publication {
  metadata?: Opds2Metadata;
  links?: Opds2Link[];
  images?: Opds2Link[];
}

export interface Opds2Group {
  metadata?: Opds2Metadata;
  links?: Opds2Link[];
  navigation?: Opds2Link[];
  publications?: Opds2Publication[];
}

export interface Opds2Feed {
  metadata?: Opds2Metadata;
  links?: Opds2Link[];
  navigation?: Opds2Link[];
  publications?: Opds2Publication[];
  groups?: Opds2Group[];
  facets?: Opds2Group[];
}

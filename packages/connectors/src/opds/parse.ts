/**
 * OPDS 1.2 (Atom) parser — SPEC §6.2.
 *
 * Pure: XML string in, typed `OpdsFeed` out. No network calls, no I/O.
 * Namespaces are handled defensively (`removeNSPrefix`): a feed that mixes
 * `dc:`/`opds:`/`atom:` prefixes inconsistently, or uses different prefix
 * names for the same URI, still parses — we key off local element/attribute
 * names, not namespace URIs. Unknown elements are ignored, never fatal.
 */
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { OpdsParseError } from "./errors.js";
import {
  OPDS_ACQUISITION_REL_PREFIX,
  OPDS_IMAGE_REL,
  OPDS_IMAGE_THUMBNAIL_REL,
  OPENSEARCH_DESCRIPTION_TYPE,
  type OpdsAcquisitionLink,
  type OpdsAuthor,
  type OpdsCategory,
  type OpdsEntry,
  type OpdsFeed,
  type OpdsLink,
  type OpdsPagination,
} from "./types.js";

// biome-ignore lint/suspicious/noExplicitAny: fast-xml-parser output is untyped JSON-shaped data by design.
type XmlNode = any;

const ARRAY_TAGS = new Set([
  "entry",
  "link",
  "author",
  "contributor",
  "category",
]);

const parserOptions = {
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  // Keep tag text as strings: an all-digits title or id (e.g. "1984") must not
  // silently become a JS number.
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  // fast-xml-parser only decodes numeric character references (e.g. "&#8212;")
  // when this is on; real-world feeds use them (and stray named HTML entities)
  // even though strict XML only guarantees amp/lt/gt/apos/quot.
  htmlEntities: true,
  isArray: (name: string) => ARRAY_TAGS.has(name),
};

// Matches an XML DOCTYPE declaration (`<!DOCTYPE ...>`), with or without an
// internal subset. OPDS/Atom feeds have no legitimate use for one — real
// catalog software never emits it. fast-xml-parser v5.10.1 caps a single
// expanded entity value at 100k chars by default but leaves the *total*
// number of expansions (`maxTotalExpansions`) unbounded (Infinity) unless a
// caller supplies an explicit `processEntities` config, so a DOCTYPE's
// internal-subset `<!ENTITY>` declarations are a billion-laughs-style
// expansion vector on otherwise-untrusted feed bodies. Rejecting any feed
// that carries a DOCTYPE at all — rather than trying to size a "safe" bound —
// removes the vector outright and doesn't touch decoding of standard
// predefined/HTML/numeric entities (`&amp;`, `&#8212;`, ...), none of which
// require a DOCTYPE.
const DOCTYPE_PATTERN = /<!DOCTYPE\b/i;

function asArray<T = XmlNode>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function attr(node: XmlNode, name: string): string | undefined {
  if (node === null || typeof node !== "object") return undefined;
  const raw = node[`@_${name}`];
  return raw === undefined || raw === null ? undefined : String(raw);
}

/** Flattens an element's text content, including nested (e.g. xhtml) structure. Ignores attributes. */
function textOf(node: XmlNode): string | undefined {
  if (node === undefined || node === null) return undefined;
  if (typeof node === "string") {
    const trimmed = node.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof node === "number" || typeof node === "boolean")
    return String(node);
  if (Array.isArray(node)) {
    const parts = node.map(textOf).filter((s): s is string => Boolean(s));
    return parts.length > 0 ? parts.join(" ") : undefined;
  }
  if (typeof node === "object") {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(
      node as Record<string, unknown>,
    )) {
      if (key.startsWith("@_")) continue;
      const t = textOf(value);
      if (t) parts.push(t);
    }
    return parts.length > 0 ? parts.join(" ") : undefined;
  }
  return undefined;
}

function parseLink(raw: XmlNode): OpdsLink {
  const rel = attr(raw, "rel") ?? "alternate"; // Atom default when rel is omitted.
  const href = attr(raw, "href") ?? "";
  const link: OpdsLink = { rel, href };

  const type = attr(raw, "type");
  if (type) link.type = type;
  const title = attr(raw, "title");
  if (title) link.title = title;
  const facetGroup = attr(raw, "facetGroup");
  if (facetGroup) link.facetGroup = facetGroup;
  const activeFacetRaw = attr(raw, "activeFacet");
  if (activeFacetRaw !== undefined)
    link.activeFacet = activeFacetRaw.toLowerCase() === "true";

  const pseCount = parseOptionalInt(attr(raw, "count"));
  if (pseCount !== undefined) link.pseCount = pseCount;
  const pseLastRead = parseOptionalInt(attr(raw, "lastRead"));
  if (pseLastRead !== undefined) link.pseLastRead = pseLastRead;

  return link;
}

function parseOptionalInt(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function classifyAcquisition(link: OpdsLink): OpdsAcquisitionLink | undefined {
  // Case-insensitive prefix match: real-world feeds don't always match the spec's casing exactly.
  if (
    !link.rel
      .toLowerCase()
      .startsWith(OPDS_ACQUISITION_REL_PREFIX.toLowerCase())
  )
    return undefined;
  const rest = link.rel.slice(OPDS_ACQUISITION_REL_PREFIX.length);
  const acquisitionKind = rest.startsWith("/") ? rest.slice(1) : rest;
  return { ...link, acquisitionKind };
}

function isImageLink(link: OpdsLink): boolean {
  return link.rel.toLowerCase() === OPDS_IMAGE_REL.toLowerCase();
}

function isThumbnailLink(link: OpdsLink): boolean {
  return link.rel.toLowerCase() === OPDS_IMAGE_THUMBNAIL_REL.toLowerCase();
}

function isSearchDescriptionLink(link: OpdsLink): boolean {
  if (link.rel.toLowerCase() !== "search") return false;
  return (
    link.type === undefined ||
    link.type.toLowerCase().includes("opensearchdescription")
  );
}

function parseAuthorLike(raw: XmlNode): OpdsAuthor {
  if (typeof raw === "string") {
    const name = raw.trim();
    return name ? { name } : {};
  }
  const out: OpdsAuthor = {};
  const name = textOf(raw?.name);
  if (name) out.name = name;
  const uri = textOf(raw?.uri);
  if (uri) out.uri = uri;
  const email = textOf(raw?.email);
  if (email) out.email = email;
  return out;
}

function parseCategory(raw: XmlNode): OpdsCategory {
  const out: OpdsCategory = {};
  const term = attr(raw, "term");
  if (term) out.term = term;
  const label = attr(raw, "label");
  if (label) out.label = label;
  const scheme = attr(raw, "scheme");
  if (scheme) out.scheme = scheme;
  return out;
}

function pickRelHref(links: OpdsLink[], ...rels: string[]): string | undefined {
  const wanted = new Set(rels.map((r) => r.toLowerCase()));
  return links.find((l) => wanted.has(l.rel.toLowerCase()))?.href;
}

function derivePagination(links: OpdsLink[]): OpdsPagination {
  const pagination: OpdsPagination = {};
  const self = pickRelHref(links, "self");
  if (self) pagination.self = self;
  const first = pickRelHref(links, "first");
  if (first) pagination.first = first;
  const prev = pickRelHref(links, "prev", "previous");
  if (prev) pagination.prev = prev;
  const next = pickRelHref(links, "next");
  if (next) pagination.next = next;
  const last = pickRelHref(links, "last");
  if (last) pagination.last = last;
  return pagination;
}

function parseEntry(raw: XmlNode): OpdsEntry {
  const links = asArray(raw.link).map(parseLink);
  const acquisitionLinks = links
    .map(classifyAcquisition)
    .filter((l): l is OpdsAcquisitionLink => l !== undefined);
  const coverUrl = links.find(isImageLink)?.href;
  const thumbnailUrl = links.find(isThumbnailLink)?.href;

  const authors = asArray(raw.author).map(parseAuthorLike);
  // Some feeds carry authorship as Dublin Core `dc:creator` instead of (or alongside) atom:author.
  if (authors.length === 0) {
    const creator = textOf(raw.creator);
    if (creator) authors.push({ name: creator });
  }

  const entry: OpdsEntry = {
    authors,
    contributors: asArray(raw.contributor).map(parseAuthorLike),
    categories: asArray(raw.category).map(parseCategory),
    links,
    acquisitionLinks,
  };

  const id = textOf(raw.id);
  if (id) entry.id = id;
  const title = textOf(raw.title);
  if (title) entry.title = title;
  const updated = textOf(raw.updated);
  if (updated) entry.updated = updated;
  const published = textOf(raw.published);
  if (published) entry.published = published;
  const summary = textOf(raw.summary);
  if (summary) entry.summary = summary;
  const content = textOf(raw.content);
  if (content) entry.content = content;
  const language = textOf(raw.language);
  if (language) entry.language = language;
  const publisher = textOf(raw.publisher);
  if (publisher) entry.publisher = publisher;
  const issued = textOf(raw.issued);
  if (issued) entry.issued = issued;
  const identifier = textOf(raw.identifier);
  if (identifier) entry.identifier = identifier;
  if (coverUrl) entry.coverUrl = coverUrl;
  if (thumbnailUrl) entry.thumbnailUrl = thumbnailUrl;

  return entry;
}

/**
 * Parses an OPDS 1.2 (Atom) feed document into a typed `OpdsFeed`.
 * Throws `OpdsParseError` if `xml` is not well-formed XML or has no root `<feed>`.
 */
export function parseOpdsFeed(xml: string): OpdsFeed {
  // Reject any DOCTYPE before the string ever reaches fast-xml-parser — see
  // DOCTYPE_PATTERN above for why.
  if (DOCTYPE_PATTERN.test(xml)) {
    throw new OpdsParseError(
      "Failed to parse OPDS feed: DOCTYPE declarations are not allowed (entity-expansion risk)",
    );
  }

  // fast-xml-parser's XMLParser.parse() is best-effort and won't throw on
  // malformed input (e.g. unclosed tags) — validate well-formedness explicitly first.
  const validation = XMLValidator.validate(xml);
  if (validation !== true) {
    throw new OpdsParseError(
      `Failed to parse OPDS feed: malformed XML — ${validation.err.msg}`,
      {
        cause: validation.err,
      },
    );
  }

  let doc: XmlNode;
  try {
    doc = new XMLParser(parserOptions).parse(xml);
  } catch (cause) {
    throw new OpdsParseError("Failed to parse OPDS feed: malformed XML", {
      cause,
    });
  }

  const feedNode = doc?.feed;
  if (
    feedNode === undefined ||
    feedNode === null ||
    typeof feedNode !== "object"
  ) {
    throw new OpdsParseError(
      "Failed to parse OPDS feed: missing root <feed> element",
    );
  }

  const links = asArray(feedNode.link).map(parseLink);
  const facetGroups = [
    ...new Set(
      links.map((l) => l.facetGroup).filter((g): g is string => Boolean(g)),
    ),
  ];

  const feed: OpdsFeed = {
    authors: asArray(feedNode.author).map(parseAuthorLike),
    links,
    entries: asArray(feedNode.entry).map(parseEntry),
    pagination: derivePagination(links),
    facetGroups,
  };

  const id = textOf(feedNode.id);
  if (id) feed.id = id;
  const title = textOf(feedNode.title);
  if (title) feed.title = title;
  const updated = textOf(feedNode.updated);
  if (updated) feed.updated = updated;
  const icon = textOf(feedNode.icon);
  if (icon) feed.icon = icon;
  const searchDescriptionUrl = links.find(isSearchDescriptionLink)?.href;
  if (searchDescriptionUrl) feed.searchDescriptionUrl = searchDescriptionUrl;

  return feed;
}

// Re-exported for callers that want to classify/query links without re-parsing.
export { OPENSEARCH_DESCRIPTION_TYPE };

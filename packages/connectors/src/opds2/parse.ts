/**
 * OPDS 2.0 (JSON) parser — SPEC §6.3.
 *
 * Pure: JSON string (or already-parsed object) in, common-model `Catalog`
 * (§6.1) out. No network, no I/O. OPDS 2.0 feeds are messy the same way Atom
 * ones are — polymorphic title/author/series, single-vs-array `rel`, localized
 * strings — so every accessor is defensive and unknown members are ignored,
 * never fatal.
 */

import type {
  Acquisition,
  Catalog,
  Entry,
  NavLink,
  Pagination,
} from "../model.js";
import { OpdsParseError } from "../opds/errors.js";
import type {
  Opds2Contributor,
  Opds2Feed,
  Opds2Group,
  Opds2Link,
  Opds2LocalizedString,
  Opds2Metadata,
  Opds2Publication,
} from "./types.js";

const ACQUISITION_REL_PREFIX = "http://opds-spec.org/acquisition";
const IMAGE_REL_PREFIX = "http://opds-spec.org/image";
// OPDS-PSE page-streaming relation (§6.4). Present on comics servers (Kavita/
// Komga/Komf). We surface it as a `stream-pages` acquisition but don't stream.
const PSE_STREAM_REL = "http://vaemendis.net/opds-pse/stream";

function rels(link: Opds2Link): string[] {
  if (link.rel === undefined) return [];
  return Array.isArray(link.rel) ? link.rel : [link.rel];
}

function hasRel(link: Opds2Link, ...wanted: string[]): boolean {
  const set = new Set(wanted.map((r) => r.toLowerCase()));
  return rels(link).some((r) => set.has(r.toLowerCase()));
}

function localized(
  value: Opds2LocalizedString | undefined,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") {
    const t = value.trim();
    return t.length > 0 ? t : undefined;
  }
  // Language map: prefer a value, in insertion order, ignoring empties.
  for (const v of Object.values(value)) {
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return undefined;
}

function contributorNames(value: Opds2Contributor | undefined): string[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  const names: string[] = [];
  for (const c of list) {
    if (typeof c === "string") {
      const t = c.trim();
      if (t) names.push(t);
    } else {
      const name = localized(c?.name);
      if (name) names.push(name);
    }
  }
  return names;
}

function seriesOf(meta: Opds2Metadata | undefined): {
  series?: string;
  seriesIndex?: number;
} {
  const belongs = meta?.belongsTo?.series;
  if (belongs === undefined || belongs === null) return {};
  const first = Array.isArray(belongs) ? belongs[0] : belongs;
  if (first === undefined) return {};
  if (typeof first === "string") {
    const name = first.trim();
    return name ? { series: name } : {};
  }
  const out: { series?: string; seriesIndex?: number } = {};
  const name = localized(first.name);
  if (name) out.series = name;
  if (typeof first.position === "number" && Number.isFinite(first.position))
    out.seriesIndex = first.position;
  return out;
}

function acquisitionsOf(pub: Opds2Publication): Acquisition[] {
  const out: Acquisition[] = [];
  for (const link of pub.links ?? []) {
    if (!link.href) continue;
    const isPse = hasRel(link, PSE_STREAM_REL);
    const isAcq = rels(link).some((r) =>
      r.toLowerCase().startsWith(ACQUISITION_REL_PREFIX.toLowerCase()),
    );
    if (!isPse && !isAcq) continue;
    const pseCount = link.properties?.count ?? link.properties?.numberOfItems;
    const type: Acquisition["type"] =
      isPse || link.templated || pseCount !== undefined
        ? "stream-pages"
        : "download";
    const acq: Acquisition = {
      type,
      mime: link.type ?? "",
      url: link.href,
    };
    if (type === "stream-pages" && typeof pseCount === "number")
      acq.pseCount = pseCount;
    out.push(acq);
  }
  return out;
}

function coverOf(pub: Opds2Publication): string | undefined {
  // Prefer the dedicated `images` array; fall back to an image-rel link.
  const img = (pub.images ?? []).find((l) => Boolean(l.href));
  if (img?.href) return img.href;
  const link = (pub.links ?? []).find(
    (l) =>
      Boolean(l.href) &&
      rels(l).some((r) =>
        r.toLowerCase().startsWith(IMAGE_REL_PREFIX.toLowerCase()),
      ),
  );
  return link?.href;
}

function toEntry(pub: Opds2Publication): Entry {
  const meta = pub.metadata ?? {};
  const acquisitions = acquisitionsOf(pub);
  const { series, seriesIndex } = seriesOf(meta);
  const entry: Entry = {
    id: meta.identifier ?? acquisitions[0]?.url ?? localized(meta.title) ?? "",
    title: localized(meta.title) ?? "",
    authors: contributorNames(meta.author),
    acquisitions,
  };
  if (series) entry.series = series;
  if (seriesIndex !== undefined) entry.seriesIndex = seriesIndex;
  const cover = coverOf(pub);
  if (cover) entry.coverUrl = cover;
  return entry;
}

function toNavLink(link: Opds2Link): NavLink | undefined {
  if (!link.href) return undefined;
  const nav: NavLink = { title: link.title ?? "", href: link.href };
  const rel = rels(link)[0];
  if (rel) nav.rel = rel;
  if (link.type) nav.type = link.type;
  return nav;
}

function paginationOf(links: Opds2Link[]): Pagination {
  const out: Pagination = {};
  const pick = (...wanted: string[]): string | undefined =>
    links.find((l) => l.href && hasRel(l, ...wanted))?.href;
  const self = pick("self");
  if (self) out.self = self;
  const first = pick("first");
  if (first) out.first = first;
  const prev = pick("previous", "prev");
  if (prev) out.prev = prev;
  const next = pick("next");
  if (next) out.next = next;
  const last = pick("last");
  if (last) out.last = last;
  return out;
}

function searchUrlOf(links: Opds2Link[]): string | undefined {
  return links.find((l) => l.href && hasRel(l, "search"))?.href;
}

function collectNavigation(feed: Opds2Feed): NavLink[] {
  const nav: NavLink[] = [];
  const push = (links: Opds2Link[] | undefined) => {
    for (const l of links ?? []) {
      const n = toNavLink(l);
      if (n) nav.push(n);
    }
  };
  push(feed.navigation);
  for (const group of feed.groups ?? []) push(group.navigation);
  return nav;
}

function collectPublications(feed: Opds2Feed): Entry[] {
  const entries: Entry[] = [];
  for (const pub of feed.publications ?? []) entries.push(toEntry(pub));
  for (const group of feed.groups ?? [])
    for (const pub of group.publications ?? []) entries.push(toEntry(pub));
  return entries;
}

/**
 * Parses an OPDS 2.0 document (JSON string or pre-parsed object) into the
 * common §6.1 `Catalog`. Throws `OpdsParseError` on invalid JSON or a body that
 * is not an OPDS-shaped object.
 */
export function parseOpds2Feed(input: string | unknown): Catalog {
  let doc: unknown;
  if (typeof input === "string") {
    try {
      doc = JSON.parse(input);
    } catch (cause) {
      throw new OpdsParseError("Failed to parse OPDS 2.0 feed: invalid JSON", {
        cause,
      });
    }
  } else {
    doc = input;
  }

  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    throw new OpdsParseError(
      "Failed to parse OPDS 2.0 feed: body is not an OPDS 2.0 catalog object",
    );
  }

  const feed = doc as Opds2Feed;
  // An OPDS 2.0 catalog must have at least `links`; anything else is not a feed.
  if (!Array.isArray(feed.links)) {
    throw new OpdsParseError(
      "Failed to parse OPDS 2.0 feed: missing `links` array",
    );
  }

  const links = feed.links;
  const catalog: Catalog = {
    entries: collectPublications(feed),
    navigation: collectNavigation(feed),
    pagination: paginationOf(links),
  };
  const id = feed.metadata?.identifier;
  if (id) catalog.id = id;
  const title = localized(feed.metadata?.title);
  if (title) catalog.title = title;
  const search = searchUrlOf(links);
  if (search) catalog.searchUrl = search;
  return catalog;
}

export type { Opds2Feed, Opds2Group };

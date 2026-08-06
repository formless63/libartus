/**
 * OPDS 1.2 (Atom) → common model (SPEC §6.1) mapping.
 *
 * The Atom parser (`parse.ts`) produces a faithful `OpdsFeed`; this projects it
 * onto the shared `Catalog`/`Entry`/`Acquisition` shape that the UI and the
 * OPDS 2.0 / Kavita connectors also target. Pure: no network, no I/O.
 */
import type {
  Acquisition,
  Catalog,
  Entry,
  NavLink,
  Pagination,
} from "../model.js";
import type { OpdsEntry, OpdsFeed, OpdsLink } from "./types.js";

function authorNames(entry: OpdsEntry): string[] {
  return entry.authors
    .map((a) => a.name?.trim())
    .filter((n): n is string => Boolean(n));
}

function acquisitionsOf(entry: OpdsEntry): Acquisition[] {
  return entry.acquisitionLinks.map((link) => {
    // A `pse:count` on the link means the server offers page-by-page streaming
    // (OPDS-PSE, §6.4) — surface it as `stream-pages`; everything else is a
    // whole-file download.
    const type: Acquisition["type"] =
      link.pseCount !== undefined ? "stream-pages" : "download";
    const acq: Acquisition = { type, mime: link.type ?? "", url: link.href };
    if (link.pseCount !== undefined) acq.pseCount = link.pseCount;
    // pse:lastRead (v1.2) — carry it through so a PageProvider can resume (§6.4).
    if (link.pseLastRead !== undefined) acq.pseLastRead = link.pseLastRead;
    return acq;
  });
}

/** A non-acquisition, non-image link that leads to a sub-catalog. */
function navHref(entry: OpdsEntry): OpdsLink | undefined {
  return entry.links.find(
    (l) =>
      !l.rel.toLowerCase().startsWith("http://opds-spec.org/acquisition") &&
      !l.rel.toLowerCase().startsWith("http://opds-spec.org/image") &&
      l.href.length > 0,
  );
}

function toEntry(entry: OpdsEntry): Entry {
  const acquisitions = acquisitionsOf(entry);
  const out: Entry = {
    id: entry.id ?? acquisitions[0]?.url ?? entry.title ?? "",
    title: entry.title ?? "",
    authors: authorNames(entry),
    acquisitions,
  };
  const cover = entry.coverUrl ?? entry.thumbnailUrl;
  if (cover) out.coverUrl = cover;
  return out;
}

function toNavLink(entry: OpdsEntry, link: OpdsLink): NavLink {
  const nav: NavLink = {
    title: entry.title ?? link.title ?? "",
    href: link.href,
  };
  if (link.rel) nav.rel = link.rel;
  if (link.type) nav.type = link.type;
  return nav;
}

function toPagination(p: OpdsFeed["pagination"]): Pagination {
  const out: Pagination = {};
  if (p.self) out.self = p.self;
  if (p.first) out.first = p.first;
  if (p.prev) out.prev = p.prev;
  if (p.next) out.next = p.next;
  if (p.last) out.last = p.last;
  return out;
}

/** Projects a parsed OPDS 1.2 feed onto the common §6.1 `Catalog`. */
export function opdsFeedToCatalog(feed: OpdsFeed): Catalog {
  const entries: Entry[] = [];
  const navigation: NavLink[] = [];

  for (const entry of feed.entries) {
    if (entry.acquisitionLinks.length > 0) {
      entries.push(toEntry(entry));
      continue;
    }
    // Navigation entry: leads to a sub-catalog, carries no acquisition.
    const link = navHref(entry);
    if (link) navigation.push(toNavLink(entry, link));
  }

  const catalog: Catalog = {
    entries,
    navigation,
    pagination: toPagination(feed.pagination),
  };
  if (feed.id) catalog.id = feed.id;
  if (feed.title) catalog.title = feed.title;
  if (feed.searchDescriptionUrl) catalog.searchUrl = feed.searchDescriptionUrl;
  return catalog;
}

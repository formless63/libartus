/**
 * §13 M1 — the reader opens a real-world epub, not just the synthetic fixture.
 *
 * `fixtures/external/` is gitignored and populated by
 * `bash scripts/fetch-fixtures.sh`; every test here skips when it is absent so
 * CI without network stays green.
 */

import { existsSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FoliateHost } from "../src/foliate/foliate-host.js";
import { type DomHandle, installDom } from "./dom.js";
import { EPUB_MIME } from "./fixtures.js";

const PG11 = new URL(
  "../../../fixtures/external/pg11-alice.epub",
  import.meta.url,
);
const present = existsSync(PG11);

let dom: DomHandle;

beforeAll(() => {
  dom = installDom();
});

afterAll(() => {
  dom.restore();
});

describe.skipIf(!present)(
  "fixtures/external/pg11-alice.epub (real-world)",
  () => {
    it("opens with metadata, sections, and a resolvable TOC", async () => {
      const host = new FoliateHost({ mime: EPUB_MIME });
      const handle = await host.open(new Uint8Array(readFileSync(PG11)));

      expect(handle.title).toMatch(/Alice/i);
      expect(handle.sectionCount).toBeGreaterThan(1);
      expect(handle.toc.length).toBeGreaterThan(0);
      await host.close();
    });
  },
);

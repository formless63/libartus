/**
 * A tiny multi-page PDF, built byte by byte.
 *
 * `fixtures/` is read-only and ships no PDF, so the PDF tests synthesise one.
 * Hand-writing the file (rather than pulling in a PDF-writing dependency) keeps
 * the engine's dependency surface to pdf.js and makes the document's exact
 * shape — page count, page sizes, metadata, outline — part of the test.
 */

/** Objects are 1-indexed in generation order; `n` is the object number. */
interface PdfObject {
  readonly n: number;
  readonly body: string;
}

/** Assemble numbered objects into a valid PDF with a correct xref table. */
function assemble(objects: readonly PdfObject[], trailer: string): Uint8Array {
  const header = "%PDF-1.7\n%âãÏÓ\n";
  const chunks: string[] = [header];
  const offsets = new Map<number, number>();
  let offset = header.length;

  for (const object of objects) {
    const text = `${object.n} 0 obj\n${object.body}\nendobj\n`;
    offsets.set(object.n, offset);
    chunks.push(text);
    offset += text.length;
  }

  const size = objects.length + 1;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) {
    xref += `${String(offsets.get(n) ?? 0).padStart(10, "0")} 00000 n \n`;
  }
  const startxref = offset;
  chunks.push(xref, `trailer\n<< /Size ${size} ${trailer} >>\n`);
  chunks.push(`startxref\n${startxref}\n%%EOF\n`);

  // Latin-1: the binary comment line and any high bytes must survive as single
  // bytes, which a UTF-8 encode would not preserve.
  const text = chunks.join("");
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

export interface PdfFixtureOptions {
  readonly pageCount?: number;
  readonly title?: string;
  readonly author?: string;
  readonly language?: string;
  /** `[width, height]` in points, per page index; last entry repeats. */
  readonly pageSizes?: readonly (readonly [number, number])[];
  /** Add a two-entry outline pointing at the first and last page. */
  readonly outline?: boolean;
}

/** Build a synthetic PDF. Page `i` renders the text `Page i`. */
export function makePdf(options: PdfFixtureOptions = {}): Uint8Array {
  const pageCount = options.pageCount ?? 3;
  const sizes = options.pageSizes ?? [[200, 300]];
  const objects: PdfObject[] = [];

  // 1 catalog, 2 pages tree, then page objects, then content streams, then the
  // font, then info, then (optionally) the outline.
  const firstPage = 3;
  const firstContent = firstPage + pageCount;
  const fontObject = firstContent + pageCount;
  const infoObject = fontObject + 1;
  const outlineRoot = infoObject + 1;

  objects.push({
    n: 1,
    body: `<< /Type /Catalog /Pages 2 0 R /Lang (${options.language ?? "en-GB"})${
      options.outline ? ` /Outlines ${outlineRoot} 0 R` : ""
    } >>`,
  });

  const kids = Array.from(
    { length: pageCount },
    (_, i) => `${firstPage + i} 0 R`,
  ).join(" ");
  objects.push({
    n: 2,
    body: `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`,
  });

  for (let i = 0; i < pageCount; i++) {
    const size = sizes[Math.min(i, sizes.length - 1)] as readonly [
      number,
      number,
    ];
    objects.push({
      n: firstPage + i,
      body:
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size[0]} ${size[1]}] ` +
        `/Resources << /Font << /F1 ${fontObject} 0 R >> >> ` +
        `/Contents ${firstContent + i} 0 R >>`,
    });
  }

  for (let i = 0; i < pageCount; i++) {
    const stream = `BT /F1 18 Tf 20 100 Td (Page ${i + 1}) Tj ET`;
    objects.push({
      n: firstContent + i,
      body: `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    });
  }

  objects.push({
    n: fontObject,
    body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  });
  objects.push({
    n: infoObject,
    body: `<< /Title (${options.title ?? "Minimal PDF"}) /Author (${
      options.author ?? "Endpaper Tests"
    }) >>`,
  });

  if (options.outline) {
    const first = outlineRoot + 1;
    const last = outlineRoot + 2;
    objects.push({
      n: outlineRoot,
      body: `<< /Type /Outlines /First ${first} 0 R /Last ${last} 0 R /Count 2 >>`,
    });
    objects.push({
      n: first,
      body:
        `<< /Title (Start) /Parent ${outlineRoot} 0 R /Next ${last} 0 R ` +
        `/Dest [${firstPage} 0 R /Fit] >>`,
    });
    objects.push({
      n: last,
      body:
        `<< /Title (End) /Parent ${outlineRoot} 0 R /Prev ${first} 0 R ` +
        `/Dest [${firstPage + pageCount - 1} 0 R /Fit] >>`,
    });
  }

  return assemble(objects, `/Root 1 0 R /Info ${infoObject} 0 R`);
}

/** The same bytes as a `File`, for `open()` paths that sniff name and type. */
export function makePdfFile(options?: PdfFixtureOptions): File {
  const bytes = makePdf(options);
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return new File([buffer], "synthetic.pdf", { type: "application/pdf" });
}

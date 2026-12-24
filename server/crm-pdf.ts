// Small hand-built PDF writer for CRM quotes. No third-party packages.
// Text uses the standard PDF Helvetica fonts with WinAnsi text strings.
import type { CrmQuote } from "../shared/crm.ts";

export type QuotePdfContact = {
  name: string;
  email: string;
  phone: string;
  address: string;
};

export type QuotePdfInput = {
  workspaceName: string;
  quote: CrmQuote;
  contact: QuotePdfContact | null;
  generatedAt: number;
};

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 48;
const LINE_HEIGHT = 14;
const MAX_LINES_PER_PAGE = 48;

function money(minor: number, currency: string): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${sign}${currency} ${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

function dateText(value: string | null): string {
  if (!value) return "—";
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return value;
  return new Date(parsed).toISOString().slice(0, 10);
}

function stampText(ms: number): string {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return "";
  return `${date.toISOString().slice(0, 10)} ${date.toISOString().slice(11, 16)} UTC`;
}

/** PDF strings use WinAnsi; replace characters outside Latin-1 with a safe fallback. */
function pdfText(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrap(value: string, width = 92): string[] {
  const text = value.trim();
  if (!text) return [];
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = "";
    for (const word of words) {
      if (!line) {
        line = word;
      } else if (line.length + word.length + 1 <= width) {
        line = `${line} ${word}`;
      } else {
        lines.push(line);
        line = word;
      }
      while (line.length > width) {
        lines.push(line.slice(0, width));
        line = line.slice(width);
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

type PdfLine = { text: string; bold?: boolean; size?: number };

function buildLines(input: QuotePdfInput): PdfLine[] {
  const { quote, contact, workspaceName } = input;
  const currency = quote.currency || "ZAR";
  const lines: PdfLine[] = [];
  const push = (text: string, bold = false, size = 10) => {
    lines.push({ text, bold, size });
  };
  push(workspaceName || quote.workspaceId, true, 15);
  push(`Quote ${quote.number}`, true, 13);
  push(`Status: ${quote.status}`);
  push(`Created: ${stampText(quote.createdAt)}`);
  push(`Valid until: ${dateText(quote.validUntil)}`);
  push("");
  push("Subject", true, 11);
  for (const line of wrap(quote.subject)) push(line);

  push("");
  push("Person", true, 11);
  if (contact) {
    if (contact.name) push(contact.name);
    if (contact.email) push(contact.email);
    if (contact.phone) push(contact.phone);
    for (const line of wrap(contact.address)) push(line);
  } else {
    push("—");
  }

  push("");
  push("Lead", true, 11);
  for (const line of wrap(quote.leadTitle || "—")) push(line);
  if (quote.companyId) push(`Company: ${quote.companyId}`);

  push("");
  push("Billing address", true, 11);
  const billing = wrap(quote.billingAddress);
  if (billing.length) for (const line of billing) push(line);
  else push("—");
  push("");
  push("Shipping address", true, 11);
  const shipping = wrap(quote.shippingAddress);
  if (shipping.length) for (const line of shipping) push(line);
  else push("—");

  push("");
  push("Line items", true, 11);
  push("Item | Qty | Unit price | Discount | Tax | Total", true, 9);
  quote.items.forEach((item, index) => {
    push(`${index + 1}. ${item.name}`, true, 9);
    const discount =
      item.discountType === "percent"
        ? `${item.discountValue}% (${money(item.discountAmount, currency)})`
        : money(item.discountAmount, currency);
    push(
      `   Qty ${item.quantity} | Unit ${money(item.unitPrice, currency)} | Discount ${discount} | Tax ${item.taxRate}% (${money(item.taxAmount, currency)}) | Total ${money(item.lineTotal, currency)}`,
      false,
      9,
    );
  });

  push("");
  push(`Subtotal: ${money(quote.subtotal, currency)}`);
  push(`Discount: ${money(quote.discount, currency)}`);
  push(`Tax: ${money(quote.tax, currency)}`);
  push(`Adjustment: ${money(quote.adjustment, currency)}`);
  push(`Grand total: ${money(quote.grandTotal, currency)}`, true, 11);

  if (quote.description.trim()) {
    push("");
    push("Description", true, 11);
    for (const line of wrap(quote.description)) push(line);
  }
  if (quote.notes.trim()) {
    push("");
    push("Notes", true, 11);
    for (const line of wrap(quote.notes)) push(line);
  }
  push("");
  push(`Generated ${stampText(input.generatedAt)}`, false, 8);
  return lines;
}

function streamText(lines: PdfLine[]): string {
  const commands: string[] = ["BT"];
  let y = PAGE_HEIGHT - MARGIN;
  for (const line of lines) {
    if (line.text === "") {
      y -= LINE_HEIGHT / 2;
      continue;
    }
    const font = line.bold ? "/F2" : "/F1";
    const size = line.size ?? 10;
    commands.push(`${font} ${size} Tf 1 0 0 1 ${MARGIN} ${y} Tm (${pdfText(line.text)}) Tj`);
    y -= Math.max(LINE_HEIGHT, size + 4);
  }
  commands.push("ET");
  return commands.join("\n");
}

/**
 * Streams a valid PDF 1.4 document with Helvetica text, one page at a time, so a large quote does not
 * build the whole file in memory. Each yielded chunk is ready to write straight to the HTTP response.
 */
export function* quotePdfChunks(input: QuotePdfInput): Generator<Uint8Array> {
  const lines = buildLines(input);
  const pages: PdfLine[][] = [];
  for (let index = 0; index < lines.length; index += MAX_LINES_PER_PAGE) {
    pages.push(lines.slice(index, index + MAX_LINES_PER_PAGE));
  }
  if (!pages.length) pages.push([{ text: "Quote", bold: true, size: 14 }, ]);
  // Object 1 is the catalog, object 2 the page tree, objects 3 and 4 the fonts, then content/page pairs.
  const pageIds = pages.map((_, index) => 6 + index * 2);
  const objectCount = 4 + pages.length * 2;
  let offset = 0;
  const offsets: number[] = [0];
  const emit = (text: string): Uint8Array => {
    const chunk = Buffer.from(text, "latin1");
    offset += chunk.length;
    return chunk;
  };
  yield emit("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  offsets[1] = offset;
  yield emit("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  offsets[2] = offset;
  yield emit(`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>\nendobj\n`);
  offsets[3] = offset;
  yield emit("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n");
  offsets[4] = offset;
  yield emit("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n");
  for (let index = 0; index < pages.length; index += 1) {
    const content = streamText(pages[index]!);
    const contentId = 5 + index * 2;
    const pageId = 6 + index * 2;
    offsets[contentId] = offset;
    yield emit(`${contentId} 0 obj\n<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream\nendobj\n`);
    offsets[pageId] = offset;
    yield emit(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`);
  }
  const xrefAt = offset;
  let tail = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objectCount; index += 1) {
    tail += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  tail += `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  yield emit(tail);
}

/** Whole-file form for direct callers and tests; the HTTP route streams quotePdfChunks instead. */
export function buildQuotePdf(input: QuotePdfInput): Uint8Array {
  return new Uint8Array(Buffer.concat([...quotePdfChunks(input)].map((chunk) => Buffer.from(chunk))));
}

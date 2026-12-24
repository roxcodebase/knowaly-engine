// Small hand-built PDF for the CRM dashboard. Same numbers and chart series as the screen.
import type { CrmDashboard } from "../shared/crm.ts";

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 48;
const LINE = 14;

function pdfText(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrap(value: string, width = 88): string[] {
  const words = value.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (!line) line = word;
    else if (line.length + word.length + 1 <= width) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function money(minor: number, currency: string): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${sign}${currency} ${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

function bar(count: number, max: number): string {
  if (count <= 0 || max <= 0) return "";
  const n = Math.max(1, Math.round((count / max) * 24));
  return "#".repeat(n);
}

function buildLines(data: CrmDashboard): { text: string; size: number; bold?: boolean }[] {
  const lines: { text: string; size: number; bold?: boolean }[] = [];
  const push = (text: string, bold = false, size = 10) => lines.push({ text, bold, size });
  push("Knowaly CRM Dashboard", true, 16);
  push(`Range: ${data.from} to ${data.to}  |  Scope: ${data.scope === "mine" ? "My records" : "Whole workspace"}`);
  push(`Generated: ${new Date(data.generatedAt).toISOString().slice(0, 16).replace("T", " ")} UTC`);
  push("");
  push("Stat cards", true, 12);
  const c = data.cards;
  push(`Open leads: ${c.openLeads}`);
  push(`Leads won this month: ${c.leadsWonThisMonth}`);
  push(`Pipeline value: ${money(c.pipelineValue, c.pipelineCurrency)}`);
  push(`Quotes sent: ${c.quotesSent}`);
  push(`Quotes accepted: ${c.quotesAccepted}`);
  push(`Activities due today: ${c.activitiesDueToday}`);
  push(`Mail sent this week: ${c.mailSentThisWeek}`);
  push("");
  push("Leads by stage", true, 12);
  if (!data.charts.leadsByStage.length) push("No data in this range.");
  const maxStage = Math.max(0, ...data.charts.leadsByStage.map((item) => item.count));
  for (const item of data.charts.leadsByStage) push(`${item.label}: ${item.count} ${bar(item.count, maxStage)}`);
  push("");
  push("Leads by source", true, 12);
  if (!data.charts.leadsBySource.length) push("No data in this range.");
  const maxSource = Math.max(0, ...data.charts.leadsBySource.map((item) => item.count));
  for (const item of data.charts.leadsBySource) push(`${item.label}: ${item.count} ${bar(item.count, maxSource)}`);
  push("");
  push("Won and lost value by month", true, 12);
  if (!data.charts.wonLostByMonth.length) push("No data in this range.");
  for (const item of data.charts.wonLostByMonth) {
    push(`${item.month}  Won: ${money(item.won, c.pipelineCurrency)}  Lost: ${money(item.lost, c.pipelineCurrency)}`);
  }
  push("");
  push("Activities by type", true, 12);
  if (!data.charts.activitiesByType.length) push("No data in this range.");
  const maxActivity = Math.max(0, ...data.charts.activitiesByType.map((item) => item.count));
  for (const item of data.charts.activitiesByType) push(`${item.label}: ${item.count} ${bar(item.count, maxActivity)}`);
  return lines;
}

type DashboardPdfLine = { text: string; size: number; bold?: boolean };

/** Streams the dashboard PDF one page at a time, so a large report does not build the whole file in memory. */
export function* dashboardPdfChunks(data: CrmDashboard): Generator<Uint8Array> {
  const wrapped: DashboardPdfLine[] = [];
  for (const line of buildLines(data)) {
    if (!line.text) {
      wrapped.push(line);
      continue;
    }
    for (const part of wrap(line.text)) wrapped.push({ ...line, text: part });
  }
  const perPage = Math.floor((PAGE_HEIGHT - MARGIN * 2) / LINE);
  const pages: DashboardPdfLine[][] = [];
  for (let i = 0; i < wrapped.length; i += perPage) pages.push(wrapped.slice(i, i + perPage));
  if (!pages.length) pages.push([]);
  const objectCount = 3 + pages.length * 2;
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  let offset = 0;
  const offsets: number[] = [0];
  const emit = (text: string): Uint8Array => {
    const chunk = Buffer.from(text, "latin1");
    offset += chunk.length;
    return chunk;
  };
  yield emit("%PDF-1.4\n");
  offsets[1] = offset;
  yield emit("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  offsets[2] = offset;
  yield emit(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\nendobj\n`);
  offsets[3] = offset;
  yield emit("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
  for (let index = 0; index < pages.length; index += 1) {
    const pageLines = pages[index]!;
    const pageId = 4 + index * 2;
    const contentId = pageId + 1;
    const ops: string[] = ["BT"];
    let y = PAGE_HEIGHT - MARGIN;
    for (const line of pageLines) {
      if (line.text) {
        ops.push(`/F1 ${line.bold ? 12 : line.size} Tf`);
        ops.push(`1 0 0 1 ${MARGIN} ${y} Tm`);
        ops.push(`(${pdfText(line.text)}) Tj`);
      }
      y -= LINE;
    }
    ops.push("ET");
    const stream = ops.join("\n");
    offsets[contentId] = offset;
    yield emit(`${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream\nendobj\n`);
    offsets[pageId] = offset;
    yield emit(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`);
  }
  const xrefAt = offset;
  let tail = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objectCount; index += 1) {
    tail += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  tail += `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  yield emit(tail);
}

/** Whole-file form for direct callers and tests; the HTTP route streams dashboardPdfChunks instead. */
export function buildDashboardPdf(data: CrmDashboard): Buffer {
  return Buffer.concat([...dashboardPdfChunks(data)].map((chunk) => Buffer.from(chunk)));
}

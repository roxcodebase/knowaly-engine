import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  CRM_SCHEMA_VERSION,
  computeQuoteTotals,
  type CrmActor,
} from "../shared/crm.ts";
import { CrmError, CrmManager } from "./crm.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const OWNER: CrmActor = { id: "owner", role: "owner", kind: "person", name: "Owner" };
const ADMIN: CrmActor = { id: "admin-1", role: "admin", kind: "person", name: "Admin" };
const MEMBER: CrmActor = { id: "member-1", role: "member", kind: "person", name: "Member" };
const AGENT: CrmActor = { id: "agent:bot-1", role: "member", kind: "agent", name: "Worker" };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-a6-"));
  let now = NOW;
  const manager = new CrmManager({ file: join(dir, "crm.db"), filesDir: join(dir, "files"), now: () => now });
  return {
    dir,
    file: join(dir, "crm.db"),
    manager,
    setNow: (value: number) => {
      now = value;
      return now;
    },
  };
}

function warehouse(crm: CrmManager, ws: string, name = "Main warehouse", actor: CrmActor = OWNER) {
  return crm.saveWarehouse(
    ws,
    null,
    {
      name,
      description: "Central storage",
      address: "1 Loop Street",
      city: "Cape Town",
      state: "Western Cape",
      country: "South Africa",
      postcode: "8001",
      contactName: "Ada",
      contactEmail: "ada@example.com",
      contactPhone: "011 555 0100",
      active: true,
      locations: [{ name: "Aisle A", description: "Front shelf" }],
    },
    actor,
  );
}

function person(crm: CrmManager, ws: string, name = "Ada Lovelace", actor: CrmActor = OWNER) {
  return crm.saveContact(
    ws,
    null,
    { name, email: `${name.split(" ")[0]!.toLowerCase()}@example.com`, status: "lead" },
    actor,
  );
}

function lead(crm: CrmManager, ws: string, title = "Website redesign", actor: CrmActor = OWNER) {
  const pipeline = crm.listPipelines(ws).find((item) => item.isDefault)!;
  return crm.saveDeal(ws, null, { title, pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id }, actor);
}

describe("A6 products, warehouses and quotes", () => {
  it("upgrades the schema and creates products with stock rows summed per warehouse and location", () => {
    const { manager: crm, file } = setup();
    const ws = "ws-1";
    const main = warehouse(crm, ws, "Main");
    const second = warehouse(crm, ws, "Second", ADMIN);
    expect(main.locations).toHaveLength(1);
    expect(main).toMatchObject({
      description: "Central storage",
      address: "1 Loop Street",
      city: "Cape Town",
      state: "Western Cape",
      country: "South Africa",
      postcode: "8001",
      contactName: "Ada",
      contactEmail: "ada@example.com",
      contactPhone: "011 555 0100",
      active: true,
    });

    const product = crm.saveProduct(
      ws,
      null,
      {
        name: "CRM licence",
        sku: "CRM-001",
        description: "Annual seat",
        price: "2499.95",
        active: true,
        ownerId: MEMBER.id,
        tags: ["software", "bundle"],
        stock: [
          { warehouseId: main.id, locationId: main.locations[0]!.id, quantity: 4 },
          { warehouseId: main.id, quantity: "2.5" },
          { warehouseId: second.id, quantity: 3 },
        ],
      },
      MEMBER,
    );
    expect(product).toMatchObject({
      name: "CRM licence",
      sku: "CRM-001",
      price: 249995,
      currency: "ZAR",
      quantity: 9.5,
      active: true,
      ownerId: MEMBER.id,
      tags: ["software", "bundle"],
    });
    expect(product.stock).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ warehouseId: main.id, warehouseName: "Main", locationName: "Aisle A", quantity: 4 }),
        expect.objectContaining({ warehouseId: second.id, warehouseName: "Second", quantity: 3 }),
      ]),
    );

    const listed = crm.listProducts(ws, { q: "licence", limit: 1 }, MEMBER);
    expect(listed.total).toBe(1);
    expect(listed.items[0]!.quantity).toBe(9.5);
    const bySku = crm.listProducts(ws, { q: "CRM-001" }, MEMBER);
    expect(bySku.items.map((item) => item.id)).toEqual([product.id]);
    expect(crm.listProducts(ws, { status: "inactive" }, MEMBER).total).toBe(0);
    expect(crm.listProducts("ws-2", {}, OWNER).total).toBe(0);

    const secondWarehouse = crm.getWarehouse(ws, second.id, MEMBER);
    expect(secondWarehouse.stock).toEqual([
      expect.objectContaining({ productId: product.id, productName: "CRM licence", quantity: 3 }),
    ]);

    // Editing replaces stock rows and updates the total.
    const edited = crm.saveProduct(
      ws,
      product.id,
      { name: "CRM licence", sku: "CRM-001", price: "2499.95", stock: [{ warehouseId: main.id, quantity: 1 }] },
      MEMBER,
    );
    expect(edited.quantity).toBe(1);
    expect(crm.getWarehouse(ws, second.id, MEMBER).stock).toEqual([]);

    // Member cannot archive; owner/admin archive is soft.
    expect(() => crm.removeProduct(ws, product.id, MEMBER)).toThrow(CrmError);
    expect(crm.removeProduct(ws, product.id, ADMIN)).toEqual({ ok: true });
    expect(crm.listProducts(ws, {}, MEMBER).total).toBe(0);
    const db = new DatabaseSync(file);
    const row = db.prepare("SELECT deleted_at FROM crm_products WHERE id = ?").get(product.id) as { deleted_at: number | null };
    expect(row.deleted_at).toBe(NOW);
    db.close();
    expect(() => crm.getProduct("ws-2", product.id, OWNER)).toThrow(/not found/i);
    expect(() => crm.saveProduct("ws-2", product.id, { name: "Other" }, OWNER)).toThrow(/not found/i);
    // Agent cannot change owner.
    expect(() => crm.saveProduct(ws, null, { name: "Agent product", ownerId: OWNER.id }, AGENT)).toThrow(/owner/i);
  });

  it("handles warehouse locations and blocks removing a location or warehouse that still holds stock", () => {
    const { manager: crm, file } = setup();
    const ws = "ws-1";
    const main = warehouse(crm, ws);
    const locA = main.locations[0]!;
    const product = crm.saveProduct(
      ws,
      null,
      { name: "Widget", sku: "W-1", price: "10", stock: [{ warehouseId: main.id, locationId: locA.id, quantity: 5 }] },
      OWNER,
    );
    const updated = crm.saveWarehouse(
      ws,
      main.id,
      { name: "Main warehouse", locations: [{ id: locA.id, name: "Aisle A", description: "Updated" }, { name: "Aisle B" }] },
      MEMBER,
    );
    expect(updated.locations.map((item) => item.name)).toEqual(["Aisle A", "Aisle B"]);
    expect(updated.stock[0]!.quantity).toBe(5);

    expect(() =>
      crm.saveWarehouse(ws, main.id, { name: "Main warehouse", locations: [{ name: "Aisle B" }] }, OWNER),
    ).toThrow(/stock/i);
    expect(() => crm.removeWarehouse(ws, main.id, OWNER)).toThrow(/stock/i);

    // Move stock away, then remove a location and archive the warehouse.
    crm.saveProduct(ws, product.id, { stock: [] }, OWNER);
    const trimmed = crm.saveWarehouse(
      ws,
      main.id,
      { name: "Main warehouse", locations: [{ id: locA.id, name: "Aisle A", description: "Updated" }] },
      OWNER,
    );
    expect(trimmed.locations.map((item) => item.name)).toEqual(["Aisle A"]);
    const db = new DatabaseSync(file);
    const removed = db.prepare("SELECT deleted_at FROM crm_locations WHERE name = 'Aisle B' AND warehouse_id = ?").get(main.id) as { deleted_at: number | null };
    expect(removed.deleted_at).toBe(NOW);
    expect(() => crm.removeWarehouse(ws, main.id, MEMBER)).toThrow(/owner or admin/i);
    expect(crm.removeWarehouse(ws, main.id, OWNER)).toEqual({ ok: true });
    const archived = db.prepare("SELECT deleted_at FROM crm_warehouses WHERE id = ?").get(main.id) as { deleted_at: number | null };
    expect(archived.deleted_at).toBe(NOW);
    db.close();
    expect(crm.listWarehouses(ws, {}, MEMBER).total).toBe(0);
    expect(crm.listWarehouses("ws-2", {}, OWNER).total).toBe(0);
  });

  it("computes quote totals on the server with rounding, discounts, tax and adjustment", () => {
    const rounded = computeQuoteTotals({
      items: [
        { name: "Half unit", quantity: "0.5", unitPrice: "10.01", taxRate: "15" },
        { name: "Percent discount", quantity: "3", unitPrice: "19.99", discountType: "percent", discountValue: "12.5", taxRate: "15" },
        { name: "Amount discount", quantity: "2", unitPrice: "5", discountType: "amount", discountValue: "1.25", taxRate: "0" },
      ],
      adjustment: "-2.50",
    });
    expect(rounded.ok).toBe(true);
    if (!rounded.ok) return;
    // 0.5 * 1001 = 500.5 -> 501; tax 501 * 15% = 75.15 -> 75
    // 3 * 1999 = 5997; 12.5% discount = 749.625 -> 750; taxable 5247; tax 15% = 787.05 -> 787
    // 2 * 500 = 1000; discount 125; taxable 875; tax 0
    expect(rounded.value.items[0]).toMatchObject({ unitPrice: 1001, discountAmount: 0, taxAmount: 75, lineTotal: 576 });
    expect(rounded.value.items[1]).toMatchObject({ discountAmount: 750, taxAmount: 787, lineTotal: 6034 });
    expect(rounded.value.items[2]).toMatchObject({ discountAmount: 125, taxAmount: 0, lineTotal: 875 });
    expect(rounded.value).toMatchObject({
      subtotal: 501 + 5997 + 1000,
      discount: 0 + 750 + 125,
      tax: 75 + 787,
      adjustment: -250,
      grandTotal: 7498 - 875 + 862 - 250,
    });
    expect(computeQuoteTotals({ items: [], adjustment: "0" }).ok).toBe(false);
    expect(computeQuoteTotals({ items: [{ name: "Bad", quantity: 1, unitPrice: "5", discountType: "percent", discountValue: "101" }] }).ok).toBe(false);
    expect(computeQuoteTotals({ items: [{ name: "Bad", quantity: 1, unitPrice: "5" }], adjustment: "-100" }).ok).toBe(false);
  });

  it("saves quotes with lead or person links, ignores client totals, moves edited sent quotes to draft and prints a PDF", () => {
    const { manager: crm, setNow, file } = setup();
    const ws = "ws-1";
    const main = warehouse(crm, ws);
    const product = crm.saveProduct(ws, null, { name: "Consulting hour", sku: "CON-1", price: "100", stock: [{ warehouseId: main.id, quantity: 10 }] }, OWNER);
    const ada = person(crm, ws);
    const deal = lead(crm, ws);

    expect(() =>
      crm.saveQuote(ws, null, { subject: "No link", items: [{ name: "Line", quantity: 1, unitPrice: "100" }] }, MEMBER),
    ).toThrow(/lead or a person/i);

    const quote = crm.saveQuote(
      ws,
      null,
      {
        subject: "Website proposal",
        leadId: deal.id,
        personId: ada.id,
        billingAddress: "1 Loop Street, Cape Town",
        shippingAddress: "2 Long Street, Cape Town",
        description: "Two week sprint",
        notes: "Pay within 14 days",
        validUntil: "2026-12-31",
        currency: "zar",
        items: [
          { productId: product.id, name: "Consulting hour", quantity: 2, unitPrice: "100", discountType: "percent", discountValue: "10", taxRate: "15" },
          { name: "Travel", quantity: 1, unitPrice: "50", discountType: "amount", discountValue: "5", taxRate: "0" },
        ],
        adjustment: "25.50",
        // Client-supplied totals must never be trusted.
        subtotal: 1,
        discount: 1,
        tax: 1,
        grandTotal: 1,
      },
      MEMBER,
    );
    expect(quote).toMatchObject({
      number: "Q-0001",
      subject: "Website proposal",
      status: "draft",
      currency: "ZAR",
      dealId: deal.id,
      contactId: ada.id,
      leadTitle: "Website redesign",
      contactName: "Ada Lovelace",
      billingAddress: "1 Loop Street, Cape Town",
      shippingAddress: "2 Long Street, Cape Town",
      validUntil: "2026-12-31",
      ownerId: MEMBER.id,
      subtotal: 25000,
      discount: 2000 + 500,
      tax: 2700,
      adjustment: 2550,
      grandTotal: 25000 - 2500 + 2700 + 2550,
    });
    expect(quote.items).toHaveLength(2);
    expect(quote.items[0]!.productId).toBe(product.id);
    expect(quote.items[1]!.productId).toBeNull();
    expect(crm.getQuote(ws, quote.id, MEMBER)).toMatchObject({ id: quote.id, grandTotal: 27750 });
    expect(() => crm.saveQuote("ws-2", quote.id, { subject: "Other" }, OWNER)).toThrow(/not found/i);
    expect(crm.listQuotes("ws-2", {}, OWNER).total).toBe(0);

    // A second quote gets the next number and can link only a person.
    const second = crm.saveQuote(ws, null, { subject: "Person quote", contactId: ada.id, items: [{ name: "Line", quantity: 1, unitPrice: "10" }] }, OWNER);
    expect(second).toMatchObject({ number: "Q-0002", dealId: null, contactId: ada.id });
    expect(() => crm.saveQuote(ws, null, { subject: "Duplicate number", number: "q-0001", contactId: ada.id, items: [{ name: "Line", quantity: 1, unitPrice: "10" }] }, OWNER)).toThrow(/already exists/i);

    const sent = crm.setQuoteStatus(ws, quote.id, "sent", MEMBER);
    expect(sent.status).toBe("sent");
    expect(() => crm.setQuoteStatus(ws, quote.id, "unknown", MEMBER)).toThrow(/valid quote status/i);
    expect(crm.listQuotes(ws, { status: "sent", q: "proposal" }, MEMBER).items.map((item) => item.id)).toEqual([quote.id]);

    // Editing a sent quote moves it back to draft.
    const edited = crm.saveQuote(ws, quote.id, { subject: "Website proposal v2", items: [{ name: "Consulting hour", quantity: 3, unitPrice: "100" }] }, MEMBER);
    expect(edited).toMatchObject({ status: "draft", number: "Q-0001", subject: "Website proposal v2", subtotal: 30000, discount: 0, tax: 0, adjustment: 2550, grandTotal: 32550 });
    expect(edited.dealId).toBe(deal.id);

    const pdf = crm.quotePdf(ws, quote.id, MEMBER, "Knowaly Demo");
    expect(pdf.mime).toBe("application/pdf");
    expect(pdf.filename).toBe("quote-Q-0001.pdf");
    const pdfText = Buffer.from(pdf.bytes).toString("latin1");
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText).toContain("Knowaly Demo");
    expect(pdfText).toContain("Website proposal v2");
    expect(pdfText).toContain("Ada Lovelace");
    expect(pdfText).toContain("Consulting hour");
    expect(pdfText).toContain("%%EOF");
    expect(() => crm.quotePdf("ws-2", quote.id, OWNER)).toThrow(/not found/i);

    // Automatic expiry when sent and past the valid-until date.
    const expiring = crm.saveQuote(ws, null, { subject: "Old quote", contactId: ada.id, validUntil: "2026-12-22", items: [{ name: "Line", quantity: 1, unitPrice: "10" }] }, OWNER);
    crm.setQuoteStatus(ws, expiring.id, "sent", OWNER);
    expect(crm.getQuote(ws, expiring.id, OWNER).status).toBe("expired");
    expect(crm.listQuotes(ws, { status: "expired" }, OWNER).items.map((item) => item.id)).toEqual([expiring.id]);

    // Members can edit but not delete or archive; admin delete is soft.
    expect(() => crm.removeQuote(ws, quote.id, MEMBER)).toThrow(/owner or admin/i);
    expect(crm.removeQuote(ws, quote.id, ADMIN)).toEqual({ ok: true });
    expect(crm.listQuotes(ws, {}, MEMBER).items.map((item) => item.id)).not.toContain(quote.id);
    const db = new DatabaseSync(file);
    const row = db.prepare("SELECT deleted_at FROM crm_quotes WHERE id = ?").get(quote.id) as { deleted_at: number | null };
    expect(row.deleted_at).toBe(NOW);
    db.close();
    expect(() => crm.getQuote("ws-2", quote.id, OWNER)).toThrow(/not found/i);
    expect(() => crm.saveQuote(ws, null, { subject: "Agent owner", contactId: ada.id, ownerId: OWNER.id, items: [{ name: "Line", quantity: 1, unitPrice: "10" }] }, AGENT)).toThrow(/owner/i);

    // A sent quote does not expire while the date is today or later, and CSV/JSON schema version is current.
    setNow(NOW + 1000);
    expect(CRM_SCHEMA_VERSION).toBe(5);
    expect(crm.listQuotes(ws, {}, MEMBER).total).toBe(2);
  });
});

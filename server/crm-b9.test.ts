import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CrmActor } from "../shared/crm.ts";
import { CrmManager } from "./crm.ts";
import { createCrmRoutes } from "./routes/crm.ts";
import type { RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const OWNER: CrmActor = {
  id: "owner",
  role: "owner",
  kind: "person",
  name: "Owner",
};
const MEMBER: CrmActor = {
  id: "member-1",
  role: "member",
  kind: "person",
  name: "Member",
};

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-b9-"));
  const manager = new CrmManager({
    file: join(dir, "crm.db"),
    filesDir: join(dir, "files"),
    now: () => NOW,
  });
  return { manager };
}

function routeSetup(crm: CrmManager) {
  const route = createCrmRoutes({
    crm: () => crm,
    actorFor: (auth: RequestAuth) =>
      auth.kind === "loopback" ? OWNER : { ...MEMBER },
  });
  return async (
    method: string,
    path: string,
    options: {
      payload?: unknown;
      owner?: boolean;
      res?: Record<string, unknown>;
    } = {},
  ) => {
    const calls: Array<{ status: number; body: unknown }> = [];
    const ctx = {
      path: new URL(`http://local${path}`).pathname,
      method,
      url: new URL(`http://local${path}`),
      auth: (options.owner
        ? { kind: "loopback", scopes: ["admin", "client"] }
        : {
            kind: "session",
            session: { id: "s-1" },
            via: "cookie",
            scopes: [],
          }) as unknown as RequestAuth,
      json: ((_res: unknown, status: number, body: unknown) => {
        calls.push({ status, body });
      }) as RouteContext["json"],
      readBody: async () => options.payload,
      res: (options.res ?? {}) as unknown as RouteContext["res"],
      req: {},
    } as unknown as RouteContext;
    await route(ctx);
    return { call: calls[0] };
  };
}

describe("B9 CRM hardening", () => {
  it("streams quote and dashboard PDFs in chunks over the HTTP response", async () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const contact = crm.saveContact(
      ws,
      null,
      { name: "Quote Person", email: "quote@example.com" },
      OWNER,
    );
    const quote = crm.saveQuote(
      ws,
      null,
      {
        subject: "Streamed quote",
        contactId: contact.id,
        items: [{ name: "Consulting", quantity: 1, unitPrice: "100" }],
      },
      OWNER,
    );
    const call = routeSetup(crm);

    for (const path of [
      `/api/crm/quotes/${quote.id}/pdf?workspace=${ws}&workspaceName=Knowaly+Demo`,
      `/api/crm/dashboard/pdf?workspace=${ws}&from=2026-12-01&to=2026-12-23&scope=workspace`,
    ]) {
      const chunks: Buffer[] = [];
      let status = 0;
      let headers: Record<string, string> = {};
      let ended = false;
      const res = {
        writeHead: (code: number, values: Record<string, string>) => {
          status = code;
          headers = values;
        },
        write: (chunk: Uint8Array) => {
          chunks.push(Buffer.from(chunk));
          return true;
        },
        end: () => {
          ended = true;
        },
      };
      const result = await call("GET", path, { owner: true, res });
      expect(result.call).toBeUndefined();
      expect(status).toBe(200);
      expect(headers["content-type"]).toBe("application/pdf");
      expect(headers["content-disposition"]).toMatch(
        /^attachment; filename="[^"]+\.pdf"$/,
      );
      expect(ended).toBe(true);
      expect(chunks.length).toBeGreaterThan(1);
      const pdf = Buffer.concat(chunks).toString("latin1");
      expect(pdf.startsWith("%PDF-1.4")).toBe(true);
      expect(pdf.trim().endsWith("%%EOF")).toBe(true);
    }
  });

  it("limits routes, searches, details and mutations to the rights a partial role holds", async () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const role = crm.saveRole(
      ws,
      null,
      {
        name: "Leads only",
        permissions: ["leads.view"],
        memberIds: [MEMBER.id],
      },
      OWNER,
    );
    const contact = crm.saveContact(
      ws,
      null,
      { name: "Secret Person", email: "secret@example.com" },
      OWNER,
    );
    const company = crm.saveCompany(
      ws,
      null,
      { name: "Secret Company", domain: "secret.example" },
      OWNER,
    );
    const pipeline = crm.listPipelines(ws).find((item) => item.isDefault);
    if (!pipeline) throw new Error("Expected a default pipeline.");
    const firstStage = pipeline.stages[0];
    if (!firstStage) throw new Error("Expected a first stage.");
    const deal = crm.saveDeal(
      ws,
      null,
      {
        title: "Secret Deal",
        contactId: contact.id,
        companyId: company.id,
        pipelineId: pipeline.id,
        stageId: firstStage.id,
      },
      OWNER,
    );
    crm.saveRelation(
      ws,
      {
        recordType: "contact",
        recordId: contact.id,
        relatedType: "company",
        relatedId: company.id,
      },
      OWNER,
    );
    const dealNote = crm.addNote(
      ws,
      { recordType: "deal", recordId: deal.id, body: "Deal note visible" },
      OWNER,
    );
    const contactNote = crm.addNote(
      ws,
      {
        recordType: "contact",
        recordId: contact.id,
        body: "Contact note secret",
      },
      OWNER,
    );
    const dealFile = crm.saveFile(
      ws,
      {
        recordType: "deal",
        recordId: deal.id,
        name: "deal.txt",
        mime: "text/plain",
        dataBase64: "ZGVhbA==",
      },
      OWNER,
    );
    const contactFile = crm.saveFile(
      ws,
      {
        recordType: "contact",
        recordId: contact.id,
        name: "person.txt",
        mime: "text/plain",
        dataBase64: "cGVyc29u",
      },
      OWNER,
    );
    const activity = crm.createActivity(
      ws,
      {
        kind: "call",
        title: "Secret Call",
        recordType: "deal",
        recordId: deal.id,
      },
      OWNER,
    );
    const quote = crm.saveQuote(
      ws,
      null,
      {
        subject: "Secret Quote",
        contactId: contact.id,
        items: [{ name: "Line", quantity: 1, unitPrice: "10" }],
      },
      OWNER,
    );
    const template = crm.saveTemplate(
      ws,
      null,
      {
        name: "Secret Template",
        subject: "Hi {{person.name}}",
        body: "{{organisation.name}}",
      },
      OWNER,
    );
    const call = routeSetup(crm);

    const state = await call("GET", `/api/crm?workspace=${ws}`);
    expect(state.call?.status).toBe(200);
    if (!state.call) throw new Error("Expected a state response.");
    expect(
      (state.call.body as { crm: { counts: Record<string, number> } }).crm
        .counts,
    ).toMatchObject({
      contacts: 0,
      companies: 0,
      deals: 1,
      notes: 1,
      openDeals: 1,
    });

    const search = await call(
      "GET",
      `/api/crm/search?workspace=${ws}&q=Secret`,
    );
    expect(search.call?.status).toBe(200);
    const searchText = JSON.stringify(search.call?.body);
    expect(searchText).toContain("Secret Deal");
    expect(searchText).not.toContain("Secret Person");
    expect(searchText).not.toContain("Secret Company");
    expect(searchText).not.toContain("Contact note secret");

    for (const path of [
      `/api/crm/contacts/${contact.id}?workspace=${ws}`,
      `/api/crm/companies/${company.id}?workspace=${ws}`,
      `/api/crm/relations?workspace=${ws}&recordType=contact&recordId=${contact.id}`,
      `/api/crm/files?workspace=${ws}&recordType=contact&recordId=${contact.id}`,
      `/api/crm/duplicates?workspace=${ws}&type=contact&email=secret@example.com`,
      `/api/crm/quotes/${quote.id}?workspace=${ws}`,
      `/api/crm/templates/${template.id}?workspace=${ws}`,
    ]) {
      const result = await call("GET", path);
      expect(result.call?.status, path).toBe(403);
      expect(JSON.stringify(result.call?.body), path).toMatch(/Missing right/);
    }

    const notes = await call("GET", `/api/crm/notes?workspace=${ws}`);
    expect(notes.call?.status).toBe(200);
    expect(JSON.stringify(notes.call?.body)).toContain("Deal note visible");
    expect(JSON.stringify(notes.call?.body)).not.toContain(
      "Contact note secret",
    );

    const files = await call(
      "GET",
      `/api/crm/files?workspace=${ws}&recordType=deal&recordId=${deal.id}`,
    );
    expect(files.call?.status).toBe(200);
    expect(JSON.stringify(files.call?.body)).toContain("deal.txt");
    expect(JSON.stringify(files.call?.body)).not.toContain("person.txt");

    const detail = await call(
      "GET",
      `/api/crm/deals/${deal.id}?workspace=${ws}`,
    );
    expect(detail.call?.status).toBe(200);
    const detailText = JSON.stringify(detail.call?.body);
    expect(detailText).toContain("Secret Deal");
    expect(detailText).not.toContain("Secret Person");
    expect(detailText).not.toContain("secret@example.com");
    expect(detailText).not.toContain("Secret Company");
    expect(detailText).not.toContain("Secret Call");

    expect(crm.getDeal(ws, deal.id, MEMBER).contact).toBeNull();
    expect(crm.getDeal(ws, deal.id, MEMBER).company).toBeNull();
    expect(
      crm.getDeal(ws, deal.id, MEMBER).notes.map((note) => note.id),
    ).toEqual([dealNote.id]);
    expect(
      JSON.stringify(crm.timeline(ws, "deal", deal.id, MEMBER)),
    ).not.toContain("Secret Call");
    expect(crm.mailLookup(ws, { email: "secret@example.com" }, MEMBER)).toEqual(
      { linked: [], matches: [] },
    );
    expect(() =>
      crm.checkDuplicates(
        ws,
        { type: "contact", email: "secret@example.com" },
        MEMBER,
      ),
    ).toThrow(/Missing right/);
    expect(() => crm.listQuotes(ws, {}, MEMBER)).toThrow(/Missing right/);
    expect(() => crm.listTemplates(ws, {}, MEMBER)).toThrow(/Missing right/);
    expect(() =>
      crm.previewTemplate(
        ws,
        { templateId: template.id, contactId: contact.id },
        MEMBER,
      ),
    ).toThrow(/Missing right/);
    expect(() => crm.getQuote(ws, quote.id, MEMBER)).toThrow(/Missing right/);
    expect(() => crm.removeActivity(ws, activity.id, MEMBER)).toThrow(
      /Missing right/,
    );
    expect(() => crm.listRelations(ws, "contact", contact.id, MEMBER)).toThrow(
      /Missing right/,
    );
    expect(() => crm.listFiles(ws, "contact", contact.id, MEMBER)).toThrow(
      /Missing right/,
    );
    expect(() =>
      crm.saveFile(
        ws,
        {
          recordType: "contact",
          recordId: contact.id,
          name: "x.txt",
          mime: "text/plain",
          dataBase64: "aGk=",
        },
        MEMBER,
      ),
    ).toThrow(/Missing right/);
    expect(() =>
      crm.saveRelation(
        ws,
        {
          recordType: "contact",
          recordId: contact.id,
          relatedType: "company",
          relatedId: company.id,
        },
        MEMBER,
      ),
    ).toThrow(/Missing right/);
    expect(() => crm.removeFile(ws, contactFile.id, MEMBER)).toThrow(
      /Missing right/,
    );
    expect(() => crm.removeFile(ws, dealFile.id, MEMBER)).toThrow(
      /Missing right/,
    );

    for (const request of [
      {
        method: "POST",
        path: `/api/crm/notes?workspace=${ws}&recordType=contact`,
        payload: { recordType: "contact", recordId: contact.id, body: "Hack" },
      },
      {
        method: "POST",
        path: `/api/crm/files?workspace=${ws}`,
        payload: {
          recordType: "contact",
          recordId: contact.id,
          name: "hack.txt",
          mime: "text/plain",
          dataBase64: "aGk=",
        },
      },
      {
        method: "DELETE",
        path: `/api/crm/activities/${activity.id}?workspace=${ws}`,
      },
      {
        method: "DELETE",
        path: `/api/crm/files/${contactFile.id}?workspace=${ws}`,
      },
      {
        method: "POST",
        path: `/api/crm/relations?workspace=${ws}`,
        payload: {
          recordType: "contact",
          recordId: contact.id,
          relatedType: "company",
          relatedId: company.id,
        },
      },
      {
        method: "PATCH",
        path: `/api/crm/templates/${template.id}?workspace=${ws}`,
        payload: { name: "Hijack" },
      },
    ]) {
      const result = await call(request.method, request.path, {
        payload: request.payload,
      });
      expect(result.call?.status, `${request.method} ${request.path}`).toBe(
        403,
      );
    }

    crm.saveRole(
      ws,
      role.id,
      {
        name: "Leads editor",
        permissions: ["leads.view", "leads.edit"],
        memberIds: [MEMBER.id],
      },
      OWNER,
    );
    expect(() =>
      crm.updateNote(ws, contactNote.id, { body: "Hack" }, MEMBER),
    ).toThrow(/Missing right/);
    expect(() => crm.removeNote(ws, contactNote.id, MEMBER)).toThrow(
      /Missing right/,
    );
    const memberNote = crm.addNote(
      ws,
      { recordType: "deal", recordId: deal.id, body: "Member deal note" },
      MEMBER,
    );
    expect(() =>
      crm.updateNote(ws, memberNote.id, { body: "Updated by editor" }, MEMBER),
    ).not.toThrow();
    expect(
      (
        await call(
          "PATCH",
          `/api/crm/notes/${contactNote.id}?workspace=${ws}&recordType=contact`,
          { payload: { body: "Hack" } },
        )
      ).call?.status,
    ).toBe(403);
  });
});

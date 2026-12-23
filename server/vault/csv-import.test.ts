import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { commitCsv, previewCsv } from "./csv-import.ts";
import { VaultItems } from "../vault-items.ts";
import { TEAM_READER, VaultStore } from "../vault-store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "omb-vault-csv-"));
  dirs.push(dir);
  const store = new VaultStore({ dataDir: dir, now: () => 1_000 });
  return { store, items: new VaultItems(store) };
}

describe("Vault CSV import", () => {
  it("masks secret-looking preview values and imports Logins with per-row failures", () => {
    const { store, items } = setup();
    const csv = [
      "name,url,username,password,notes",
      "GitHub,https://github.com/login,dev@example.com,fake-csv-pass,hello",
      "Broken,,bob,fake-csv-pass-2,missing site",
    ].join("\n");
    const preview = previewCsv(csv);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.preview.rowCount).toBe(2);
    expect(preview.preview.suggestedMapping).toMatchObject({ name: "name", site: "url", username: "username", password: "password" });
    expect(JSON.stringify(preview)).not.toContain("fake-csv-pass");
    expect(JSON.stringify(preview.preview.rows[0])).toContain("••••••");

    const committed = commitCsv(
      preview.preview.sessionId,
      { type: "login", mapping: { name: "name", site: "url", username: "username", password: "password" } },
      items,
      TEAM_READER,
    );
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.result.imported).toBe(1);
    expect(committed.result.failed).toEqual([{ row: 3, reason: expect.stringContaining("site") }]);
    expect(JSON.stringify(committed)).not.toContain("fake-csv-pass");
    const listed = items.list(TEAM_READER);
    expect(listed).toMatchObject([{ type: "login", name: "GitHub", access: { grants: [] } }]);
    expect(items.allowedByName("GitHub", { kind: "worker", id: "w1" }, TEAM_READER)).toMatchObject({ ok: false });
    expect(store.usableFor("github.com", "w1")).toEqual([]);
    expect(store.get(listed[0]!.id)?.password).toBe("fake-csv-pass");

    // The session is consumed, so the same preview cannot be replayed.
    const replay = commitCsv(
      preview.preview.sessionId,
      { type: "login", mapping: { name: "name", site: "url", username: "username", password: "password" } },
      items,
      TEAM_READER,
    );
    expect(replay).toMatchObject({ ok: false, status: 410 });
  });

  it("imports Cards with the mapped item name separate from the cardholder name, private to you by default", () => {
    const { items } = setup();
    const csv = "label,card number,cardholder,expiry,cvc\nTravel,4111111111111234,Fake Person,12/30,123\n";
    const preview = previewCsv(csv);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const committed = commitCsv(
      preview.preview.sessionId,
      { type: "card", mapping: { itemName: "label", number: "card number", name: "cardholder", expiry: "expiry", cvc: "cvc" } },
      items,
      TEAM_READER,
    );
    expect(committed).toMatchObject({ ok: true, result: { imported: 1, failed: [] } });
    const listed = items.list(TEAM_READER);
    expect(listed).toMatchObject([{ type: "card", name: "Travel", source: "import", access: { grants: [] } }]);
    expect(JSON.stringify(listed)).not.toMatch(/4111|Fake Person|12\/30/u);
    expect(items.allowedByName("Travel", { kind: "worker", id: "w1" }, TEAM_READER)).toMatchObject({ ok: false });
    const first = listed[0]!;
    expect(items.valuesFor(first, TEAM_READER)?.fields).toEqual({ name: "Fake Person", number: "4111111111111234", expiry: "12/30", cvc: "123", address: "" });
  });

  it("keeps the preview for a mapping fix and refuses empty files or unknown types", () => {
    const { items } = setup();
    expect(previewCsv("")).toMatchObject({ ok: false });
    expect(previewCsv("only,headers")).toMatchObject({ ok: false });
    const preview = previewCsv("label,card number\nTravel,4111111111111234\n");
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const missing = commitCsv(preview.preview.sessionId, { type: "card", mapping: { itemName: "label" } }, items, TEAM_READER);
    expect(missing).toMatchObject({ ok: false, status: 400 });
    const badType = commitCsv(preview.preview.sessionId, { type: "note", mapping: {} }, items, TEAM_READER);
    expect(badType).toMatchObject({ ok: false, status: 400 });
    const good = commitCsv(preview.preview.sessionId, { type: "card", mapping: { itemName: "label", number: "card number" } }, items, TEAM_READER);
    expect(good).toMatchObject({ ok: true, result: { imported: 1 } });
  });
});

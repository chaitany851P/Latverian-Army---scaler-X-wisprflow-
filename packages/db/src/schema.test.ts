import { readFileSync } from "node:fs";
import path from "node:path";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  analyticsDailySnapshots,
  assertValidUuid,
  cashExpenses,
  categories,
  createDb,
  customerAliases,
  customers,
  dailyBillSequences,
  dailyCashRegisters,
  dailyCopilotActions,
  emailVerificationTokens,
  gallaHistoryEvents,
  getMigrationsFolder,
  holdCarts,
  idempotencyRecords,
  inventoryBatches,
  invoiceItems,
  invoices,
  ledgerEntries,
  looseBins,
  priceHistory,
  productAliases,
  products,
  productUnitPresets,
  purchaseItems,
  purchaseReceipts,
  reminderOutbox,
  sessions,
  shopMemberships,
  shops,
  stockMovements,
  suppliers,
  translationCache,
  userIdentities,
  users,
  withShopTx
} from "./index.js";

describe("@voicekhata/db shared schema and migration integrity", () => {
  const childTables = [
    categories,
    suppliers,
    products,
    productAliases,
    productUnitPresets,
    priceHistory,
    customers,
    customerAliases,
    purchaseReceipts,
    purchaseItems,
    inventoryBatches,
    looseBins,
    dailyBillSequences,
    invoices,
    invoiceItems,
    stockMovements,
    ledgerEntries,
    cashExpenses,
    dailyCashRegisters,
    gallaHistoryEvents,
    holdCarts,
    idempotencyRecords,
    dailyCopilotActions,
    reminderOutbox,
    analyticsDailySnapshots
  ] as const;

  const authGlobalTables = [
    users,
    userIdentities,
    shopMemberships,
    sessions,
    emailVerificationTokens,
    translationCache
  ] as const;

  it("enforces tenant shop_id column and RLS policies across all 19 child tables", () => {
    expect(getTableConfig(shops).name).toBe("shops");
    expect(getTableConfig(shops).policies.length).toBeGreaterThanOrEqual(1);

    for (const tbl of childTables) {
      const cfg = getTableConfig(tbl);
      const colNames = cfg.columns.map((c) => c.name);
      expect(colNames).toContain("shop_id");
      expect(cfg.policies.length).toBeGreaterThanOrEqual(1);
    }

    for (const tbl of authGlobalTables) {
      const cfg = getTableConfig(tbl);
      expect(cfg.policies.length).toBeGreaterThanOrEqual(1);
    }

    // Verify invoice_items keeps shop_id and nullable ad-hoc product_id
    const invoiceItemCols = getTableConfig(invoiceItems).columns;
    expect(invoiceItemCols.map((c) => c.name)).toEqual(
      expect.arrayContaining(["shop_id", "invoice_id", "product_id", "price_unit_base_qty", "qty_returned_base"])
    );

    // Verify exclusive-arc party FKs on ledger_entries (no untyped party_id)
    const ledgerCols = getTableConfig(ledgerEntries).columns.map((c) => c.name);
    expect(ledgerCols).toContain("customer_id");
    expect(ledgerCols).toContain("supplier_id");
    expect(ledgerCols).not.toContain("party_id");
  });

  it("includes sequential pg_trgm prelude, 20-table DDL, and append-only triggers in Drizzle migrations", () => {
    const migrationsDir = getMigrationsFolder();
    const journalRaw = readFileSync(path.join(migrationsDir, "meta/_journal.json"), "utf8");
    const journal = JSON.parse(journalRaw) as { entries: Array<{ idx: number; tag: string }> };

    expect(journal.entries.map((e) => e.tag)).toEqual([
      "0000_extensions",
      "0001_shared_schema",
      "0002_triggers_and_rls",
      "0003_fix_upi_vpa_regex",
      "0004_galla_enterprise_upgrade"
    ]);

    const extSql = readFileSync(path.join(migrationsDir, "0000_extensions.sql"), "utf8");
    expect(extSql.charCodeAt(0)).not.toBe(0xfeff);
    expect(extSql).toContain("CREATE EXTENSION IF NOT EXISTS pg_trgm");

    const schemaSql = readFileSync(path.join(migrationsDir, "0001_shared_schema.sql"), "utf8");
    expect(schemaSql).toContain("USING gin (\"alias_normalized\" gin_trgm_ops)");
    expect(schemaSql).toContain("GENERATED ALWAYS AS (actual_cash_paise - expected_cash_paise) STORED");

    const triggersSql = readFileSync(path.join(migrationsDir, "0002_triggers_and_rls.sql"), "utf8");
    expect(triggersSql.charCodeAt(0)).not.toBe(0xfeff);
    expect(triggersSql).toContain("trg_ledger_entries_append_only");
    expect(triggersSql).toContain("trg_stock_movements_append_only");
    expect(triggersSql).toContain("trg_invoices_immutable_fields");
    expect(triggersSql).toContain("ALTER TABLE public.ledger_entries FORCE ROW LEVEL SECURITY");

    const vpaFixSql = readFileSync(path.join(migrationsDir, "0003_fix_upi_vpa_regex.sql"), "utf8");
    expect(vpaFixSql.charCodeAt(0)).not.toBe(0xfeff);
    expect(vpaFixSql).toContain("chk_shops_upi_vpa_format");

    const v4Sql = readFileSync(path.join(migrationsDir, "0004_galla_enterprise_upgrade.sql"), "utf8");
    expect(v4Sql.charCodeAt(0)).not.toBe(0xfeff);
    expect(v4Sql).toContain('CREATE TABLE "users"');
    expect(v4Sql).toContain('CREATE TABLE "purchase_items"');
    expect(v4Sql).toContain('CREATE TABLE "price_history"');
    expect(v4Sql).toContain('CREATE TABLE "galla_history_events"');
    expect(v4Sql).toContain("trg_galla_history_events_append_only");
  });

  it("validates UUIDs eagerly before opening shop-scoped transactions", async () => {
    expect(() => assertValidUuid("not-a-uuid", "shopId")).toThrow(TypeError);
    expect(assertValidUuid("11111111-1111-4111-8111-111111111111", "shopId")).toBe(
      "11111111-1111-4111-8111-111111111111"
    );

    const handle = createDb("postgresql://voicekhata:bad@127.0.0.1:1/voicekhata");
    try {
      await expect(withShopTx(handle.db, "bad-shop-id", async () => "ok")).rejects.toThrow(TypeError);
    } finally {
      await handle.pool.end();
    }
  });
});

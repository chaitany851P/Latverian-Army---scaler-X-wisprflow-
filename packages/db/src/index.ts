import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

export * from "./schema.js";
export { loadWorkspaceEnv } from "./env.js";
export { getMigrationsFolder, runMigrations } from "./migrate.js";

export type VoiceKhataDb = NodePgDatabase<typeof schema>;
export type VoiceKhataTx = Parameters<Parameters<VoiceKhataDb["transaction"]>[0]>[0];

export interface DbHandle {
  pool: Pool;
  db: VoiceKhataDb;
}

export type UserRow = typeof schema.users.$inferSelect;
export type UserIdentityRow = typeof schema.userIdentities.$inferSelect;
export type ShopMembershipRow = typeof schema.shopMemberships.$inferSelect;
export type SessionRow = typeof schema.sessions.$inferSelect;
export type EmailVerificationTokenRow = typeof schema.emailVerificationTokens.$inferSelect;
export type CategoryRow = typeof schema.categories.$inferSelect;
export type ProductUnitPresetRow = typeof schema.productUnitPresets.$inferSelect;
export type PriceHistoryRow = typeof schema.priceHistory.$inferSelect;
export type PurchaseItemRow = typeof schema.purchaseItems.$inferSelect;
export type GallaHistoryEventRow = typeof schema.gallaHistoryEvents.$inferSelect;
export type TranslationCacheRow = typeof schema.translationCache.$inferSelect;
export type AnalyticsDailySnapshotRow = typeof schema.analyticsDailySnapshots.$inferSelect;
export type ShopRow = typeof schema.shops.$inferSelect;
export type SupplierRow = typeof schema.suppliers.$inferSelect;
export type ProductRow = typeof schema.products.$inferSelect;
export type ProductAliasRow = typeof schema.productAliases.$inferSelect;
export type CustomerRow = typeof schema.customers.$inferSelect;
export type CustomerAliasRow = typeof schema.customerAliases.$inferSelect;
export type PurchaseReceiptRow = typeof schema.purchaseReceipts.$inferSelect;
export type InventoryBatchRow = typeof schema.inventoryBatches.$inferSelect;
export type LooseBinRow = typeof schema.looseBins.$inferSelect;
export type DailyBillSequenceRow = typeof schema.dailyBillSequences.$inferSelect;
export type InvoiceRow = typeof schema.invoices.$inferSelect;
export type InvoiceItemRow = typeof schema.invoiceItems.$inferSelect;
export type StockMovementRow = typeof schema.stockMovements.$inferSelect;
export type LedgerEntryRow = typeof schema.ledgerEntries.$inferSelect;
export type CashExpenseRow = typeof schema.cashExpenses.$inferSelect;
export type DailyCashRegisterRow = typeof schema.dailyCashRegisters.$inferSelect;
export type HoldCartRow = typeof schema.holdCarts.$inferSelect;
export type IdempotencyRecordRow = typeof schema.idempotencyRecords.$inferSelect;
export type DailyCopilotActionRow = typeof schema.dailyCopilotActions.$inferSelect;
export type ReminderOutboxRow = typeof schema.reminderOutbox.$inferSelect;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertValidUuid(value: string, label = "id"): string {
  if (!UUID_REGEX.test(value)) {
    throw new TypeError(`Invalid UUID for ${label}: "${value}"`);
  }
  return value;
}

export function createDb(connectionString: string): DbHandle {
  const pool = new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000
  });
  return {
    pool,
    db: drizzle(pool, { schema })
  };
}

/**
 * Runs a tenant-scoped Postgres transaction with transaction-local `app.current_shop_id`
 * and bounded timeouts so connection pooling never leaks tenant state across requests.
 */
export async function withShopTx<T>(
  db: VoiceKhataDb,
  shopId: string,
  fn: (tx: VoiceKhataTx) => Promise<T>
): Promise<T> {
  const validShopId = assertValidUuid(shopId, "shopId");
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_shop_id', ${validShopId}, true)`);
    await tx.execute(sql`SET LOCAL statement_timeout = '10000'`);
    await tx.execute(sql`SET LOCAL lock_timeout = '3000'`);
    return fn(tx);
  });
}

/**
 * Runs restricted system reads (owner phone login lookup or cron worker active-shop listing)
 * using transaction-local `app.system_scope = 'system'`. Delegate per-shop work to `withShopTx`.
 */
export async function withSystemScope<T>(
  db: VoiceKhataDb,
  fn: (tx: VoiceKhataTx) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.system_scope', 'system', true)`);
    await tx.execute(sql`SET LOCAL statement_timeout = '10000'`);
    return fn(tx);
  });
}

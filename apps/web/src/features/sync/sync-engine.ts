import type {
  BootstrapCustomer,
  BootstrapProduct,
  CommitTransactionRequest,
  CreatePurchaseRequest,
  TransactionDraft
} from "@voicekhata/shared";
import {
  ApiError,
  apiFetch,
  commitTransaction,
  createExpense,
  createPurchase,
  fetchBootstrap,
  getAuthSession,
  isNonRetriableSyncStatus
} from "../../lib/api-client";
import { offlineCounterDb, type OfflinePendingDraft } from "../../lib/offline-db";
import {
  loadCachedProducts,
  saveBootstrapCache,
  storeCacheDb,
  upsertCachedCustomer,
  type PendingNonSaleMutation
} from "../../lib/store-cache-db";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface SyncRunSummary {
  skippedReason?: "unauthenticated" | "offline" | "locked";
  syncedDrafts: number;
  syncedMutations: number;
  needsAttentionCount: number;
  remainingPendingCount: number;
}

export interface SyncCounts {
  pendingCount: number;
  needsAttentionCount: number;
  syncedCount: number;
}

let fallbackMutex: Promise<void> = Promise.resolve();

async function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request("voicekhata_sync", async () => fn());
  }
  const previous = fallbackMutex;
  let release!: () => void;
  fallbackMutex = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function resolveEffectiveDraftIntent(
  draft: TransactionDraft
): TransactionDraft["intent"] {
  if (draft.intent === "CORRECTION" && draft.underlyingIntent) {
    return draft.underlyingIntent;
  }
  return draft.intent;
}

export function normalizeDraftForCommit(draft: TransactionDraft): TransactionDraft {
  if (draft.intent === "CORRECTION") {
    if (draft.underlyingIntent === "PAYMENT") {
      return { ...draft, intent: "PAYMENT" as const };
    }
    if (draft.underlyingIntent === "SALE" || (draft.items.length > 0 && draft.underlyingIntent !== "PURCHASE")) {
      return { ...draft, intent: "SALE" as const };
    }
  }
  return draft;
}

export function buildCommitRequestFromDraft(params: {
  idempotencyKey: string;
  draft: TransactionDraft;
  resolvedCustomerId?: string;
  dueDateIso?: string;
  source: "VOICE" | "MANUAL" | "OFFLINE_SYNC";
  clientCreatedAt?: string;
}): CommitTransactionRequest {
  const normalizedDraft = normalizeDraftForCommit(params.draft);
  const candidateCustId = params.resolvedCustomerId ?? normalizedDraft.customerId;
  const validCustomerUuid =
    candidateCustId && UUID_REGEX.test(candidateCustId) ? candidateCustId : undefined;
  const validDueDate =
    params.dueDateIso && /^\d{4}-\d{2}-\d{2}$/.test(params.dueDateIso)
      ? params.dueDateIso
      : undefined;

  return {
    idempotencyKey: params.idempotencyKey,
    draft: normalizedDraft,
    source: params.source,
    ...(validCustomerUuid ? { customerId: validCustomerUuid } : {}),
    ...(validDueDate ? { dueDate: validDueDate } : {}),
    ...(params.clientCreatedAt ? { clientCreatedAt: params.clientCreatedAt } : {})
  };
}

export function buildPurchaseRequestFromDraft(params: {
  idempotencyKey: string;
  draft: TransactionDraft;
  subtotalPaise?: number;
  cachedProducts?: BootstrapProduct[];
  source: "VOICE" | "MANUAL" | "OCR" | "OFFLINE_SYNC";
}): CreatePurchaseRequest | null {
  const productByKey = new Map<string, BootstrapProduct>();
  for (const p of params.cachedProducts ?? []) {
    productByKey.set(p.id, p);
    if (p.skuCode) {
      productByKey.set(p.skuCode, p);
    }
  }

  const mappedItems: CreatePurchaseRequest["items"] = params.draft.items.map((item) => {
    const matched = productByKey.get(item.skuId);
    const conversionFactorBase = Math.max(
      1,
      matched?.conversionFactorBase ?? item.baseMultiplier ?? 1
    );
    const sellUnitBaseQty = Math.max(
      1,
      matched?.sellUnitBaseQty ?? item.baseMultiplier ?? 1
    );
    const qtyPurchaseUnits = Math.max(
      0.01,
      Number((item.quantityBase / conversionFactorBase).toFixed(3))
    );
    const costPerUnitPaise = Math.round(
      (item.unitPricePaise * conversionFactorBase) / sellUnitBaseQty
    );
    const isUuid = matched ? true : UUID_REGEX.test(item.skuId);
    const resolvedId = matched?.id ?? item.skuId;

    return {
      ...(isUuid ? { productId: resolvedId } : { skuCode: resolvedId }),
      productName: matched?.canonicalName ?? item.canonicalName,
      qtyPurchaseUnits,
      costPerUnitPaise,
      resetLooseBin: false
    };
  });

  if (mappedItems.length === 0) {
    const fallbackTotal =
      params.subtotalPaise ??
      params.draft.paymentSplit.cashPaise +
        params.draft.paymentSplit.upiPaise +
        params.draft.paymentSplit.udhaarPaise;
    if (fallbackTotal <= 0) {
      return null;
    }
    mappedItems.push({
      productName: (params.draft.rawTranscript || "Stock Purchase").slice(0, 120),
      qtyPurchaseUnits: 1,
      costPerUnitPaise: fallbackTotal,
      resetLooseBin: false
    });
  }

  return {
    idempotencyKey: params.idempotencyKey,
    cashPaidPaise: params.draft.paymentSplit.cashPaise,
    upiPaidPaise: params.draft.paymentSplit.upiPaise,
    creditPaise: params.draft.paymentSplit.udhaarPaise,
    source: params.source,
    items: mappedItems,
    ...(params.draft.rawTranscript ? { rawTranscript: params.draft.rawTranscript } : {}),
    ...(params.draft.customerName ? { supplierName: params.draft.customerName.slice(0, 120) } : {})
  };
}

function isDraftEligibleForShop(row: OfflinePendingDraft, shopId: string): boolean {
  if (row.synced === 1 || row.syncStatus === "synced" || row.syncStatus === "needs_attention") {
    return false;
  }
  // Never claim unscoped local sandbox drafts into a live shop
  return row.shopId === shopId;
}

function isMutationEligibleForShop(row: PendingNonSaleMutation, shopId: string): boolean {
  if (row.syncStatus === "synced" || row.syncStatus === "needs_attention") {
    return false;
  }
  return row.shopId === shopId;
}

export async function getSyncCounts(shopId?: string): Promise<SyncCounts> {
  const [drafts, mutations] = await Promise.all([
    offlineCounterDb.pendingDrafts.toArray(),
    shopId
      ? storeCacheDb.pendingNonSaleMutations.where("shopId").equals(shopId).toArray()
      : Promise.resolve([] as PendingNonSaleMutation[])
  ]);

  const scopedDrafts = shopId
    ? drafts.filter((d) => d.shopId === shopId)
    : drafts.filter((d) => !d.shopId);

  let pendingCount = 0;
  let needsAttentionCount = 0;
  let syncedCount = 0;

  for (const d of scopedDrafts) {
    if (d.syncStatus === "needs_attention") {
      needsAttentionCount += 1;
    } else if (d.synced === 1 || d.syncStatus === "synced") {
      syncedCount += 1;
    } else {
      pendingCount += 1;
    }
  }

  for (const m of mutations) {
    if (m.syncStatus === "needs_attention") {
      needsAttentionCount += 1;
    } else if (m.syncStatus === "synced") {
      syncedCount += 1;
    } else {
      pendingCount += 1;
    }
  }

  return { pendingCount, needsAttentionCount, syncedCount };
}

export async function runOfflineSync(options?: {
  shopId?: string;
  onProgress?: () => void;
}): Promise<SyncRunSummary> {
  return withSyncLock(async () => {
    const session = getAuthSession();
    if (!session) {
      return {
        skippedReason: "unauthenticated",
        syncedDrafts: 0,
        syncedMutations: 0,
        needsAttentionCount: 0,
        remainingPendingCount: 0
      };
    }

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      const counts = await getSyncCounts(options?.shopId ?? session.shop.id);
      return {
        skippedReason: "offline",
        syncedDrafts: 0,
        syncedMutations: 0,
        needsAttentionCount: counts.needsAttentionCount,
        remainingPendingCount: counts.pendingCount
      };
    }

    const activeShopId = options?.shopId ?? session.shop.id;
    let syncedDrafts = 0;
    let syncedMutations = 0;
    const customerIdMap = new Map<string, string>();

    const cachedProducts = await loadCachedProducts(activeShopId);

    // 1. FIFO drain of pendingNonSaleMutations (customer creation runs before sales/udhaar drafts)
    const allMutations = await storeCacheDb.pendingNonSaleMutations.orderBy("id").toArray();
    const pendingMutations = allMutations.filter((m) =>
      isMutationEligibleForShop(m, activeShopId)
    );

    for (const mutation of pendingMutations) {
      if (mutation.id === undefined) continue;

      await storeCacheDb.pendingNonSaleMutations.update(mutation.id, {
        syncStatus: "syncing"
      });
      options?.onProgress?.();

      try {
        const res = await apiFetch<{ customer?: BootstrapCustomer } | undefined>(
          mutation.endpoint,
          {
            method: mutation.method,
            body: mutation.payload,
            idempotencyKey: mutation.idempotencyKey
          }
        );

        if (mutation.kind === "CREATE_CUSTOMER" && res?.customer?.id) {
          const tempId = mutation.clientTempId ?? mutation.idempotencyKey;
          const serverId = res.customer.id;
          customerIdMap.set(tempId, serverId);

          if (tempId !== serverId) {
            await storeCacheDb.cachedCustomers.delete(tempId);
            await upsertCachedCustomer(activeShopId, res.customer);

            // Persist remapped server customer UUID onto any queued drafts referencing tempId
            const shopDrafts = await offlineCounterDb.pendingDrafts
              .where("shopId")
              .equals(activeShopId)
              .toArray();
            for (const queued of shopDrafts) {
              if (queued.id === undefined) continue;
              const matchesResolved = queued.resolvedCustomerId === tempId;
              const matchesDraftCust = queued.draft?.customerId === tempId;
              if (matchesResolved || matchesDraftCust) {
                await offlineCounterDb.pendingDrafts.update(queued.id, {
                  ...(matchesResolved ? { resolvedCustomerId: serverId } : {}),
                  ...(queued.draft && matchesDraftCust
                    ? { draft: { ...queued.draft, customerId: serverId } }
                    : {})
                });
              }
            }
          } else {
            await upsertCachedCustomer(activeShopId, res.customer);
          }
        }

        await storeCacheDb.pendingNonSaleMutations.update(mutation.id, {
          syncStatus: "synced",
          syncedAt: new Date().toISOString(),
          attemptCount: mutation.attemptCount + 1
        });
        syncedMutations += 1;
        options?.onProgress?.();
      } catch (err) {
        if (err instanceof ApiError && isNonRetriableSyncStatus(err.status)) {
          await storeCacheDb.pendingNonSaleMutations.update(mutation.id, {
            syncStatus: "needs_attention",
            attemptCount: mutation.attemptCount + 1,
            lastError: `HTTP ${err.status}: ${err.message}`
          });
          options?.onProgress?.();
          continue;
        }
        const message =
          err instanceof Error ? err.message : "Network error while syncing store update";
        await storeCacheDb.pendingNonSaleMutations.update(mutation.id, {
          syncStatus: "pending",
          attemptCount: mutation.attemptCount + 1,
          lastError: message
        });
        options?.onProgress?.();
        const counts = await getSyncCounts(activeShopId);
        return {
          syncedDrafts,
          syncedMutations,
          needsAttentionCount: counts.needsAttentionCount,
          remainingPendingCount: counts.pendingCount
        };
      }
    }

    // 2. FIFO drain of offlineCounterDb.pendingDrafts (strictly scoped to activeShopId)
    const allDrafts = await offlineCounterDb.pendingDrafts.orderBy("id").toArray();
    const pendingDrafts = allDrafts.filter((d) => isDraftEligibleForShop(d, activeShopId));

    for (const row of pendingDrafts) {
      if (row.id === undefined) continue;
      const attempt = (row.attemptCount ?? 0) + 1;

      if (!row.draft) {
        await offlineCounterDb.pendingDrafts.update(row.id, {
          syncStatus: "needs_attention",
          attemptCount: attempt,
          lastError:
            "Legacy transcript-only draft cannot sync automatically. Load to Counter and re-parse."
        });
        options?.onProgress?.();
        continue;
      }

      const effectiveIntent = resolveEffectiveDraftIntent(row.draft);
      if (effectiveIntent === "QUERY") {
        await offlineCounterDb.pendingDrafts.update(row.id, {
          syncStatus: "needs_attention",
          attemptCount: attempt,
          lastError: "QUERY drafts cannot commit through the offline ledger queue."
        });
        options?.onProgress?.();
        continue;
      }

      await offlineCounterDb.pendingDrafts.update(row.id, {
        syncStatus: "syncing"
      });
      options?.onProgress?.();

      try {
        if (effectiveIntent === "EXPENSE") {
          const amountPaise = Math.max(
            1,
            row.subtotalPaise ??
              row.draft.paymentSplit.cashPaise + row.draft.paymentSplit.upiPaise
          );
          const paymentMode =
            row.draft.paymentSplit.upiPaise > row.draft.paymentSplit.cashPaise ? "UPI" : "CASH";
          await createExpense({
            idempotencyKey: row.idempotencyKey,
            category: row.draft.expenseCategory ?? "CASH_EXPENSE",
            paymentMode,
            amountPaise,
            description: (row.englishSummary ?? row.rawTranscript).slice(0, 240),
            rawTranscript: row.rawTranscript,
            source: "OFFLINE_SYNC"
          });
          await offlineCounterDb.pendingDrafts.update(row.id, {
            synced: 1,
            syncStatus: "synced",
            attemptCount: attempt,
            syncedAt: new Date().toISOString()
          });
        } else if (effectiveIntent === "PURCHASE") {
          const purchaseReq = buildPurchaseRequestFromDraft({
            idempotencyKey: row.idempotencyKey,
            draft: row.draft,
            cachedProducts,
            source: "OFFLINE_SYNC",
            ...(row.subtotalPaise !== undefined ? { subtotalPaise: row.subtotalPaise } : {})
          });
          if (!purchaseReq) {
            await offlineCounterDb.pendingDrafts.update(row.id, {
              syncStatus: "needs_attention",
              attemptCount: attempt,
              lastError: "Purchase draft is missing items or cost amount."
            });
            options?.onProgress?.();
            continue;
          }
          await createPurchase(purchaseReq);
          await offlineCounterDb.pendingDrafts.update(row.id, {
            synced: 1,
            syncStatus: "synced",
            attemptCount: attempt,
            syncedAt: new Date().toISOString()
          });
        } else {
          const mappedResolvedCustomerId =
            row.resolvedCustomerId && customerIdMap.has(row.resolvedCustomerId)
              ? customerIdMap.get(row.resolvedCustomerId)
              : row.resolvedCustomerId;
          const mappedDraftCustomerId =
            row.draft.customerId && customerIdMap.has(row.draft.customerId)
              ? customerIdMap.get(row.draft.customerId)
              : row.draft.customerId;
          const draftForCommit =
            mappedDraftCustomerId !== row.draft.customerId && mappedDraftCustomerId !== undefined
              ? { ...row.draft, customerId: mappedDraftCustomerId }
              : row.draft;

          const payload = buildCommitRequestFromDraft({
            idempotencyKey: row.idempotencyKey,
            draft: draftForCommit,
            source: "OFFLINE_SYNC",
            clientCreatedAt: row.createdAt,
            ...(mappedResolvedCustomerId ? { resolvedCustomerId: mappedResolvedCustomerId } : {}),
            ...(row.dueDateIso ? { dueDateIso: row.dueDateIso } : {})
          });

          const res = await commitTransaction(payload);
          await offlineCounterDb.pendingDrafts.update(row.id, {
            synced: 1,
            syncStatus: "synced",
            attemptCount: attempt,
            syncedAt: new Date().toISOString(),
            ...(res.invoiceId ? { serverInvoiceId: res.invoiceId } : {})
          });
        }

        syncedDrafts += 1;
        options?.onProgress?.();
      } catch (err) {
        if (err instanceof ApiError && isNonRetriableSyncStatus(err.status)) {
          await offlineCounterDb.pendingDrafts.update(row.id, {
            syncStatus: "needs_attention",
            attemptCount: attempt,
            lastError: `HTTP ${err.status}: ${err.message}`
          });
          options?.onProgress?.();
          continue;
        }

        const message = err instanceof Error ? err.message : "Network error while syncing draft";
        await offlineCounterDb.pendingDrafts.update(row.id, {
          syncStatus: "pending",
          attemptCount: attempt,
          lastError: message
        });
        options?.onProgress?.();
        const counts = await getSyncCounts(activeShopId);
        return {
          syncedDrafts,
          syncedMutations,
          needsAttentionCount: counts.needsAttentionCount,
          remainingPendingCount: counts.pendingCount
        };
      }
    }

    if (syncedDrafts > 0 || syncedMutations > 0) {
      try {
        const fresh = await fetchBootstrap();
        await saveBootstrapCache(fresh);
      } catch {
        // Non-fatal; next bootstrap refresh will sync caches
      }
    }

    const counts = await getSyncCounts(activeShopId);
    return {
      syncedDrafts,
      syncedMutations,
      needsAttentionCount: counts.needsAttentionCount,
      remainingPendingCount: counts.pendingCount
    };
  });
}

export async function retrySyncItem(
  source: "draft" | "mutation",
  id: number
): Promise<void> {
  if (source === "draft") {
    await offlineCounterDb.pendingDrafts.update(id, {
      syncStatus: "pending",
      synced: 0
    });
  } else {
    await storeCacheDb.pendingNonSaleMutations.update(id, {
      syncStatus: "pending"
    });
  }
}

export async function discardSyncItem(
  source: "draft" | "mutation",
  id: number
): Promise<void> {
  if (source === "draft") {
    await offlineCounterDb.pendingDrafts.delete(id);
  } else {
    await storeCacheDb.pendingNonSaleMutations.delete(id);
  }
}

export async function clearSyncedItems(shopId?: string): Promise<void> {
  const drafts = await offlineCounterDb.pendingDrafts.toArray();
  const syncedDraftIds = drafts
    .filter(
      (d) =>
        d.id !== undefined &&
        (d.synced === 1 || d.syncStatus === "synced") &&
        (shopId ? d.shopId === shopId : !d.shopId)
    )
    .map((d) => d.id as number);
  if (syncedDraftIds.length > 0) {
    await offlineCounterDb.pendingDrafts.bulkDelete(syncedDraftIds);
  }

  if (shopId) {
    const muts = await storeCacheDb.pendingNonSaleMutations
      .where("shopId")
      .equals(shopId)
      .toArray();
    const syncedMutIds = muts
      .filter((m) => m.id !== undefined && m.syncStatus === "synced")
      .map((m) => m.id as number);
    if (syncedMutIds.length > 0) {
      await storeCacheDb.pendingNonSaleMutations.bulkDelete(syncedMutIds);
    }
  }
}

export async function clearSandboxDrafts(): Promise<void> {
  const drafts = await offlineCounterDb.pendingDrafts.toArray();
  const sandboxIds = drafts
    .filter((d) => d.id !== undefined && !d.shopId)
    .map((d) => d.id as number);
  if (sandboxIds.length > 0) {
    await offlineCounterDb.pendingDrafts.bulkDelete(sandboxIds);
  }
}

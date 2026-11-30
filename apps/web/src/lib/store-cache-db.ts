import type {
  BootstrapCustomer,
  BootstrapProduct,
  BootstrapResponse,
  KhataCustomerDetail
} from "@voicekhata/shared";
import Dexie, { type Table } from "dexie";

export interface CachedProductRecord extends BootstrapProduct {
  shopId: string;
  updatedAt: string;
}

export interface CachedCustomerRecord extends BootstrapCustomer {
  shopId: string;
  updatedAt: string;
}

export interface CachedKhataDetailRecord {
  key: string; // `${shopId}:${customerId}`
  shopId: string;
  customerId: string;
  detail: KhataCustomerDetail;
  updatedAt: string;
}

export type NonSaleMutationKind =
  | "CREATE_CUSTOMER"
  | "CREATE_EXPENSE"
  | "CREATE_PURCHASE"
  | "VOID_INVOICE"
  | "LOOSE_BIN_EMPTY"
  | "TOGGLE_SEASONAL"
  | "UPDATE_MRP";

export type MutationSyncStatus = "pending" | "syncing" | "synced" | "needs_attention";

export interface PendingNonSaleMutation {
  id?: number;
  shopId: string;
  idempotencyKey: string;
  clientTempId?: string;
  kind: NonSaleMutationKind;
  endpoint: string;
  method: "POST" | "PATCH";
  label: string;
  payload: Record<string, unknown>;
  createdAt: string;
  syncStatus: MutationSyncStatus;
  attemptCount: number;
  lastError?: string;
  syncedAt?: string;
}

export class StoreCacheDb extends Dexie {
  cachedProducts!: Table<CachedProductRecord, string>;
  cachedCustomers!: Table<CachedCustomerRecord, string>;
  cachedKhataDetails!: Table<CachedKhataDetailRecord, string>;
  pendingNonSaleMutations!: Table<PendingNonSaleMutation, number>;

  constructor() {
    super("voicekhata_store_cache");
    this.version(1).stores({
      cachedProducts: "id, shopId, skuCode, isFrequent, updatedAt",
      cachedCustomers: "id, shopId, riskTier, displayName, updatedAt",
      cachedKhataDetails: "key, shopId, customerId, updatedAt",
      pendingNonSaleMutations: "++id, shopId, idempotencyKey, syncStatus, kind, createdAt"
    });
  }
}

export const storeCacheDb = new StoreCacheDb();

export async function saveBootstrapCache(bootstrap: BootstrapResponse): Promise<void> {
  const nowIso = new Date().toISOString();
  const shopId = bootstrap.shop.id;

  const productRows: CachedProductRecord[] = bootstrap.products.map((p) => ({
    ...p,
    shopId,
    updatedAt: nowIso
  }));

  const customerRows: CachedCustomerRecord[] = bootstrap.customers.map((c) => ({
    ...c,
    shopId,
    updatedAt: nowIso
  }));

  await storeCacheDb.transaction(
    "rw",
    storeCacheDb.cachedProducts,
    storeCacheDb.cachedCustomers,
    async () => {
      await storeCacheDb.cachedProducts.where("shopId").equals(shopId).delete();
      await storeCacheDb.cachedCustomers.where("shopId").equals(shopId).delete();
      if (productRows.length > 0) {
        await storeCacheDb.cachedProducts.bulkPut(productRows);
      }
      if (customerRows.length > 0) {
        await storeCacheDb.cachedCustomers.bulkPut(customerRows);
      }
    }
  );
}

export async function loadCachedProducts(shopId: string): Promise<CachedProductRecord[]> {
  return storeCacheDb.cachedProducts.where("shopId").equals(shopId).toArray();
}

export async function loadCachedCustomers(shopId: string): Promise<CachedCustomerRecord[]> {
  return storeCacheDb.cachedCustomers.where("shopId").equals(shopId).toArray();
}

export async function upsertCachedCustomer(
  shopId: string,
  customer: BootstrapCustomer
): Promise<void> {
  await storeCacheDb.cachedCustomers.put({
    ...customer,
    shopId,
    updatedAt: new Date().toISOString()
  });
}

export async function saveCachedKhataDetail(
  shopId: string,
  detail: KhataCustomerDetail
): Promise<void> {
  await storeCacheDb.cachedKhataDetails.put({
    key: `${shopId}:${detail.customer.id}`,
    shopId,
    customerId: detail.customer.id,
    detail,
    updatedAt: new Date().toISOString()
  });
}

export async function loadCachedKhataDetail(
  shopId: string,
  customerId: string
): Promise<KhataCustomerDetail | null> {
  const row = await storeCacheDb.cachedKhataDetails.get(`${shopId}:${customerId}`);
  return row?.detail ?? null;
}

export async function enqueueNonSaleMutation(
  entry: Omit<PendingNonSaleMutation, "id" | "createdAt" | "syncStatus" | "attemptCount">
): Promise<number> {
  return storeCacheDb.pendingNonSaleMutations.add({
    ...entry,
    createdAt: new Date().toISOString(),
    syncStatus: "pending",
    attemptCount: 0
  });
}

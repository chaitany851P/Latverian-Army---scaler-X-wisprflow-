import {
  customerAliases,
  customers,
  inventoryBatches,
  ledgerEntries,
  looseBins,
  productAliases,
  products,
  stockMovements,
  suppliers,
  type VoiceKhataTx
} from "@voicekhata/db";
import {
  getCatalogForPreset,
  STARTER_CUSTOMERS,
  transliterateIndicToLatin,
  type LocaleCode,
  type SeedSku,
  type StorePreset
} from "@voicekhata/shared";
import { addDaysIso } from "./shop-math.js";

function resolveProductUnits(sku: SeedSku): {
  baseUnit: "g" | "ml" | "pcs";
  sellUnitBaseQty: number;
  purchaseUnitName: string;
  conversionFactorBase: number;
  freshnessWindowDays: number | null;
  minThresholdBase: number;
} {
  if (sku.skuType === "loose") {
    const isLitre = sku.unitLabel.toLowerCase().includes("l");
    const baseUnit: "g" | "ml" = isLitre ? "ml" : "g";
    const sellUnitBaseQty = Math.max(1, Math.round(sku.baseMultiplier));
    let freshnessWindowDays = 120;
    if (sku.skuId.includes("ATTA")) {
      freshnessWindowDays = 35;
    } else if (
      sku.skuId.includes("POTATO") ||
      sku.skuId.includes("TOMATO") ||
      sku.skuId.includes("ONION")
    ) {
      freshnessWindowDays = 10;
    }
    return {
      baseUnit,
      sellUnitBaseQty,
      purchaseUnitName: "bori",
      conversionFactorBase: 50_000,
      freshnessWindowDays,
      minThresholdBase: 5_000
    };
  }

  return {
    baseUnit: "pcs",
    sellUnitBaseQty: 1,
    purchaseUnitName: "peti",
    conversionFactorBase: 12,
    freshnessWindowDays: null,
    minThresholdBase: 5
  };
}

export async function seedStarterShopData(
  tx: VoiceKhataTx,
  params: {
    shopId: string;
    presetType: StorePreset;
    defaultLanguage: LocaleCode;
    businessDate: string;
    seedDemoData: boolean;
  }
): Promise<{ seededProductsCount: number; seededCustomersCount: number }> {
  const { shopId, presetType, defaultLanguage, businessDate, seedDemoData } = params;

  if (!seedDemoData) {
    return { seededProductsCount: 0, seededCustomersCount: 0 };
  }

  const [defaultSupplier] = await tx
    .insert(suppliers)
    .values({
      shopId,
      name: "Local Wholesale Mandi",
      nameNormalized: "local wholesale mandi",
      leadTimeDays: 2,
      isActive: true
    })
    .returning({ id: suppliers.id });

  if (!defaultSupplier) {
    throw new Error("Failed to create default supplier");
  }

  const catalog = getCatalogForPreset(presetType);
  const insertedProducts: Array<{
    id: string;
    sku: SeedSku;
    costPricePaise: number;
    sellPricePaise: number;
  }> = [];

  for (let i = 0; i < catalog.length; i += 1) {
    const sku = catalog[i];
    if (!sku) continue;
    const units = resolveProductUnits(sku);
    const costPricePaise = Math.round(sku.sellPricePaise * 0.8);
    const canonicalNorm = transliterateIndicToLatin(sku.canonicalName) || sku.skuId.toLowerCase();

    const [createdProduct] = await tx
      .insert(products)
      .values({
        shopId,
        supplierId: defaultSupplier.id,
        skuCode: sku.skuId,
        canonicalName: sku.canonicalName,
        canonicalNameNormalized: canonicalNorm,
        skuType: sku.skuType,
        baseUnit: units.baseUnit,
        sellUnitName: sku.unitLabel,
        sellUnitBaseQty: units.sellUnitBaseQty,
        purchaseUnitName: units.purchaseUnitName,
        conversionFactorBase: units.conversionFactorBase,
        sellPricePaise: sku.sellPricePaise,
        costPricePaise,
        gstRateBps: Math.round(sku.gstPercent * 100),
        isMrpInclusive: sku.isMrpInclusive,
        freshnessWindowDays: units.freshnessWindowDays,
        minThresholdBase: units.minThresholdBase,
        isFrequent: i < 8,
        isActive: true
      })
      .returning({ id: products.id });

    if (!createdProduct) {
      throw new Error(`Failed to insert starter product ${sku.skuId}`);
    }

    insertedProducts.push({
      id: createdProduct.id,
      sku,
      costPricePaise,
      sellPricePaise: sku.sellPricePaise
    });

    const seenAliases = new Set<string>();
    const aliasRows: Array<{
      shopId: string;
      productId: string;
      aliasText: string;
      aliasNormalized: string;
      languageCode: string;
    }> = [];

    for (const rawAlias of sku.aliases) {
      const trimmedAlias = rawAlias.trim();
      const normalizedAlias = transliterateIndicToLatin(trimmedAlias);
      if (!trimmedAlias || !normalizedAlias || seenAliases.has(normalizedAlias)) {
        continue;
      }
      seenAliases.add(normalizedAlias);
      aliasRows.push({
        shopId,
        productId: createdProduct.id,
        aliasText: trimmedAlias,
        aliasNormalized: normalizedAlias,
        languageCode: defaultLanguage
      });
    }

    if (aliasRows.length > 0) {
      await tx.insert(productAliases).values(aliasRows);
    }
  }

  const packedItems = insertedProducts.filter((p) => p.sku.skuType === "packed");
  const looseItems = insertedProducts.filter((p) => p.sku.skuType === "loose");

  for (let i = 0; i < looseItems.length; i += 1) {
    const item = looseItems[i];
    if (!item) continue;
    const openingQty = 25_000;
    const isFallbackAgedDeadStock = packedItems.length < 2 && i === looseItems.length - 1;
    const agedTimestamp = isFallbackAgedDeadStock
      ? new Date(Date.now() - 40 * 86_400_000)
      : new Date();

    const [createdBin] = await tx
      .insert(looseBins)
      .values({
        shopId,
        productId: item.id,
        qtyRemainingBase: openingQty,
        lastRestockedAt: agedTimestamp,
        binLastEmptiedAt: agedTimestamp
      })
      .returning({ id: looseBins.id });

    if (createdBin) {
      await tx.insert(stockMovements).values({
        shopId,
        productId: item.id,
        looseBinId: createdBin.id,
        movementType: "OPENING_STOCK",
        qtyDeltaBase: openingQty,
        unitCostPaiseSnapshot: item.costPricePaise,
        note: "Opening demo loose bin stock",
        createdAt: agedTimestamp
      });
    }
  }

  for (let i = 0; i < packedItems.length; i += 1) {
    const item = packedItems[i];
    if (!item) continue;

    const isNearExpiry = i === 0;
    const isDeadStock = packedItems.length >= 2 && i === packedItems.length - 1;
    const qtyBase = isDeadStock ? 15 : isNearExpiry ? 12 : 24;
    const expiryDate = isNearExpiry
      ? addDaysIso(businessDate, 3)
      : isDeadStock
        ? addDaysIso(businessDate, 180)
        : addDaysIso(businessDate, 90);
    const receivedAt = isDeadStock ? new Date(Date.now() - 40 * 86_400_000) : new Date();
    const batchNo = isNearExpiry ? "EXP-SOON-01" : isDeadStock ? "DEAD-STOCK-01" : "OPENING-01";

    const [createdBatch] = await tx
      .insert(inventoryBatches)
      .values({
        shopId,
        productId: item.id,
        batchNo,
        qtyInitialBase: qtyBase,
        qtyRemainingBase: qtyBase,
        costPricePaise: item.costPricePaise,
        mrpPaise: item.sellPricePaise,
        expiryDate,
        status: "ACTIVE",
        receivedAt
      })
      .returning({ id: inventoryBatches.id });

    if (createdBatch) {
      await tx.insert(stockMovements).values({
        shopId,
        productId: item.id,
        batchId: createdBatch.id,
        movementType: "OPENING_STOCK",
        qtyDeltaBase: qtyBase,
        unitCostPaiseSnapshot: item.costPricePaise,
        note: "Opening demo batch stock",
        createdAt: receivedAt
      });
    }
  }

  let seededCustomersCount = 0;
  for (const seedCust of STARTER_CUSTOMERS) {
    const isRed = seedCust.riskTier === "RED";
    const isAmber = seedCust.riskTier === "AMBER";
    const creditLimitPaise = isAmber ? 50_000 : 200_000;
    const billingCycleDay = seedCust.riskTier === "GREEN" ? 5 : null;
    const displayNorm = transliterateIndicToLatin(seedCust.displayName) || seedCust.customerId.toLowerCase();

    const [createdCustomer] = await tx
      .insert(customers)
      .values({
        shopId,
        customerCode: seedCust.customerId,
        displayName: seedCust.displayName,
        displayNameNormalized: displayNorm,
        preferredLang: defaultLanguage,
        creditLimitPaise,
        billingCycleDay,
        isActive: true
      })
      .returning({ id: customers.id });

    if (!createdCustomer) {
      throw new Error(`Failed to insert starter customer ${seedCust.customerId}`);
    }
    seededCustomersCount += 1;

    const seenCustAliases = new Set<string>();
    const custAliasRows: Array<{
      shopId: string;
      customerId: string;
      aliasText: string;
      aliasNormalized: string;
    }> = [];
    for (const rawAlias of seedCust.aliases) {
      const trimmedAlias = rawAlias.trim();
      const normAlias = transliterateIndicToLatin(trimmedAlias);
      if (!trimmedAlias || !normAlias || seenCustAliases.has(normAlias)) {
        continue;
      }
      seenCustAliases.add(normAlias);
      custAliasRows.push({
        shopId,
        customerId: createdCustomer.id,
        aliasText: trimmedAlias,
        aliasNormalized: normAlias
      });
    }
    if (custAliasRows.length > 0) {
      await tx.insert(customerAliases).values(custAliasRows);
    }

    if (seedCust.previousBalancePaise > 0) {
      const entryDate = isRed
        ? addDaysIso(businessDate, -25)
        : isAmber
          ? addDaysIso(businessDate, -5)
          : businessDate;
      const dueDate = isRed
        ? addDaysIso(businessDate, -10)
        : isAmber
          ? addDaysIso(businessDate, 2)
          : addDaysIso(businessDate, 15);

      await tx.insert(ledgerEntries).values({
        shopId,
        partyType: "CUSTOMER",
        customerId: createdCustomer.id,
        txIdempotencyKey: `onboard-seed:${shopId}:${seedCust.customerId}`,
        entrySeq: 1,
        entryType: "SALE_DEBIT",
        direction: "DEBIT",
        paymentMode: "CREDIT",
        amountPaise: seedCust.previousBalancePaise,
        entryDate,
        dueDate,
        note: "Opening demo khata balance"
      });
    }
  }

  return {
    seededProductsCount: insertedProducts.length,
    seededCustomersCount
  };
}

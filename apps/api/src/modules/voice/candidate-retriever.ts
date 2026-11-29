import { type DbHandle, products, shops, withShopTx } from "@voicekhata/db";
import {
  transliterateIndicToLatin,
  type SeedCustomer,
  type SeedSku,
  type StorePreset
} from "@voicekhata/shared";
import { eq, sql } from "drizzle-orm";

interface RawProductCandidateRow {
  product_id: string;
  sku_code: string | null;
  canonical_name: string;
  sku_type: "packed" | "loose";
  sell_unit_name: string;
  sell_unit_base_qty: number;
  sell_price_paise: number;
  gst_rate_bps: number;
  is_mrp_inclusive: boolean;
  aliases: string[] | null;
}

interface RawCustomerCandidateRow {
  customer_id: string;
  display_name: string;
  balance_paise: number;
  credit_limit_paise: number;
  overdue_count: number;
  aliases: string[] | null;
}

/**
 * Fetches Top-15 shop SKUs and Top-10 customers using Postgres `pg_trgm` word_similarity
 * inside `withShopTx` so custom shop catalogs feed seamlessly into voice extraction.
 */
export async function retrieveShopVoiceCandidates(
  dbHandle: DbHandle,
  shopId: string,
  rawTranscript: string,
  fallbackPreset: StorePreset
): Promise<{ catalog: SeedSku[]; customers: SeedCustomer[] } | null> {
  const normalizedQuery = transliterateIndicToLatin(rawTranscript);
  if (!normalizedQuery) {
    return null;
  }

  return withShopTx(dbHandle.db, shopId, async (tx) => {
    const [shopRow] = await tx
      .select({ presetType: shops.presetType })
      .from(shops)
      .where(eq(shops.id, shopId))
      .limit(1);

    if (!shopRow) {
      return null;
    }

    const activePreset = (shopRow.presetType as StorePreset) ?? fallbackPreset;

    const skuResult = await tx.execute(sql`
      SELECT
        p.id AS product_id,
        p.sku_code,
        p.canonical_name,
        p.sku_type,
        p.sell_unit_name,
        p.sell_unit_base_qty,
        p.sell_price_paise,
        p.gst_rate_bps,
        p.is_mrp_inclusive,
        COALESCE(array_agg(DISTINCT pa.alias_normalized) FILTER (WHERE pa.alias_normalized IS NOT NULL), '{}') AS aliases
      FROM ${products} p
      LEFT JOIN product_aliases pa
        ON pa.shop_id = p.shop_id AND pa.product_id = p.id
      WHERE p.shop_id = ${shopId}::uuid AND p.is_active = true
      GROUP BY p.id
      ORDER BY
        MAX(GREATEST(
          word_similarity(COALESCE(pa.alias_normalized, p.canonical_name_normalized), ${normalizedQuery}),
          word_similarity(p.canonical_name_normalized, ${normalizedQuery})
        )) DESC,
        p.is_frequent DESC,
        p.canonical_name ASC
      LIMIT 15
    `);

    const customerResult = await tx.execute(sql`
      SELECT
        c.id AS customer_id,
        c.display_name,
        c.credit_limit_paise,
        COALESCE(SUM(CASE WHEN l.direction = 'DEBIT' THEN l.amount_paise ELSE -l.amount_paise END), 0)::bigint AS balance_paise,
        COUNT(*) FILTER (
          WHERE l.entry_type = 'SALE_DEBIT'
            AND l.due_date IS NOT NULL
            AND l.due_date < (NOW() AT TIME ZONE COALESCE(s.timezone, 'Asia/Kolkata'))::date
            AND NOT EXISTS (
              SELECT 1 FROM ledger_entries rv
              WHERE rv.shop_id = l.shop_id AND rv.reversed_entry_id = l.id
            )
        )::int AS overdue_count,
        COALESCE(array_agg(DISTINCT ca.alias_normalized) FILTER (WHERE ca.alias_normalized IS NOT NULL), '{}') AS aliases
      FROM customers c
      JOIN shops s ON s.id = c.shop_id
      LEFT JOIN customer_aliases ca
        ON ca.shop_id = c.shop_id AND ca.customer_id = c.id
      LEFT JOIN ledger_entries l
        ON l.shop_id = c.shop_id AND l.customer_id = c.id
      WHERE c.shop_id = ${shopId}::uuid AND c.is_active = true
      GROUP BY c.id
      ORDER BY
        MAX(GREATEST(
          word_similarity(COALESCE(ca.alias_normalized, c.display_name_normalized), ${normalizedQuery}),
          word_similarity(c.display_name_normalized, ${normalizedQuery})
        )) DESC,
        c.display_name ASC
      LIMIT 10
    `);

    const skuRows = skuResult.rows as unknown as RawProductCandidateRow[];
    const customerRows = customerResult.rows as unknown as RawCustomerCandidateRow[];

    const catalog: SeedSku[] = skuRows.map((row) => ({
      skuId: row.product_id,
      canonicalName: row.canonical_name,
      aliases: row.aliases && row.aliases.length > 0 ? row.aliases : [transliterateIndicToLatin(row.canonical_name)],
      presets: [activePreset],
      skuType: row.sku_type,
      unitLabel: row.sell_unit_name,
      baseMultiplier: Math.max(1, Number(row.sell_unit_base_qty)),
      sellPricePaise: Number(row.sell_price_paise),
      gstPercent: Number(row.gst_rate_bps) / 100,
      isMrpInclusive: row.is_mrp_inclusive
    }));

    const mappedCustomers: SeedCustomer[] = customerRows.map((row) => {
      const balance = Math.max(0, Number(row.balance_paise));
      const limit = Number(row.credit_limit_paise);
      const riskTier: SeedCustomer["riskTier"] =
        balance > 0 && (row.overdue_count > 0 || (limit > 0 && balance > limit))
          ? "RED"
          : balance > 0 && limit > 0 && balance >= Math.round(limit * 0.75)
            ? "AMBER"
            : "GREEN";
      return {
        customerId: row.customer_id,
        displayName: row.display_name,
        aliases:
          row.aliases && row.aliases.length > 0
            ? row.aliases
            : [transliterateIndicToLatin(row.display_name)],
        previousBalancePaise: balance,
        riskTier
      };
    });

    return { catalog, customers: mappedCustomers };
  });
}

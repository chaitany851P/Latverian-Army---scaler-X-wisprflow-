import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgPolicy,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid
} from "drizzle-orm/pg-core";

const currentShopIdExpr = sql`(SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)`;
const systemScopeExpr = sql`current_setting('app.system_scope', true) = 'system'`;

const tenantPolicy = (tableName: string) =>
  pgPolicy(`${tableName}_tenant_isolation`, {
    for: "all",
    to: "public",
    using: sql`shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)`,
    withCheck: sql`shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)`
  });

// 0a. USERS
export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash"),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    avatarUrl: text("avatar_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_users_email").on(t.email),
    check(
      "chk_users_email_lowercase",
      sql`email = lower(trim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\\.[^[:space:]@]+$'`
    ),
    check("chk_users_name_nonempty", sql`length(trim(name)) > 0`),
    pgPolicy("users_system_all", {
      for: "all",
      to: "public",
      using: systemScopeExpr,
      withCheck: systemScopeExpr
    }),
    pgPolicy("users_tenant_member_select", {
      for: "select",
      to: "public",
      using: sql`EXISTS (SELECT 1 FROM public.shop_memberships m WHERE m.user_id = users.id AND m.shop_id = ${currentShopIdExpr})`
    })
  ]
);

// 0b. USER IDENTITIES (email + google)
export const userIdentities = pgTable(
  "user_identities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerUserId: text("provider_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_user_identities_provider_uid").on(t.provider, t.providerUserId),
    unique("uq_user_identities_user_provider").on(t.userId, t.provider),
    index("idx_user_identities_user").on(t.userId),
    check("chk_user_identities_provider", sql`provider IN ('email', 'google')`),
    check("chk_user_identities_provider_uid_nonempty", sql`length(trim(provider_user_id)) > 0`),
    pgPolicy("user_identities_system_all", {
      for: "all",
      to: "public",
      using: systemScopeExpr,
      withCheck: systemScopeExpr
    })
  ]
);

// 1. SHOPS (Backwards-compatible extension of baseline table)
export const shops = pgTable(
  "shops",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    presetType: text("preset_type").notNull().default("kirana"),
    defaultLanguage: text("default_language").notNull().default("hi"),
    gstMode: text("gst_mode").notNull().default("unregistered"),
    upiVpa: text("upi_vpa"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    openingCashPaise: bigint("opening_cash_paise", { mode: "number" }).notNull().default(0),
    pinHash: text("pin_hash"),
    ownerPhone: text("owner_phone"),
    gstin: text("gstin"),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    expiryAlertDays: integer("expiry_alert_days").notNull().default(5),
    isOnboarded: boolean("is_onboarded").notNull().default(false),
    onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
    slug: text("slug"),
    customDomain: text("custom_domain"),
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "restrict" }),
    coldStart: boolean("cold_start").notNull().default(true),
    gallaResetMode: text("galla_reset_mode").notNull().default("ZERO"),
    gallaCustomResetPaise: bigint("galla_custom_reset_paise", { mode: "number" }).notNull().default(0),
    gallaMinThresholdPaise: bigint("galla_min_threshold_paise", { mode: "number" }).notNull().default(0),
    settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    uniqueIndex("uq_shops_owner_phone")
      .on(t.ownerPhone)
      .where(sql`owner_phone IS NOT NULL`),
    uniqueIndex("uq_shops_slug")
      .on(t.slug)
      .where(sql`slug IS NOT NULL`),
    uniqueIndex("uq_shops_custom_domain")
      .on(t.customDomain)
      .where(sql`custom_domain IS NOT NULL`),
    index("idx_shops_owner_user")
      .on(t.ownerUserId)
      .where(sql`owner_user_id IS NOT NULL`),
    check("chk_shops_name_nonempty", sql`length(trim(name)) > 0`),
    check("chk_shops_slug_normalized", sql`slug IS NULL OR slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'`),
    check(
      "chk_shops_custom_domain_norm",
      sql`custom_domain IS NULL OR (custom_domain = lower(trim(custom_domain)) AND custom_domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$')`
    ),
    check("chk_shops_galla_reset_mode", sql`galla_reset_mode IN ('ZERO', 'CUSTOM', 'CARRY_FORWARD')`),
    check("chk_shops_galla_custom_reset_nonneg", sql`galla_custom_reset_paise >= 0`),
    check("chk_shops_galla_min_threshold_nonneg", sql`galla_min_threshold_paise >= 0`),
    check("chk_shops_settings_object", sql`jsonb_typeof(settings) = 'object'`),
    check(
      "chk_shops_preset_type",
      sql`preset_type IN ('kirana', 'dairy', 'produce', 'stationery', 'general', 'mini_supermarket')`
    ),
    check(
      "chk_shops_default_language",
      sql`default_language IN ('hi', 'gu', 'mr', 'pa', 'ta', 'te', 'ml', 'bn', 'kn', 'en')`
    ),
    check("chk_shops_gst_mode", sql`gst_mode IN ('unregistered', 'composition', 'regular')`),
    check("chk_shops_opening_cash_nonneg", sql`opening_cash_paise >= 0`),
    check("chk_shops_expiry_alert_days", sql`expiry_alert_days BETWEEN 1 AND 365`),
    check(
      "chk_shops_gstin_format",
      sql`gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'`
    ),
    check(
      "chk_shops_upi_vpa_format",
      sql`upi_vpa IS NULL OR upi_vpa ~ '^[^@[:space:]]+@[^@[:space:]]+$'`
    ),
    pgPolicy("shops_select_tenant_or_system", {
      for: "select",
      to: "public",
      using: sql`id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid) OR current_setting('app.system_scope', true) = 'system'`
    }),
    pgPolicy("shops_insert_self", {
      for: "insert",
      to: "public",
      withCheck: sql`id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)`
    }),
    pgPolicy("shops_update_self", {
      for: "update",
      to: "public",
      using: sql`id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)`,
      withCheck: sql`id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)`
    }),
    pgPolicy("shops_delete_self", {
      for: "delete",
      to: "public",
      using: sql`id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)`
    })
  ]
);

// 1b. SHOP MEMBERSHIPS
export const shopMemberships = pgTable(
  "shop_memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_shop_memberships_shop_user").on(t.shopId, t.userId),
    index("idx_shop_memberships_user").on(t.userId, t.shopId),
    check("chk_shop_memberships_role", sql`role IN ('OWNER', 'MANAGER', 'STAFF')`),
    pgPolicy("shop_memberships_tenant_or_system", {
      for: "all",
      to: "public",
      using: sql`shop_id = ${currentShopIdExpr} OR ${systemScopeExpr}`,
      withCheck: sql`shop_id = ${currentShopIdExpr} OR ${systemScopeExpr}`
    })
  ]
);

// 1c. SESSIONS
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activeShopId: uuid("active_shop_id").references(() => shops.id, { onDelete: "set null" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_sessions_token_hash").on(t.tokenHash),
    index("idx_sessions_user_active")
      .on(t.userId, t.expiresAt.desc())
      .where(sql`revoked_at IS NULL`),
    index("idx_sessions_active_shop")
      .on(t.activeShopId)
      .where(sql`active_shop_id IS NOT NULL`),
    check("chk_sessions_token_hash_nonempty", sql`length(trim(token_hash)) > 0`),
    check("chk_sessions_expiry_after_create", sql`expires_at > created_at`),
    pgPolicy("sessions_system_all", {
      for: "all",
      to: "public",
      using: systemScopeExpr,
      withCheck: systemScopeExpr
    })
  ]
);

// 1d. EMAIL VERIFICATION TOKENS
export const emailVerificationTokens = pgTable(
  "email_verification_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_email_verification_tokens_hash").on(t.tokenHash),
    index("idx_evt_user_unused")
      .on(t.userId, t.createdAt.desc())
      .where(sql`used_at IS NULL`),
    check(
      "chk_evt_email_lowercase",
      sql`email = lower(trim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\\.[^[:space:]@]+$'`
    ),
    check("chk_evt_token_hash_nonempty", sql`length(trim(token_hash)) > 0`),
    check("chk_evt_expiry_after_create", sql`expires_at > created_at`),
    pgPolicy("email_verification_tokens_system_all", {
      for: "all",
      to: "public",
      using: systemScopeExpr,
      withCheck: systemScopeExpr
    })
  ]
);

// 2. SUPPLIERS
export const suppliers = pgTable(
  "suppliers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    nameNormalized: text("name_normalized").notNull(),
    phone: text("phone"),
    gstin: text("gstin"),
    leadTimeDays: smallint("lead_time_days").notNull().default(2),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_suppliers_shop_id").on(t.shopId, t.id),
    unique("uq_suppliers_shop_name_norm").on(t.shopId, t.nameNormalized),
    index("idx_suppliers_shop_active").on(t.shopId, t.isActive),
    index("idx_suppliers_name_trgm").using("gin", t.nameNormalized.op("gin_trgm_ops")),
    check("chk_suppliers_name_nonempty", sql`length(trim(name)) > 0`),
    check("chk_suppliers_lead_time", sql`lead_time_days BETWEEN 0 AND 180`),
    tenantPolicy("suppliers")
  ]
);

// 2b. CATEGORIES
export const categories = pgTable(
  "categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    nameNormalized: text("name_normalized").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_categories_shop_id").on(t.shopId, t.id),
    unique("uq_categories_shop_name_norm").on(t.shopId, t.nameNormalized),
    index("idx_categories_name_trgm").using("gin", t.nameNormalized.op("gin_trgm_ops")),
    check("chk_categories_name_nonempty", sql`length(trim(name)) > 0`),
    check(
      "chk_categories_name_norm",
      sql`length(trim(name_normalized)) > 0 AND name_normalized = lower(trim(name_normalized))`
    ),
    tenantPolicy("categories")
  ]
);

// 3. PRODUCTS
export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    supplierId: uuid("supplier_id"),
    categoryId: uuid("category_id"),
    unitCategory: text("unit_category").notNull().default("count"),
    isDeleted: boolean("is_deleted").notNull().default(false),
    skuCode: text("sku_code"),
    canonicalName: text("canonical_name").notNull(),
    canonicalNameNormalized: text("canonical_name_normalized").notNull(),
    skuType: text("sku_type").notNull(),
    baseUnit: text("base_unit").notNull(),
    sellUnitName: text("sell_unit_name").notNull(),
    sellUnitBaseQty: integer("sell_unit_base_qty").notNull().default(1),
    purchaseUnitName: text("purchase_unit_name").notNull().default("pcs"),
    conversionFactorBase: integer("conversion_factor_base").notNull().default(1),
    sellPricePaise: bigint("sell_price_paise", { mode: "number" }).notNull(),
    costPricePaise: bigint("cost_price_paise", { mode: "number" }).notNull().default(0),
    gstRateBps: integer("gst_rate_bps").notNull().default(0),
    isMrpInclusive: boolean("is_mrp_inclusive").notNull().default(true),
    hsnCode: text("hsn_code"),
    freshnessWindowDays: integer("freshness_window_days"),
    minThresholdBase: bigint("min_threshold_base", { mode: "number" }).notNull().default(0),
    isSeasonal: boolean("is_seasonal").notNull().default(false),
    seasonalSnoozedUntil: date("seasonal_snoozed_until", { mode: "string" }),
    isFrequent: boolean("is_frequent").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_products_shop_id").on(t.shopId, t.id),
    foreignKey({
      name: "fk_products_shop_supplier",
      columns: [t.shopId, t.supplierId],
      foreignColumns: [suppliers.shopId, suppliers.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_products_shop_category",
      columns: [t.shopId, t.categoryId],
      foreignColumns: [categories.shopId, categories.id]
    }).onDelete("restrict"),
    index("idx_products_shop_category")
      .on(t.shopId, t.categoryId)
      .where(sql`category_id IS NOT NULL`),
    index("idx_products_shop_live")
      .on(t.shopId, t.isActive, t.skuType)
      .where(sql`is_deleted = false`),
    check("chk_products_unit_category_nonempty", sql`length(trim(unit_category)) > 0`),
    uniqueIndex("uq_products_shop_sku_code")
      .on(t.shopId, t.skuCode)
      .where(sql`sku_code IS NOT NULL`),
    uniqueIndex("uq_products_shop_canonical_active")
      .on(t.shopId, t.canonicalNameNormalized)
      .where(sql`is_active = true`),
    index("idx_products_shop_supplier")
      .on(t.shopId, t.supplierId)
      .where(sql`supplier_id IS NOT NULL`),
    index("idx_products_shop_active_type").on(t.shopId, t.isActive, t.skuType),
    index("idx_products_name_trgm").using("gin", t.canonicalNameNormalized.op("gin_trgm_ops")),
    check("chk_products_name_nonempty", sql`length(trim(canonical_name)) > 0`),
    check("chk_products_sku_type", sql`sku_type IN ('packed', 'loose')`),
    check("chk_products_base_unit", sql`base_unit IN ('g', 'ml', 'pcs')`),
    check("chk_products_sell_unit_base_qty", sql`sell_unit_base_qty > 0`),
    check("chk_products_conversion_factor", sql`conversion_factor_base > 0`),
    check("chk_products_sell_price_nonneg", sql`sell_price_paise >= 0`),
    check("chk_products_cost_price_nonneg", sql`cost_price_paise >= 0`),
    check("chk_products_gst_rate_bps", sql`gst_rate_bps BETWEEN 0 AND 10000`),
    check("chk_products_min_threshold_nonneg", sql`min_threshold_base >= 0`),
    check(
      "chk_products_freshness_window",
      sql`freshness_window_days IS NULL OR freshness_window_days > 0`
    ),
    tenantPolicy("products")
  ]
);

// 4. PRODUCT ALIASES (pg_trgm voice SKU lookup)
export const productAliases = pgTable(
  "product_aliases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    productId: uuid("product_id").notNull(),
    aliasText: text("alias_text").notNull(),
    aliasNormalized: text("alias_normalized").notNull(),
    languageCode: text("language_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    foreignKey({
      name: "fk_product_aliases_product",
      columns: [t.shopId, t.productId],
      foreignColumns: [products.shopId, products.id]
    }).onDelete("cascade"),
    unique("uq_product_aliases_shop_product_norm").on(t.shopId, t.productId, t.aliasNormalized),
    index("idx_product_aliases_shop_product").on(t.shopId, t.productId),
    index("idx_product_aliases_norm_trgm").using("gin", t.aliasNormalized.op("gin_trgm_ops")),
    index("idx_product_aliases_raw_trgm").using("gin", t.aliasText.op("gin_trgm_ops")),
    check(
      "chk_product_aliases_nonempty",
      sql`length(trim(alias_text)) > 0 AND length(trim(alias_normalized)) > 0`
    ),
    tenantPolicy("product_aliases")
  ]
);

// 4b. PRODUCT UNIT PRESETS
export const productUnitPresets = pgTable(
  "product_unit_presets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    productId: uuid("product_id").notNull(),
    label: text("label").notNull(),
    qtyBase: bigint("qty_base", { mode: "number" }).notNull(),
    unitName: text("unit_name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    foreignKey({
      name: "fk_product_unit_presets_product",
      columns: [t.shopId, t.productId],
      foreignColumns: [products.shopId, products.id]
    }).onDelete("cascade"),
    unique("uq_product_unit_presets_shop_prod_label").on(t.shopId, t.productId, t.label),
    index("idx_product_unit_presets_shop_product").on(t.shopId, t.productId, t.sortOrder),
    check("chk_pup_label_nonempty", sql`length(trim(label)) > 0`),
    check("chk_pup_qty_base_pos", sql`qty_base > 0`),
    check("chk_pup_unit_name_nonempty", sql`length(trim(unit_name)) > 0`),
    check("chk_pup_sort_order_nonneg", sql`sort_order >= 0`),
    tenantPolicy("product_unit_presets")
  ]
);

// 4c. PRICE HISTORY
export const priceHistory = pgTable(
  "price_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    productId: uuid("product_id").notNull(),
    changedByUserId: uuid("changed_by_user_id").references(() => users.id, { onDelete: "set null" }),
    priceType: text("price_type").notNull(),
    oldPaise: bigint("old_paise", { mode: "number" }).notNull(),
    newPaise: bigint("new_paise", { mode: "number" }).notNull(),
    source: text("source").notNull().default("MANUAL"),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    foreignKey({
      name: "fk_price_history_product",
      columns: [t.shopId, t.productId],
      foreignColumns: [products.shopId, products.id]
    }).onDelete("restrict"),
    index("idx_price_history_shop_prod_created").on(t.shopId, t.productId, t.createdAt.desc()),
    index("idx_price_history_changed_by")
      .on(t.changedByUserId)
      .where(sql`changed_by_user_id IS NOT NULL`),
    check("chk_price_history_type", sql`price_type IN ('SELL_MRP', 'COST_PRICE')`),
    check("chk_price_history_paise_nonneg", sql`old_paise >= 0 AND new_paise >= 0`),
    check("chk_price_history_source_nonempty", sql`length(trim(source)) > 0`),
    tenantPolicy("price_history")
  ]
);

// 5. CUSTOMERS
export const customers = pgTable(
  "customers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    customerCode: text("customer_code"),
    displayName: text("display_name").notNull(),
    displayNameNormalized: text("display_name_normalized").notNull(),
    phone: text("phone"),
    preferredLang: text("preferred_lang").notNull().default("hi"),
    creditLimitPaise: bigint("credit_limit_paise", { mode: "number" }).notNull().default(200000),
    billingCycleDay: smallint("billing_cycle_day"),
    whatsappOptIn: boolean("whatsapp_opt_in").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_customers_shop_id").on(t.shopId, t.id),
    uniqueIndex("uq_customers_shop_code")
      .on(t.shopId, t.customerCode)
      .where(sql`customer_code IS NOT NULL`),
    uniqueIndex("uq_customers_shop_phone")
      .on(t.shopId, t.phone)
      .where(sql`phone IS NOT NULL`),
    index("idx_customers_shop_active").on(t.shopId, t.isActive),
    index("idx_customers_name_trgm").using("gin", t.displayNameNormalized.op("gin_trgm_ops")),
    check("chk_customers_name_nonempty", sql`length(trim(display_name)) > 0`),
    check("chk_customers_credit_limit_nonneg", sql`credit_limit_paise >= 0`),
    check(
      "chk_customers_billing_cycle_day",
      sql`billing_cycle_day IS NULL OR billing_cycle_day BETWEEN 1 AND 31`
    ),
    check(
      "chk_customers_preferred_lang",
      sql`preferred_lang IN ('hi', 'gu', 'mr', 'pa', 'ta', 'te', 'ml', 'bn', 'kn', 'en')`
    ),
    tenantPolicy("customers")
  ]
);

// 6. CUSTOMER ALIASES (pg_trgm disambiguation instead of un-indexable text[])
export const customerAliases = pgTable(
  "customer_aliases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id").notNull(),
    aliasText: text("alias_text").notNull(),
    aliasNormalized: text("alias_normalized").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    foreignKey({
      name: "fk_customer_aliases_customer",
      columns: [t.shopId, t.customerId],
      foreignColumns: [customers.shopId, customers.id]
    }).onDelete("cascade"),
    unique("uq_customer_aliases_shop_cust_norm").on(t.shopId, t.customerId, t.aliasNormalized),
    index("idx_customer_aliases_shop_customer").on(t.shopId, t.customerId),
    index("idx_customer_aliases_norm_trgm").using("gin", t.aliasNormalized.op("gin_trgm_ops")),
    check(
      "chk_customer_aliases_nonempty",
      sql`length(trim(alias_text)) > 0 AND length(trim(alias_normalized)) > 0`
    ),
    tenantPolicy("customer_aliases")
  ]
);

// 7. PURCHASE RECEIPTS (Supplier bulk intake & parchaa header)
export const purchaseReceipts = pgTable(
  "purchase_receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    supplierId: uuid("supplier_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    supplierInvoiceNo: text("supplier_invoice_no"),
    status: text("status").notNull().default("COMMITTED"),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    cashPaidPaise: bigint("cash_paid_paise", { mode: "number" }).notNull().default(0),
    upiPaidPaise: bigint("upi_paid_paise", { mode: "number" }).notNull().default(0),
    creditPaise: bigint("credit_paise", { mode: "number" }).notNull().default(0),
    rawTranscript: text("raw_transcript"),
    source: text("source").notNull().default("MANUAL"),
    purchaseDate: date("purchase_date", { mode: "string" }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    voidBusinessDate: date("void_business_date", { mode: "string" }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_purchase_receipts_shop_id").on(t.shopId, t.id),
    unique("uq_purchase_receipts_idempotency").on(t.shopId, t.idempotencyKey),
    foreignKey({
      name: "fk_purchase_receipts_supplier",
      columns: [t.shopId, t.supplierId],
      foreignColumns: [suppliers.shopId, suppliers.id]
    }).onDelete("restrict"),
    index("idx_purchase_receipts_shop_supplier")
      .on(t.shopId, t.supplierId)
      .where(sql`supplier_id IS NOT NULL`),
    index("idx_purchase_receipts_shop_date").on(t.shopId, t.purchaseDate),
    index("idx_purchase_receipts_void_date")
      .on(t.shopId, t.voidBusinessDate)
      .where(sql`status = 'VOIDED' AND void_business_date IS NOT NULL`),
    index("idx_purchase_receipts_created_by")
      .on(t.createdByUserId)
      .where(sql`created_by_user_id IS NOT NULL`),
    check("chk_purchase_receipts_status", sql`status IN ('COMMITTED', 'VOIDED')`),
    check(
      "chk_purchase_receipts_void_ts",
      sql`(status = 'VOIDED' AND voided_at IS NOT NULL AND void_business_date IS NOT NULL) OR (status <> 'VOIDED' AND voided_at IS NULL AND void_business_date IS NULL)`
    ),
    check("chk_purchase_receipts_source", sql`source IN ('VOICE', 'MANUAL', 'OCR', 'OFFLINE_SYNC')`),
    check(
      "chk_purchase_receipts_amounts_nonneg",
      sql`total_paise >= 0 AND cash_paid_paise >= 0 AND upi_paid_paise >= 0 AND credit_paise >= 0`
    ),
    check(
      "chk_purchase_receipts_split_sum",
      sql`cash_paid_paise + upi_paid_paise + credit_paise = total_paise`
    ),
    check("chk_purchase_receipts_credit_supplier", sql`credit_paise = 0 OR supplier_id IS NOT NULL`),
    tenantPolicy("purchase_receipts")
  ]
);

// 7b. PURCHASE ITEMS (Line-item breakdown for purchase receipts)
export const purchaseItems = pgTable(
  "purchase_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    purchaseReceiptId: uuid("purchase_receipt_id").notNull(),
    productId: uuid("product_id").notNull(),
    productNameSnapshot: text("product_name_snapshot").notNull(),
    purchaseUnitName: text("purchase_unit_name").notNull().default("pcs"),
    qtyPurchaseUnits: numeric("qty_purchase_units", { precision: 14, scale: 3, mode: "number" }).notNull(),
    qtyBaseAdded: bigint("qty_base_added", { mode: "number" }).notNull(),
    costPerUnitPaise: bigint("cost_per_unit_paise", { mode: "number" }).notNull().default(0),
    mrpPerUnitPaise: bigint("mrp_per_unit_paise", { mode: "number" }).notNull().default(0),
    lineTotalPaise: bigint("line_total_paise", { mode: "number" }).notNull(),
    batchNo: text("batch_no"),
    expiryDate: date("expiry_date", { mode: "string" }),
    isVoided: boolean("is_voided").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_purchase_items_shop_id").on(t.shopId, t.id),
    foreignKey({
      name: "fk_purchase_items_receipt",
      columns: [t.shopId, t.purchaseReceiptId],
      foreignColumns: [purchaseReceipts.shopId, purchaseReceipts.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_purchase_items_product",
      columns: [t.shopId, t.productId],
      foreignColumns: [products.shopId, products.id]
    }).onDelete("restrict"),
    index("idx_purchase_items_shop_receipt").on(t.shopId, t.purchaseReceiptId),
    index("idx_purchase_items_shop_prod_created").on(t.shopId, t.productId, t.createdAt.desc()),
    check("chk_purchase_items_name_nonempty", sql`length(trim(product_name_snapshot)) > 0`),
    check("chk_purchase_items_unit_nonempty", sql`length(trim(purchase_unit_name)) > 0`),
    check("chk_purchase_items_qty_units_pos", sql`qty_purchase_units > 0`),
    check("chk_purchase_items_qty_base_pos", sql`qty_base_added > 0`),
    check(
      "chk_purchase_items_money_nonneg",
      sql`cost_per_unit_paise >= 0 AND mrp_per_unit_paise >= 0 AND line_total_paise >= 0`
    ),
    tenantPolicy("purchase_items")
  ]
);

// 8. INVENTORY BATCHES (Packed Items — FEFO)
export const inventoryBatches = pgTable(
  "inventory_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    productId: uuid("product_id").notNull(),
    purchaseReceiptId: uuid("purchase_receipt_id"),
    batchNo: text("batch_no"),
    qtyInitialBase: bigint("qty_initial_base", { mode: "number" }).notNull(),
    qtyRemainingBase: bigint("qty_remaining_base", { mode: "number" }).notNull(),
    costPricePaise: bigint("cost_price_paise", { mode: "number" }).notNull().default(0),
    mrpPaise: bigint("mrp_paise", { mode: "number" }).notNull().default(0),
    expiryDate: date("expiry_date", { mode: "string" }),
    status: text("status").notNull().default("ACTIVE"),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_inventory_batches_shop_id").on(t.shopId, t.id),
    foreignKey({
      name: "fk_batches_product",
      columns: [t.shopId, t.productId],
      foreignColumns: [products.shopId, products.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_batches_purchase_receipt",
      columns: [t.shopId, t.purchaseReceiptId],
      foreignColumns: [purchaseReceipts.shopId, purchaseReceipts.id]
    }).onDelete("restrict"),
    index("idx_batches_fefo_active")
      .on(t.shopId, t.productId, t.expiryDate.asc().nullsLast(), t.receivedAt.asc(), t.id.asc())
      .where(sql`qty_remaining_base > 0 AND status = 'ACTIVE'`),
    index("idx_batches_expiry_alert")
      .on(t.shopId, t.expiryDate.asc())
      .where(sql`qty_remaining_base > 0 AND status = 'ACTIVE' AND expiry_date IS NOT NULL`),
    index("idx_batches_purchase_receipt")
      .on(t.shopId, t.purchaseReceiptId)
      .where(sql`purchase_receipt_id IS NOT NULL`),
    check("chk_batches_qty_initial_pos", sql`qty_initial_base > 0`),
    check(
      "chk_batches_qty_remaining_bounds",
      sql`qty_remaining_base >= 0 AND qty_remaining_base <= qty_initial_base`
    ),
    check("chk_batches_prices_nonneg", sql`cost_price_paise >= 0 AND mrp_paise >= 0`),
    check("chk_batches_status", sql`status IN ('ACTIVE', 'DEPLETED', 'EXPIRED_WRITEOFF')`),
    tenantPolicy("inventory_batches")
  ]
);

// 9. LOOSE BINS (Loose Items — Bin-Age Freshness)
export const looseBins = pgTable(
  "loose_bins",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    productId: uuid("product_id").notNull(),
    qtyRemainingBase: bigint("qty_remaining_base", { mode: "number" }).notNull().default(0),
    lastRestockedAt: timestamp("last_restocked_at", { withTimezone: true }).defaultNow().notNull(),
    binLastEmptiedAt: timestamp("bin_last_emptied_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_loose_bins_shop_id").on(t.shopId, t.id),
    unique("uq_loose_bins_shop_product").on(t.shopId, t.productId),
    foreignKey({
      name: "fk_loose_bins_product",
      columns: [t.shopId, t.productId],
      foreignColumns: [products.shopId, products.id]
    }).onDelete("restrict"),
    index("idx_loose_bins_freshness")
      .on(t.shopId, t.binLastEmptiedAt.asc())
      .where(sql`qty_remaining_base > 0`),
    check("chk_loose_bins_qty_nonneg", sql`qty_remaining_base >= 0`),
    tenantPolicy("loose_bins")
  ]
);

// 10. DAILY BILL SEQUENCES (Collision-free per-shop daily bill numbering)
export const dailyBillSequences = pgTable(
  "daily_bill_sequences",
  {
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    billDate: date("bill_date", { mode: "string" }).notNull(),
    lastSeq: integer("last_seq").notNull().default(0)
  },
  (t) => [
    primaryKey({ name: "pk_daily_bill_sequences", columns: [t.shopId, t.billDate] }),
    check("chk_daily_bill_seq_nonneg", sql`last_seq >= 0`),
    tenantPolicy("daily_bill_sequences")
  ]
);

// 11. INVOICES
export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id"),
    billNumber: text("bill_number").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").notNull().default("COMMITTED"),
    gstModeSnapshot: text("gst_mode_snapshot").notNull().default("unregistered"),
    subtotalPaise: bigint("subtotal_paise", { mode: "number" }).notNull(),
    discountPaise: bigint("discount_paise", { mode: "number" }).notNull().default(0),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull().default(0),
    taxPaise: bigint("tax_paise", { mode: "number" }).notNull().default(0),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull().default(0),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    cashPaidPaise: bigint("cash_paid_paise", { mode: "number" }).notNull().default(0),
    upiPaidPaise: bigint("upi_paid_paise", { mode: "number" }).notNull().default(0),
    udhaarPaise: bigint("udhaar_paise", { mode: "number" }).notNull().default(0),
    changeReturnedPaise: bigint("change_returned_paise", { mode: "number" }).notNull().default(0),
    previousBalanceSnapshotPaise: bigint("previous_balance_snapshot_paise", { mode: "number" })
      .notNull()
      .default(0),
    voidRefundCashPaise: bigint("void_refund_cash_paise", { mode: "number" }).notNull().default(0),
    voidRefundUpiPaise: bigint("void_refund_upi_paise", { mode: "number" }).notNull().default(0),
    dueDate: date("due_date", { mode: "string" }),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    source: text("source").notNull().default("VOICE"),
    rawTranscript: text("raw_transcript"),
    englishSummary: text("english_summary"),
    replacesInvoiceId: uuid("replaces_invoice_id"),
    clientCreatedAt: timestamp("client_created_at", { withTimezone: true }).defaultNow().notNull(),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidBusinessDate: date("void_business_date", { mode: "string" }),
    voidReason: text("void_reason"),
    voidIdempotencyKey: text("void_idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_invoices_shop_id").on(t.shopId, t.id),
    unique("uq_invoices_idempotency").on(t.shopId, t.idempotencyKey),
    unique("uq_invoices_shop_bill_number").on(t.shopId, t.billNumber),
    uniqueIndex("uq_invoices_void_idempotency")
      .on(t.shopId, t.voidIdempotencyKey)
      .where(sql`void_idempotency_key IS NOT NULL`),
    foreignKey({
      name: "fk_invoices_customer",
      columns: [t.shopId, t.customerId],
      foreignColumns: [customers.shopId, customers.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_invoices_replaces_invoice",
      columns: [t.shopId, t.replacesInvoiceId],
      foreignColumns: [t.shopId, t.id]
    }).onDelete("restrict"),
    index("idx_invoices_shop_customer")
      .on(t.shopId, t.customerId, t.createdAt.desc())
      .where(sql`customer_id IS NOT NULL`),
    index("idx_invoices_shop_business_date").on(t.shopId, t.businessDate, t.status),
    index("idx_invoices_void_business_date")
      .on(t.shopId, t.voidBusinessDate)
      .where(sql`status = 'VOIDED' AND void_business_date IS NOT NULL`),
    index("idx_invoices_shop_created").on(t.shopId, t.createdAt.desc()),
    index("idx_invoices_replaces")
      .on(t.shopId, t.replacesInvoiceId)
      .where(sql`replaces_invoice_id IS NOT NULL`),
    check("chk_invoices_status", sql`status IN ('COMMITTED', 'PARTIALLY_RETURNED', 'VOIDED')`),
    check("chk_invoices_gst_mode", sql`gst_mode_snapshot IN ('unregistered', 'composition', 'regular')`),
    check("chk_invoices_source", sql`source IN ('VOICE', 'MANUAL', 'OFFLINE_SYNC')`),
    check(
      "chk_invoices_money_nonneg",
      sql`subtotal_paise >= 0 AND discount_paise >= 0 AND discount_paise <= subtotal_paise AND taxable_paise >= 0 AND tax_paise >= 0 AND cgst_paise >= 0 AND sgst_paise >= 0 AND total_paise >= 0 AND cash_paid_paise >= 0 AND upi_paid_paise >= 0 AND udhaar_paise >= 0 AND change_returned_paise >= 0 AND void_refund_cash_paise >= 0 AND void_refund_upi_paise >= 0`
    ),
    check("chk_invoices_gst_split", sql`cgst_paise + sgst_paise = tax_paise`),
    check(
      "chk_invoices_payment_reconciles",
      sql`(udhaar_paise = 0 AND cash_paid_paise + upi_paid_paise - change_returned_paise = total_paise) OR (udhaar_paise > 0 AND change_returned_paise = 0 AND cash_paid_paise + upi_paid_paise + udhaar_paise = total_paise)`
    ),
    check("chk_invoices_udhaar_requires_customer", sql`udhaar_paise = 0 OR customer_id IS NOT NULL`),
    check(
      "chk_invoices_void_refund_bounds",
      sql`void_refund_cash_paise + void_refund_upi_paise <= total_paise`
    ),
    check(
      "chk_invoices_void_timestamp",
      sql`(status = 'VOIDED' AND voided_at IS NOT NULL AND void_business_date IS NOT NULL) OR (status <> 'VOIDED' AND voided_at IS NULL AND void_business_date IS NULL)`
    ),
    tenantPolicy("invoices")
  ]
);

// 12. INVOICE ITEMS (With shop_id, UoM price divisor, GST split, ad-hoc & return tracking)
export const invoiceItems = pgTable(
  "invoice_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    invoiceId: uuid("invoice_id").notNull(),
    lineNo: smallint("line_no").notNull(),
    productId: uuid("product_id"),
    isAdhoc: boolean("is_adhoc").notNull().default(false),
    skuCodeSnapshot: text("sku_code_snapshot"),
    productNameSnapshot: text("product_name_snapshot").notNull(),
    skuTypeSnapshot: text("sku_type_snapshot").notNull(),
    unitLabelSnapshot: text("unit_label_snapshot").notNull(),
    priceUnitBaseQty: integer("price_unit_base_qty").notNull().default(1),
    qtyBase: bigint("qty_base", { mode: "number" }).notNull(),
    qtyReturnedBase: bigint("qty_returned_base", { mode: "number" }).notNull().default(0),
    unitPricePaise: bigint("unit_price_paise", { mode: "number" }).notNull(),
    costPricePaiseSnapshot: bigint("cost_price_paise_snapshot", { mode: "number" }).notNull().default(0),
    discountPaise: bigint("discount_paise", { mode: "number" }).notNull().default(0),
    gstRateBps: integer("gst_rate_bps").notNull().default(0),
    isMrpInclusive: boolean("is_mrp_inclusive").notNull().default(true),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    taxPaise: bigint("tax_paise", { mode: "number" }).notNull().default(0),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull().default(0),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull().default(0),
    lineTotalPaise: bigint("line_total_paise", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_invoice_items_shop_id").on(t.shopId, t.id),
    unique("uq_invoice_items_line_no").on(t.shopId, t.invoiceId, t.lineNo),
    foreignKey({
      name: "fk_invoice_items_invoice",
      columns: [t.shopId, t.invoiceId],
      foreignColumns: [invoices.shopId, invoices.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_invoice_items_product",
      columns: [t.shopId, t.productId],
      foreignColumns: [products.shopId, products.id]
    }).onDelete("restrict"),
    index("idx_invoice_items_shop_invoice").on(t.shopId, t.invoiceId),
    index("idx_invoice_items_shop_product_created")
      .on(t.shopId, t.productId, t.createdAt.desc())
      .where(sql`product_id IS NOT NULL`),
    check("chk_invoice_items_line_no_pos", sql`line_no > 0`),
    check("chk_invoice_items_product_or_adhoc", sql`product_id IS NOT NULL OR is_adhoc = true`),
    check("chk_invoice_items_sku_type", sql`sku_type_snapshot IN ('packed', 'loose')`),
    check("chk_invoice_items_price_unit_pos", sql`price_unit_base_qty > 0`),
    check("chk_invoice_items_qty_pos", sql`qty_base > 0`),
    check(
      "chk_invoice_items_qty_returned_bounds",
      sql`qty_returned_base >= 0 AND qty_returned_base <= qty_base`
    ),
    check(
      "chk_invoice_items_money_nonneg",
      sql`unit_price_paise >= 0 AND discount_paise >= 0 AND taxable_paise >= 0 AND tax_paise >= 0 AND cgst_paise >= 0 AND sgst_paise >= 0`
    ),
    check("chk_invoice_items_gst_bps", sql`gst_rate_bps BETWEEN 0 AND 10000`),
    check("chk_invoice_items_gst_split", sql`cgst_paise + sgst_paise = tax_paise`),
    check("chk_invoice_items_line_sum", sql`line_total_paise = taxable_paise + tax_paise`),
    check("chk_invoice_items_cost_snapshot_nonneg", sql`cost_price_paise_snapshot >= 0`),
    tenantPolicy("invoice_items")
  ]
);

// 13. STOCK MOVEMENTS (Append-Only Inventory Journal)
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    productId: uuid("product_id").notNull(),
    batchId: uuid("batch_id"),
    looseBinId: uuid("loose_bin_id"),
    invoiceId: uuid("invoice_id"),
    invoiceItemId: uuid("invoice_item_id"),
    purchaseReceiptId: uuid("purchase_receipt_id"),
    movementType: text("movement_type").notNull(),
    qtyDeltaBase: bigint("qty_delta_base", { mode: "number" }).notNull(),
    unitCostPaiseSnapshot: bigint("unit_cost_paise_snapshot", { mode: "number" }).notNull().default(0),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    foreignKey({
      name: "fk_stock_movements_product",
      columns: [t.shopId, t.productId],
      foreignColumns: [products.shopId, products.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_stock_movements_batch",
      columns: [t.shopId, t.batchId],
      foreignColumns: [inventoryBatches.shopId, inventoryBatches.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_stock_movements_loose_bin",
      columns: [t.shopId, t.looseBinId],
      foreignColumns: [looseBins.shopId, looseBins.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_stock_movements_invoice",
      columns: [t.shopId, t.invoiceId],
      foreignColumns: [invoices.shopId, invoices.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_stock_movements_invoice_item",
      columns: [t.shopId, t.invoiceItemId],
      foreignColumns: [invoiceItems.shopId, invoiceItems.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_stock_movements_purchase",
      columns: [t.shopId, t.purchaseReceiptId],
      foreignColumns: [purchaseReceipts.shopId, purchaseReceipts.id]
    }).onDelete("restrict"),
    index("idx_stock_movements_shop_product_created").on(t.shopId, t.productId, t.createdAt.desc()),
    index("idx_stock_movements_shop_invoice_item")
      .on(t.shopId, t.invoiceItemId)
      .where(sql`invoice_item_id IS NOT NULL`),
    index("idx_stock_movements_shop_invoice")
      .on(t.shopId, t.invoiceId)
      .where(sql`invoice_id IS NOT NULL`),
    index("idx_stock_movements_shop_batch")
      .on(t.shopId, t.batchId)
      .where(sql`batch_id IS NOT NULL`),
    index("idx_stock_movements_shop_loose_bin")
      .on(t.shopId, t.looseBinId)
      .where(sql`loose_bin_id IS NOT NULL`),
    index("idx_stock_movements_shop_purchase")
      .on(t.shopId, t.purchaseReceiptId)
      .where(sql`purchase_receipt_id IS NOT NULL`),
    check(
      "chk_stock_movements_type",
      sql`movement_type IN ('OPENING_STOCK', 'PURCHASE_IN', 'SALE_OUT', 'VOID_RESTORE', 'RETURN_RESTORE', 'WASTAGE_OUT', 'EXPIRED_WRITEOFF', 'ADJUSTMENT', 'BIN_ROTATION')`
    ),
    check(
      "chk_stock_movements_exclusive_bucket",
      sql`((batch_id IS NOT NULL)::int + (loose_bin_id IS NOT NULL)::int) = 1`
    ),
    check(
      "chk_stock_movements_qty_sign",
      sql`(movement_type IN ('OPENING_STOCK', 'PURCHASE_IN', 'VOID_RESTORE', 'RETURN_RESTORE') AND qty_delta_base > 0) OR (movement_type IN ('SALE_OUT', 'WASTAGE_OUT', 'EXPIRED_WRITEOFF') AND qty_delta_base < 0) OR (movement_type = 'ADJUSTMENT' AND qty_delta_base <> 0) OR (movement_type = 'BIN_ROTATION' AND qty_delta_base = 0)`
    ),
    check("chk_stock_movements_cost_nonneg", sql`unit_cost_paise_snapshot >= 0`),
    tenantPolicy("stock_movements")
  ]
);

// 14. LEDGER ENTRIES (Append-Only Khata — Exclusive-Arc Party FKs)
export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    partyType: text("party_type").notNull(),
    customerId: uuid("customer_id"),
    supplierId: uuid("supplier_id"),
    invoiceId: uuid("invoice_id"),
    purchaseReceiptId: uuid("purchase_receipt_id"),
    reversedEntryId: uuid("reversed_entry_id"),
    txIdempotencyKey: text("tx_idempotency_key"),
    entrySeq: smallint("entry_seq").notNull().default(1),
    entryType: text("entry_type").notNull(),
    direction: text("direction").notNull(),
    paymentMode: text("payment_mode").notNull().default("NA"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    dueDate: date("due_date", { mode: "string" }),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    note: text("note"),
    rawTranscript: text("raw_transcript"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_ledger_entries_shop_id").on(t.shopId, t.id),
    uniqueIndex("uq_ledger_tx_idempotency")
      .on(t.shopId, t.txIdempotencyKey, t.entrySeq)
      .where(sql`tx_idempotency_key IS NOT NULL`),
    uniqueIndex("uq_ledger_reversed_entry")
      .on(t.shopId, t.reversedEntryId)
      .where(sql`reversed_entry_id IS NOT NULL`),
    foreignKey({
      name: "fk_ledger_customer",
      columns: [t.shopId, t.customerId],
      foreignColumns: [customers.shopId, customers.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_ledger_supplier",
      columns: [t.shopId, t.supplierId],
      foreignColumns: [suppliers.shopId, suppliers.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_ledger_invoice",
      columns: [t.shopId, t.invoiceId],
      foreignColumns: [invoices.shopId, invoices.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_ledger_purchase",
      columns: [t.shopId, t.purchaseReceiptId],
      foreignColumns: [purchaseReceipts.shopId, purchaseReceipts.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_ledger_reversed_entry",
      columns: [t.shopId, t.reversedEntryId],
      foreignColumns: [t.shopId, t.id]
    }).onDelete("restrict"),
    index("idx_ledger_customer_bal")
      .on(t.shopId, t.customerId, t.createdAt.asc(), t.id.asc())
      .where(sql`customer_id IS NOT NULL`),
    index("idx_ledger_supplier_bal")
      .on(t.shopId, t.supplierId, t.createdAt.asc(), t.id.asc())
      .where(sql`supplier_id IS NOT NULL`),
    index("idx_ledger_eod_cash")
      .on(t.shopId, t.entryDate, t.entryType, t.paymentMode)
      .where(sql`entry_type IN ('CASH_IN', 'UPI_IN', 'SUPPLIER_PAY', 'VOID_REVERSAL')`),
    index("idx_ledger_invoice")
      .on(t.shopId, t.invoiceId)
      .where(sql`invoice_id IS NOT NULL`),
    index("idx_ledger_purchase")
      .on(t.shopId, t.purchaseReceiptId)
      .where(sql`purchase_receipt_id IS NOT NULL`),
    check("chk_ledger_party_type", sql`party_type IN ('CUSTOMER', 'SUPPLIER')`),
    check(
      "chk_ledger_exclusive_party_fk",
      sql`(party_type = 'CUSTOMER' AND customer_id IS NOT NULL AND supplier_id IS NULL) OR (party_type = 'SUPPLIER' AND supplier_id IS NOT NULL AND customer_id IS NULL)`
    ),
    check(
      "chk_ledger_entry_type",
      sql`entry_type IN ('OPENING_BALANCE', 'SALE_DEBIT', 'CASH_IN', 'UPI_IN', 'RETURN_CREDIT', 'VOID_REVERSAL', 'SUPPLIER_PURCHASE', 'SUPPLIER_PAY')`
    ),
    check("chk_ledger_direction", sql`direction IN ('DEBIT', 'CREDIT')`),
    check(
      "chk_ledger_semantic_direction",
      sql`(entry_type = 'SALE_DEBIT' AND party_type = 'CUSTOMER' AND direction = 'DEBIT') OR (entry_type IN ('CASH_IN', 'UPI_IN', 'RETURN_CREDIT') AND party_type = 'CUSTOMER' AND direction = 'CREDIT') OR (entry_type = 'SUPPLIER_PURCHASE' AND party_type = 'SUPPLIER' AND direction = 'CREDIT') OR (entry_type = 'SUPPLIER_PAY' AND party_type = 'SUPPLIER' AND direction = 'DEBIT') OR (entry_type IN ('OPENING_BALANCE', 'VOID_REVERSAL'))`
    ),
    check(
      "chk_ledger_payment_mode",
      sql`payment_mode IN ('CASH', 'UPI', 'BANK', 'CREDIT', 'ADJUSTMENT', 'NA')`
    ),
    check(
      "chk_ledger_entry_payment_mode_match",
      sql`(entry_type = 'CASH_IN' AND payment_mode = 'CASH') OR (entry_type = 'UPI_IN' AND payment_mode = 'UPI') OR (entry_type = 'SUPPLIER_PAY' AND payment_mode IN ('CASH', 'UPI', 'BANK')) OR (entry_type NOT IN ('CASH_IN', 'UPI_IN', 'SUPPLIER_PAY'))`
    ),
    check("chk_ledger_amount_pos", sql`amount_paise > 0`),
    check("chk_ledger_entry_seq_pos", sql`entry_seq > 0`),
    tenantPolicy("ledger_entries")
  ]
);

// 15. CASH EXPENSES (Chhota Kharcha & Owner Draws)
export const cashExpenses = pgTable(
  "cash_expenses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    idempotencyKey: text("idempotency_key").notNull(),
    category: text("category").notNull(),
    paymentMode: text("payment_mode").notNull().default("CASH"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    description: text("description").notNull(),
    rawTranscript: text("raw_transcript"),
    source: text("source").notNull().default("VOICE"),
    expenseDate: date("expense_date", { mode: "string" }).notNull(),
    status: text("status").notNull().default("COMMITTED"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    voidBusinessDate: date("void_business_date", { mode: "string" }),
    clientCreatedAt: timestamp("client_created_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_cash_expenses_idempotency").on(t.shopId, t.idempotencyKey),
    index("idx_cash_expenses_shop_date").on(t.shopId, t.expenseDate, t.status),
    index("idx_cash_expenses_void_date")
      .on(t.shopId, t.voidBusinessDate)
      .where(sql`status = 'VOIDED' AND void_business_date IS NOT NULL`),
    check("chk_cash_expenses_category", sql`category IN ('CASH_EXPENSE', 'OWNER_DRAW')`),
    check("chk_cash_expenses_payment_mode", sql`payment_mode IN ('CASH', 'UPI')`),
    check("chk_cash_expenses_source", sql`source IN ('VOICE', 'MANUAL', 'OFFLINE_SYNC')`),
    check("chk_cash_expenses_amount_pos", sql`amount_paise > 0`),
    check("chk_cash_expenses_desc_nonempty", sql`length(trim(description)) > 0`),
    check("chk_cash_expenses_status", sql`status IN ('COMMITTED', 'VOIDED')`),
    check(
      "chk_cash_expenses_void_ts",
      sql`(status = 'VOIDED' AND voided_at IS NOT NULL) OR (status = 'COMMITTED' AND voided_at IS NULL)`
    ),
    check("chk_cash_expenses_void_business_date", sql`status = 'VOIDED' OR void_business_date IS NULL`),
    tenantPolicy("cash_expenses")
  ]
);

// 16. DAILY CASH REGISTERS (Opening float + EOD drawer reconciliation)
export const dailyCashRegisters = pgTable(
  "daily_cash_registers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    openingFloatPaise: bigint("opening_float_paise", { mode: "number" }).notNull().default(0),
    expectedCashPaise: bigint("expected_cash_paise", { mode: "number" }),
    actualCashPaise: bigint("actual_cash_paise", { mode: "number" }),
    variancePaise: bigint("variance_paise", { mode: "number" }).generatedAlwaysAs(
      sql`actual_cash_paise - expected_cash_paise`
    ),
    upiTotalPaise: bigint("upi_total_paise", { mode: "number" }),
    status: text("status").notNull().default("OPEN"),
    notes: text("notes"),
    openedAt: timestamp("opened_at", { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_daily_cash_registers_shop_id").on(t.shopId, t.id),
    unique("uq_daily_cash_registers_shop_date").on(t.shopId, t.businessDate),
    check("chk_daily_cash_opening_nonneg", sql`opening_float_paise >= 0`),
    check("chk_daily_cash_actual_nonneg", sql`actual_cash_paise IS NULL OR actual_cash_paise >= 0`),
    check("chk_daily_cash_upi_nonneg", sql`upi_total_paise IS NULL OR upi_total_paise >= 0`),
    check("chk_daily_cash_status", sql`status IN ('OPEN', 'CLOSED')`),
    check(
      "chk_daily_cash_closed_fields",
      sql`(status = 'CLOSED' AND expected_cash_paise IS NOT NULL AND actual_cash_paise IS NOT NULL AND closed_at IS NOT NULL) OR (status = 'OPEN' AND closed_at IS NULL)`
    ),
    tenantPolicy("daily_cash_registers")
  ]
);

// 16b. GALLA HISTORY EVENTS (Append-Only Audit Log for Galla resets/adjustments)
export const gallaHistoryEvents = pgTable(
  "galla_history_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    registerId: uuid("register_id"),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    eventType: text("event_type").notNull(),
    amountDeltaPaise: bigint("amount_delta_paise", { mode: "number" }).notNull(),
    balanceAfterPaise: bigint("balance_after_paise", { mode: "number" }).notNull(),
    note: text("note"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    foreignKey({
      name: "fk_galla_history_register",
      columns: [t.shopId, t.registerId],
      foreignColumns: [dailyCashRegisters.shopId, dailyCashRegisters.id]
    }).onDelete("restrict"),
    index("idx_galla_history_shop_date_created").on(
      t.shopId,
      t.businessDate.desc(),
      t.createdAt.desc(),
      t.id.desc()
    ),
    index("idx_galla_history_register")
      .on(t.shopId, t.registerId)
      .where(sql`register_id IS NOT NULL`),
    index("idx_galla_history_created_by")
      .on(t.createdByUserId)
      .where(sql`created_by_user_id IS NOT NULL`),
    check("chk_galla_history_event_type_nonempty", sql`length(trim(event_type)) > 0`),
    tenantPolicy("galla_history_events")
  ]
);

// 17. HOLD CARTS (Optional cross-device park sync; V1 UI owns local Dexie holdCarts first)
export const holdCarts = pgTable(
  "hold_carts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    clientCartKey: text("client_cart_key").notNull(),
    slotLabel: text("slot_label").notNull(),
    customerId: uuid("customer_id"),
    rawTranscript: text("raw_transcript").notNull().default(""),
    dueDate: date("due_date", { mode: "string" }),
    draftJson: jsonb("draft_json").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("PARKED"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_hold_carts_shop_client_key").on(t.shopId, t.clientCartKey),
    foreignKey({
      name: "fk_hold_carts_customer",
      columns: [t.shopId, t.customerId],
      foreignColumns: [customers.shopId, customers.id]
    }).onDelete("restrict"),
    index("idx_hold_carts_shop_status")
      .on(t.shopId, t.status, t.updatedAt.desc())
      .where(sql`status IN ('ACTIVE', 'PARKED')`),
    index("idx_hold_carts_customer")
      .on(t.shopId, t.customerId)
      .where(sql`customer_id IS NOT NULL`),
    check("chk_hold_carts_status", sql`status IN ('ACTIVE', 'PARKED', 'COMMITTED', 'DISCARDED')`),
    check("chk_hold_carts_version_pos", sql`version >= 1`),
    check("chk_hold_carts_json_object", sql`jsonb_typeof(draft_json) = 'object'`),
    tenantPolicy("hold_carts")
  ]
);

// 18. IDEMPOTENCY RECORDS (Unified offline replay & double-tap gate across all mutations)
export const idempotencyRecords = pgTable(
  "idempotency_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    idempotencyKey: text("idempotency_key").notNull(),
    intent: text("intent").notNull(),
    requestHash: text("request_hash").notNull(),
    status: text("status").notNull().default("PROCESSING"),
    targetTable: text("target_table"),
    targetId: uuid("target_id"),
    responseStatus: smallint("response_status"),
    responseBody: jsonb("response_body").$type<Record<string, unknown>>(),
    clientCreatedAt: timestamp("client_created_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_idempotency_shop_key").on(t.shopId, t.idempotencyKey),
    index("idx_idempotency_cleanup")
      .on(t.createdAt.asc())
      .where(sql`status IN ('COMMITTED', 'FAILED')`),
    check(
      "chk_idempotency_intent",
      sql`intent IN ('SALE', 'PAYMENT', 'EXPENSE', 'PURCHASE', 'VOID', 'RETURN', 'ONBOARDING')`
    ),
    check("chk_idempotency_status", sql`status IN ('PROCESSING', 'COMMITTED', 'FAILED')`),
    tenantPolicy("idempotency_records")
  ]
);

// 19. DAILY COPILOT ACTIONS
export const dailyCopilotActions = pgTable(
  "daily_copilot_actions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    runDate: date("run_date", { mode: "string" }).notNull(),
    actionType: text("action_type").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    productId: uuid("product_id"),
    batchId: uuid("batch_id"),
    customerId: uuid("customer_id"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status").notNull().default("PENDING"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    executionResult: jsonb("execution_result").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_copilot_shop_date_type_dedupe").on(t.shopId, t.runDate, t.actionType, t.dedupeKey),
    foreignKey({
      name: "fk_copilot_product",
      columns: [t.shopId, t.productId],
      foreignColumns: [products.shopId, products.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_copilot_batch",
      columns: [t.shopId, t.batchId],
      foreignColumns: [inventoryBatches.shopId, inventoryBatches.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_copilot_customer",
      columns: [t.shopId, t.customerId],
      foreignColumns: [customers.shopId, customers.id]
    }).onDelete("restrict"),
    index("idx_copilot_shop_date_status").on(t.shopId, t.runDate.desc(), t.status),
    index("idx_copilot_product")
      .on(t.shopId, t.productId)
      .where(sql`product_id IS NOT NULL`),
    index("idx_copilot_batch")
      .on(t.shopId, t.batchId)
      .where(sql`batch_id IS NOT NULL`),
    index("idx_copilot_customer")
      .on(t.shopId, t.customerId)
      .where(sql`customer_id IS NOT NULL`),
    check(
      "chk_copilot_action_type",
      sql`action_type IN ('PRICE_ADVISORY', 'EXPIRY_CLEARANCE', 'RESTOCK_PO', 'OVERDUE_UDHAAR')`
    ),
    check(
      "chk_copilot_status",
      sql`status IN ('PENDING', 'APPROVED', 'DISMISSED', 'EXECUTED', 'EXPIRED')`
    ),
    check("chk_copilot_payload_object", sql`jsonb_typeof(payload) = 'object'`),
    tenantPolicy("daily_copilot_actions")
  ]
);

// 20. REMINDER OUTBOX (V2 WhatsApp / SMS outbox hook)
export const reminderOutbox = pgTable(
  "reminder_outbox",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").notNull(),
    invoiceId: uuid("invoice_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    channel: text("channel").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status").notNull().default("DEFERRED"),
    attemptCount: smallint("attempt_count").notNull().default(0),
    lastError: text("last_error"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).defaultNow().notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_reminder_outbox_idempotency").on(t.shopId, t.idempotencyKey),
    foreignKey({
      name: "fk_reminder_outbox_customer",
      columns: [t.shopId, t.customerId],
      foreignColumns: [customers.shopId, customers.id]
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_reminder_outbox_invoice",
      columns: [t.shopId, t.invoiceId],
      foreignColumns: [invoices.shopId, invoices.id]
    }).onDelete("restrict"),
    index("idx_reminder_outbox_poll")
      .on(t.status, t.scheduledAt.asc())
      .where(sql`status = 'QUEUED'`),
    index("idx_reminder_outbox_customer").on(t.shopId, t.customerId),
    index("idx_reminder_outbox_invoice")
      .on(t.shopId, t.invoiceId)
      .where(sql`invoice_id IS NOT NULL`),
    check("chk_reminder_channel", sql`channel IN ('WHATSAPP', 'SMS')`),
    check(
      "chk_reminder_status",
      sql`status IN ('DEFERRED', 'QUEUED', 'SENT', 'FAILED', 'CANCELLED')`
    ),
    check("chk_reminder_attempt_nonneg", sql`attempt_count >= 0`),
    check("chk_reminder_payload_object", sql`jsonb_typeof(payload) = 'object'`),
    tenantPolicy("reminder_outbox")
  ]
);

// 21. TRANSLATION CACHE (Cached AI / multilingual dynamic translations)
export const translationCache = pgTable(
  "translation_cache",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceHash: text("source_hash").notNull(),
    sourceLang: text("source_lang").notNull(),
    targetLang: text("target_lang").notNull(),
    sourceText: text("source_text").notNull(),
    translatedText: text("translated_text").notNull(),
    provider: text("provider").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_translation_cache_hash_target").on(t.sourceHash, t.targetLang),
    index("idx_translation_cache_created").on(t.createdAt),
    check(
      "chk_translation_cache_nonempty",
      sql`length(trim(source_hash)) > 0 AND length(trim(source_lang)) > 0 AND length(trim(target_lang)) > 0 AND length(trim(provider)) > 0`
    ),
    pgPolicy("translation_cache_scoped_access", {
      for: "all",
      to: "public",
      using: sql`${systemScopeExpr} OR NULLIF(current_setting('app.current_shop_id', true), '') IS NOT NULL`,
      withCheck: sql`${systemScopeExpr} OR NULLIF(current_setting('app.current_shop_id', true), '') IS NOT NULL`
    })
  ]
);

// 22. ANALYTICS DAILY SNAPSHOTS
export const analyticsDailySnapshots = pgTable(
  "analytics_daily_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    totalSalesPaise: bigint("total_sales_paise", { mode: "number" }).notNull().default(0),
    totalCogsPaise: bigint("total_cogs_paise", { mode: "number" }).notNull().default(0),
    totalPurchasesPaise: bigint("total_purchases_paise", { mode: "number" }).notNull().default(0),
    totalExpensesPaise: bigint("total_expenses_paise", { mode: "number" }).notNull().default(0),
    grossProfitPaise: bigint("gross_profit_paise", { mode: "number" }).notNull().default(0),
    netProfitPaise: bigint("net_profit_paise", { mode: "number" }).notNull().default(0),
    txCount: integer("tx_count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    unique("uq_analytics_daily_snapshots_shop_date").on(t.shopId, t.businessDate),
    check(
      "chk_analytics_daily_nonneg_totals",
      sql`total_sales_paise >= 0 AND total_cogs_paise >= 0 AND total_purchases_paise >= 0 AND total_expenses_paise >= 0 AND tx_count >= 0`
    ),
    tenantPolicy("analytics_daily_snapshots")
  ]
);

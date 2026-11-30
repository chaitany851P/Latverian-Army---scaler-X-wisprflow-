-- 0004_galla_enterprise_upgrade.sql
-- Non-destructive enterprise evolution: Auth, Categories, Unit Presets, Price History,
-- Purchase Line Items, COGS Snapshots, Galla History, Translation Cache & Daily Analytics.

-- ============================================================================
-- 1. AUTH, USERS, IDENTITIES, MEMBERSHIPS & SESSIONS
-- ============================================================================

CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text,
	"email_verified_at" timestamp with time zone,
	"avatar_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_users_email" UNIQUE("email"),
	CONSTRAINT "chk_users_email_lowercase" CHECK (email = lower(trim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
	CONSTRAINT "chk_users_name_nonempty" CHECK (length(trim(name)) > 0)
);
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE TABLE "user_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_user_identities_provider_uid" UNIQUE("provider","provider_user_id"),
	CONSTRAINT "uq_user_identities_user_provider" UNIQUE("user_id","provider"),
	CONSTRAINT "chk_user_identities_provider" CHECK (provider IN ('email', 'google')),
	CONSTRAINT "chk_user_identities_provider_uid_nonempty" CHECK (length(trim(provider_user_id)) > 0)
);
--> statement-breakpoint
ALTER TABLE "user_identities" ADD CONSTRAINT "fk_user_identities_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_user_identities_user" ON "user_identities" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "user_identities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_identities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE TABLE "shop_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_shop_memberships_shop_user" UNIQUE("shop_id","user_id"),
	CONSTRAINT "chk_shop_memberships_role" CHECK (role IN ('OWNER', 'MANAGER', 'STAFF'))
);
--> statement-breakpoint
ALTER TABLE "shop_memberships" ADD CONSTRAINT "fk_shop_memberships_shop" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_memberships" ADD CONSTRAINT "fk_shop_memberships_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_shop_memberships_user" ON "shop_memberships" USING btree ("user_id","shop_id");--> statement-breakpoint
ALTER TABLE "shop_memberships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shop_memberships" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"active_shop_id" uuid,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_sessions_token_hash" UNIQUE("token_hash"),
	CONSTRAINT "chk_sessions_token_hash_nonempty" CHECK (length(trim(token_hash)) > 0),
	CONSTRAINT "chk_sessions_expiry_after_create" CHECK (expires_at > created_at)
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "fk_sessions_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "fk_sessions_active_shop" FOREIGN KEY ("active_shop_id") REFERENCES "public"."shops"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_sessions_user_active" ON "sessions" USING btree ("user_id","expires_at" DESC NULLS LAST) WHERE revoked_at IS NULL;--> statement-breakpoint
CREATE INDEX "idx_sessions_active_shop" ON "sessions" USING btree ("active_shop_id") WHERE active_shop_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE TABLE "email_verification_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"email" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_email_verification_tokens_hash" UNIQUE("token_hash"),
	CONSTRAINT "chk_evt_email_lowercase" CHECK (email = lower(trim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
	CONSTRAINT "chk_evt_token_hash_nonempty" CHECK (length(trim(token_hash)) > 0),
	CONSTRAINT "chk_evt_expiry_after_create" CHECK (expires_at > created_at)
);
--> statement-breakpoint
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "fk_evt_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_evt_user_unused" ON "email_verification_tokens" USING btree ("user_id","created_at" DESC NULLS LAST) WHERE used_at IS NULL;--> statement-breakpoint
ALTER TABLE "email_verification_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "email_verification_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- ============================================================================
-- 2. SHOPS ADDITIONS (Non-destructive + safe backfill)
-- ============================================================================

ALTER TABLE "shops"
	ADD COLUMN "slug" text,
	ADD COLUMN "custom_domain" text,
	ADD COLUMN "owner_user_id" uuid,
	ADD COLUMN "cold_start" boolean DEFAULT true NOT NULL,
	ADD COLUMN "galla_reset_mode" text DEFAULT 'ZERO' NOT NULL,
	ADD COLUMN "galla_custom_reset_paise" bigint DEFAULT 0 NOT NULL,
	ADD COLUMN "galla_min_threshold_paise" bigint DEFAULT 0 NOT NULL,
	ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
UPDATE "public"."shops"
SET "slug" = COALESCE(
	NULLIF(trim(both '-' from regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g')), ''),
	'shop'
) || '-' || substr(id::text, 1, 8)
WHERE "slug" IS NULL;
--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "fk_shops_owner_user" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "chk_shops_slug_normalized" CHECK (slug IS NULL OR slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$');--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "chk_shops_custom_domain_norm" CHECK (custom_domain IS NULL OR (custom_domain = lower(trim(custom_domain)) AND custom_domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'));--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "chk_shops_galla_reset_mode" CHECK (galla_reset_mode IN ('ZERO', 'CUSTOM', 'CARRY_FORWARD'));--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "chk_shops_galla_custom_reset_nonneg" CHECK (galla_custom_reset_paise >= 0);--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "chk_shops_galla_min_threshold_nonneg" CHECK (galla_min_threshold_paise >= 0);--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "chk_shops_settings_object" CHECK (jsonb_typeof(settings) = 'object');--> statement-breakpoint
CREATE UNIQUE INDEX "uq_shops_slug" ON "shops" USING btree ("slug") WHERE slug IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_shops_custom_domain" ON "shops" USING btree ("custom_domain") WHERE custom_domain IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_shops_owner_user" ON "shops" USING btree ("owner_user_id") WHERE owner_user_id IS NOT NULL;--> statement-breakpoint

-- ============================================================================
-- 3. CATEGORIES, PRODUCT UNIT PRESETS, SOFT-DELETE & PRICE HISTORY
-- ============================================================================

CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_categories_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "uq_categories_shop_name_norm" UNIQUE("shop_id","name_normalized"),
	CONSTRAINT "chk_categories_name_nonempty" CHECK (length(trim(name)) > 0),
	CONSTRAINT "chk_categories_name_norm" CHECK (length(trim(name_normalized)) > 0 AND name_normalized = lower(trim(name_normalized)))
);
--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_categories_name_trgm" ON "categories" USING gin ("name_normalized" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "categories" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "products"
	ADD COLUMN "category_id" uuid,
	ADD COLUMN "unit_category" text DEFAULT 'count' NOT NULL,
	ADD COLUMN "is_deleted" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "fk_products_shop_category" FOREIGN KEY ("shop_id","category_id") REFERENCES "public"."categories"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "chk_products_unit_category_nonempty" CHECK (length(trim(unit_category)) > 0);--> statement-breakpoint
CREATE INDEX "idx_products_shop_category" ON "products" USING btree ("shop_id","category_id") WHERE category_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_products_shop_live" ON "products" USING btree ("shop_id","is_active","sku_type") WHERE is_deleted = false;--> statement-breakpoint

CREATE TABLE "product_unit_presets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"label" text NOT NULL,
	"qty_base" bigint NOT NULL,
	"unit_name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_product_unit_presets_shop_prod_label" UNIQUE("shop_id","product_id","label"),
	CONSTRAINT "chk_pup_label_nonempty" CHECK (length(trim(label)) > 0),
	CONSTRAINT "chk_pup_qty_base_pos" CHECK (qty_base > 0),
	CONSTRAINT "chk_pup_unit_name_nonempty" CHECK (length(trim(unit_name)) > 0),
	CONSTRAINT "chk_pup_sort_order_nonneg" CHECK (sort_order >= 0)
);
--> statement-breakpoint
ALTER TABLE "product_unit_presets" ADD CONSTRAINT "product_unit_presets_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_unit_presets" ADD CONSTRAINT "fk_product_unit_presets_product" FOREIGN KEY ("shop_id","product_id") REFERENCES "public"."products"("shop_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_product_unit_presets_shop_product" ON "product_unit_presets" USING btree ("shop_id","product_id","sort_order");--> statement-breakpoint
ALTER TABLE "product_unit_presets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "product_unit_presets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE TABLE "price_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"changed_by_user_id" uuid,
	"price_type" text NOT NULL,
	"old_paise" bigint NOT NULL,
	"new_paise" bigint NOT NULL,
	"source" text DEFAULT 'MANUAL' NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_price_history_type" CHECK (price_type IN ('SELL_MRP', 'COST_PRICE')),
	CONSTRAINT "chk_price_history_paise_nonneg" CHECK (old_paise >= 0 AND new_paise >= 0),
	CONSTRAINT "chk_price_history_source_nonempty" CHECK (length(trim(source)) > 0)
);
--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "fk_price_history_product" FOREIGN KEY ("shop_id","product_id") REFERENCES "public"."products"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "fk_price_history_changed_by" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_price_history_shop_prod_created" ON "price_history" USING btree ("shop_id","product_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_price_history_changed_by" ON "price_history" USING btree ("changed_by_user_id") WHERE changed_by_user_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "price_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "price_history" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- ============================================================================
-- 4. PURCHASES & SALES ANALYTICS FIDELITY
-- ============================================================================

ALTER TABLE "purchase_receipts"
	ADD COLUMN "voided_at" timestamp with time zone,
	ADD COLUMN "void_reason" text,
	ADD COLUMN "void_business_date" date,
	ADD COLUMN "created_by_user_id" uuid,
	ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
UPDATE "public"."purchase_receipts"
SET
	"voided_at" = COALESCE("voided_at", "created_at"),
	"void_business_date" = COALESCE("void_business_date", "purchase_date")
WHERE "status" = 'VOIDED' AND ("voided_at" IS NULL OR "void_business_date" IS NULL);
--> statement-breakpoint
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "fk_purchase_receipts_created_by" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "chk_purchase_receipts_void_ts" CHECK ((status = 'VOIDED' AND voided_at IS NOT NULL AND void_business_date IS NOT NULL) OR (status <> 'VOIDED' AND voided_at IS NULL AND void_business_date IS NULL));--> statement-breakpoint
CREATE INDEX "idx_purchase_receipts_void_date" ON "purchase_receipts" USING btree ("shop_id","void_business_date") WHERE status = 'VOIDED' AND void_business_date IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_purchase_receipts_created_by" ON "purchase_receipts" USING btree ("created_by_user_id") WHERE created_by_user_id IS NOT NULL;--> statement-breakpoint

CREATE TABLE "purchase_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"purchase_receipt_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"product_name_snapshot" text NOT NULL,
	"purchase_unit_name" text DEFAULT 'pcs' NOT NULL,
	"qty_purchase_units" numeric(14, 3) NOT NULL,
	"qty_base_added" bigint NOT NULL,
	"cost_per_unit_paise" bigint DEFAULT 0 NOT NULL,
	"mrp_per_unit_paise" bigint DEFAULT 0 NOT NULL,
	"line_total_paise" bigint NOT NULL,
	"batch_no" text,
	"expiry_date" date,
	"is_voided" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_purchase_items_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "chk_purchase_items_name_nonempty" CHECK (length(trim(product_name_snapshot)) > 0),
	CONSTRAINT "chk_purchase_items_unit_nonempty" CHECK (length(trim(purchase_unit_name)) > 0),
	CONSTRAINT "chk_purchase_items_qty_units_pos" CHECK (qty_purchase_units > 0),
	CONSTRAINT "chk_purchase_items_qty_base_pos" CHECK (qty_base_added > 0),
	CONSTRAINT "chk_purchase_items_money_nonneg" CHECK (cost_per_unit_paise >= 0 AND mrp_per_unit_paise >= 0 AND line_total_paise >= 0)
);
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "fk_purchase_items_receipt" FOREIGN KEY ("shop_id","purchase_receipt_id") REFERENCES "public"."purchase_receipts"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "fk_purchase_items_product" FOREIGN KEY ("shop_id","product_id") REFERENCES "public"."products"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_purchase_items_shop_receipt" ON "purchase_items" USING btree ("shop_id","purchase_receipt_id");--> statement-breakpoint
CREATE INDEX "idx_purchase_items_shop_prod_created" ON "purchase_items" USING btree ("shop_id","product_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "purchase_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "purchase_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "invoice_items"
	ADD COLUMN "cost_price_paise_snapshot" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "chk_invoice_items_cost_snapshot_nonneg" CHECK (cost_price_paise_snapshot >= 0);--> statement-breakpoint

-- ============================================================================
-- 5. GALLA HISTORY, EXPENSES TRIGGER, TRANSLATION CACHE & DAILY ANALYTICS
-- ============================================================================

ALTER TABLE "daily_cash_registers" ADD CONSTRAINT "uq_daily_cash_registers_shop_id" UNIQUE("shop_id","id");--> statement-breakpoint

CREATE TABLE "galla_history_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"register_id" uuid,
	"business_date" date NOT NULL,
	"event_type" text NOT NULL,
	"amount_delta_paise" bigint NOT NULL,
	"balance_after_paise" bigint NOT NULL,
	"note" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_galla_history_event_type_nonempty" CHECK (length(trim(event_type)) > 0)
);
--> statement-breakpoint
ALTER TABLE "galla_history_events" ADD CONSTRAINT "galla_history_events_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "galla_history_events" ADD CONSTRAINT "fk_galla_history_register" FOREIGN KEY ("shop_id","register_id") REFERENCES "public"."daily_cash_registers"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "galla_history_events" ADD CONSTRAINT "fk_galla_history_created_by" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_galla_history_shop_date_created" ON "galla_history_events" USING btree ("shop_id","business_date" DESC NULLS LAST,"created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_galla_history_register" ON "galla_history_events" USING btree ("shop_id","register_id") WHERE register_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_galla_history_created_by" ON "galla_history_events" USING btree ("created_by_user_id") WHERE created_by_user_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "galla_history_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "galla_history_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "cash_expenses"
	ADD COLUMN "void_business_date" date,
	ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
UPDATE "public"."cash_expenses"
SET "void_business_date" = COALESCE("void_business_date", "expense_date")
WHERE "status" = 'VOIDED' AND "void_business_date" IS NULL;
--> statement-breakpoint
ALTER TABLE "cash_expenses" ADD CONSTRAINT "chk_cash_expenses_void_business_date" CHECK (status = 'VOIDED' OR void_business_date IS NULL);--> statement-breakpoint
CREATE INDEX "idx_cash_expenses_void_date" ON "cash_expenses" USING btree ("shop_id","void_business_date") WHERE status = 'VOIDED' AND void_business_date IS NOT NULL;--> statement-breakpoint

CREATE TABLE "translation_cache" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_hash" text NOT NULL,
	"source_lang" text NOT NULL,
	"target_lang" text NOT NULL,
	"source_text" text NOT NULL,
	"translated_text" text NOT NULL,
	"provider" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_translation_cache_hash_target" UNIQUE("source_hash","target_lang"),
	CONSTRAINT "chk_translation_cache_nonempty" CHECK (length(trim(source_hash)) > 0 AND length(trim(source_lang)) > 0 AND length(trim(target_lang)) > 0 AND length(trim(provider)) > 0)
);
--> statement-breakpoint
CREATE INDEX "idx_translation_cache_created" ON "translation_cache" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "translation_cache" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "translation_cache" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE TABLE "analytics_daily_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"total_sales_paise" bigint DEFAULT 0 NOT NULL,
	"total_cogs_paise" bigint DEFAULT 0 NOT NULL,
	"total_purchases_paise" bigint DEFAULT 0 NOT NULL,
	"total_expenses_paise" bigint DEFAULT 0 NOT NULL,
	"gross_profit_paise" bigint DEFAULT 0 NOT NULL,
	"net_profit_paise" bigint DEFAULT 0 NOT NULL,
	"tx_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_analytics_daily_snapshots_shop_date" UNIQUE("shop_id","business_date"),
	CONSTRAINT "chk_analytics_daily_nonneg_totals" CHECK (total_sales_paise >= 0 AND total_cogs_paise >= 0 AND total_purchases_paise >= 0 AND total_expenses_paise >= 0 AND tx_count >= 0)
);
--> statement-breakpoint
ALTER TABLE "analytics_daily_snapshots" ADD CONSTRAINT "analytics_daily_snapshots_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analytics_daily_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "analytics_daily_snapshots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- ============================================================================
-- 6. RLS POLICIES FOR NEW TABLES
-- ============================================================================

CREATE POLICY "users_system_all" ON "users" AS PERMISSIVE FOR ALL TO public
	USING (current_setting('app.system_scope', true) = 'system')
	WITH CHECK (current_setting('app.system_scope', true) = 'system');--> statement-breakpoint
CREATE POLICY "users_tenant_member_select" ON "users" AS PERMISSIVE FOR SELECT TO public
	USING (EXISTS (
		SELECT 1 FROM public.shop_memberships m
		WHERE m.user_id = users.id
		  AND m.shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)
	));--> statement-breakpoint

CREATE POLICY "user_identities_system_all" ON "user_identities" AS PERMISSIVE FOR ALL TO public
	USING (current_setting('app.system_scope', true) = 'system')
	WITH CHECK (current_setting('app.system_scope', true) = 'system');--> statement-breakpoint

CREATE POLICY "shop_memberships_tenant_or_system" ON "shop_memberships" AS PERMISSIVE FOR ALL TO public
	USING (
		shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)
		OR current_setting('app.system_scope', true) = 'system'
	)
	WITH CHECK (
		shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)
		OR current_setting('app.system_scope', true) = 'system'
	);--> statement-breakpoint

CREATE POLICY "sessions_system_all" ON "sessions" AS PERMISSIVE FOR ALL TO public
	USING (current_setting('app.system_scope', true) = 'system')
	WITH CHECK (current_setting('app.system_scope', true) = 'system');--> statement-breakpoint

CREATE POLICY "email_verification_tokens_system_all" ON "email_verification_tokens" AS PERMISSIVE FOR ALL TO public
	USING (current_setting('app.system_scope', true) = 'system')
	WITH CHECK (current_setting('app.system_scope', true) = 'system');--> statement-breakpoint

CREATE POLICY "categories_tenant_isolation" ON "categories" AS PERMISSIVE FOR ALL TO public
	USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid))
	WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint

CREATE POLICY "product_unit_presets_tenant_isolation" ON "product_unit_presets" AS PERMISSIVE FOR ALL TO public
	USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid))
	WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint

CREATE POLICY "price_history_tenant_isolation" ON "price_history" AS PERMISSIVE FOR ALL TO public
	USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid))
	WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint

CREATE POLICY "purchase_items_tenant_isolation" ON "purchase_items" AS PERMISSIVE FOR ALL TO public
	USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid))
	WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint

CREATE POLICY "galla_history_events_tenant_isolation" ON "galla_history_events" AS PERMISSIVE FOR ALL TO public
	USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid))
	WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint

CREATE POLICY "translation_cache_scoped_access" ON "translation_cache" AS PERMISSIVE FOR ALL TO public
	USING (
		current_setting('app.system_scope', true) = 'system'
		OR NULLIF(current_setting('app.current_shop_id', true), '') IS NOT NULL
	)
	WITH CHECK (
		current_setting('app.system_scope', true) = 'system'
		OR NULLIF(current_setting('app.current_shop_id', true), '') IS NOT NULL
	);--> statement-breakpoint

CREATE POLICY "analytics_daily_snapshots_tenant_isolation" ON "analytics_daily_snapshots" AS PERMISSIVE FOR ALL TO public
	USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid))
	WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint

-- ============================================================================
-- 7. TRIGGERS (updated_at + append-only)
-- ============================================================================

CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER trg_shop_memberships_updated_at BEFORE UPDATE ON public.shop_memberships FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER trg_categories_updated_at BEFORE UPDATE ON public.categories FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER trg_product_unit_presets_updated_at BEFORE UPDATE ON public.product_unit_presets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER trg_purchase_receipts_updated_at BEFORE UPDATE ON public.purchase_receipts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER trg_purchase_items_updated_at BEFORE UPDATE ON public.purchase_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER trg_cash_expenses_updated_at BEFORE UPDATE ON public.cash_expenses FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER trg_analytics_daily_snapshots_updated_at BEFORE UPDATE ON public.analytics_daily_snapshots FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER trg_galla_history_events_append_only BEFORE UPDATE OR DELETE ON public.galla_history_events FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

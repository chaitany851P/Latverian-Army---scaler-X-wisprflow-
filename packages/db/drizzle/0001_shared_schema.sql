CREATE TABLE "cash_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"category" text NOT NULL,
	"payment_mode" text DEFAULT 'CASH' NOT NULL,
	"amount_paise" bigint NOT NULL,
	"description" text NOT NULL,
	"raw_transcript" text,
	"source" text DEFAULT 'VOICE' NOT NULL,
	"expense_date" date NOT NULL,
	"status" text DEFAULT 'COMMITTED' NOT NULL,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"client_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_cash_expenses_idempotency" UNIQUE("shop_id","idempotency_key"),
	CONSTRAINT "chk_cash_expenses_category" CHECK (category IN ('CASH_EXPENSE', 'OWNER_DRAW')),
	CONSTRAINT "chk_cash_expenses_payment_mode" CHECK (payment_mode IN ('CASH', 'UPI')),
	CONSTRAINT "chk_cash_expenses_source" CHECK (source IN ('VOICE', 'MANUAL', 'OFFLINE_SYNC')),
	CONSTRAINT "chk_cash_expenses_amount_pos" CHECK (amount_paise > 0),
	CONSTRAINT "chk_cash_expenses_desc_nonempty" CHECK (length(trim(description)) > 0),
	CONSTRAINT "chk_cash_expenses_status" CHECK (status IN ('COMMITTED', 'VOIDED')),
	CONSTRAINT "chk_cash_expenses_void_ts" CHECK ((status = 'VOIDED' AND voided_at IS NOT NULL) OR (status = 'COMMITTED' AND voided_at IS NULL))
);
--> statement-breakpoint
ALTER TABLE "cash_expenses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "customer_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"alias_text" text NOT NULL,
	"alias_normalized" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_customer_aliases_shop_cust_norm" UNIQUE("shop_id","customer_id","alias_normalized"),
	CONSTRAINT "chk_customer_aliases_nonempty" CHECK (length(trim(alias_text)) > 0 AND length(trim(alias_normalized)) > 0)
);
--> statement-breakpoint
ALTER TABLE "customer_aliases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"customer_code" text,
	"display_name" text NOT NULL,
	"display_name_normalized" text NOT NULL,
	"phone" text,
	"preferred_lang" text DEFAULT 'hi' NOT NULL,
	"credit_limit_paise" bigint DEFAULT 200000 NOT NULL,
	"billing_cycle_day" smallint,
	"whatsapp_opt_in" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_customers_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "chk_customers_name_nonempty" CHECK (length(trim(display_name)) > 0),
	CONSTRAINT "chk_customers_credit_limit_nonneg" CHECK (credit_limit_paise >= 0),
	CONSTRAINT "chk_customers_billing_cycle_day" CHECK (billing_cycle_day IS NULL OR billing_cycle_day BETWEEN 1 AND 31),
	CONSTRAINT "chk_customers_preferred_lang" CHECK (preferred_lang IN ('hi', 'gu', 'mr', 'pa', 'ta', 'te', 'ml', 'bn', 'kn', 'en'))
);
--> statement-breakpoint
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "daily_bill_sequences" (
	"shop_id" uuid NOT NULL,
	"bill_date" date NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pk_daily_bill_sequences" PRIMARY KEY("shop_id","bill_date"),
	CONSTRAINT "chk_daily_bill_seq_nonneg" CHECK (last_seq >= 0)
);
--> statement-breakpoint
ALTER TABLE "daily_bill_sequences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "daily_cash_registers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"opening_float_paise" bigint DEFAULT 0 NOT NULL,
	"expected_cash_paise" bigint,
	"actual_cash_paise" bigint,
	"variance_paise" bigint GENERATED ALWAYS AS (actual_cash_paise - expected_cash_paise) STORED,
	"upi_total_paise" bigint,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"notes" text,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_daily_cash_registers_shop_date" UNIQUE("shop_id","business_date"),
	CONSTRAINT "chk_daily_cash_opening_nonneg" CHECK (opening_float_paise >= 0),
	CONSTRAINT "chk_daily_cash_actual_nonneg" CHECK (actual_cash_paise IS NULL OR actual_cash_paise >= 0),
	CONSTRAINT "chk_daily_cash_upi_nonneg" CHECK (upi_total_paise IS NULL OR upi_total_paise >= 0),
	CONSTRAINT "chk_daily_cash_status" CHECK (status IN ('OPEN', 'CLOSED')),
	CONSTRAINT "chk_daily_cash_closed_fields" CHECK ((status = 'CLOSED' AND expected_cash_paise IS NOT NULL AND actual_cash_paise IS NOT NULL AND closed_at IS NOT NULL) OR (status = 'OPEN' AND closed_at IS NULL))
);
--> statement-breakpoint
ALTER TABLE "daily_cash_registers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "daily_copilot_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"run_date" date NOT NULL,
	"action_type" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"product_id" uuid,
	"batch_id" uuid,
	"customer_id" uuid,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"resolved_at" timestamp with time zone,
	"execution_result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_copilot_shop_date_type_dedupe" UNIQUE("shop_id","run_date","action_type","dedupe_key"),
	CONSTRAINT "chk_copilot_action_type" CHECK (action_type IN ('PRICE_ADVISORY', 'EXPIRY_CLEARANCE', 'RESTOCK_PO', 'OVERDUE_UDHAAR')),
	CONSTRAINT "chk_copilot_status" CHECK (status IN ('PENDING', 'APPROVED', 'DISMISSED', 'EXECUTED', 'EXPIRED')),
	CONSTRAINT "chk_copilot_payload_object" CHECK (jsonb_typeof(payload) = 'object')
);
--> statement-breakpoint
ALTER TABLE "daily_copilot_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "hold_carts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"client_cart_key" text NOT NULL,
	"slot_label" text NOT NULL,
	"customer_id" uuid,
	"raw_transcript" text DEFAULT '' NOT NULL,
	"due_date" date,
	"draft_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'PARKED' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_hold_carts_shop_client_key" UNIQUE("shop_id","client_cart_key"),
	CONSTRAINT "chk_hold_carts_status" CHECK (status IN ('ACTIVE', 'PARKED', 'COMMITTED', 'DISCARDED')),
	CONSTRAINT "chk_hold_carts_version_pos" CHECK (version >= 1),
	CONSTRAINT "chk_hold_carts_json_object" CHECK (jsonb_typeof(draft_json) = 'object')
);
--> statement-breakpoint
ALTER TABLE "hold_carts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "idempotency_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"intent" text NOT NULL,
	"request_hash" text NOT NULL,
	"status" text DEFAULT 'PROCESSING' NOT NULL,
	"target_table" text,
	"target_id" uuid,
	"response_status" smallint,
	"response_body" jsonb,
	"client_created_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_idempotency_shop_key" UNIQUE("shop_id","idempotency_key"),
	CONSTRAINT "chk_idempotency_intent" CHECK (intent IN ('SALE', 'PAYMENT', 'EXPENSE', 'PURCHASE', 'VOID', 'RETURN', 'ONBOARDING')),
	CONSTRAINT "chk_idempotency_status" CHECK (status IN ('PROCESSING', 'COMMITTED', 'FAILED'))
);
--> statement-breakpoint
ALTER TABLE "idempotency_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"purchase_receipt_id" uuid,
	"batch_no" text,
	"qty_initial_base" bigint NOT NULL,
	"qty_remaining_base" bigint NOT NULL,
	"cost_price_paise" bigint DEFAULT 0 NOT NULL,
	"mrp_paise" bigint DEFAULT 0 NOT NULL,
	"expiry_date" date,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_inventory_batches_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "chk_batches_qty_initial_pos" CHECK (qty_initial_base > 0),
	CONSTRAINT "chk_batches_qty_remaining_bounds" CHECK (qty_remaining_base >= 0 AND qty_remaining_base <= qty_initial_base),
	CONSTRAINT "chk_batches_prices_nonneg" CHECK (cost_price_paise >= 0 AND mrp_paise >= 0),
	CONSTRAINT "chk_batches_status" CHECK (status IN ('ACTIVE', 'DEPLETED', 'EXPIRED_WRITEOFF'))
);
--> statement-breakpoint
ALTER TABLE "inventory_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invoice_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"product_id" uuid,
	"is_adhoc" boolean DEFAULT false NOT NULL,
	"sku_code_snapshot" text,
	"product_name_snapshot" text NOT NULL,
	"sku_type_snapshot" text NOT NULL,
	"unit_label_snapshot" text NOT NULL,
	"price_unit_base_qty" integer DEFAULT 1 NOT NULL,
	"qty_base" bigint NOT NULL,
	"qty_returned_base" bigint DEFAULT 0 NOT NULL,
	"unit_price_paise" bigint NOT NULL,
	"discount_paise" bigint DEFAULT 0 NOT NULL,
	"gst_rate_bps" integer DEFAULT 0 NOT NULL,
	"is_mrp_inclusive" boolean DEFAULT true NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"tax_paise" bigint DEFAULT 0 NOT NULL,
	"cgst_paise" bigint DEFAULT 0 NOT NULL,
	"sgst_paise" bigint DEFAULT 0 NOT NULL,
	"line_total_paise" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_invoice_items_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "uq_invoice_items_line_no" UNIQUE("shop_id","invoice_id","line_no"),
	CONSTRAINT "chk_invoice_items_line_no_pos" CHECK (line_no > 0),
	CONSTRAINT "chk_invoice_items_product_or_adhoc" CHECK (product_id IS NOT NULL OR is_adhoc = true),
	CONSTRAINT "chk_invoice_items_sku_type" CHECK (sku_type_snapshot IN ('packed', 'loose')),
	CONSTRAINT "chk_invoice_items_price_unit_pos" CHECK (price_unit_base_qty > 0),
	CONSTRAINT "chk_invoice_items_qty_pos" CHECK (qty_base > 0),
	CONSTRAINT "chk_invoice_items_qty_returned_bounds" CHECK (qty_returned_base >= 0 AND qty_returned_base <= qty_base),
	CONSTRAINT "chk_invoice_items_money_nonneg" CHECK (unit_price_paise >= 0 AND discount_paise >= 0 AND taxable_paise >= 0 AND tax_paise >= 0 AND cgst_paise >= 0 AND sgst_paise >= 0),
	CONSTRAINT "chk_invoice_items_gst_bps" CHECK (gst_rate_bps BETWEEN 0 AND 10000),
	CONSTRAINT "chk_invoice_items_gst_split" CHECK (cgst_paise + sgst_paise = tax_paise),
	CONSTRAINT "chk_invoice_items_line_sum" CHECK (line_total_paise = taxable_paise + tax_paise)
);
--> statement-breakpoint
ALTER TABLE "invoice_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"customer_id" uuid,
	"bill_number" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text DEFAULT 'COMMITTED' NOT NULL,
	"gst_mode_snapshot" text DEFAULT 'unregistered' NOT NULL,
	"subtotal_paise" bigint NOT NULL,
	"discount_paise" bigint DEFAULT 0 NOT NULL,
	"taxable_paise" bigint DEFAULT 0 NOT NULL,
	"tax_paise" bigint DEFAULT 0 NOT NULL,
	"cgst_paise" bigint DEFAULT 0 NOT NULL,
	"sgst_paise" bigint DEFAULT 0 NOT NULL,
	"total_paise" bigint NOT NULL,
	"cash_paid_paise" bigint DEFAULT 0 NOT NULL,
	"upi_paid_paise" bigint DEFAULT 0 NOT NULL,
	"udhaar_paise" bigint DEFAULT 0 NOT NULL,
	"change_returned_paise" bigint DEFAULT 0 NOT NULL,
	"previous_balance_snapshot_paise" bigint DEFAULT 0 NOT NULL,
	"void_refund_cash_paise" bigint DEFAULT 0 NOT NULL,
	"void_refund_upi_paise" bigint DEFAULT 0 NOT NULL,
	"due_date" date,
	"business_date" date NOT NULL,
	"source" text DEFAULT 'VOICE' NOT NULL,
	"raw_transcript" text,
	"english_summary" text,
	"replaces_invoice_id" uuid,
	"client_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"void_business_date" date,
	"void_reason" text,
	"void_idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_invoices_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "uq_invoices_idempotency" UNIQUE("shop_id","idempotency_key"),
	CONSTRAINT "uq_invoices_shop_bill_number" UNIQUE("shop_id","bill_number"),
	CONSTRAINT "chk_invoices_status" CHECK (status IN ('COMMITTED', 'PARTIALLY_RETURNED', 'VOIDED')),
	CONSTRAINT "chk_invoices_gst_mode" CHECK (gst_mode_snapshot IN ('unregistered', 'composition', 'regular')),
	CONSTRAINT "chk_invoices_source" CHECK (source IN ('VOICE', 'MANUAL', 'OFFLINE_SYNC')),
	CONSTRAINT "chk_invoices_money_nonneg" CHECK (subtotal_paise >= 0 AND discount_paise >= 0 AND discount_paise <= subtotal_paise AND taxable_paise >= 0 AND tax_paise >= 0 AND cgst_paise >= 0 AND sgst_paise >= 0 AND total_paise >= 0 AND cash_paid_paise >= 0 AND upi_paid_paise >= 0 AND udhaar_paise >= 0 AND change_returned_paise >= 0 AND void_refund_cash_paise >= 0 AND void_refund_upi_paise >= 0),
	CONSTRAINT "chk_invoices_gst_split" CHECK (cgst_paise + sgst_paise = tax_paise),
	CONSTRAINT "chk_invoices_payment_reconciles" CHECK ((udhaar_paise = 0 AND cash_paid_paise + upi_paid_paise - change_returned_paise = total_paise) OR (udhaar_paise > 0 AND change_returned_paise = 0 AND cash_paid_paise + upi_paid_paise + udhaar_paise = total_paise)),
	CONSTRAINT "chk_invoices_udhaar_requires_customer" CHECK (udhaar_paise = 0 OR customer_id IS NOT NULL),
	CONSTRAINT "chk_invoices_void_refund_bounds" CHECK (void_refund_cash_paise + void_refund_upi_paise <= total_paise),
	CONSTRAINT "chk_invoices_void_timestamp" CHECK ((status = 'VOIDED' AND voided_at IS NOT NULL AND void_business_date IS NOT NULL) OR (status <> 'VOIDED' AND voided_at IS NULL AND void_business_date IS NULL))
);
--> statement-breakpoint
ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"party_type" text NOT NULL,
	"customer_id" uuid,
	"supplier_id" uuid,
	"invoice_id" uuid,
	"purchase_receipt_id" uuid,
	"reversed_entry_id" uuid,
	"tx_idempotency_key" text,
	"entry_seq" smallint DEFAULT 1 NOT NULL,
	"entry_type" text NOT NULL,
	"direction" text NOT NULL,
	"payment_mode" text DEFAULT 'NA' NOT NULL,
	"amount_paise" bigint NOT NULL,
	"due_date" date,
	"entry_date" date NOT NULL,
	"note" text,
	"raw_transcript" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_ledger_entries_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "chk_ledger_party_type" CHECK (party_type IN ('CUSTOMER', 'SUPPLIER')),
	CONSTRAINT "chk_ledger_exclusive_party_fk" CHECK ((party_type = 'CUSTOMER' AND customer_id IS NOT NULL AND supplier_id IS NULL) OR (party_type = 'SUPPLIER' AND supplier_id IS NOT NULL AND customer_id IS NULL)),
	CONSTRAINT "chk_ledger_entry_type" CHECK (entry_type IN ('OPENING_BALANCE', 'SALE_DEBIT', 'CASH_IN', 'UPI_IN', 'RETURN_CREDIT', 'VOID_REVERSAL', 'SUPPLIER_PURCHASE', 'SUPPLIER_PAY')),
	CONSTRAINT "chk_ledger_direction" CHECK (direction IN ('DEBIT', 'CREDIT')),
	CONSTRAINT "chk_ledger_semantic_direction" CHECK ((entry_type = 'SALE_DEBIT' AND party_type = 'CUSTOMER' AND direction = 'DEBIT') OR (entry_type IN ('CASH_IN', 'UPI_IN', 'RETURN_CREDIT') AND party_type = 'CUSTOMER' AND direction = 'CREDIT') OR (entry_type = 'SUPPLIER_PURCHASE' AND party_type = 'SUPPLIER' AND direction = 'CREDIT') OR (entry_type = 'SUPPLIER_PAY' AND party_type = 'SUPPLIER' AND direction = 'DEBIT') OR (entry_type IN ('OPENING_BALANCE', 'VOID_REVERSAL'))),
	CONSTRAINT "chk_ledger_payment_mode" CHECK (payment_mode IN ('CASH', 'UPI', 'BANK', 'CREDIT', 'ADJUSTMENT', 'NA')),
	CONSTRAINT "chk_ledger_entry_payment_mode_match" CHECK ((entry_type = 'CASH_IN' AND payment_mode = 'CASH') OR (entry_type = 'UPI_IN' AND payment_mode = 'UPI') OR (entry_type = 'SUPPLIER_PAY' AND payment_mode IN ('CASH', 'UPI', 'BANK')) OR (entry_type NOT IN ('CASH_IN', 'UPI_IN', 'SUPPLIER_PAY'))),
	CONSTRAINT "chk_ledger_amount_pos" CHECK (amount_paise > 0),
	CONSTRAINT "chk_ledger_entry_seq_pos" CHECK (entry_seq > 0)
);
--> statement-breakpoint
ALTER TABLE "ledger_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "loose_bins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"qty_remaining_base" bigint DEFAULT 0 NOT NULL,
	"last_restocked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"bin_last_emptied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_loose_bins_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "uq_loose_bins_shop_product" UNIQUE("shop_id","product_id"),
	CONSTRAINT "chk_loose_bins_qty_nonneg" CHECK (qty_remaining_base >= 0)
);
--> statement-breakpoint
ALTER TABLE "loose_bins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"alias_text" text NOT NULL,
	"alias_normalized" text NOT NULL,
	"language_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_product_aliases_shop_product_norm" UNIQUE("shop_id","product_id","alias_normalized"),
	CONSTRAINT "chk_product_aliases_nonempty" CHECK (length(trim(alias_text)) > 0 AND length(trim(alias_normalized)) > 0)
);
--> statement-breakpoint
ALTER TABLE "product_aliases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"supplier_id" uuid,
	"sku_code" text,
	"canonical_name" text NOT NULL,
	"canonical_name_normalized" text NOT NULL,
	"sku_type" text NOT NULL,
	"base_unit" text NOT NULL,
	"sell_unit_name" text NOT NULL,
	"sell_unit_base_qty" integer DEFAULT 1 NOT NULL,
	"purchase_unit_name" text DEFAULT 'pcs' NOT NULL,
	"conversion_factor_base" integer DEFAULT 1 NOT NULL,
	"sell_price_paise" bigint NOT NULL,
	"cost_price_paise" bigint DEFAULT 0 NOT NULL,
	"gst_rate_bps" integer DEFAULT 0 NOT NULL,
	"is_mrp_inclusive" boolean DEFAULT true NOT NULL,
	"hsn_code" text,
	"freshness_window_days" integer,
	"min_threshold_base" bigint DEFAULT 0 NOT NULL,
	"is_seasonal" boolean DEFAULT false NOT NULL,
	"seasonal_snoozed_until" date,
	"is_frequent" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_products_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "chk_products_name_nonempty" CHECK (length(trim(canonical_name)) > 0),
	CONSTRAINT "chk_products_sku_type" CHECK (sku_type IN ('packed', 'loose')),
	CONSTRAINT "chk_products_base_unit" CHECK (base_unit IN ('g', 'ml', 'pcs')),
	CONSTRAINT "chk_products_sell_unit_base_qty" CHECK (sell_unit_base_qty > 0),
	CONSTRAINT "chk_products_conversion_factor" CHECK (conversion_factor_base > 0),
	CONSTRAINT "chk_products_sell_price_nonneg" CHECK (sell_price_paise >= 0),
	CONSTRAINT "chk_products_cost_price_nonneg" CHECK (cost_price_paise >= 0),
	CONSTRAINT "chk_products_gst_rate_bps" CHECK (gst_rate_bps BETWEEN 0 AND 10000),
	CONSTRAINT "chk_products_min_threshold_nonneg" CHECK (min_threshold_base >= 0),
	CONSTRAINT "chk_products_freshness_window" CHECK (freshness_window_days IS NULL OR freshness_window_days > 0)
);
--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"supplier_id" uuid,
	"idempotency_key" text NOT NULL,
	"supplier_invoice_no" text,
	"status" text DEFAULT 'COMMITTED' NOT NULL,
	"total_paise" bigint NOT NULL,
	"cash_paid_paise" bigint DEFAULT 0 NOT NULL,
	"upi_paid_paise" bigint DEFAULT 0 NOT NULL,
	"credit_paise" bigint DEFAULT 0 NOT NULL,
	"raw_transcript" text,
	"source" text DEFAULT 'MANUAL' NOT NULL,
	"purchase_date" date NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_purchase_receipts_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "uq_purchase_receipts_idempotency" UNIQUE("shop_id","idempotency_key"),
	CONSTRAINT "chk_purchase_receipts_status" CHECK (status IN ('COMMITTED', 'VOIDED')),
	CONSTRAINT "chk_purchase_receipts_source" CHECK (source IN ('VOICE', 'MANUAL', 'OCR', 'OFFLINE_SYNC')),
	CONSTRAINT "chk_purchase_receipts_amounts_nonneg" CHECK (total_paise >= 0 AND cash_paid_paise >= 0 AND upi_paid_paise >= 0 AND credit_paise >= 0),
	CONSTRAINT "chk_purchase_receipts_split_sum" CHECK (cash_paid_paise + upi_paid_paise + credit_paise = total_paise),
	CONSTRAINT "chk_purchase_receipts_credit_supplier" CHECK (credit_paise = 0 OR supplier_id IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "purchase_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "reminder_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"invoice_id" uuid,
	"idempotency_key" text NOT NULL,
	"channel" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'DEFERRED' NOT NULL,
	"attempt_count" smallint DEFAULT 0 NOT NULL,
	"last_error" text,
	"scheduled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_reminder_outbox_idempotency" UNIQUE("shop_id","idempotency_key"),
	CONSTRAINT "chk_reminder_channel" CHECK (channel IN ('WHATSAPP', 'SMS')),
	CONSTRAINT "chk_reminder_status" CHECK (status IN ('DEFERRED', 'QUEUED', 'SENT', 'FAILED', 'CANCELLED')),
	CONSTRAINT "chk_reminder_attempt_nonneg" CHECK (attempt_count >= 0),
	CONSTRAINT "chk_reminder_payload_object" CHECK (jsonb_typeof(payload) = 'object')
);
--> statement-breakpoint
ALTER TABLE "reminder_outbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"preset_type" text DEFAULT 'kirana' NOT NULL,
	"default_language" text DEFAULT 'hi' NOT NULL,
	"gst_mode" text DEFAULT 'unregistered' NOT NULL,
	"upi_vpa" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opening_cash_paise" bigint DEFAULT 0 NOT NULL,
	"pin_hash" text,
	"owner_phone" text,
	"gstin" text,
	"timezone" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"expiry_alert_days" integer DEFAULT 5 NOT NULL,
	"is_onboarded" boolean DEFAULT false NOT NULL,
	"onboarded_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_shops_name_nonempty" CHECK (length(trim(name)) > 0),
	CONSTRAINT "chk_shops_preset_type" CHECK (preset_type IN ('kirana', 'dairy', 'produce', 'stationery', 'general', 'mini_supermarket')),
	CONSTRAINT "chk_shops_default_language" CHECK (default_language IN ('hi', 'gu', 'mr', 'pa', 'ta', 'te', 'ml', 'bn', 'kn', 'en')),
	CONSTRAINT "chk_shops_gst_mode" CHECK (gst_mode IN ('unregistered', 'composition', 'regular')),
	CONSTRAINT "chk_shops_opening_cash_nonneg" CHECK (opening_cash_paise >= 0),
	CONSTRAINT "chk_shops_expiry_alert_days" CHECK (expiry_alert_days BETWEEN 1 AND 365),
	CONSTRAINT "chk_shops_gstin_format" CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
	CONSTRAINT "chk_shops_upi_vpa_format" CHECK (upi_vpa IS NULL OR upi_vpa ~ '^[^@[[:space:]]]+@[^@[[:space:]]]+$')
);
--> statement-breakpoint
ALTER TABLE "shops" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_id" uuid,
	"loose_bin_id" uuid,
	"invoice_id" uuid,
	"invoice_item_id" uuid,
	"purchase_receipt_id" uuid,
	"movement_type" text NOT NULL,
	"qty_delta_base" bigint NOT NULL,
	"unit_cost_paise_snapshot" bigint DEFAULT 0 NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_stock_movements_type" CHECK (movement_type IN ('OPENING_STOCK', 'PURCHASE_IN', 'SALE_OUT', 'VOID_RESTORE', 'RETURN_RESTORE', 'WASTAGE_OUT', 'EXPIRED_WRITEOFF', 'ADJUSTMENT', 'BIN_ROTATION')),
	CONSTRAINT "chk_stock_movements_exclusive_bucket" CHECK (((batch_id IS NOT NULL)::int + (loose_bin_id IS NOT NULL)::int) = 1),
	CONSTRAINT "chk_stock_movements_qty_sign" CHECK ((movement_type IN ('OPENING_STOCK', 'PURCHASE_IN', 'VOID_RESTORE', 'RETURN_RESTORE') AND qty_delta_base > 0) OR (movement_type IN ('SALE_OUT', 'WASTAGE_OUT', 'EXPIRED_WRITEOFF') AND qty_delta_base < 0) OR (movement_type = 'ADJUSTMENT' AND qty_delta_base <> 0) OR (movement_type = 'BIN_ROTATION' AND qty_delta_base = 0)),
	CONSTRAINT "chk_stock_movements_cost_nonneg" CHECK (unit_cost_paise_snapshot >= 0)
);
--> statement-breakpoint
ALTER TABLE "stock_movements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"phone" text,
	"gstin" text,
	"lead_time_days" smallint DEFAULT 2 NOT NULL,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_suppliers_shop_id" UNIQUE("shop_id","id"),
	CONSTRAINT "uq_suppliers_shop_name_norm" UNIQUE("shop_id","name_normalized"),
	CONSTRAINT "chk_suppliers_name_nonempty" CHECK (length(trim(name)) > 0),
	CONSTRAINT "chk_suppliers_lead_time" CHECK (lead_time_days BETWEEN 0 AND 180)
);
--> statement-breakpoint
ALTER TABLE "suppliers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cash_expenses" ADD CONSTRAINT "cash_expenses_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_aliases" ADD CONSTRAINT "customer_aliases_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_aliases" ADD CONSTRAINT "fk_customer_aliases_customer" FOREIGN KEY ("shop_id","customer_id") REFERENCES "public"."customers"("shop_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_bill_sequences" ADD CONSTRAINT "daily_bill_sequences_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_cash_registers" ADD CONSTRAINT "daily_cash_registers_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_copilot_actions" ADD CONSTRAINT "daily_copilot_actions_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_copilot_actions" ADD CONSTRAINT "fk_copilot_product" FOREIGN KEY ("shop_id","product_id") REFERENCES "public"."products"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_copilot_actions" ADD CONSTRAINT "fk_copilot_batch" FOREIGN KEY ("shop_id","batch_id") REFERENCES "public"."inventory_batches"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_copilot_actions" ADD CONSTRAINT "fk_copilot_customer" FOREIGN KEY ("shop_id","customer_id") REFERENCES "public"."customers"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hold_carts" ADD CONSTRAINT "hold_carts_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hold_carts" ADD CONSTRAINT "fk_hold_carts_customer" FOREIGN KEY ("shop_id","customer_id") REFERENCES "public"."customers"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_batches" ADD CONSTRAINT "fk_batches_product" FOREIGN KEY ("shop_id","product_id") REFERENCES "public"."products"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_batches" ADD CONSTRAINT "fk_batches_purchase_receipt" FOREIGN KEY ("shop_id","purchase_receipt_id") REFERENCES "public"."purchase_receipts"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "fk_invoice_items_invoice" FOREIGN KEY ("shop_id","invoice_id") REFERENCES "public"."invoices"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "fk_invoice_items_product" FOREIGN KEY ("shop_id","product_id") REFERENCES "public"."products"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "fk_invoices_customer" FOREIGN KEY ("shop_id","customer_id") REFERENCES "public"."customers"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "fk_invoices_replaces_invoice" FOREIGN KEY ("shop_id","replaces_invoice_id") REFERENCES "public"."invoices"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "fk_ledger_customer" FOREIGN KEY ("shop_id","customer_id") REFERENCES "public"."customers"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "fk_ledger_supplier" FOREIGN KEY ("shop_id","supplier_id") REFERENCES "public"."suppliers"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "fk_ledger_invoice" FOREIGN KEY ("shop_id","invoice_id") REFERENCES "public"."invoices"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "fk_ledger_purchase" FOREIGN KEY ("shop_id","purchase_receipt_id") REFERENCES "public"."purchase_receipts"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "fk_ledger_reversed_entry" FOREIGN KEY ("shop_id","reversed_entry_id") REFERENCES "public"."ledger_entries"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loose_bins" ADD CONSTRAINT "loose_bins_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loose_bins" ADD CONSTRAINT "fk_loose_bins_product" FOREIGN KEY ("shop_id","product_id") REFERENCES "public"."products"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_aliases" ADD CONSTRAINT "product_aliases_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_aliases" ADD CONSTRAINT "fk_product_aliases_product" FOREIGN KEY ("shop_id","product_id") REFERENCES "public"."products"("shop_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "fk_products_shop_supplier" FOREIGN KEY ("shop_id","supplier_id") REFERENCES "public"."suppliers"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "fk_purchase_receipts_supplier" FOREIGN KEY ("shop_id","supplier_id") REFERENCES "public"."suppliers"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_outbox" ADD CONSTRAINT "reminder_outbox_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_outbox" ADD CONSTRAINT "fk_reminder_outbox_customer" FOREIGN KEY ("shop_id","customer_id") REFERENCES "public"."customers"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_outbox" ADD CONSTRAINT "fk_reminder_outbox_invoice" FOREIGN KEY ("shop_id","invoice_id") REFERENCES "public"."invoices"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "fk_stock_movements_product" FOREIGN KEY ("shop_id","product_id") REFERENCES "public"."products"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "fk_stock_movements_batch" FOREIGN KEY ("shop_id","batch_id") REFERENCES "public"."inventory_batches"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "fk_stock_movements_loose_bin" FOREIGN KEY ("shop_id","loose_bin_id") REFERENCES "public"."loose_bins"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "fk_stock_movements_invoice" FOREIGN KEY ("shop_id","invoice_id") REFERENCES "public"."invoices"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "fk_stock_movements_invoice_item" FOREIGN KEY ("shop_id","invoice_item_id") REFERENCES "public"."invoice_items"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "fk_stock_movements_purchase" FOREIGN KEY ("shop_id","purchase_receipt_id") REFERENCES "public"."purchase_receipts"("shop_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_cash_expenses_shop_date" ON "cash_expenses" USING btree ("shop_id","expense_date","status");--> statement-breakpoint
CREATE INDEX "idx_customer_aliases_shop_customer" ON "customer_aliases" USING btree ("shop_id","customer_id");--> statement-breakpoint
CREATE INDEX "idx_customer_aliases_norm_trgm" ON "customer_aliases" USING gin ("alias_normalized" gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_customers_shop_code" ON "customers" USING btree ("shop_id","customer_code") WHERE customer_code IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_customers_shop_phone" ON "customers" USING btree ("shop_id","phone") WHERE phone IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_customers_shop_active" ON "customers" USING btree ("shop_id","is_active");--> statement-breakpoint
CREATE INDEX "idx_customers_name_trgm" ON "customers" USING gin ("display_name_normalized" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_copilot_shop_date_status" ON "daily_copilot_actions" USING btree ("shop_id","run_date" DESC NULLS LAST,"status");--> statement-breakpoint
CREATE INDEX "idx_copilot_product" ON "daily_copilot_actions" USING btree ("shop_id","product_id") WHERE product_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_copilot_batch" ON "daily_copilot_actions" USING btree ("shop_id","batch_id") WHERE batch_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_copilot_customer" ON "daily_copilot_actions" USING btree ("shop_id","customer_id") WHERE customer_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_hold_carts_shop_status" ON "hold_carts" USING btree ("shop_id","status","updated_at" DESC NULLS LAST) WHERE status IN ('ACTIVE', 'PARKED');--> statement-breakpoint
CREATE INDEX "idx_hold_carts_customer" ON "hold_carts" USING btree ("shop_id","customer_id") WHERE customer_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_idempotency_cleanup" ON "idempotency_records" USING btree ("created_at") WHERE status IN ('COMMITTED', 'FAILED');--> statement-breakpoint
CREATE INDEX "idx_batches_fefo_active" ON "inventory_batches" USING btree ("shop_id","product_id","expiry_date","received_at","id") WHERE qty_remaining_base > 0 AND status = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "idx_batches_expiry_alert" ON "inventory_batches" USING btree ("shop_id","expiry_date") WHERE qty_remaining_base > 0 AND status = 'ACTIVE' AND expiry_date IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_batches_purchase_receipt" ON "inventory_batches" USING btree ("shop_id","purchase_receipt_id") WHERE purchase_receipt_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_invoice_items_shop_invoice" ON "invoice_items" USING btree ("shop_id","invoice_id");--> statement-breakpoint
CREATE INDEX "idx_invoice_items_shop_product_created" ON "invoice_items" USING btree ("shop_id","product_id","created_at" DESC NULLS LAST) WHERE product_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_invoices_void_idempotency" ON "invoices" USING btree ("shop_id","void_idempotency_key") WHERE void_idempotency_key IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_invoices_shop_customer" ON "invoices" USING btree ("shop_id","customer_id","created_at" DESC NULLS LAST) WHERE customer_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_invoices_shop_business_date" ON "invoices" USING btree ("shop_id","business_date","status");--> statement-breakpoint
CREATE INDEX "idx_invoices_void_business_date" ON "invoices" USING btree ("shop_id","void_business_date") WHERE status = 'VOIDED' AND void_business_date IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_invoices_shop_created" ON "invoices" USING btree ("shop_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_invoices_replaces" ON "invoices" USING btree ("shop_id","replaces_invoice_id") WHERE replaces_invoice_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ledger_tx_idempotency" ON "ledger_entries" USING btree ("shop_id","tx_idempotency_key","entry_seq") WHERE tx_idempotency_key IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ledger_reversed_entry" ON "ledger_entries" USING btree ("shop_id","reversed_entry_id") WHERE reversed_entry_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_ledger_customer_bal" ON "ledger_entries" USING btree ("shop_id","customer_id","created_at","id") WHERE customer_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_ledger_supplier_bal" ON "ledger_entries" USING btree ("shop_id","supplier_id","created_at","id") WHERE supplier_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_ledger_eod_cash" ON "ledger_entries" USING btree ("shop_id","entry_date","entry_type","payment_mode") WHERE entry_type IN ('CASH_IN', 'UPI_IN', 'SUPPLIER_PAY', 'VOID_REVERSAL');--> statement-breakpoint
CREATE INDEX "idx_ledger_invoice" ON "ledger_entries" USING btree ("shop_id","invoice_id") WHERE invoice_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_ledger_purchase" ON "ledger_entries" USING btree ("shop_id","purchase_receipt_id") WHERE purchase_receipt_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_loose_bins_freshness" ON "loose_bins" USING btree ("shop_id","bin_last_emptied_at") WHERE qty_remaining_base > 0;--> statement-breakpoint
CREATE INDEX "idx_product_aliases_shop_product" ON "product_aliases" USING btree ("shop_id","product_id");--> statement-breakpoint
CREATE INDEX "idx_product_aliases_norm_trgm" ON "product_aliases" USING gin ("alias_normalized" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_product_aliases_raw_trgm" ON "product_aliases" USING gin ("alias_text" gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_products_shop_sku_code" ON "products" USING btree ("shop_id","sku_code") WHERE sku_code IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_products_shop_canonical_active" ON "products" USING btree ("shop_id","canonical_name_normalized") WHERE is_active = true;--> statement-breakpoint
CREATE INDEX "idx_products_shop_supplier" ON "products" USING btree ("shop_id","supplier_id") WHERE supplier_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_products_shop_active_type" ON "products" USING btree ("shop_id","is_active","sku_type");--> statement-breakpoint
CREATE INDEX "idx_products_name_trgm" ON "products" USING gin ("canonical_name_normalized" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_purchase_receipts_shop_supplier" ON "purchase_receipts" USING btree ("shop_id","supplier_id") WHERE supplier_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_purchase_receipts_shop_date" ON "purchase_receipts" USING btree ("shop_id","purchase_date");--> statement-breakpoint
CREATE INDEX "idx_reminder_outbox_poll" ON "reminder_outbox" USING btree ("status","scheduled_at") WHERE status = 'QUEUED';--> statement-breakpoint
CREATE INDEX "idx_reminder_outbox_customer" ON "reminder_outbox" USING btree ("shop_id","customer_id");--> statement-breakpoint
CREATE INDEX "idx_reminder_outbox_invoice" ON "reminder_outbox" USING btree ("shop_id","invoice_id") WHERE invoice_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_shops_owner_phone" ON "shops" USING btree ("owner_phone") WHERE owner_phone IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_stock_movements_shop_product_created" ON "stock_movements" USING btree ("shop_id","product_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_stock_movements_shop_invoice_item" ON "stock_movements" USING btree ("shop_id","invoice_item_id") WHERE invoice_item_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_stock_movements_shop_invoice" ON "stock_movements" USING btree ("shop_id","invoice_id") WHERE invoice_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_stock_movements_shop_batch" ON "stock_movements" USING btree ("shop_id","batch_id") WHERE batch_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_stock_movements_shop_loose_bin" ON "stock_movements" USING btree ("shop_id","loose_bin_id") WHERE loose_bin_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_stock_movements_shop_purchase" ON "stock_movements" USING btree ("shop_id","purchase_receipt_id") WHERE purchase_receipt_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_suppliers_shop_active" ON "suppliers" USING btree ("shop_id","is_active");--> statement-breakpoint
CREATE INDEX "idx_suppliers_name_trgm" ON "suppliers" USING gin ("name_normalized" gin_trgm_ops);--> statement-breakpoint
CREATE POLICY "cash_expenses_tenant_isolation" ON "cash_expenses" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "customer_aliases_tenant_isolation" ON "customer_aliases" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "customers_tenant_isolation" ON "customers" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "daily_bill_sequences_tenant_isolation" ON "daily_bill_sequences" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "daily_cash_registers_tenant_isolation" ON "daily_cash_registers" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "daily_copilot_actions_tenant_isolation" ON "daily_copilot_actions" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "hold_carts_tenant_isolation" ON "hold_carts" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "idempotency_records_tenant_isolation" ON "idempotency_records" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "inventory_batches_tenant_isolation" ON "inventory_batches" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "invoice_items_tenant_isolation" ON "invoice_items" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "invoices_tenant_isolation" ON "invoices" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "ledger_entries_tenant_isolation" ON "ledger_entries" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "loose_bins_tenant_isolation" ON "loose_bins" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "product_aliases_tenant_isolation" ON "product_aliases" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "products_tenant_isolation" ON "products" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "purchase_receipts_tenant_isolation" ON "purchase_receipts" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "reminder_outbox_tenant_isolation" ON "reminder_outbox" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "shops_select_tenant_or_system" ON "shops" AS PERMISSIVE FOR SELECT TO public USING (id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid) OR current_setting('app.system_scope', true) = 'system');--> statement-breakpoint
CREATE POLICY "shops_insert_self" ON "shops" AS PERMISSIVE FOR INSERT TO public WITH CHECK (id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "shops_update_self" ON "shops" AS PERMISSIVE FOR UPDATE TO public USING (id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "shops_delete_self" ON "shops" AS PERMISSIVE FOR DELETE TO public USING (id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "stock_movements_tenant_isolation" ON "stock_movements" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "suppliers_tenant_isolation" ON "suppliers" AS PERMISSIVE FOR ALL TO public USING (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid)) WITH CHECK (shop_id = (SELECT NULLIF(current_setting('app.current_shop_id', true), '')::uuid));
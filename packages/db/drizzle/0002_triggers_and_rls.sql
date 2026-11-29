-- 1. Append-only enforcement on ledger_entries and stock_movements
CREATE OR REPLACE FUNCTION public.prevent_append_only_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; insert a reversal or adjustment entry instead of %', TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_ledger_entries_append_only
  BEFORE UPDATE OR DELETE ON public.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_stock_movements_append_only
  BEFORE UPDATE OR DELETE ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();
--> statement-breakpoint
-- 2. Immutable monetary and identity snapshot guard on committed invoices
CREATE OR REPLACE FUNCTION public.guard_invoice_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'invoices cannot be deleted; void instead' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'VOIDED' THEN
    RAISE EXCEPTION 'VOIDED invoice % is immutable', OLD.id USING ERRCODE = '42501';
  END IF;
  IF NEW.shop_id <> OLD.shop_id
     OR NEW.bill_number <> OLD.bill_number
     OR NEW.idempotency_key <> OLD.idempotency_key
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.subtotal_paise <> OLD.subtotal_paise
     OR NEW.discount_paise <> OLD.discount_paise
     OR NEW.taxable_paise <> OLD.taxable_paise
     OR NEW.tax_paise <> OLD.tax_paise
     OR NEW.cgst_paise <> OLD.cgst_paise
     OR NEW.sgst_paise <> OLD.sgst_paise
     OR NEW.total_paise <> OLD.total_paise
     OR NEW.cash_paid_paise <> OLD.cash_paid_paise
     OR NEW.upi_paid_paise <> OLD.upi_paid_paise
     OR NEW.udhaar_paise <> OLD.udhaar_paise
     OR NEW.change_returned_paise <> OLD.change_returned_paise
     OR NEW.business_date <> OLD.business_date THEN
    RAISE EXCEPTION 'Committed invoice monetary fields and identity are immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_invoices_immutable_fields
  BEFORE UPDATE OR DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_mutation();
--> statement-breakpoint
-- 3. Automatic updated_at timestamps for mutable tables
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_shops_updated_at BEFORE UPDATE ON public.shops FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_suppliers_updated_at BEFORE UPDATE ON public.suppliers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_products_updated_at BEFORE UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_customers_updated_at BEFORE UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_inventory_batches_updated_at BEFORE UPDATE ON public.inventory_batches FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_loose_bins_updated_at BEFORE UPDATE ON public.loose_bins FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_invoices_updated_at BEFORE UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_daily_cash_registers_updated_at BEFORE UPDATE ON public.daily_cash_registers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_hold_carts_updated_at BEFORE UPDATE ON public.hold_carts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_idempotency_records_updated_at BEFORE UPDATE ON public.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
-- 4. FORCE ROW LEVEL SECURITY across all 20 tenant tables
ALTER TABLE public.shops FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.suppliers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.products FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.product_aliases FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.customers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.customer_aliases FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.purchase_receipts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.inventory_batches FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.loose_bins FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.daily_bill_sequences FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.invoices FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.invoice_items FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.stock_movements FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ledger_entries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.cash_expenses FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.daily_cash_registers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.hold_carts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.idempotency_records FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.daily_copilot_actions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reminder_outbox FORCE ROW LEVEL SECURITY;

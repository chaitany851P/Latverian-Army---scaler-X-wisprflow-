ALTER TABLE "shops" DROP CONSTRAINT IF EXISTS "chk_shops_upi_vpa_format";
--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "chk_shops_upi_vpa_format" CHECK (upi_vpa IS NULL OR upi_vpa ~ '^[^@[:space:]]+@[^@[:space:]]+$');

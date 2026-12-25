import { formatPaiseAsRupees } from "@voicekhata/shared";

const names: Record<string, [string, string]> = {
  openingFloatPaise: ["Opening cash", "शुरुआती नकद"],
  expectedCashPaise: ["Expected cash", "अपेक्षित नकद"],
  upiTotalPaise: ["UPI total", "कुल UPI"],
  businessDate: ["Date", "तारीख"],
  status: ["Status", "स्थिति"]
};

export function LedgerField({ field, value, locale }: { field: string; value: unknown; locale: string }) {
  const label = names[field]?.[locale === "hi" ? 1 : 0] ??
    field.replace(/Paise$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase());
  const money = field.endsWith("Paise") && (typeof value === "number" ||
    (typeof value === "string" && /^-?\d+$/.test(value)));
  return (
    <span className="grid gap-1 font-sans">
      <span className="text-sm text-stone-600">{label}</span>
      <strong className="text-base font-semibold text-stone-950">
        {money ? "₹" + formatPaiseAsRupees(Number(value)) : value == null ? "—" : String(value)}
      </strong>
    </span>
  );
}

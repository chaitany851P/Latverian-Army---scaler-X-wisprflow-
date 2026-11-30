import { formatPaiseAsRupees, type CopilotDailyResponse } from "@voicekhata/shared";
import { getFeatureLabels } from "./feature-translations";
import type { AppLocale } from "./translations";

export type CopilotActionItem = CopilotDailyResponse["actions"][number];

export interface LocalizedCopilotCard {
  title: string;
  subtitle: string | null;
  detailChips: Array<{ label: string; value: string }>;
  currentPaise: number | null;
  suggestedPaise: number | null;
}

function readStr(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const val = payload[k];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

function readNum(payload: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const val = payload[k];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  return null;
}

export function formatCopilotAction(
  action: CopilotActionItem,
  locale: AppLocale
): LocalizedCopilotCard {
  const labels = getFeatureLabels(locale);
  const c = labels.copilot;
  const p = action.payload;

  const productName = readStr(p, ["canonicalName", "productName"]);
  const customerName = readStr(p, ["displayName", "customerName"]);
  const unitLabel = readStr(p, ["unitLabel", "purchaseUnitName"]) ?? "";
  const batchNo = readStr(p, ["batchNo"]);
  const daysLeft = readNum(p, ["daysLeft"]);
  const discountPercent = readNum(p, ["discountPercent"]);
  const qtyRemaining = readNum(p, ["qtyRemainingBase", "availableQtyBase"]);
  const supplierName = readStr(p, ["supplierName"]);
  const suggestedOrderQtyText = readStr(p, ["suggestedOrderQty"]);
  const suggestedPurchaseUnits = readNum(p, ["suggestedPurchaseUnits"]);
  const purchaseUnitName = readStr(p, ["purchaseUnitName", "unitLabel"]) ?? "";
  const estCostPaise = readNum(p, ["estimatedCostPaise"]);
  const lockedCapitalPaise = readNum(p, ["lockedCapitalPaise"]);
  const oldestDueDate = readStr(p, ["oldestDueDate"]);
  const creditLimitPaise = readNum(p, ["creditLimitPaise"]);

  const currentPaise = readNum(p, ["currentPricePaise", "sellPricePaise", "balancePaise", "overduePaise"]);
  const suggestedPaise = readNum(p, ["suggestedPricePaise", "newPricePaise", "clearancePricePaise"]);

  const detailChips: Array<{ label: string; value: string }> = [];

  if (batchNo) {
    detailChips.push({ label: c.batchLabel, value: batchNo });
  }
  if (qtyRemaining !== null) {
    detailChips.push({
      label: c.stockLabel,
      value: `${qtyRemaining}${unitLabel ? ` ${unitLabel}` : ""}`
    });
  }
  if (supplierName) {
    detailChips.push({ label: c.supplierLabel, value: supplierName });
  }
  if (suggestedOrderQtyText) {
    detailChips.push({ label: c.orderQtyLabel, value: suggestedOrderQtyText });
  } else if (suggestedPurchaseUnits !== null) {
    detailChips.push({
      label: c.orderQtyLabel,
      value: `${suggestedPurchaseUnits}${purchaseUnitName ? ` ${purchaseUnitName}` : ""}`
    });
  }
  if (estCostPaise !== null) {
    detailChips.push({ label: c.estCostLabel, value: `₹${formatPaiseAsRupees(estCostPaise)}` });
  }
  if (lockedCapitalPaise !== null) {
    detailChips.push({
      label: c.lockedCapitalLabel,
      value: `₹${formatPaiseAsRupees(lockedCapitalPaise)}`
    });
  }
  if (oldestDueDate) {
    detailChips.push({ label: c.dueSinceLabel, value: oldestDueDate });
  }
  if (creditLimitPaise !== null) {
    detailChips.push({
      label: labels.khata.limitPrefix,
      value: `₹${formatPaiseAsRupees(creditLimitPaise)}`
    });
  }

  switch (action.actionType) {
    case "EXPIRY_CLEARANCE": {
      const target = productName ?? readStr(p, ["title"]) ?? c.clearancePrefix;
      const discountTag = discountPercent !== null ? ` (${Math.round(discountPercent)}%)` : "";
      const title = `${c.clearancePrefix}${discountTag}: ${target}`;
      let subtitle: string | null = null;
      if (daysLeft !== null) {
        if (daysLeft < 0) {
          subtitle = `${Math.abs(Math.round(daysLeft))} ${c.expiredDaysAgoSuffix}`;
        } else if (daysLeft === 0) {
          subtitle = c.expiresTodayLabel;
        } else {
          subtitle = `${Math.round(daysLeft)} ${c.daysLeftSuffix}`;
        }
      }
      return {
        title,
        subtitle,
        detailChips,
        currentPaise: currentPaise !== null ? Math.round(currentPaise) : null,
        suggestedPaise: suggestedPaise !== null ? Math.round(suggestedPaise) : null
      };
    }

    case "RESTOCK_PO": {
      const target = productName ?? readStr(p, ["title"]) ?? c.restockPrefix;
      const title = `${c.restockPrefix}: ${target}`;
      const subtitle = suggestedOrderQtyText
        ? `${c.orderQtyLabel}: ${suggestedOrderQtyText}`
        : suggestedPurchaseUnits !== null
          ? `${c.orderQtyLabel}: ${suggestedPurchaseUnits} ${purchaseUnitName}`.trim()
          : null;
      return {
        title,
        subtitle,
        detailChips,
        currentPaise: currentPaise !== null ? Math.round(currentPaise) : null,
        suggestedPaise: suggestedPaise !== null ? Math.round(suggestedPaise) : null
      };
    }

    case "PRICE_ADVISORY": {
      const target = productName ?? readStr(p, ["title"]) ?? c.priceAdvisoryPrefix;
      const title = `${c.priceAdvisoryPrefix}: ${target}`;
      const isZeroSales = Boolean(readStr(p, ["reason"])?.toLowerCase().includes("0 sales")) || lockedCapitalPaise !== null;
      const subtitle = isZeroSales ? c.zeroSales30dLabel : null;
      return {
        title,
        subtitle,
        detailChips,
        currentPaise: currentPaise !== null ? Math.round(currentPaise) : null,
        suggestedPaise: suggestedPaise !== null ? Math.round(suggestedPaise) : null
      };
    }

    case "OVERDUE_UDHAAR": {
      const target = customerName ?? readStr(p, ["title"]) ?? c.overdueUdhaarPrefix;
      const dueStr = currentPaise !== null ? ` · ₹${formatPaiseAsRupees(Math.round(currentPaise))}` : "";
      const title = `${c.overdueUdhaarPrefix}: ${target}${dueStr}`;
      const subtitle = oldestDueDate ? `${c.dueSinceLabel}: ${oldestDueDate}` : null;
      return {
        title,
        subtitle,
        detailChips,
        currentPaise: currentPaise !== null ? Math.round(currentPaise) : null,
        suggestedPaise: suggestedPaise !== null ? Math.round(suggestedPaise) : null
      };
    }
  }
}

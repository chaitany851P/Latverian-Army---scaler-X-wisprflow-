"use client";

import {
  formatPaiseAsRupees,
  getCatalogForPreset,
  rupeesToPaise,
  type BootstrapProduct,
  type CreatePurchaseRequest,
  type InventoryOverviewResponse,
  type StorePreset
} from "@voicekhata/shared";
import {
  AlertTriangle,
  Archive,
  CalendarClock,
  CheckCircle2,
  Clock,
  Package,
  PackagePlus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  TrendingDown
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from "../../components/ui/dialog";
import {
  ApiError,
  createPurchase,
  emptyLooseBin,
  fetchInventory,
  toggleProductSeasonal,
  updateProductMrp
} from "../../lib/api-client";
import { enqueueNonSaleMutation } from "../../lib/store-cache-db";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import { InventoryCatalogList } from "./inventory-catalog-list";
import { VoiceStockCard } from "./voice-stock-card";

interface InventoryTabProps {
  locale: AppLocale;
  preset: StorePreset;
  shopId?: string;
  products?: BootstrapProduct[];
  isAuthenticated: boolean;
  isOnline: boolean;
  onDataChanged?: () => void | Promise<void>;
}

function buildSandboxInventory(preset: StorePreset): InventoryOverviewResponse {
  const catalog = getCatalogForPreset(preset);
  const packed = catalog.filter((p) => p.skuType === "packed");
  const loose = catalog.filter((p) => p.skuType === "loose");
  const todayMs = Date.now();
  const isoPlusDays = (days: number) =>
    new Date(todayMs + days * 86400_000).toISOString().slice(0, 10);

  return {
    expiryAtRisk: [
      ...(packed[0]
        ? [
            {
              batchId: "sandbox-batch-1",
              productId: packed[0].skuId,
              canonicalName: packed[0].canonicalName,
              batchNo: "B-204",
              qtyRemainingBase: 8,
              unitLabel: packed[0].unitLabel,
              expiryDate: isoPlusDays(3),
              daysLeft: 3,
              severity: "CRITICAL_5D" as const
            }
          ]
        : []),
      ...(packed[1]
        ? [
            {
              batchId: "sandbox-batch-2",
              productId: packed[1].skuId,
              canonicalName: packed[1].canonicalName,
              batchNo: "B-189",
              qtyRemainingBase: 4,
              unitLabel: packed[1].unitLabel,
              expiryDate: isoPlusDays(-1),
              daysLeft: -1,
              severity: "EXPIRED" as const
            }
          ]
        : [])
    ],
    looseBins: loose.slice(0, 2).map((item, idx) => ({
      binId: `sandbox-bin-${idx + 1}`,
      productId: item.skuId,
      canonicalName: item.canonicalName,
      qtyRemainingBase: idx === 0 ? 12000 : 8000,
      freshnessWindowDays: 14,
      daysSinceEmptied: idx === 0 ? 17 : 5,
      isStale: idx === 0,
      binLastEmptiedAt: isoPlusDays(idx === 0 ? -17 : -5)
    })),
    lowStockReorder: catalog.slice(0, 2).map((item, idx) => ({
      productId: item.skuId,
      canonicalName: item.canonicalName,
      availableQtyBase: idx === 0 ? 3 : 2000,
      thresholdBase: idx === 0 ? 10 : 5000,
      suggestedOrderBase: idx === 0 ? 15 : 10000,
      mode: idx === 0 ? ("VELOCITY_14D" as const) : ("MIN_THRESHOLD_COLD_START" as const),
      unitLabel: item.unitLabel
    })),
    deadStock: catalog[2]
      ? [
          {
            productId: catalog[2].skuId,
            canonicalName: catalog[2].canonicalName,
            availableQtyBase: 10,
            sellUnitBaseQty: catalog[2].baseMultiplier,
            lockedCapitalPaise: catalog[2].sellPricePaise * 6,
            isSeasonal: false,
            seasonalSnoozedUntil: null
          }
        ]
      : [],
    totalDeadStockCapitalPaise: catalog[2] ? catalog[2].sellPricePaise * 6 : 0
  };
}

export function InventoryTab({
  locale,
  preset,
  shopId,
  products = [],
  isAuthenticated,
  isOnline,
  onDataChanged
}: InventoryTabProps) {
  const labels = getFeatureLabels(locale);
  const [overview, setOverview] = useState<InventoryOverviewResponse>(() =>
    buildSandboxInventory(preset)
  );
  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add Purchase Restock Modal state
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [supplierName, setSupplierName] = useState("");
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState("");
  const [selectedProductId, setSelectedProductId] = useState("");
  const [customProductName, setCustomProductName] = useState("");
  const [qtyPurchaseUnits, setQtyPurchaseUnits] = useState("1");
  const [costPerUnitRupees, setCostPerUnitRupees] = useState("");
  const [mrpPerUnitRupees, setMrpPerUnitRupees] = useState("");
  const [batchNo, setBatchNo] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [cashPaidRupees, setCashPaidRupees] = useState("0.00");
  const [upiPaidRupees, setUpiPaidRupees] = useState("0.00");
  const [creditRupees, setCreditRupees] = useState("0.00");
  const [resetLooseBin, setResetLooseBin] = useState(false);
  const [isSavingPurchase, setIsSavingPurchase] = useState(false);
  const [purchaseKey, setPurchaseKey] = useState("");
  const [sandboxMrpOverrides, setSandboxMrpOverrides] = useState<Record<string, number>>({});

  const handleUpdateProductMrp = async (
    productId: string,
    canonicalName: string,
    nextMrpPaise: number
  ) => {
    setErrorMsg(null);
    setNotice(null);

    if (!isAuthenticated || !shopId) {
      setSandboxMrpOverrides((prev) => ({ ...prev, [productId]: nextMrpPaise }));
      setNotice(`${canonicalName} · ${labels.inventory.mrpLabel}: ₹${formatPaiseAsRupees(nextMrpPaise)}`);
      return;
    }

    if (isOnline) {
      try {
        await updateProductMrp(productId, { sellPricePaise: nextMrpPaise });
        setSandboxMrpOverrides((prev) => ({ ...prev, [productId]: nextMrpPaise }));
        await loadInventory();
        await onDataChanged?.();
        setNotice(`${canonicalName} · ${labels.inventory.mrpLabel}: ₹${formatPaiseAsRupees(nextMrpPaise)}`);
        return;
      } catch (err) {
        if (err instanceof ApiError && err.status !== 503) {
          setErrorMsg(err.message);
          return;
        }
      }
    }

    const key =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `mrp-${Date.now()}`;
    await enqueueNonSaleMutation({
      shopId,
      idempotencyKey: key,
      kind: "UPDATE_MRP",
      endpoint: `/api/v1/inventory/products/${encodeURIComponent(productId)}/mrp`,
      method: "PATCH",
      label: `MRP: ${canonicalName} -> ₹${formatPaiseAsRupees(nextMrpPaise)}`,
      payload: { sellPricePaise: nextMrpPaise }
    });
    setSandboxMrpOverrides((prev) => ({ ...prev, [productId]: nextMrpPaise }));
    await onDataChanged?.();
    setNotice(`${canonicalName} · ${labels.inventory.mrpLabel}: ₹${formatPaiseAsRupees(nextMrpPaise)}`);
  };

  const loadInventory = useCallback(async () => {
    setErrorMsg(null);
    if (!isAuthenticated || !shopId) {
      setOverview(buildSandboxInventory(preset));
      return;
    }

    if (!isOnline) {
      return;
    }

    setIsLoading(true);
    try {
      const data = await fetchInventory();
      setOverview(data);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      }
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, isOnline, preset, shopId]);

  useEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  const openPurchaseModal = () => {
    setErrorMsg(null);
    const firstProd = products[0];
    setSelectedProductId(firstProd?.id ?? "");
    setCustomProductName("");
    setQtyPurchaseUnits("1");
    setCostPerUnitRupees(
      firstProd ? formatPaiseAsRupees(firstProd.costPricePaise) : "100.00"
    );
    setMrpPerUnitRupees(
      firstProd ? formatPaiseAsRupees(firstProd.sellPricePaise) : ""
    );
    setBatchNo("");
    setExpiryDate("");
    setCashPaidRupees("0.00");
    setUpiPaidRupees("0.00");
    setCreditRupees("0.00");
    setResetLooseBin(false);
    setPurchaseKey(
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `po-${Date.now()}`
    );
    setPurchaseOpen(true);
  };

  const handleEmptyBin = async (productId: string, canonicalName: string) => {
    setErrorMsg(null);
    setNotice(null);

    if (!isAuthenticated || !shopId) {
      setOverview((prev) => ({
        ...prev,
        looseBins: prev.looseBins.map((bin) =>
          bin.productId === productId
            ? {
                ...bin,
                isStale: false,
                daysSinceEmptied: 0,
                binLastEmptiedAt: new Date().toISOString().slice(0, 10)
              }
            : bin
        )
      }));
      setNotice(`Rotated loose bin for ${canonicalName} in Local Sandbox.`);
      return;
    }

    const key =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `bin-${Date.now()}`;

    if (isOnline) {
      try {
        await emptyLooseBin(productId, key);
        await loadInventory();
        await onDataChanged?.();
        setNotice(`Marked ${canonicalName} bin emptied & sanitized.`);
        return;
      } catch (err) {
        if (err instanceof ApiError) {
          setErrorMsg(err.message);
          return;
        }
      }
    }

    await enqueueNonSaleMutation({
      shopId,
      idempotencyKey: key,
      kind: "LOOSE_BIN_EMPTY",
      endpoint: `/api/v1/inventory/loose-bins/${encodeURIComponent(productId)}/empty`,
      method: "POST",
      label: `Rotate Loose Bin: ${canonicalName}`,
      payload: {}
    });
    await onDataChanged?.();
    setNotice(`Queued loose bin rotation for ${canonicalName}.`);
  };

  const handleToggleSeasonal = async (
    productId: string,
    canonicalName: string,
    currentlySeasonal: boolean
  ) => {
    setErrorMsg(null);
    setNotice(null);
    const nextSeasonal = !currentlySeasonal;
    const snoozeDays = nextSeasonal ? 30 : undefined;

    if (!isAuthenticated || !shopId) {
      setOverview((prev) => ({
        ...prev,
        deadStock: prev.deadStock.map((d) =>
          d.productId === productId
            ? {
                ...d,
                isSeasonal: nextSeasonal,
                seasonalSnoozedUntil: nextSeasonal
                  ? new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10)
                  : null
              }
            : d
        )
      }));
      setNotice(
        nextSeasonal
          ? `Snoozed ${canonicalName} as Seasonal (30d) in Sandbox.`
          : `Removed Seasonal flag on ${canonicalName}.`
      );
      return;
    }

    if (isOnline) {
      try {
        await toggleProductSeasonal(productId, {
          isSeasonal: nextSeasonal,
          ...(snoozeDays !== undefined ? { snoozeDays } : {})
        });
        await loadInventory();
        await onDataChanged?.();
        setNotice(
          nextSeasonal
            ? `Marked ${canonicalName} as Seasonal (30-day snooze).`
            : `Removed Seasonal snooze from ${canonicalName}.`
        );
        return;
      } catch (err) {
        if (err instanceof ApiError) {
          setErrorMsg(err.message);
          return;
        }
      }
    }

    const key =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `seas-${Date.now()}`;
    await enqueueNonSaleMutation({
      shopId,
      idempotencyKey: key,
      kind: "TOGGLE_SEASONAL",
      endpoint: `/api/v1/inventory/products/${encodeURIComponent(productId)}/seasonal`,
      method: "PATCH",
      label: `Seasonal Toggle: ${canonicalName}`,
      payload: {
        isSeasonal: nextSeasonal,
        ...(snoozeDays !== undefined ? { snoozeDays } : {})
      }
    });
    await onDataChanged?.();
    setNotice(`Queued seasonal toggle for ${canonicalName}.`);
  };

  const persistPurchaseRequest = async (
    req: CreatePurchaseRequest,
    summaryLabel: string
  ): Promise<boolean> => {
    setErrorMsg(null);
    setNotice(null);

    if (!isAuthenticated || !shopId) {
      setOverview((prev) => ({
        ...prev,
        looseBins: prev.looseBins.map((bin) => {
          const added = req.items.find(
            (it) => it.productId === bin.productId || it.skuCode === bin.productId
          );
          if (!added) return bin;
          const prod = products.find((p) => p.id === bin.productId);
          const baseAdd = prod
            ? added.qtyPurchaseUnits * Math.max(1, prod.conversionFactorBase)
            : added.qtyPurchaseUnits >= 100
              ? added.qtyPurchaseUnits
              : added.qtyPurchaseUnits * 1000;
          return { ...bin, qtyRemainingBase: bin.qtyRemainingBase + Math.round(baseAdd) };
        }),
        lowStockReorder: prev.lowStockReorder.filter(
          (row) =>
            !req.items.some((it) => it.productId === row.productId || it.skuCode === row.productId)
        )
      }));
      setNotice(`Restocked in Sandbox: ${summaryLabel}.`);
      return true;
    }

    if (isOnline) {
      try {
        await createPurchase(req);
        await loadInventory();
        await onDataChanged?.();
        setNotice(`Restocked: ${summaryLabel}.`);
        return true;
      } catch (err) {
        if (
          err instanceof ApiError &&
          (err.status === 400 || err.status === 401 || err.status === 409 || err.status === 422)
        ) {
          setErrorMsg(err.message);
          return false;
        }
      }
    }

    await enqueueNonSaleMutation({
      shopId,
      idempotencyKey: req.idempotencyKey,
      kind: "CREATE_PURCHASE",
      endpoint: "/api/v1/inventory/purchase",
      method: "POST",
      label: `Purchase: ${summaryLabel}`,
      payload: { ...req, source: "OFFLINE_SYNC" } as unknown as Record<string, unknown>
    });
    await onDataChanged?.();
    setNotice(`Queued for offline sync: ${summaryLabel}.`);
    return true;
  };

  const handleSubmitPurchase = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);

    const qty = Number(qtyPurchaseUnits);
    const cost = Number(costPerUnitRupees);
    const mrp = mrpPerUnitRupees.trim() ? Number(mrpPerUnitRupees) : undefined;
    const cashVal = Number(cashPaidRupees);
    const upiVal = Number(upiPaidRupees);
    const creditVal = Number(creditRupees);

    if (!Number.isFinite(qty) || qty <= 0) {
      setErrorMsg("Purchase quantity must be greater than 0.");
      return;
    }
    if (!Number.isFinite(cost) || cost < 0) {
      setErrorMsg("Cost per unit must be ₹0.00 or higher.");
      return;
    }
    if (mrp !== undefined && (!Number.isFinite(mrp) || mrp < 0)) {
      setErrorMsg("MRP per unit must be ₹0.00 or higher.");
      return;
    }
    if (
      !Number.isFinite(cashVal) ||
      cashVal < 0 ||
      !Number.isFinite(upiVal) ||
      upiVal < 0 ||
      !Number.isFinite(creditVal) ||
      creditVal < 0
    ) {
      setErrorMsg("Payment split amounts must be ₹0.00 or higher.");
      return;
    }

    const chosenProd = products.find((p) => p.id === selectedProductId);
    const trimmedCustom = customProductName.trim();
    if (!chosenProd && !trimmedCustom) {
      setErrorMsg("Select a product or enter a product name.");
      return;
    }

    const trimmedBatch = batchNo.trim();
    const trimmedExpiry = expiryDate.trim();
    const trimmedSupplier = supplierName.trim();
    const trimmedInvNo = supplierInvoiceNo.trim();

    const itemPayload: CreatePurchaseRequest["items"][number] = {
      ...(chosenProd ? { productId: chosenProd.id } : { productName: trimmedCustom }),
      qtyPurchaseUnits: qty,
      costPerUnitPaise: rupeesToPaise(cost),
      resetLooseBin,
      ...(mrp !== undefined ? { mrpPerUnitPaise: rupeesToPaise(mrp) } : {}),
      ...(trimmedBatch ? { batchNo: trimmedBatch } : {}),
      ...(trimmedExpiry && /^\d{4}-\d{2}-\d{2}$/.test(trimmedExpiry)
        ? { expiryDate: trimmedExpiry }
        : {})
    };

    const req: CreatePurchaseRequest = {
      idempotencyKey: purchaseKey,
      cashPaidPaise: rupeesToPaise(cashVal),
      upiPaidPaise: rupeesToPaise(upiVal),
      creditPaise: rupeesToPaise(creditVal),
      source: "MANUAL",
      items: [itemPayload],
      ...(trimmedSupplier ? { supplierName: trimmedSupplier } : {}),
      ...(trimmedInvNo ? { supplierInvoiceNo: trimmedInvNo } : {})
    };

    setIsSavingPurchase(true);
    try {
      const ok = await persistPurchaseRequest(
        req,
        `${chosenProd?.canonicalName ?? trimmedCustom} (${qty} units)`
      );
      if (ok) {
        setPurchaseOpen(false);
      }
    } finally {
      setIsSavingPurchase(false);
    }
  };

  const handleVoicePurchaseConfirm = async (req: CreatePurchaseRequest, summaryLabel: string) => {
    await persistPurchaseRequest(req, summaryLabel);
  };

  const renderExpiryBadge = (
    severity: "EXPIRED" | "CRITICAL_5D" | "WATCH",
    daysLeft: number
  ) => {
    if (severity === "EXPIRED") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-900">
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
          {labels.inventory.expiredBadge} ({daysLeft}{labels.common.daysShort})
        </span>
      );
    }
    if (severity === "CRITICAL_5D") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          {labels.inventory.criticalBadge} ({daysLeft}{labels.common.daysShort} {labels.inventory.leftSuffix})
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-800">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        {labels.inventory.watchBadge} ({daysLeft}{labels.common.daysShort} {labels.inventory.leftSuffix})
      </span>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-stone-950">
            {labels.inventory.title}
          </h2>
          <p className="mt-0.5 text-sm text-stone-600">{labels.inventory.subtitle}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          {isAuthenticated ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadInventory()}
              disabled={isLoading}
              className="min-h-[44px] px-4 text-sm"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {labels.common.refresh}
            </Button>
          ) : null}
          <Button
            type="button"
            onClick={openPurchaseModal}
            className="min-h-[44px] px-4 text-sm"
          >
            <PackagePlus className="h-4 w-4" aria-hidden="true" />
            {labels.inventory.addPurchase}
          </Button>
        </div>
      </div>

      {/* 4-Metric Shelf Health Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-stone-200/90 bg-white p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
            {labels.inventory.expiryWatchKpi}
          </p>
          <p className="vk-mono-num mt-1 text-2xl font-extrabold text-amber-700">
            {overview.expiryAtRisk.length}
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200/90 bg-white p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
            {labels.inventory.looseBinsKpi}
          </p>
          <p className="vk-mono-num mt-1 text-2xl font-extrabold text-emerald-700">
            {overview.looseBins.length}
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200/90 bg-white p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
            {labels.inventory.reorderKpi}
          </p>
          <p className="vk-mono-num mt-1 text-2xl font-extrabold text-stone-950">
            {overview.lowStockReorder.length}
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200/90 bg-white p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
            {labels.inventory.totalLockedCapital}
          </p>
          <p className="vk-mono-num mt-1 text-2xl font-extrabold text-stone-950">
            ₹{formatPaiseAsRupees(overview.totalDeadStockCapitalPaise)}
          </p>
        </div>
      </div>

      {notice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      <VoiceStockCard
        locale={locale}
        preset={preset}
        products={products}
        isAuthenticated={isAuthenticated}
        onConfirmPurchase={handleVoicePurchaseConfirm}
      />

      <InventoryCatalogList
        locale={locale}
        preset={preset}
        products={products}
        sandboxMrpOverrides={sandboxMrpOverrides}
        onUpdateMrp={handleUpdateProductMrp}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 1. Near-Expiry FEFO Batches */}
        <section className="space-y-3 rounded-2xl border border-stone-200/90 bg-white p-5 shadow-[0_1px_4px_rgba(28,25,23,0.03)]">
          <div className="flex items-center justify-between gap-2 border-b border-stone-100 pb-3">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-amber-700" aria-hidden="true" />
              <h3 className="text-base font-bold text-stone-950">
                {labels.inventory.expiryTitle} ({overview.expiryAtRisk.length})
              </h3>
            </div>
          </div>

          {overview.expiryAtRisk.length === 0 ? (
            <p className="rounded-xl border border-dashed border-stone-300 bg-[#FAF9F6] p-4 text-sm text-stone-500">
              {labels.inventory.noExpiryMsg}
            </p>
          ) : (
            <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
              {overview.expiryAtRisk.map((batch) => (
                <div
                  key={batch.batchId}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-stone-950">
                        {batch.canonicalName}
                      </span>
                      {renderExpiryBadge(batch.severity, batch.daysLeft)}
                    </div>
                    <p className="vk-mono-num text-xs text-stone-500">
                      {batch.batchNo ? `${batch.batchNo} · ` : ""}
                      {batch.expiryDate} · {batch.qtyRemainingBase} {batch.unitLabel}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 2. Loose Bins Freshness */}
        <section className="space-y-3 rounded-2xl border border-stone-200/90 bg-white p-5 shadow-[0_1px_4px_rgba(28,25,23,0.03)]">
          <div className="flex items-center gap-2 border-b border-stone-100 pb-3">
            <Package className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <h3 className="text-base font-bold text-stone-950">
              {labels.inventory.looseBinsTitle} ({overview.looseBins.length})
            </h3>
          </div>

          {overview.looseBins.length === 0 ? (
            <p className="rounded-xl border border-dashed border-stone-300 bg-[#FAF9F6] p-4 text-sm text-stone-500">
              {labels.inventory.noBinsMsg}
            </p>
          ) : (
            <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
              {overview.looseBins.map((bin) => {
                const freshnessPct = Math.min(
                  100,
                  Math.round(
                    (bin.daysSinceEmptied / Math.max(1, bin.freshnessWindowDays)) * 100
                  )
                );
                return (
                  <div
                    key={bin.binId}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-stone-950">
                          {bin.canonicalName}
                        </span>
                        {bin.isStale ? (
                          <span className="vk-mono-num inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-900">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            {labels.inventory.staleBadge} ({bin.daysSinceEmptied}{labels.common.daysShort}/{bin.freshnessWindowDays}{labels.common.daysShort})
                          </span>
                        ) : (
                          <span className="vk-mono-num inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            {labels.inventory.freshBadge} ({bin.daysSinceEmptied}{labels.common.daysShort}/{bin.freshnessWindowDays}{labels.common.daysShort})
                          </span>
                        )}
                      </div>
                      <div className="flex max-w-xs items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-200">
                          <div
                            style={{ width: `${freshnessPct}%` }}
                            className={`h-full rounded-full ${
                              bin.isStale ? "bg-red-600" : "bg-emerald-600"
                            }`}
                          />
                        </div>
                        <span className="vk-mono-num text-[11px] text-stone-500">
                          {bin.qtyRemainingBase}
                        </span>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleEmptyBin(bin.productId, bin.canonicalName)}
                      className="min-h-[40px] px-3 text-xs"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      {labels.inventory.markBinEmptied}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 3. Low Stock & Reorder */}
        <section className="space-y-3 rounded-2xl border border-stone-200/90 bg-white p-5 shadow-[0_1px_4px_rgba(28,25,23,0.03)]">
          <div className="flex items-center gap-2 border-b border-stone-100 pb-3">
            <TrendingDown className="h-4 w-4 text-amber-700" aria-hidden="true" />
            <h3 className="text-base font-bold text-stone-950">
              {labels.inventory.lowStockTitle} ({overview.lowStockReorder.length})
            </h3>
          </div>

          {overview.lowStockReorder.length === 0 ? (
            <p className="rounded-xl border border-dashed border-stone-300 bg-[#FAF9F6] p-4 text-sm text-stone-500">
              {labels.inventory.noLowStockMsg}
            </p>
          ) : (
            <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
              {overview.lowStockReorder.map((row) => (
                <div
                  key={row.productId}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-stone-950">
                        {row.canonicalName}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          row.mode === "VELOCITY_14D"
                            ? "bg-emerald-100 text-emerald-900"
                            : "bg-stone-100 text-stone-700"
                        }`}
                      >
                        {row.mode === "VELOCITY_14D"
                          ? labels.inventory.velocityBadge
                          : labels.inventory.coldStartBadge}
                      </span>
                    </div>
                    <p className="vk-mono-num text-xs text-stone-500">
                      {labels.inventory.availableLabel}: {row.availableQtyBase} ·{" "}
                      {labels.inventory.thresholdLabel}: {row.thresholdBase}
                    </p>
                  </div>

                  <span className="vk-mono-num rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-amber-900">
                    {labels.inventory.orderPrefix}{row.suggestedOrderBase} {row.unitLabel}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 4. Dead Stock Capital Lockup */}
        <section className="space-y-3 rounded-2xl border border-stone-200/90 bg-white p-5 shadow-[0_1px_4px_rgba(28,25,23,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
            <div className="flex items-center gap-2">
              <Archive className="h-4 w-4 text-stone-700" aria-hidden="true" />
              <h3 className="text-base font-bold text-stone-950">
                {labels.inventory.deadStockTitle} ({overview.deadStock.length})
              </h3>
            </div>
            <span className="vk-mono-num rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900">
              ₹{formatPaiseAsRupees(overview.totalDeadStockCapitalPaise)} {labels.inventory.lockedSuffix}
            </span>
          </div>

          {overview.deadStock.length === 0 ? (
            <p className="rounded-xl border border-dashed border-stone-300 bg-[#FAF9F6] p-4 text-sm text-stone-500">
              {labels.inventory.noDeadStockMsg}
            </p>
          ) : (
            <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
              {overview.deadStock.map((item) => (
                <div
                  key={item.productId}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-stone-950">
                        {item.canonicalName}
                      </span>
                      {item.isSeasonal ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                          {labels.inventory.seasonalLabel}
                          {item.seasonalSnoozedUntil
                            ? ` (${item.seasonalSnoozedUntil.slice(0, 10)})`
                            : ""}
                        </span>
                      ) : null}
                    </div>
                    <p className="vk-mono-num text-xs text-stone-500">
                      {item.availableQtyBase} · ₹{formatPaiseAsRupees(item.lockedCapitalPaise)}
                    </p>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant={item.isSeasonal ? "secondary" : "outline"}
                    onClick={() =>
                      void handleToggleSeasonal(
                        item.productId,
                        item.canonicalName,
                        item.isSeasonal
                      )
                    }
                    className="min-h-[40px] px-3 text-xs"
                  >
                    {item.isSeasonal
                      ? labels.inventory.unsnoozeLabel
                      : `${labels.inventory.seasonalLabel} ${labels.inventory.snooze30dSuffix}`}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Add Purchase Restock (Bori / Peti) Modal */}
      <Dialog open={purchaseOpen} onOpenChange={setPurchaseOpen}>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
          <DialogTitle className="text-xl font-extrabold text-stone-950">
            {labels.inventory.addPurchase}
          </DialogTitle>
          <DialogDescription className="mt-1 text-sm text-stone-600">
            Log bulk bori/peti stock arrival with FEFO batch expiry and supplier payment split.
          </DialogDescription>

          <form onSubmit={(e) => void handleSubmitPurchase(e)} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-sm font-semibold text-stone-800">Supplier Name</span>
                <input
                  type="text"
                  maxLength={120}
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="e.g. Patel Wholesale"
                  className="min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-semibold text-stone-800">Supplier Bill No.</span>
                <input
                  type="text"
                  maxLength={64}
                  value={supplierInvoiceNo}
                  onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                  placeholder="INV-1042"
                  className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
                />
              </label>
            </div>

            {products.length > 0 ? (
              <label className="block space-y-1">
                <span className="text-sm font-semibold text-stone-800">Select Product</span>
                <select
                  value={selectedProductId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedProductId(id);
                    const found = products.find((p) => p.id === id);
                    if (found) {
                      const unitsPerPurchase =
                        Math.max(1, found.conversionFactorBase) / Math.max(1, found.sellUnitBaseQty);
                      setCostPerUnitRupees(
                        formatPaiseAsRupees(Math.round(found.costPricePaise * unitsPerPurchase))
                      );
                      setMrpPerUnitRupees(
                        formatPaiseAsRupees(Math.round(found.sellPricePaise * unitsPerPurchase))
                      );
                    }
                  }}
                  className="min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-950 focus:border-emerald-700 focus:outline-none"
                >
                  <option value="">-- Or type new item name below --</option>
                  {products.map((p) => {
                    const ratio =
                      Math.round(
                        (Math.max(1, p.conversionFactorBase) / Math.max(1, p.sellUnitBaseQty)) * 100
                      ) / 100;
                    return (
                      <option key={p.id} value={p.id}>
                        {p.canonicalName} ({p.purchaseUnitName ?? p.sellUnitName} = {ratio} {p.sellUnitName})
                      </option>
                    );
                  })}
                </select>
              </label>
            ) : null}

            {!selectedProductId ? (
              <label className="block space-y-1">
                <span className="text-sm font-semibold text-stone-800">Product Name</span>
                <input
                  type="text"
                  required={!selectedProductId}
                  value={customProductName}
                  onChange={(e) => setCustomProductName(e.target.value)}
                  placeholder="e.g. Toor Dal (30kg Bori)"
                  className="min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
                />
              </label>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="text-sm font-semibold text-stone-800">Qty (Units)</span>
                <input
                  type="number"
                  min={0.01}
                  step="0.01"
                  required
                  value={qtyPurchaseUnits}
                  onChange={(e) => setQtyPurchaseUnits(e.target.value)}
                  className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold text-stone-950"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-semibold text-stone-800">Cost / Unit (₹)</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={costPerUnitRupees}
                  onChange={(e) => setCostPerUnitRupees(e.target.value)}
                  className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold text-stone-950"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-semibold text-stone-800">MRP / Unit (₹)</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={mrpPerUnitRupees}
                  onChange={(e) => setMrpPerUnitRupees(e.target.value)}
                  className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold text-stone-950"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-sm font-semibold text-stone-800">Batch No. (Optional)</span>
                <input
                  type="text"
                  maxLength={64}
                  value={batchNo}
                  onChange={(e) => setBatchNo(e.target.value)}
                  placeholder="B-302"
                  className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-sm text-stone-950"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-semibold text-stone-800">Expiry Date (Optional)</span>
                <input
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-sm text-stone-950"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-stone-700">Cash Paid (₹)</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={cashPaidRupees}
                  onChange={(e) => setCashPaidRupees(e.target.value)}
                  className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold text-stone-950"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-stone-700">UPI Paid (₹)</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={upiPaidRupees}
                  onChange={(e) => setUpiPaidRupees(e.target.value)}
                  className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold text-stone-950"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-stone-700">Supplier Credit (₹)</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={creditRupees}
                  onChange={(e) => setCreditRupees(e.target.value)}
                  className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold text-stone-950"
                />
              </label>
            </div>

            <label className="flex min-h-[46px] cursor-pointer items-center gap-3 rounded-xl border border-stone-200 bg-[#F7F6F2] px-3.5 py-2">
              <input
                type="checkbox"
                checked={resetLooseBin}
                onChange={(e) => setResetLooseBin(e.target.checked)}
                className="h-5 w-5 rounded border-stone-300 accent-emerald-700"
              />
              <span className="text-sm font-semibold text-stone-800">
                Reset Loose Bin freshness timer on restock
              </span>
            </label>

            <Button
              type="submit"
              disabled={isSavingPurchase}
              className="min-h-[48px] w-full text-base"
            >
              <PackagePlus className="h-4 w-4" aria-hidden="true" />
              {isSavingPurchase ? "Saving..." : "Save Purchase Restock"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

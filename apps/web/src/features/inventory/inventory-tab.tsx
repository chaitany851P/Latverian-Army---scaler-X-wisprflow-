"use client";

import {
  formatBaseQty,
  formatPaiseAsRupees,
  rupeesToPaise,
  type BootstrapProduct,
  type CategoryDto,
  type CreatePurchaseRequest,
  type InventoryOverviewResponse,
  type ProductHistoryResponse,
  type PurchaseReceiptDto,
  type StorePreset
} from "@voicekhata/shared";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Edit3,
  History,
  Package,
  PackagePlus,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from "../../components/ui/dialog";
import {
  adjustProductStock,
  ApiError,
  createCategory,
  createProduct,
  createPurchase,
  deleteProduct,
  fetchCategories,
  fetchInventory,
  fetchProductHistory,
  fetchProducts,
  fetchPurchases,
  isOfflineNetworkError,
  updateProduct,
  updateProductMrp,
  voidPurchase
} from "../../lib/api-client";
import { enqueueNonSaleMutation } from "../../lib/store-cache-db";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import { VoiceStockCard } from "./voice-stock-card";

interface InventoryTabProps {
  locale: AppLocale;
  shopId?: string;
  preset: StorePreset;
  products?: BootstrapProduct[];
  categories?: CategoryDto[];
  isAuthenticated: boolean;
  isOnline: boolean;
  onDataChanged?: () => void | Promise<void>;
}

export function InventoryTab({
  locale,
  shopId,
  preset,
  products: propProducts = [],
  categories: propCategories = [],
  isAuthenticated,
  onDataChanged
}: InventoryTabProps) {
  const labels = getFeatureLabels(locale);
  const ent = getEnterpriseLabels(locale);

  const [overview, setOverview] = useState<InventoryOverviewResponse | null>(null);
  const [liveProducts, setLiveProducts] = useState<BootstrapProduct[]>(propProducts);
  const [categories, setCategories] = useState<CategoryDto[]>(propCategories);
  const [purchases, setPurchases] = useState<PurchaseReceiptDto[]>([]);

  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [activeSection, setActiveSection] = useState<"stock" | "purchases" | "alerts">("stock");

  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Quick add category
  const [newCategoryName, setNewCategoryName] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);

  // Add / Edit Product modal
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProd, setEditingProd] = useState<BootstrapProduct | null>(null);
  const [formName, setFormName] = useState("");
  const [formSku, setFormSku] = useState("");
  const [formCatId, setFormCatId] = useState("");
  const [formSkuType, setFormSkuType] = useState<"packed" | "loose">("packed");
  const [formBaseUnit, setFormBaseUnit] = useState<"g" | "ml" | "pcs">("pcs");
  const [formSellUnitName, setFormSellUnitName] = useState("pcs");
  const [formSellUnitBaseQty, setFormSellUnitBaseQty] = useState("1");
  const [formCostRupees, setFormCostRupees] = useState("0");
  const [formSellRupees, setFormSellRupees] = useState("10");
  const [formOpeningQty, setFormOpeningQty] = useState("0");
  const [formMinThreshold, setFormMinThreshold] = useState("0");
  const [savingProduct, setSavingProduct] = useState(false);

  // Adjust qty modal
  const [adjustTarget, setAdjustTarget] = useState<BootstrapProduct | null>(null);
  const [adjustDelta, setAdjustDelta] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [adjusting, setAdjusting] = useState(false);

  // Delete confirm modal
  const [deleteTarget, setDeleteTarget] = useState<BootstrapProduct | null>(null);
  const [deleting, setDeleting] = useState(false);

  // History modal
  const [historyData, setHistoryData] = useState<ProductHistoryResponse | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Inline quick MRP edit
  const [editingMrpId, setEditingMrpId] = useState<string | null>(null);
  const [mrpInputRupees, setMrpInputRupees] = useState("");

  // Quick Purchase intake form
  const [purchaseProdId, setPurchaseProdId] = useState("");
  const [purchaseSupplier, setPurchaseSupplier] = useState("Wholesale Supplier");
  const [purchaseQty, setPurchaseQty] = useState("");
  const [purchaseCostRupees, setPurchaseCostRupees] = useState("");
  const [purchasePayMode, setPurchasePayMode] = useState<"CASH" | "CREDIT" | "UPI">("CASH");
  const [savingPurchase, setSavingPurchase] = useState(false);

  const loadAll = useCallback(async () => {
    if (!isAuthenticated || !shopId) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const [invRes, prodRes, catRes, purRes] = await Promise.all([
        fetchInventory(),
        fetchProducts(),
        fetchCategories(),
        fetchPurchases()
      ]);
      setOverview(invRes);
      setLiveProducts(prodRes.products);
      setCategories(catRes.categories);
      setPurchases(purRes.purchases);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load inventory data.");
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, shopId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (propProducts.length > 0 && liveProducts.length === 0) {
      setLiveProducts(propProducts);
    }
  }, [liveProducts.length, propProducts]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return liveProducts.filter((p) => {
      if (categoryFilter && p.categoryId !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.canonicalName.toLowerCase().includes(q) ||
        (p.skuCode?.toLowerCase().includes(q) ?? false) ||
        p.aliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [categoryFilter, liveProducts, searchQuery]);

  const openAddProductModal = () => {
    setEditingProd(null);
    setFormName("");
    setFormSku("");
    setFormCatId("");
    setFormSkuType("packed");
    setFormBaseUnit("pcs");
    setFormSellUnitName("pcs");
    setFormSellUnitBaseQty("1");
    setFormCostRupees("0");
    setFormSellRupees("");
    setFormOpeningQty("0");
    setFormMinThreshold("5");
    setProductModalOpen(true);
  };

  const openEditProductModal = (p: BootstrapProduct) => {
    setEditingProd(p);
    setFormName(p.canonicalName);
    setFormSku(p.skuCode ?? "");
    setFormCatId(p.categoryId ?? "");
    setFormSkuType(p.skuType);
    setFormBaseUnit(p.baseUnit);
    setFormSellUnitName(p.sellUnitName);
    setFormSellUnitBaseQty(String(p.sellUnitBaseQty));
    setFormCostRupees(formatPaiseAsRupees(p.costPricePaise));
    setFormSellRupees(formatPaiseAsRupees(p.sellPricePaise));
    setFormOpeningQty(String(p.availableQtyBase));
    setFormMinThreshold(String(p.minThresholdBase));
    setProductModalOpen(true);
  };

  const handleSaveProduct = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);

    const sellNum = Number(formSellRupees);
    const costNum = Number(formCostRupees || "0");
    const sellBaseQty = Math.max(1, Math.round(Number(formSellUnitBaseQty || "1")));
    const openingQty = Math.max(0, Math.round(Number(formOpeningQty || "0")));
    const minThresh = Math.max(0, Math.round(Number(formMinThreshold || "0")));

    if (!formName.trim() || !Number.isFinite(sellNum) || sellNum <= 0) {
      setErrorMsg("Enter a valid product name and selling price > ₹0.");
      return;
    }

    setSavingProduct(true);
    try {
      if (editingProd) {
        await updateProduct(editingProd.id, {
          canonicalName: formName.trim(),
          skuCode: formSku.trim() || null,
          categoryId: formCatId || null,
          skuType: formSkuType,
          baseUnit: formBaseUnit,
          sellUnitName: formSellUnitName.trim() || formBaseUnit,
          sellUnitBaseQty: sellBaseQty,
          sellPricePaise: rupeesToPaise(sellNum),
          costPricePaise: Number.isFinite(costNum) && costNum >= 0 ? rupeesToPaise(costNum) : 0,
          minThresholdBase: minThresh
        });
        setNotice(`Updated ${formName.trim()}.`);
      } else {
        await createProduct({
          canonicalName: formName.trim(),
          ...(formSku.trim() ? { skuCode: formSku.trim() } : {}),
          ...(formCatId ? { categoryId: formCatId } : {}),
          skuType: formSkuType,
          baseUnit: formBaseUnit,
          sellUnitName: formSellUnitName.trim() || formBaseUnit,
          sellUnitBaseQty: sellBaseQty,
          conversionFactorBase: sellBaseQty,
          sellPricePaise: rupeesToPaise(sellNum),
          costPricePaise: Number.isFinite(costNum) && costNum >= 0 ? rupeesToPaise(costNum) : 0,
          openingQtyBase: openingQty,
          minThresholdBase: minThresh,
          aliases: [formName.trim()],
          gstRateBps: 0,
          isMrpInclusive: true,
          isFrequent: true,
          isSeasonal: false
        });
        setNotice(`Added ${formName.trim()} to inventory.`);
      }
      setProductModalOpen(false);
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save product.");
    } finally {
      setSavingProduct(false);
    }
  };

  const handleCreateCategory = async () => {
    if (!newCategoryName.trim()) return;
    setAddingCategory(true);
    try {
      const res = await createCategory({ name: newCategoryName.trim() });
      setCategories((prev) => [...prev, res.category].sort((a, b) => a.name.localeCompare(b.name)));
      setFormCatId(res.category.id);
      setNewCategoryName("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create category.");
    } finally {
      setAddingCategory(false);
    }
  };

  const handleAdjustStock = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!adjustTarget) return;
    const delta = Math.round(Number(adjustDelta));
    if (!Number.isFinite(delta) || delta === 0) {
      setErrorMsg("Enter a non-zero quantity change.");
      return;
    }
    if (adjustReason.trim().length < 2) {
      setErrorMsg("Enter a reason for stock adjustment.");
      return;
    }
    setAdjusting(true);
    setErrorMsg(null);
    try {
      await adjustProductStock(adjustTarget.id, {
        qtyDeltaBase: delta,
        reason: adjustReason.trim()
      });
      setNotice(`Adjusted stock for ${adjustTarget.canonicalName}.`);
      setAdjustTarget(null);
      setAdjustDelta("");
      setAdjustReason("");
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Adjustment failed.");
    } finally {
      setAdjusting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteProduct(deleteTarget.id);
      setNotice(`Deactivated ${deleteTarget.canonicalName}. Historical transactions preserved.`);
      setDeleteTarget(null);
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to deactivate product.");
    } finally {
      setDeleting(false);
    }
  };

  const handleOpenHistory = async (p: BootstrapProduct) => {
    setErrorMsg(null);
    try {
      const res = await fetchProductHistory(p.id);
      setHistoryData(res);
      setHistoryOpen(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load product history.");
    }
  };

  const handleSaveQuickMrp = async (prodId: string) => {
    const val = Number(mrpInputRupees);
    if (!Number.isFinite(val) || val <= 0) return;
    try {
      await updateProductMrp(prodId, { sellPricePaise: rupeesToPaise(val) });
      setEditingMrpId(null);
      setNotice("MRP updated and recorded in price history.");
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "MRP update failed.");
    }
  };

  const handleManualPurchase = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!purchaseProdId || !shopId) return;
    const qtyNum = Number(purchaseQty);
    const costNum = Number(purchaseCostRupees);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0 || !Number.isFinite(costNum) || costNum < 0) {
      setErrorMsg("Enter valid purchase quantity and unit cost.");
      return;
    }
    const costPaise = rupeesToPaise(costNum);
    const totalPaise = Math.round(qtyNum * costPaise);
    const body: CreatePurchaseRequest = {
      idempotencyKey:
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `pur-${Date.now()}`,
      supplierName: purchaseSupplier.trim() || "Wholesale Supplier",
      source: "MANUAL",
      cashPaidPaise: purchasePayMode === "CASH" ? totalPaise : 0,
      upiPaidPaise: purchasePayMode === "UPI" ? totalPaise : 0,
      creditPaise: purchasePayMode === "CREDIT" ? totalPaise : 0,
      items: [
        {
          productId: purchaseProdId,
          qtyPurchaseUnits: qtyNum,
          costPerUnitPaise: costPaise,
          resetLooseBin: false
        }
      ]
    };

    setSavingPurchase(true);
    setErrorMsg(null);
    try {
      await createPurchase(body);
      setPurchaseQty("");
      setPurchaseCostRupees("");
      setNotice("Purchase recorded and inventory updated.");
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      if (err instanceof ApiError || !isOfflineNetworkError(err)) {
        setErrorMsg(err instanceof Error ? err.message : "Purchase failed.");
      } else {
        await enqueueNonSaleMutation({
          shopId,
          idempotencyKey: body.idempotencyKey,
          kind: "CREATE_PURCHASE",
          endpoint: "/api/v1/inventory/purchase",
          method: "POST",
          label: `Purchase ₹${formatPaiseAsRupees(totalPaise)}`,
          payload: body as unknown as Record<string, unknown>
        });
        setNotice("Offline — purchase queued.");
      }
    } finally {
      setSavingPurchase(false);
    }
  };

  const handleVoidPurchase = async (purchaseId: string) => {
    const reason = window.prompt(ent.stockExtra.voidReasonPrompt, "Cancelled duplicate receipt");
    if (!reason || reason.trim().length < 2) return;
    setErrorMsg(null);
    try {
      await voidPurchase(purchaseId, reason.trim());
      setNotice("Purchase voided and stock reversed.");
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to void purchase.");
    }
  };

  const handleVoicePurchase = async (req: CreatePurchaseRequest, summaryLabel: string) => {
    if (!shopId) return;
    try {
      await createPurchase(req);
      setNotice(summaryLabel);
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Voice purchase failed.");
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Sub-Navigation Tabs */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold text-stone-950">
              <Package className="h-6 w-6 text-emerald-700" aria-hidden="true" />
              {labels.inventory.title}
            </h1>
            <p className="mt-1 text-sm text-stone-600">{labels.inventory.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => void loadAll()} disabled={isLoading}>
              <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} />
              {labels.common.refresh}
            </Button>
            <Button type="button" onClick={openAddProductModal}>
              <Plus className="h-4 w-4" />
              {ent.stockExtra.addItemBtn}
            </Button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 border-t border-stone-100 pt-4">
          <button
            type="button"
            onClick={() => setActiveSection("stock")}
            className={`min-h-[40px] rounded-xl border px-4 text-xs font-bold ${
              activeSection === "stock"
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-300 bg-white text-stone-800"
            }`}
          >
            <Package className="mr-1.5 inline h-3.5 w-3.5" />
            {ent.stockExtra.addItemBtn.replace("+ ", "")} ({liveProducts.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSection("purchases")}
            className={`min-h-[40px] rounded-xl border px-4 text-xs font-bold ${
              activeSection === "purchases"
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-300 bg-white text-stone-800"
            }`}
          >
            <Receipt className="mr-1.5 inline h-3.5 w-3.5" />
            {ent.stockExtra.purchasesTabTitle} ({purchases.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSection("alerts")}
            className={`min-h-[40px] rounded-xl border px-4 text-xs font-bold ${
              activeSection === "alerts"
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-300 bg-white text-stone-800"
            }`}
          >
            <Clock className="mr-1.5 inline h-3.5 w-3.5" />
            {labels.inventory.expiryTitle} ({(overview?.expiryAtRisk.length ?? 0) + (overview?.lowStockReorder.length ?? 0)})
          </button>
        </div>
      </section>

      {errorMsg ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {notice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      <VoiceStockCard
        locale={locale}
        preset={preset}
        products={liveProducts}
        isAuthenticated={isAuthenticated}
        onConfirmPurchase={handleVoicePurchase}
      />

      {activeSection === "stock" ? (
        <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex items-center gap-2 rounded-xl border border-stone-300 px-3 py-2 sm:col-span-2">
              <Search className="h-4 w-4 text-stone-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={labels.inventory.catalogSearchPlaceholder}
                className="w-full bg-transparent text-sm focus:outline-none"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="min-h-[42px] rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold"
            >
              <option value="">All {ent.stockExtra.categoryLabel}</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 p-8 text-center text-sm text-stone-500">
              {ent.stockExtra.emptyStockHint}
            </div>
          ) : (
            <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
              {filteredProducts.map((p) => {
                const lowStock = p.minThresholdBase > 0 && p.availableQtyBase <= p.minThresholdBase;
                return (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-base font-bold text-stone-950">{p.canonicalName}</p>
                        {p.categoryName ? (
                          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-700">
                            {p.categoryName}
                          </span>
                        ) : null}
                        {lowStock ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                            Low Stock
                          </span>
                        ) : null}
                      </div>
                      <p className="vk-mono-num mt-1 text-xs text-stone-600">
                        Stock:{" "}
                        <strong className="text-stone-900">
                          {formatBaseQty(p.availableQtyBase, p.baseUnit, p.sellUnitName, p.sellUnitBaseQty)}
                        </strong>{" "}
                        · Cost: ₹{formatPaiseAsRupees(p.costPricePaise)} · MRP:{" "}
                        {editingMrpId === p.id ? (
                          <span className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={mrpInputRupees}
                              onChange={(e) => setMrpInputRupees(e.target.value)}
                              className="w-20 rounded border border-emerald-500 px-1.5 py-0.5 text-xs font-bold"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveQuickMrp(p.id)}
                              className="rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-bold text-white"
                            >
                              {labels.inventory.saveMrpBtn}
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMrpId(p.id);
                              setMrpInputRupees(formatPaiseAsRupees(p.sellPricePaise));
                            }}
                            className="font-bold text-emerald-800 underline decoration-dotted"
                          >
                            ₹{formatPaiseAsRupees(p.sellPricePaise)}/{p.sellUnitName}
                          </button>
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <Button type="button" size="sm" variant="outline" onClick={() => openEditProductModal(p)}>
                        <Edit3 className="h-3.5 w-3.5" />
                        {ent.stockExtra.editItemBtn}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => setAdjustTarget(p)}>
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        {ent.stockExtra.adjustStockBtn}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => void handleOpenHistory(p)}>
                        <History className="h-3.5 w-3.5" />
                        {ent.stockExtra.historyBtn}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => setDeleteTarget(p)}>
                        <Archive className="h-3.5 w-3.5 text-red-700" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : activeSection === "purchases" ? (
        <section className="space-y-5">
          <form
            onSubmit={(e) => void handleManualPurchase(e)}
            className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs"
          >
            <h2 className="flex items-center gap-2 text-lg font-bold text-stone-950">
              <PackagePlus className="h-5 w-5 text-emerald-700" />
              {labels.inventory.addPurchase}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <select
                required
                value={purchaseProdId}
                onChange={(e) => setPurchaseProdId(e.target.value)}
                className="min-h-[42px] rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold"
              >
                <option value="">-- Select Product --</option>
                {liveProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.canonicalName} ({p.purchaseUnitName || p.sellUnitName})
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={purchaseSupplier}
                onChange={(e) => setPurchaseSupplier(e.target.value)}
                placeholder="Supplier Name"
                className="min-h-[42px] rounded-xl border border-stone-300 px-3 text-sm"
              />
              <input
                type="number"
                required
                min="0.01"
                step="any"
                value={purchaseQty}
                onChange={(e) => setPurchaseQty(e.target.value)}
                placeholder="Qty (Purchase Unit)"
                className="vk-mono-num min-h-[42px] rounded-xl border border-stone-300 px-3 text-sm font-bold"
              />
              <input
                type="number"
                required
                min="0"
                step="0.01"
                value={purchaseCostRupees}
                onChange={(e) => setPurchaseCostRupees(e.target.value)}
                placeholder="Cost / Unit (₹)"
                className="vk-mono-num min-h-[42px] rounded-xl border border-stone-300 px-3 text-sm font-bold"
              />
              <select
                value={purchasePayMode}
                onChange={(e) => setPurchasePayMode(e.target.value as "CASH" | "CREDIT" | "UPI")}
                className="min-h-[42px] rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold"
              >
                <option value="CASH">CASH</option>
                <option value="UPI">UPI</option>
                <option value="CREDIT">SUPPLIER CREDIT</option>
              </select>
            </div>
            <Button type="submit" disabled={savingPurchase || !purchaseProdId}>
              {savingPurchase ? labels.common.saving : labels.inventory.addPurchase}
            </Button>
          </form>

          <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
            <h2 className="text-lg font-bold text-stone-950">{ent.stockExtra.purchasesTabTitle}</h2>
            {purchases.length === 0 ? (
              <p className="text-sm text-stone-500">{ent.stockExtra.emptyPurchaseHint}</p>
            ) : (
              <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
                {purchases.map((pur) => (
                  <div key={pur.id} className="space-y-2 p-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-stone-950">
                          {pur.supplierName} {pur.supplierInvoiceNo ? `· #${pur.supplierInvoiceNo}` : ""}
                        </p>
                        <p className="text-xs text-stone-500">
                          {pur.purchaseDate} · {pur.status} · Cash ₹{formatPaiseAsRupees(pur.cashPaidPaise)} / Credit ₹{formatPaiseAsRupees(pur.creditPaise)}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="vk-mono-num text-base font-extrabold text-stone-950">
                          ₹{formatPaiseAsRupees(pur.totalAmountPaise)}
                        </span>
                        {pur.status !== "VOIDED" ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            onClick={() => void handleVoidPurchase(pur.id)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            {ent.stockExtra.voidPurchaseBtn}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    {pur.items.length > 0 ? (
                      <div className="flex flex-wrap gap-2 text-xs text-stone-700">
                        {pur.items.map((it) => (
                          <span key={it.id} className="rounded-lg bg-stone-100 px-2.5 py-1">
                            {it.productNameSnapshot}: {it.qtyPurchaseUnits} {it.purchaseUnitName} (₹{formatPaiseAsRupees(it.lineTotalPaise)})
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : (
        <section className="grid gap-5 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:grid-cols-2">
          <div>
            <h2 className="text-lg font-bold text-stone-950">{labels.inventory.expiryTitle}</h2>
            {overview && overview.expiryAtRisk.length > 0 ? (
              <div className="mt-3 divide-y divide-stone-100 rounded-xl border border-stone-200">
                {overview.expiryAtRisk.map((b) => (
                  <div key={b.batchId} className="flex items-center justify-between px-3.5 py-2.5 text-sm">
                    <div>
                      <p className="font-bold text-stone-900">{b.canonicalName}</p>
                      <p className="text-xs text-stone-500">
                        {b.expiryDate} · {b.severity}
                      </p>
                    </div>
                    <span className="vk-mono-num text-xs font-bold">
                      {b.qtyRemainingBase} {b.unitLabel}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-sm text-stone-500">{labels.inventory.noExpiryMsg}</p>
            )}
          </div>

          <div>
            <h2 className="text-lg font-bold text-stone-950">{labels.inventory.lowStockTitle}</h2>
            {overview && overview.lowStockReorder.length > 0 ? (
              <div className="mt-3 divide-y divide-stone-100 rounded-xl border border-stone-200">
                {overview.lowStockReorder.map((r) => (
                  <div key={r.productId} className="flex items-center justify-between px-3.5 py-2.5 text-sm">
                    <p className="font-bold text-stone-900">{r.canonicalName}</p>
                    <span className="vk-mono-num text-xs font-bold text-amber-800">
                      {r.availableQtyBase} / {r.thresholdBase} {r.unitLabel}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-sm text-stone-500">{labels.inventory.noLowStockMsg}</p>
            )}
          </div>
        </section>
      )}

      {/* Add / Edit Product Dialog */}
      <Dialog open={productModalOpen} onOpenChange={setProductModalOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogTitle>{editingProd ? ent.stockExtra.editItemBtn : ent.stockExtra.addItemBtn}</DialogTitle>
          <DialogDescription className="sr-only">Manage product SKU metadata and pricing</DialogDescription>
          <form onSubmit={(e) => void handleSaveProduct(e)} className="mt-3 space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.itemNameLabel}</span>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-stone-300 px-3 text-sm"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.skuCodeLabel}</span>
                <input
                  type="text"
                  value={formSku}
                  onChange={(e) => setFormSku(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-stone-300 px-3 text-sm"
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.categoryLabel}</span>
                <select
                  value={formCatId}
                  onChange={(e) => setFormCatId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm"
                >
                  <option value="">-- None --</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-end gap-1.5">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder={ent.stockExtra.newCategoryPlaceholder}
                  className="min-h-[42px] flex-1 rounded-xl border border-stone-300 px-3 text-sm"
                />
                <Button type="button" size="sm" variant="outline" disabled={addingCategory} onClick={() => void handleCreateCategory()}>
                  {ent.stockExtra.addCategoryBtn}
                </Button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.skuTypeLabel}</span>
                <select
                  value={formSkuType}
                  onChange={(e) => setFormSkuType(e.target.value as "packed" | "loose")}
                  className="min-h-[42px] w-full rounded-xl border border-stone-300 bg-white px-2.5 text-sm"
                >
                  <option value="packed">{ent.stockExtra.packedOption}</option>
                  <option value="loose">{ent.stockExtra.looseOption}</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.baseUnitLabel}</span>
                <select
                  value={formBaseUnit}
                  onChange={(e) => {
                    const u = e.target.value as "g" | "ml" | "pcs";
                    setFormBaseUnit(u);
                    if (u === "g") {
                      setFormSellUnitName("kg");
                      setFormSellUnitBaseQty("1000");
                    } else if (u === "ml") {
                      setFormSellUnitName("L");
                      setFormSellUnitBaseQty("1000");
                    } else {
                      setFormSellUnitName("pcs");
                      setFormSellUnitBaseQty("1");
                    }
                  }}
                  className="min-h-[42px] w-full rounded-xl border border-stone-300 bg-white px-2.5 text-sm"
                >
                  <option value="pcs">pcs</option>
                  <option value="g">g (grams)</option>
                  <option value="ml">ml</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.sellUnitNameLabel}</span>
                <input
                  type="text"
                  required
                  value={formSellUnitName}
                  onChange={(e) => setFormSellUnitName(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-stone-300 px-3 text-sm"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.sellUnitBaseQtyLabel}</span>
                <input
                  type="number"
                  min="1"
                  required
                  value={formSellUnitBaseQty}
                  onChange={(e) => setFormSellUnitBaseQty(e.target.value)}
                  className="vk-mono-num min-h-[42px] w-full rounded-xl border border-stone-300 px-3 text-sm font-bold"
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.purchasePriceLabel}</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={formCostRupees}
                  onChange={(e) => setFormCostRupees(e.target.value)}
                  className="vk-mono-num min-h-[42px] w-full rounded-xl border border-stone-300 px-3 text-sm font-bold"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.sellingPriceLabel}</span>
                <input
                  type="number"
                  required
                  min="0.01"
                  step="0.01"
                  value={formSellRupees}
                  onChange={(e) => setFormSellRupees(e.target.value)}
                  className="vk-mono-num min-h-[42px] w-full rounded-xl border border-stone-300 px-3 text-sm font-bold"
                />
              </label>
              {!editingProd ? (
                <label className="space-y-1">
                  <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.openingStockLabel}</span>
                  <input
                    type="number"
                    min="0"
                    value={formOpeningQty}
                    onChange={(e) => setFormOpeningQty(e.target.value)}
                    className="vk-mono-num min-h-[42px] w-full rounded-xl border border-stone-300 px-3 text-sm font-bold"
                  />
                </label>
              ) : null}
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.minThresholdLabel}</span>
                <input
                  type="number"
                  min="0"
                  value={formMinThreshold}
                  onChange={(e) => setFormMinThreshold(e.target.value)}
                  className="vk-mono-num min-h-[42px] w-full rounded-xl border border-stone-300 px-3 text-sm font-bold"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setProductModalOpen(false)}>
                {labels.common.cancel}
              </Button>
              <Button type="submit" disabled={savingProduct}>
                {savingProduct ? labels.common.saving : ent.stockExtra.saveItemBtn}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Adjust Stock Dialog */}
      <Dialog open={Boolean(adjustTarget)} onOpenChange={(o) => !o && setAdjustTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogTitle>{ent.stockExtra.adjustStockBtn}: {adjustTarget?.canonicalName}</DialogTitle>
          <DialogDescription className="sr-only">Manual inventory balance adjustment</DialogDescription>
          <form onSubmit={(e) => void handleAdjustStock(e)} className="mt-3 space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.adjustDeltaLabel}</span>
              <input
                type="number"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                placeholder="e.g. 10 or -2"
                className="vk-mono-num min-h-[42px] w-full rounded-xl border border-stone-300 px-3 text-sm font-bold"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase text-stone-600">{ent.stockExtra.adjustReasonLabel}</span>
              <input
                type="text"
                required
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="e.g. Physical count correction"
                className="min-h-[42px] w-full rounded-xl border border-stone-300 px-3 text-sm"
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setAdjustTarget(null)}>
                {labels.common.cancel}
              </Button>
              <Button type="submit" disabled={adjusting}>
                {ent.stockExtra.adjustStockBtn}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Deactivate Confirm Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogTitle>{ent.stockExtra.confirmDeleteTitle}</DialogTitle>
          <DialogDescription>{ent.stockExtra.confirmDeleteBody}</DialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              {labels.common.cancel}
            </Button>
            <Button type="button" variant="destructive" disabled={deleting} onClick={() => void handleConfirmDelete()}>
              {ent.stockExtra.confirmDeleteBtn}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Movement & Price History Dialog */}
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogTitle>{historyData?.product.canonicalName} — {ent.stockExtra.historyBtn}</DialogTitle>
          <DialogDescription className="sr-only">Stock movement and price history audit log</DialogDescription>
          {historyData ? (
            <div className="mt-3 space-y-5">
              <div>
                <h3 className="text-sm font-bold text-stone-900">{ent.stockExtra.movementsTitle}</h3>
                <div className="mt-2 divide-y divide-stone-100 rounded-xl border border-stone-200">
                  {historyData.movements.map((m) => (
                    <div key={m.id} className="flex items-center justify-between px-3 py-2 text-xs">
                      <span>{m.movementType} · {m.note ?? m.createdAt.slice(0, 10)}</span>
                      <span className="vk-mono-num font-bold">
                        {m.qtyDeltaBase > 0 ? "+" : ""}{m.qtyDeltaBase} {historyData.product.baseUnit}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h3 className="text-sm font-bold text-stone-900">{ent.stockExtra.priceHistoryTitle}</h3>
                <div className="mt-2 divide-y divide-stone-100 rounded-xl border border-stone-200">
                  {historyData.priceHistory.map((ph) => (
                    <div key={ph.id} className="flex items-center justify-between px-3 py-2 text-xs">
                      <span>{ph.reason ?? ph.source} · {ph.changedAt.slice(0, 10)}</span>
                      <span className="vk-mono-num font-bold">
                        {ph.oldSellPricePaise !== undefined && ph.oldSellPricePaise !== null
                          ? `MRP ₹${formatPaiseAsRupees(ph.oldSellPricePaise)} → ₹${formatPaiseAsRupees(ph.newSellPricePaise ?? 0)}`
                          : `Cost ₹${formatPaiseAsRupees(ph.oldCostPricePaise ?? 0)} → ₹${formatPaiseAsRupees(ph.newCostPricePaise ?? 0)}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

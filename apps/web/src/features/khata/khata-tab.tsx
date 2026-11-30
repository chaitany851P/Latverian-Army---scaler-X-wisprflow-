"use client";

import {
  formatPaiseAsRupees,
  rupeesToPaise,
  type BootstrapCustomer,
  type CommitTransactionRequest,
  type CreateCustomerRequest,
  type KhataCustomerDetail,
  type KhataSortOrder
} from "@voicekhata/shared";
import {
  AlertTriangle,
  Archive,
  ArrowUpDown,
  BookOpen,
  CheckCircle2,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  UserPlus,
  Wallet
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import {
  ApiError,
  commitTransaction,
  createKhataCustomer,
  deactivateCustomer,
  fetchKhataCustomerDetail,
  fetchKhataList,
  isOfflineNetworkError,
  updateCustomer
} from "../../lib/api-client";
import { offlineCounterDb } from "../../lib/offline-db";
import { storeCacheDb } from "../../lib/store-cache-db";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import { VoidInvoiceDialog, type VoidableInvoiceInfo } from "../galla/void-invoice-dialog";

interface KhataTabProps {
  locale: AppLocale;
  shopId?: string;
  initialCustomers?: BootstrapCustomer[];
  isAuthenticated: boolean;
  isOnline: boolean;
  onDataChanged?: () => void | Promise<void>;
}

const SORT_OPTIONS: KhataSortOrder[] = [
  "high_to_low",
  "low_to_high",
  "oldest_due",
  "newest_due",
  "default"
];

export function KhataTab({
  locale,
  shopId,
  initialCustomers = [],
  isAuthenticated,
  isOnline,
  onDataChanged
}: KhataTabProps) {
  const labels = getFeatureLabels(locale);
  const ent = getEnterpriseLabels(locale);

  const [customers, setCustomers] = useState<BootstrapCustomer[]>(initialCustomers);
  const [sortOrder, setSortOrder] = useState<KhataSortOrder>("high_to_low");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<KhataCustomerDetail | null>(null);

  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // New / Edit customer
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<BootstrapCustomer | null>(null);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newLimitRupees, setNewLimitRupees] = useState("2000");
  const [newOpeningRupees, setNewOpeningRupees] = useState("0");
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);

  // Payment settlement
  const [payAmountRupees, setPayAmountRupees] = useState("");
  const [payMode, setPayMode] = useState<"CASH" | "UPI">("CASH");
  const [isRecordingPayment, setIsRecordingPayment] = useState(false);

  // Archive confirm & Void dialog
  const [archiveTarget, setArchiveTarget] = useState<BootstrapCustomer | null>(null);
  const [voidTarget, setVoidTarget] = useState<VoidableInvoiceInfo | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);

  const loadCustomers = useCallback(
    async (sort = sortOrder) => {
      if (!isAuthenticated || !shopId) return;
      setIsLoadingList(true);
      setErrorMsg(null);
      try {
        const res = await fetchKhataList(sort);
        setCustomers(res.customers);
        const nowIso = new Date().toISOString();
        await storeCacheDb.cachedCustomers.bulkPut(
          res.customers.map((c) => ({ ...c, shopId, updatedAt: nowIso }))
        );
        setSelectedId((prev) =>
          prev && res.customers.some((c) => c.id === prev) ? prev : (res.customers[0]?.id ?? null)
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load Khata customers.");
      } finally {
        setIsLoadingList(false);
      }
    },
    [isAuthenticated, shopId, sortOrder]
  );

  useEffect(() => {
    void loadCustomers(sortOrder);
  }, [loadCustomers, sortOrder]);

  const loadCustomerDetail = useCallback(
    async (customerId: string) => {
      if (!isAuthenticated) return;
      setIsLoadingDetail(true);
      try {
        const res = await fetchKhataCustomerDetail(customerId);
        setDetail(res);
      } catch (err) {
        setDetail(null);
        setErrorMsg(err instanceof Error ? err.message : "Failed to load ledger history.");
      } finally {
        setIsLoadingDetail(false);
      }
    },
    [isAuthenticated]
  );

  useEffect(() => {
    if (selectedId) {
      void loadCustomerDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, loadCustomerDetail]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        (c.phone && c.phone.includes(q)) ||
        c.aliases.some((a) => a.toLowerCase().includes(q))
    );
  }, [customers, searchQuery]);

  const totalOutstandingPaise = useMemo(
    () => customers.reduce((sum, c) => sum + Math.max(0, c.balancePaise), 0),
    [customers]
  );

  const activeCustomer = useMemo(
    () => customers.find((c) => c.id === selectedId) ?? detail?.customer ?? null,
    [customers, detail?.customer, selectedId]
  );

  const openCreateForm = () => {
    setEditingCustomer(null);
    setNewName("");
    setNewPhone("");
    setNewLimitRupees("2000");
    setNewOpeningRupees("0");
    setShowAddForm(true);
  };

  const openEditForm = (cust: BootstrapCustomer) => {
    setEditingCustomer(cust);
    setNewName(cust.displayName);
    setNewPhone(cust.phone ?? "");
    setNewLimitRupees(formatPaiseAsRupees(cust.creditLimitPaise));
    setNewOpeningRupees("0");
    setShowAddForm(true);
  };

  const handleSaveCustomer = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setErrorMsg("Customer name is required.");
      return;
    }
    const limitNum = Number(newLimitRupees || "2000");
    if (!Number.isFinite(limitNum) || limitNum < 0) {
      setErrorMsg("Credit limit must be ₹0 or higher.");
      return;
    }

    setIsSavingCustomer(true);
    try {
      if (editingCustomer) {
        await updateCustomer(editingCustomer.id, {
          displayName: trimmedName,
          ...(newPhone.trim() ? { phone: newPhone.trim() } : {}),
          creditLimitPaise: rupeesToPaise(limitNum)
        });
        setNotice(`Updated ${trimmedName}.`);
      } else {
        const openingNum = Number(newOpeningRupees || "0");
        const body: CreateCustomerRequest = {
          displayName: trimmedName,
          aliases: [trimmedName],
          preferredLang: locale,
          creditLimitPaise: rupeesToPaise(limitNum),
          openingBalancePaise: Number.isFinite(openingNum) && openingNum > 0 ? rupeesToPaise(openingNum) : 0,
          ...(newPhone.trim() ? { phone: newPhone.trim() } : {})
        };
        const res = await createKhataCustomer(body);
        setSelectedId(res.customer.id);
        setNotice(`Added ${res.customer.displayName}.`);
      }
      setShowAddForm(false);
      await loadCustomers();
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save customer.");
    } finally {
      setIsSavingCustomer(false);
    }
  };

  const handleArchiveCustomer = async () => {
    if (!archiveTarget) return;
    setErrorMsg(null);
    try {
      await deactivateCustomer(archiveTarget.id);
      setNotice(`Archived ${archiveTarget.displayName}.`);
      setArchiveTarget(null);
      if (selectedId === archiveTarget.id) setSelectedId(null);
      await loadCustomers();
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to archive customer.");
    }
  };

  const handleRecordPayment = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!activeCustomer || !shopId) return;
    const val = Number(payAmountRupees);
    if (!Number.isFinite(val) || val <= 0) {
      setErrorMsg("Enter a payment amount greater than ₹0.");
      return;
    }
    const amountPaise = rupeesToPaise(val);
    const idempotencyKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `pay-${Date.now()}`;

    const req: CommitTransactionRequest = {
      idempotencyKey,
      customerId: activeCustomer.id,
      source: "MANUAL",
      draft: {
        intent: "PAYMENT",
        rawTranscript: `Khata settlement ₹${formatPaiseAsRupees(amountPaise)}`,
        customerId: activeCustomer.id,
        customerName: activeCustomer.displayName,
        items: [],
        paymentSplit: {
          cashPaise: payMode === "CASH" ? amountPaise : 0,
          upiPaise: payMode === "UPI" ? amountPaise : 0,
          udhaarPaise: 0
        },
        needsConfirmation: true,
        ambiguousFields: []
      }
    };

    setIsRecordingPayment(true);
    setErrorMsg(null);
    try {
      if (isOnline) {
        try {
          await commitTransaction(req);
          setPayAmountRupees("");
          setNotice(`Recorded ₹${formatPaiseAsRupees(amountPaise)} ${payMode} payment.`);
          await loadCustomers();
          await loadCustomerDetail(activeCustomer.id);
          await onDataChanged?.();
          return;
        } catch (err) {
          if (err instanceof ApiError || !isOfflineNetworkError(err)) {
            setErrorMsg(err instanceof Error ? err.message : "Payment failed.");
            return;
          }
        }
      }
      await offlineCounterDb.pendingDrafts.add({
        idempotencyKey,
        shopId,
        rawTranscript: req.draft.rawTranscript,
        createdAt: new Date().toISOString(),
        synced: 0,
        syncStatus: "pending",
        attemptCount: 0,
        preset: "kirana",
        customerName: activeCustomer.displayName,
        resolvedCustomerId: activeCustomer.id,
        previousBalancePaise: activeCustomer.balancePaise,
        subtotalPaise: amountPaise,
        taxPaise: 0,
        dueDateIso: new Date().toISOString().slice(0, 10),
        billNumber: `PAY-${Date.now()}`,
        englishSummary: req.draft.rawTranscript,
        draft: req.draft
      });
      setPayAmountRupees("");
      setNotice("Offline — payment queued for sync.");
    } finally {
      setIsRecordingPayment(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold text-stone-950">
              <BookOpen className="h-6 w-6 text-emerald-700" aria-hidden="true" />
              {labels.khata.title}
            </h1>
            <p className="mt-1 text-sm text-stone-600">{labels.khata.subtitleLive}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => void loadCustomers()} disabled={isLoadingList}>
              <RefreshCw className={`h-4 w-4 ${isLoadingList ? "animate-spin" : ""}`} />
              {labels.common.refresh}
            </Button>
            <Button type="button" onClick={openCreateForm}>
              <UserPlus className="h-4 w-4" />
              {labels.khata.addCustomer}
            </Button>
          </div>
        </div>

        {/* Clean Summary KPIs + Search + Sort Dropdown (zero RED/AMBER/GREEN tier clutter) */}
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-3.5">
            <p className="text-xs font-semibold uppercase text-stone-500">{ent.khataExtra.totalReceivables}</p>
            <p className="vk-mono-num mt-1 text-2xl font-extrabold text-stone-950">
              ₹{formatPaiseAsRupees(totalOutstandingPaise)}
            </p>
          </div>
          <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-3.5">
            <p className="text-xs font-semibold uppercase text-stone-500">{ent.khataExtra.customerCount}</p>
            <p className="vk-mono-num mt-1 text-2xl font-extrabold text-stone-950">{customers.length}</p>
          </div>
          <div className="flex flex-col justify-between rounded-xl border border-stone-200 bg-[#FAF9F6] p-3.5">
            <span className="flex items-center gap-1.5 text-xs font-semibold uppercase text-stone-500">
              <ArrowUpDown className="h-3.5 w-3.5" />
              {ent.khataExtra.sortLabel}
            </span>
            <select
              aria-label={ent.khataExtra.sortLabel}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as KhataSortOrder)}
              className="mt-1.5 min-h-[38px] w-full rounded-lg border border-stone-300 bg-white px-2.5 text-sm font-semibold text-stone-950 focus:border-emerald-700 focus:outline-none"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {ent.khataSort[opt]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2 rounded-xl border border-stone-300 bg-white px-3.5 py-2.5">
          <Search className="h-4 w-4 text-stone-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={labels.khata.searchPlaceholder}
            className="w-full bg-transparent text-sm font-medium text-stone-950 focus:outline-none"
          />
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

      {showAddForm ? (
        <form
          onSubmit={(e) => void handleSaveCustomer(e)}
          className="space-y-4 rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs"
        >
          <h2 className="text-lg font-bold text-stone-950">
            {editingCustomer ? ent.khataExtra.editCustomerBtn : labels.khata.addCustomer}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={labels.khata.displayNameLabel}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3.5 text-sm"
            />
            <input
              type="tel"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder={labels.khata.phoneLabel}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3.5 text-sm"
            />
            <input
              type="number"
              min="0"
              step="1"
              value={newLimitRupees}
              onChange={(e) => setNewLimitRupees(e.target.value)}
              placeholder={labels.khata.creditLimitLabel}
              className="vk-mono-num min-h-[44px] rounded-xl border border-stone-300 px-3.5 text-sm font-semibold"
            />
            {!editingCustomer ? (
              <input
                type="number"
                min="0"
                step="0.01"
                value={newOpeningRupees}
                onChange={(e) => setNewOpeningRupees(e.target.value)}
                placeholder={labels.khata.openingBalanceLabel}
                className="vk-mono-num min-h-[44px] rounded-xl border border-stone-300 px-3.5 text-sm font-semibold"
              />
            ) : null}
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={isSavingCustomer}>
              <Plus className="h-4 w-4" />
              {isSavingCustomer ? labels.common.saving : labels.khata.saveCustomer}
            </Button>
            <Button type="button" variant="outline" onClick={() => setShowAddForm(false)}>
              {labels.common.cancel}
            </Button>
          </div>
        </form>
      ) : null}

      {archiveTarget ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
          <span className="font-semibold text-amber-950">{ent.khataExtra.confirmDeactivateCustomer}</span>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="destructive" onClick={() => void handleArchiveCustomer()}>
              {ent.khataExtra.deactivateCustomerBtn}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setArchiveTarget(null)}>
              {labels.common.cancel}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Master-Detail Customer List & Ledger */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-2.5 lg:col-span-5">
          {filteredCustomers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-6 text-center text-sm text-stone-500">
              {labels.khata.noCustomers}
            </div>
          ) : (
            filteredCustomers.map((c) => {
              const selected = c.id === selectedId;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedId(c.id)}
                  className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-left transition-all ${
                    selected
                      ? "border-emerald-700 bg-emerald-50/70 ring-1 ring-emerald-700/30"
                      : "border-stone-200 bg-white hover:border-stone-300"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-base font-bold text-stone-950">{c.displayName}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                      {c.phone ? (
                        <span className="inline-flex items-center gap-1">
                          <Phone className="h-3 w-3" /> {c.phone}
                        </span>
                      ) : null}
                      {c.oldestDueDate ? (
                        <span>
                          {ent.khataExtra.dueSincePrefix}: {c.oldestDueDate}
                        </span>
                      ) : null}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[11px] font-semibold uppercase text-stone-500">
                      {ent.khataExtra.balanceLabel}
                    </p>
                    <p
                      className={`vk-mono-num text-lg font-extrabold ${
                        c.balancePaise > 0 ? "text-amber-900" : "text-emerald-800"
                      }`}
                    >
                      ₹{formatPaiseAsRupees(c.balancePaise)}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          {activeCustomer ? (
            <div className="space-y-5 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-4">
                <div>
                  <h2 className="text-xl font-extrabold text-stone-950">{activeCustomer.displayName}</h2>
                  <p className="vk-mono-num mt-1 text-2xl font-extrabold text-stone-950">
                    ₹{formatPaiseAsRupees(activeCustomer.balancePaise)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => openEditForm(activeCustomer)}>
                    <Pencil className="h-3.5 w-3.5" />
                    {ent.khataExtra.editCustomerBtn}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setArchiveTarget(activeCustomer)}>
                    <Archive className="h-3.5 w-3.5" />
                    {ent.khataExtra.deactivateCustomerBtn}
                  </Button>
                </div>
              </div>

              <form onSubmit={(e) => void handleRecordPayment(e)} className="flex flex-wrap items-end gap-2.5 rounded-xl border border-stone-200 bg-[#FAF9F6] p-3.5">
                <label className="flex-1 space-y-1">
                  <span className="text-xs font-semibold uppercase text-stone-600">
                    {labels.khata.recordPayment}
                  </span>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={payAmountRupees}
                    onChange={(e) => setPayAmountRupees(e.target.value)}
                    placeholder="500.00"
                    className="vk-mono-num min-h-[42px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold"
                  />
                </label>
                <select
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value as "CASH" | "UPI")}
                  className="min-h-[42px] rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold"
                >
                  <option value="CASH">CASH</option>
                  <option value="UPI">UPI</option>
                </select>
                <Button type="submit" disabled={isRecordingPayment} className="min-h-[42px]">
                  <Wallet className="h-4 w-4" />
                  {isRecordingPayment ? labels.common.saving : labels.khata.submitPayment}
                </Button>
              </form>

              <div className="space-y-2">
                <h3 className="text-sm font-bold text-stone-900">{labels.khata.ledgerHistory}</h3>
                {isLoadingDetail ? (
                  <p className="text-xs text-stone-500">Loading...</p>
                ) : detail && detail.entries.length > 0 ? (
                  <div className="max-h-64 divide-y divide-stone-100 overflow-y-auto rounded-xl border border-stone-200">
                    {detail.entries.map((entry) => (
                      <div key={entry.id} className="flex items-center justify-between px-3.5 py-2.5 text-sm">
                        <div>
                          <p className="font-semibold text-stone-900">
                            {entry.note || entry.entryType}
                          </p>
                          <p className="text-xs text-stone-500">
                            {entry.entryDate} · {entry.paymentMode}
                          </p>
                        </div>
                        <span
                          className={`vk-mono-num font-bold ${
                            entry.direction === "DEBIT" ? "text-amber-900" : "text-emerald-800"
                          }`}
                        >
                          {entry.direction === "DEBIT" ? "+" : "-"}₹{formatPaiseAsRupees(entry.amountPaise)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-stone-500">{labels.khata.noLedgerEntries}</p>
                )}
              </div>

              {detail && detail.invoices.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="text-sm font-bold text-stone-900">{labels.khata.recentInvoices}</h3>
                  <div className="space-y-2">
                    {detail.invoices.slice(0, 6).map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm">
                        <div>
                          <p className="font-bold text-stone-900">{inv.billNumber}</p>
                          <p className="text-xs text-stone-500">
                            {inv.businessDate} · {inv.status}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="vk-mono-num font-bold">
                            ₹{formatPaiseAsRupees(inv.totalPaise)}
                          </span>
                          {inv.status !== "VOIDED" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setVoidTarget({
                                  id: inv.id,
                                  billNumber: inv.billNumber,
                                  totalPaise: inv.totalPaise,
                                  items: inv.items
                                });
                                setVoidOpen(true);
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <VoidInvoiceDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        locale={locale}
        initialInvoice={voidTarget}
        isAuthenticated={isAuthenticated}
        isOnline={isOnline}
        onVoided={async () => {
          await loadCustomers();
          if (selectedId) await loadCustomerDetail(selectedId);
          await onDataChanged?.();
        }}
        {...(shopId ? { shopId } : {})}
      />
    </div>
  );
}

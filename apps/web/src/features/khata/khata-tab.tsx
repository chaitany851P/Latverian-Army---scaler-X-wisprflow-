"use client";

import {
  formatPaiseAsRupees,
  LocaleCodeSchema,
  rupeesToPaise,
  STARTER_CUSTOMERS,
  type BootstrapCustomer,
  type CreateCustomerRequest,
  type KhataCustomerDetail,
  type LocaleCode,
  type RiskTier,
  type TransactionDraft
} from "@voicekhata/shared";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  CreditCard,
  MessageSquare,
  Phone,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserPlus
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
  ApiError,
  commitTransaction,
  createKhataCustomer,
  fetchKhataCustomerDetail,
  fetchKhataList
} from "../../lib/api-client";
import { offlineCounterDb } from "../../lib/offline-db";
import {
  enqueueNonSaleMutation,
  loadCachedCustomers,
  loadCachedKhataDetail,
  saveCachedKhataDetail,
  storeCacheDb,
  upsertCachedCustomer
} from "../../lib/store-cache-db";
import { generateUpiQrDataUrl } from "../../lib/upi-qr";
import { getFeatureLabels } from "../../messages/feature-translations";
import { SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import {
  VoidInvoiceDialog,
  type VoidableInvoiceInfo
} from "../galla/void-invoice-dialog";

interface KhataTabProps {
  locale: AppLocale;
  shopId?: string;
  shopName?: string;
  upiVpa?: string | null;
  isAuthenticated: boolean;
  isOnline: boolean;
  onDataChanged?: () => void | Promise<void>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function buildSandboxCustomers(): BootstrapCustomer[] {
  return STARTER_CUSTOMERS.map((c) => ({
    id: c.customerId,
    customerCode: c.customerId,
    displayName: c.displayName,
    phone: c.customerId === "CUST_RAMESH_GALI3" ? "9876501122" : "9876503344",
    aliases: c.aliases,
    preferredLang: "hi",
    creditLimitPaise: 500000,
    billingCycleDay: null,
    balancePaise: c.previousBalancePaise,
    riskTier: c.riskTier,
    oldestDueDate: null
  }));
}

function buildSmsReminderBody(
  customer: BootstrapCustomer,
  shopName: string
): string {
  const amountText = formatPaiseAsRupees(Math.max(0, customer.balancePaise));
  const duePart = customer.oldestDueDate ? ` (Due: ${customer.oldestDueDate})` : "";
  if (customer.preferredLang === "gu") {
    return `નમસ્તે ${customer.displayName}, ${shopName} ખાતે તમારું ₹${amountText} ઉધાર બાકી છે${duePart}. કૃપા કરીને UPI અથવા રોકડ દ્વારા ચૂકવણી કરો. આભાર.`;
  }
  if (customer.preferredLang === "hi") {
    return `नमस्ते ${customer.displayName}, ${shopName} पर आपका ₹${amountText} उधार बाकी है${duePart}। कृपया जल्द से जल्द नकद या UPI से जमा करें। धन्यवाद।`;
  }
  return `Namaste ${customer.displayName}, your balance at ${shopName} is Rs ${amountText}${duePart}. Kindly settle via Cash or UPI. Thank you.`;
}

function RiskBadge({
  tier,
  locale
}: {
  tier: RiskTier;
  locale: AppLocale;
}) {
  const labels = getFeatureLabels(locale);
  if (tier === "RED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-900">
        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
        {labels.khata.riskRed}
      </span>
    );
  }
  if (tier === "AMBER") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        {labels.khata.riskAmber}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900">
      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
      {labels.khata.riskGreen}
    </span>
  );
}

export function KhataTab({
  locale,
  shopId,
  shopName = "VoiceKhata Store",
  upiVpa,
  isAuthenticated,
  isOnline,
  onDataChanged
}: KhataTabProps) {
  const labels = getFeatureLabels(locale);
  const [customers, setCustomers] = useState<BootstrapCustomer[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [riskFilter, setRiskFilter] = useState<"ALL" | RiskTier>("ALL");
  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add Customer Modal state
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newLang, setNewLang] = useState<LocaleCode>(locale);
  const [newLimitRupees, setNewLimitRupees] = useState("2000.00");
  const [newCycleDay, setNewCycleDay] = useState("");
  const [newOpeningRupees, setNewOpeningRupees] = useState("0.00");
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);

  // Customer Statement Drawer state
  const [selectedCustomer, setSelectedCustomer] = useState<BootstrapCustomer | null>(null);
  const [statementDetail, setStatementDetail] = useState<KhataCustomerDetail | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  // Record Payment Modal state
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [payCashRupees, setPayCashRupees] = useState("0.00");
  const [payUpiRupees, setPayUpiRupees] = useState("0.00");
  const [paymentQrUrl, setPaymentQrUrl] = useState<string | null>(null);
  const [paymentKey, setPaymentKey] = useState<string>("");
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [voidTargetInvoice, setVoidTargetInvoice] = useState<VoidableInvoiceInfo | null>(null);

  const loadCustomers = useCallback(async () => {
    setErrorMsg(null);
    if (!isAuthenticated || !shopId) {
      setCustomers(buildSandboxCustomers());
      return;
    }

    setIsLoading(true);
    try {
      if (isOnline) {
        const res = await fetchKhataList();
        setCustomers(res.customers);
        await storeCacheDb.transaction("rw", storeCacheDb.cachedCustomers, async () => {
          const nowIso = new Date().toISOString();
          await storeCacheDb.cachedCustomers.where("shopId").equals(shopId).delete();
          if (res.customers.length > 0) {
            await storeCacheDb.cachedCustomers.bulkPut(
              res.customers.map((c) => ({ ...c, shopId, updatedAt: nowIso }))
            );
          }
        });
      } else {
        const cached = await loadCachedCustomers(shopId);
        setCustomers(cached);
      }
    } catch {
      const cached = await loadCachedCustomers(shopId);
      setCustomers(cached);
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, isOnline, shopId]);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  const openCustomerStatement = async (customer: BootstrapCustomer) => {
    setSelectedCustomer(customer);
    setStatementDetail(null);

    if (!isAuthenticated || !shopId) {
      setStatementDetail({
        customer,
        entries:
          customer.balancePaise > 0
            ? [
                {
                  id: "sandbox-entry-1",
                  entryType: "OPENING_BALANCE",
                  direction: "DEBIT",
                  paymentMode: "UDHAAR",
                  amountPaise: customer.balancePaise,
                  entryDate: new Date().toISOString().slice(0, 10),
                  note: "Sandbox starting balance",
                  createdAt: new Date().toISOString()
                }
              ]
            : [],
        invoices: []
      });
      return;
    }

    setIsLoadingDetail(true);
    try {
      if (isOnline && UUID_REGEX.test(customer.id)) {
        const detail = await fetchKhataCustomerDetail(customer.id);
        setStatementDetail(detail);
        setSelectedCustomer(detail.customer);
        await saveCachedKhataDetail(shopId, detail);
      } else {
        const cached = await loadCachedKhataDetail(shopId, customer.id);
        setStatementDetail(
          cached ?? {
            customer,
            entries: [],
            invoices: []
          }
        );
      }
    } catch {
      const cached = await loadCachedKhataDetail(shopId, customer.id);
      setStatementDetail(
        cached ?? {
          customer,
          entries: [],
          invoices: []
        }
      );
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const handleOpenPaymentModal = (customer: BootstrapCustomer) => {
    setPaymentError(null);
    setPayCashRupees(
      customer.balancePaise > 0 ? formatPaiseAsRupees(customer.balancePaise) : "0.00"
    );
    setPayUpiRupees("0.00");
    setPaymentQrUrl(null);
    setPaymentKey(
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `pay-${Date.now()}`
    );
    setPaymentOpen(true);
  };

  useEffect(() => {
    let cancelled = false;
    if (!paymentOpen || !selectedCustomer) return;
    const upiVal = Number(payUpiRupees);
    const cashVal = Number(payCashRupees);
    const qrAmountPaise =
      Number.isFinite(upiVal) && upiVal > 0
        ? rupeesToPaise(upiVal)
        : Number.isFinite(cashVal) && cashVal > 0
          ? rupeesToPaise(cashVal)
          : Math.max(0, selectedCustomer.balancePaise);

    if (qrAmountPaise <= 0) {
      setPaymentQrUrl(null);
      return;
    }

    void generateUpiQrDataUrl({
      vpa: upiVpa ?? "voicekhata-demo@upi",
      payeeName: shopName,
      amountRupees: formatPaiseAsRupees(qrAmountPaise),
      note: `Khata Jama - ${selectedCustomer.displayName}`
    }).then((url) => {
      if (!cancelled) {
        setPaymentQrUrl(url);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [payCashRupees, payUpiRupees, paymentOpen, selectedCustomer, shopName, upiVpa]);

  const handleSubmitAddCustomer = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setErrorMsg("Customer name is required.");
      return;
    }

    const limitVal = Number(newLimitRupees);
    const openVal = Number(newOpeningRupees);
    const cycleVal = newCycleDay.trim() ? Number(newCycleDay.trim()) : undefined;

    if (!Number.isFinite(limitVal) || limitVal < 0) {
      setErrorMsg("Credit limit must be ₹0.00 or higher.");
      return;
    }
    if (!Number.isFinite(openVal) || openVal < 0) {
      setErrorMsg("Opening balance must be ₹0.00 or higher.");
      return;
    }
    if (
      cycleVal !== undefined &&
      (!Number.isInteger(cycleVal) || cycleVal < 1 || cycleVal > 28)
    ) {
      setErrorMsg("Billing cycle day must be between 1 and 28.");
      return;
    }

    const trimmedPhone = newPhone.trim();
    const payload: CreateCustomerRequest = {
      displayName: trimmedName,
      aliases: [trimmedName.toLowerCase()],
      preferredLang: newLang,
      creditLimitPaise: rupeesToPaise(limitVal),
      openingBalancePaise: rupeesToPaise(openVal),
      ...(trimmedPhone ? { phone: trimmedPhone } : {}),
      ...(cycleVal !== undefined ? { billingCycleDay: cycleVal } : {})
    };

    setIsSavingCustomer(true);
    try {
      if (!isAuthenticated || !shopId) {
        const localCustomer: BootstrapCustomer = {
          id: `CUST_LOCAL_${Date.now()}`,
          customerCode: `CUST_LOCAL_${Date.now()}`,
          displayName: payload.displayName,
          aliases: payload.aliases,
          preferredLang: payload.preferredLang,
          creditLimitPaise: payload.creditLimitPaise,
          balancePaise: payload.openingBalancePaise,
          riskTier:
            payload.openingBalancePaise > payload.creditLimitPaise ? "AMBER" : "GREEN",
          ...(payload.phone ? { phone: payload.phone } : {}),
          ...(payload.billingCycleDay !== undefined
            ? { billingCycleDay: payload.billingCycleDay }
            : {})
        };
        setCustomers((prev) => [localCustomer, ...prev]);
        setAddOpen(false);
        setNotice(`Added ${localCustomer.displayName} in Local Sandbox.`);
      } else if (isOnline) {
        const key =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `cust-${Date.now()}`;
        const res = await createKhataCustomer(payload, key);
        await upsertCachedCustomer(shopId, res.customer);
        await loadCustomers();
        await onDataChanged?.();
        setAddOpen(false);
        setNotice(`Customer ${res.customer.displayName} created.`);
      } else {
        const offlineId =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `cust-${Date.now()}`;
        const offlineCustomer: BootstrapCustomer = {
          id: offlineId,
          displayName: payload.displayName,
          aliases: payload.aliases,
          preferredLang: payload.preferredLang,
          creditLimitPaise: payload.creditLimitPaise,
          balancePaise: payload.openingBalancePaise,
          riskTier: "GREEN",
          ...(payload.phone ? { phone: payload.phone } : {}),
          ...(payload.billingCycleDay !== undefined
            ? { billingCycleDay: payload.billingCycleDay }
            : {})
        };
        await upsertCachedCustomer(shopId, offlineCustomer);
        await enqueueNonSaleMutation({
          shopId,
          idempotencyKey: offlineId,
          clientTempId: offlineId,
          kind: "CREATE_CUSTOMER",
          endpoint: "/api/v1/khata/customers",
          method: "POST",
          label: `Create Customer: ${payload.displayName}`,
          payload: payload as unknown as Record<string, unknown>
        });
        await loadCustomers();
        await onDataChanged?.();
        setAddOpen(false);
        setNotice(`Queued customer ${payload.displayName} for offline sync.`);
      }

      setNewName("");
      setNewPhone("");
      setNewCycleDay("");
      setNewOpeningRupees("0.00");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save customer.");
    } finally {
      setIsSavingCustomer(false);
    }
  };

  const handleSubmitPayment = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    setPaymentError(null);

    const cashVal = Number(payCashRupees);
    const upiVal = Number(payUpiRupees);
    if (!Number.isFinite(cashVal) || cashVal < 0 || !Number.isFinite(upiVal) || upiVal < 0) {
      setPaymentError("Enter valid non-negative Cash/UPI amounts.");
      return;
    }

    const cashPaise = rupeesToPaise(cashVal);
    const upiPaise = rupeesToPaise(upiVal);
    const totalPaidPaise = cashPaise + upiPaise;

    if (totalPaidPaise <= 0) {
      setPaymentError("Enter Cash or UPI amount greater than ₹0.00.");
      return;
    }

    const draft: TransactionDraft = {
      intent: "PAYMENT",
      rawTranscript: `Khata payment from ${selectedCustomer.displayName}: Cash ₹${formatPaiseAsRupees(cashPaise)} + UPI ₹${formatPaiseAsRupees(upiPaise)}`,
      customerId: selectedCustomer.id,
      customerName: selectedCustomer.displayName,
      items: [],
      paymentSplit: {
        cashPaise,
        upiPaise,
        udhaarPaise: 0
      },
      needsConfirmation: true,
      ambiguousFields: []
    };

    setIsSavingPayment(true);
    try {
      if (!isAuthenticated || !shopId) {
        const nextBalance = Math.max(0, selectedCustomer.balancePaise - totalPaidPaise);
        const updated: BootstrapCustomer = {
          ...selectedCustomer,
          balancePaise: nextBalance,
          riskTier: nextBalance === 0 ? "GREEN" : selectedCustomer.riskTier
        };
        setCustomers((prev) =>
          prev.map((c) => (c.id === selectedCustomer.id ? updated : c))
        );
        setSelectedCustomer(updated);
        setStatementDetail((prev) =>
          prev
            ? {
                ...prev,
                customer: updated,
                entries: [
                  {
                    id: `sandbox-pay-${Date.now()}`,
                    entryType: upiPaise > cashPaise ? "UPI_IN" : "CASH_IN",
                    direction: "CREDIT",
                    paymentMode: upiPaise > 0 && cashPaise > 0 ? "MIXED" : upiPaise > 0 ? "UPI" : "CASH",
                    amountPaise: totalPaidPaise,
                    entryDate: new Date().toISOString().slice(0, 10),
                    note: "Sandbox payment",
                    createdAt: new Date().toISOString()
                  },
                  ...prev.entries
                ]
              }
            : null
        );
        setPaymentOpen(false);
        setNotice(`Recorded ₹${formatPaiseAsRupees(totalPaidPaise)} in Local Sandbox.`);
        return;
      }

      const idempotencyKey =
        paymentKey ||
        (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `pay-${Date.now()}`);

      if (isOnline && UUID_REGEX.test(selectedCustomer.id)) {
        try {
          const res = await commitTransaction({
            idempotencyKey,
            draft,
            customerId: selectedCustomer.id,
            source: "MANUAL",
            clientCreatedAt: new Date().toISOString()
          });
          setPaymentOpen(false);
          setNotice(
            `Payment ₹${formatPaiseAsRupees(res.totalPaise)} recorded for ${selectedCustomer.displayName}.`
          );
          await loadCustomers();
          await openCustomerStatement(selectedCustomer);
          await onDataChanged?.();
          return;
        } catch (err) {
          if (err instanceof ApiError && (err.status === 400 || err.status === 409 || err.status === 422)) {
            setPaymentError(err.message);
            return;
          }
          // Fall through to offline queue on network failure
        }
      }

      await offlineCounterDb.pendingDrafts.add({
        shopId,
        idempotencyKey,
        rawTranscript: draft.rawTranscript,
        createdAt: new Date().toISOString(),
        synced: 0,
        syncStatus: "pending",
        attemptCount: 0,
        customerName: selectedCustomer.displayName,
        previousBalancePaise: selectedCustomer.balancePaise,
        subtotalPaise: totalPaidPaise,
        taxPaise: 0,
        englishSummary: draft.rawTranscript,
        draft,
        ...(UUID_REGEX.test(selectedCustomer.id)
          ? { resolvedCustomerId: selectedCustomer.id }
          : {})
      });
      const optimisticBalance = Math.max(0, selectedCustomer.balancePaise - totalPaidPaise);
      const updatedCust: BootstrapCustomer = {
        ...selectedCustomer,
        balancePaise: optimisticBalance
      };
      await upsertCachedCustomer(shopId, updatedCust);
      setSelectedCustomer(updatedCust);
      await loadCustomers();
      await onDataChanged?.();
      setPaymentOpen(false);
      setNotice(
        `Queued ₹${formatPaiseAsRupees(totalPaidPaise)} payment offline for ${selectedCustomer.displayName}.`
      );
    } finally {
      setIsSavingPayment(false);
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customers.filter((c) => {
      if (riskFilter !== "ALL" && c.riskTier !== riskFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        (c.phone ?? "").toLowerCase().includes(q) ||
        c.aliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [customers, riskFilter, searchQuery]);

  const totalReceivablePaise = useMemo(
    () => customers.reduce((sum, c) => sum + Math.max(0, c.balancePaise), 0),
    [customers]
  );
  const redCount = useMemo(
    () => customers.filter((c) => c.riskTier === "RED").length,
    [customers]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{labels.khata.title}</h2>
          <p className="text-sm text-slate-600">
            {isAuthenticated
              ? isOnline
                ? "Live PostgreSQL ledger & risk tiers"
                : "Offline cache — payments queue safely"
              : "Local Sandbox Khata preview"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAuthenticated ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadCustomers()}
              disabled={isLoading}
              className="min-h-[48px] px-4 text-sm"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
          ) : null}
          <Button
            type="button"
            onClick={() => setAddOpen(true)}
            className="min-h-[48px] px-4 text-base"
          >
            <UserPlus className="h-5 w-5" aria-hidden="true" />
            {labels.khata.addCustomer}
          </Button>
        </div>
      </div>

      {notice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-base font-medium text-emerald-900">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-base font-medium text-red-800"
        >
          {errorMsg}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-sm font-medium text-slate-600">{labels.khata.totalReceivable}</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            ₹{formatPaiseAsRupees(totalReceivablePaise)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-sm font-medium text-slate-600">{labels.khata.overdueCount}</p>
          <p className="mt-1 text-2xl font-bold text-red-700 tabular-nums">{redCount}</p>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={labels.khata.searchPlaceholder}
            className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white pl-11 pr-4 text-base text-slate-900 focus:border-emerald-600 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Risk Tier Filter">
          {(["ALL", "RED", "AMBER", "GREEN"] as const).map((tier) => (
            <button
              key={tier}
              type="button"
              onClick={() => setRiskFilter(tier)}
              className={`min-h-[48px] rounded-xl border px-3.5 text-sm font-semibold transition-colors ${
                riskFilter === tier
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {tier === "ALL" ? labels.khata.allFilter : tier}
            </button>
          ))}
        </div>
      </div>

      {filteredCustomers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-base text-slate-600">
          {labels.khata.noCustomers}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredCustomers.map((cust) => (
            <button
              key={cust.id}
              type="button"
              onClick={() => void openCustomerStatement(cust)}
              className="flex min-h-[72px] w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-xs transition-colors hover:border-emerald-500 hover:bg-emerald-50/30"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-bold text-slate-900">
                    {cust.displayName}
                  </span>
                  <RiskBadge tier={cust.riskTier} locale={locale} />
                </div>
                <p className="text-sm text-slate-600">
                  {cust.phone ? cust.phone : "No phone"}
                  {cust.oldestDueDate ? ` · Due ${cust.oldestDueDate}` : ""}
                </p>
              </div>

              <div className="text-right tabular-nums">
                <p
                  className={`text-lg font-bold ${
                    cust.balancePaise > 0 ? "text-amber-800" : "text-emerald-700"
                  }`}
                >
                  ₹{formatPaiseAsRupees(cust.balancePaise)}
                </p>
                <p className="text-xs text-slate-500">
                  Limit ₹{formatPaiseAsRupees(cust.creditLimitPaise)}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Add Customer Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
          <DialogTitle className="text-xl font-bold text-slate-900">
            {labels.khata.addCustomer}
          </DialogTitle>
          <DialogDescription className="mt-1 text-base text-slate-600">
            Add a regular credit or cash customer to your shop khata.
          </DialogDescription>

          <form onSubmit={(e) => void handleSubmitAddCustomer(e)} className="mt-4 space-y-4">
            <label className="block space-y-1">
              <span className="text-base font-medium text-slate-800">
                {labels.khata.displayNameLabel}
              </span>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Suresh Patel"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-base font-medium text-slate-800">
                  {labels.khata.phoneLabel}
                </span>
                <input
                  type="tel"
                  inputMode="tel"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="9876543210"
                  className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-base font-medium text-slate-800">Preferred Lang</span>
                <select
                  value={newLang}
                  onChange={(e) => setNewLang(LocaleCodeSchema.parse(e.target.value))}
                  className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-emerald-600 focus:outline-none"
                >
                  {SUPPORTED_LOCALES.map((loc) => (
                    <option key={loc.code} value={loc.code}>
                      {loc.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-base font-medium text-slate-800">
                  {labels.khata.creditLimitLabel}
                </span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={newLimitRupees}
                  onChange={(e) => setNewLimitRupees(e.target.value)}
                  className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-base font-medium text-slate-800">
                  {labels.khata.openingBalanceLabel}
                </span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={newOpeningRupees}
                  onChange={(e) => setNewOpeningRupees(e.target.value)}
                  className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-base font-medium text-slate-800">
                {labels.khata.billingCycleDayLabel}
              </span>
              <input
                type="number"
                min={1}
                max={28}
                step={1}
                value={newCycleDay}
                onChange={(e) => setNewCycleDay(e.target.value)}
                placeholder="e.g. 5"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
              />
            </label>

            <Button
              type="submit"
              disabled={isSavingCustomer}
              className="min-h-[48px] w-full text-base"
            >
              <UserPlus className="h-5 w-5" aria-hidden="true" />
              {isSavingCustomer ? "Saving..." : labels.khata.saveCustomer}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Customer Statement Drawer */}
      <Dialog
        open={selectedCustomer !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedCustomer(null);
            setStatementDetail(null);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          {selectedCustomer ? (
            <>
              <div className="space-y-2 pr-6">
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="text-xl font-bold text-slate-900">
                    {selectedCustomer.displayName}
                  </DialogTitle>
                  <RiskBadge tier={selectedCustomer.riskTier} locale={locale} />
                </div>
                <DialogDescription className="text-base text-slate-600 tabular-nums">
                  {labels.khata.statementTitle} · Balance ₹
                  {formatPaiseAsRupees(selectedCustomer.balancePaise)}
                  {selectedCustomer.oldestDueDate
                    ? ` · Oldest Due ${selectedCustomer.oldestDueDate}`
                    : ""}
                </DialogDescription>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={() => handleOpenPaymentModal(selectedCustomer)}
                  className="min-h-[48px] px-4 text-base"
                >
                  <CreditCard className="h-5 w-5" aria-hidden="true" />
                  {labels.khata.recordPayment}
                </Button>

                {selectedCustomer.phone ? (
                  <>
                    <a
                      href={`tel:${selectedCustomer.phone}`}
                      className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-base font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Phone className="h-5 w-5 text-emerald-700" aria-hidden="true" />
                      {labels.khata.callCustomer}
                    </a>
                    <a
                      href={`sms:${selectedCustomer.phone}?body=${encodeURIComponent(
                        buildSmsReminderBody(selectedCustomer, shopName)
                      )}`}
                      className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-base font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <MessageSquare className="h-5 w-5 text-amber-700" aria-hidden="true" />
                      {labels.khata.sendSmsReminder}
                    </a>
                  </>
                ) : null}
              </div>

              {isLoadingDetail ? (
                <p className="mt-4 text-base text-slate-500">Loading statement...</p>
              ) : statementDetail ? (
                <div className="mt-5 space-y-5">
                  <section className="space-y-2">
                    <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                      <BookOpen className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                      {labels.khata.ledgerHistory} ({statementDetail.entries.length})
                    </h3>
                    {statementDetail.entries.length === 0 ? (
                      <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-base text-slate-500">
                        No ledger entries yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                        {statementDetail.entries.map((entry) => (
                          <div
                            key={entry.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                          >
                            <div className="space-y-0.5">
                              <p className="text-base font-semibold text-slate-900">
                                {entry.entryType} · {entry.paymentMode}
                              </p>
                              <p className="text-sm text-slate-500">
                                {entry.entryDate}
                                {entry.billNumber ? ` · ${entry.billNumber}` : ""}
                                {entry.dueDate ? ` · Due ${entry.dueDate}` : ""}
                              </p>
                              {entry.note ? (
                                <p className="text-sm text-slate-600">{entry.note}</p>
                              ) : null}
                            </div>
                            <span
                              className={`text-base font-bold tabular-nums ${
                                entry.direction === "CREDIT"
                                  ? "text-emerald-700"
                                  : "text-amber-800"
                              }`}
                            >
                              {entry.direction === "CREDIT" ? "-" : "+"}₹
                              {formatPaiseAsRupees(entry.amountPaise)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="space-y-2">
                    <h3 className="text-base font-bold text-slate-900">
                      {labels.khata.recentInvoices} ({statementDetail.invoices.length})
                    </h3>
                    {statementDetail.invoices.length === 0 ? (
                      <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-base text-slate-500">
                        No recent bills linked yet.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {statementDetail.invoices.map((inv) => (
                          <div
                            key={inv.id}
                            className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-base font-bold text-slate-900">
                                {inv.billNumber}
                              </span>
                              <div className="flex items-center gap-2">
                                <span className="rounded-md bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-800">
                                  {inv.status}
                                </span>
                                {isAuthenticated && inv.status !== "VOIDED" ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() =>
                                      setVoidTargetInvoice({
                                        id: inv.id,
                                        billNumber: inv.billNumber,
                                        totalPaise: inv.totalPaise,
                                        items: inv.items.map((it) => ({
                                          id: it.id,
                                          productNameSnapshot: it.productNameSnapshot,
                                          unitLabelSnapshot: it.unitLabelSnapshot,
                                          qtyBase: it.qtyBase,
                                          qtyReturnedBase: it.qtyReturnedBase
                                        }))
                                      })
                                    }
                                    className="min-h-[48px] px-3 text-xs text-red-700 hover:bg-red-50"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                    Void / Return
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-4 text-sm text-slate-700 tabular-nums">
                              <span>Total: ₹{formatPaiseAsRupees(inv.totalPaise)}</span>
                              <span>Udhaar: ₹{formatPaiseAsRupees(inv.udhaarPaise)}</span>
                              <span>Date: {inv.businessDate}</span>
                            </div>
                            {inv.items.length > 0 ? (
                              <ul className="space-y-1 border-t border-slate-200 pt-2 text-sm text-slate-700">
                                {inv.items.map((it) => (
                                  <li key={it.id} className="flex justify-between tabular-nums">
                                    <span>
                                      {it.productNameSnapshot} ({it.qtyBase}{" "}
                                      {it.unitLabelSnapshot})
                                    </span>
                                    <span>₹{formatPaiseAsRupees(it.lineTotalPaise)}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              ) : null}
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Record Cash / UPI Payment Dialog */}
      <Dialog open={paymentOpen} onOpenChange={setPaymentOpen}>
        <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
          <DialogTitle className="text-xl font-bold text-slate-900">
            {labels.khata.recordPayment}
          </DialogTitle>
          <DialogDescription className="mt-1 text-base text-slate-600 tabular-nums">
            {selectedCustomer?.displayName} · Balance ₹
            {formatPaiseAsRupees(selectedCustomer?.balancePaise ?? 0)}
          </DialogDescription>

          {paymentError ? (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-red-300 bg-red-50 px-3 py-2.5 text-base font-medium text-red-800"
            >
              {paymentError}
            </div>
          ) : null}

          <form onSubmit={(e) => void handleSubmitPayment(e)} className="mt-4 space-y-4">
            <label className="block space-y-1">
              <span className="text-base font-medium text-slate-800">
                {labels.khata.cashReceivedLabel}
              </span>
              <input
                type="number"
                min={0}
                step="0.01"
                value={payCashRupees}
                onChange={(e) => setPayCashRupees(e.target.value)}
                className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-base font-medium text-slate-800">
                {labels.khata.upiReceivedLabel}
              </span>
              <input
                type="number"
                min={0}
                step="0.01"
                value={payUpiRupees}
                onChange={(e) => setPayUpiRupees(e.target.value)}
                className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
              />
            </label>

            {paymentQrUrl ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                  <QrCode className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>Scan UPI QR to Pay</span>
                </div>
                <img
                  src={paymentQrUrl}
                  alt="Khata Payment UPI QR"
                  className="h-40 w-40 rounded-lg border border-slate-200 bg-white"
                />
              </div>
            ) : null}

            <Button
              type="submit"
              disabled={isSavingPayment}
              className="min-h-[48px] w-full text-base"
            >
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              {isSavingPayment ? "Saving..." : labels.khata.submitPayment}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      <VoidInvoiceDialog
        open={voidTargetInvoice !== null}
        onOpenChange={(open) => {
          if (!open) setVoidTargetInvoice(null);
        }}
        initialInvoice={voidTargetInvoice}
        isAuthenticated={isAuthenticated}
        isOnline={isOnline}
        {...(shopId ? { shopId } : {})}
        onVoided={async () => {
          await loadCustomers();
          if (selectedCustomer) {
            await openCustomerStatement(selectedCustomer);
          }
          await onDataChanged?.();
          setNotice("Invoice void/return processed.");
        }}
      />
    </div>
  );
}

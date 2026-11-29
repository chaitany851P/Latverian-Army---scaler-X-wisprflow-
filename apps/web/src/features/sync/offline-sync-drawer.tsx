"use client";

import { formatPaiseAsRupees } from "@voicekhata/shared";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from "../../components/ui/dialog";
import { offlineCounterDb, type OfflinePendingDraft } from "../../lib/offline-db";
import { storeCacheDb, type PendingNonSaleMutation } from "../../lib/store-cache-db";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import {
  clearSyncedItems,
  discardSyncItem,
  retrySyncItem,
  runOfflineSync
} from "./sync-engine";

interface OfflineSyncDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shopId?: string;
  locale: AppLocale;
  isOnline: boolean;
  isAuthenticated: boolean;
  onSyncCompleted?: () => void;
}

type SyncBadgeKind = "pending" | "syncing" | "needs_attention" | "synced";

function resolveDraftStatus(row: OfflinePendingDraft): SyncBadgeKind {
  if (row.syncStatus) return row.syncStatus;
  return row.synced === 1 ? "synced" : "pending";
}

export function OfflineSyncDrawer({
  open,
  onOpenChange,
  shopId,
  locale,
  isOnline,
  isAuthenticated,
  onSyncCompleted
}: OfflineSyncDrawerProps) {
  const labels = getFeatureLabels(locale);
  const [drafts, setDrafts] = useState<OfflinePendingDraft[]>([]);
  const [mutations, setMutations] = useState<PendingNonSaleMutation[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastRunNotice, setLastRunNotice] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    const [allDrafts, allMutations] = await Promise.all([
      offlineCounterDb.pendingDrafts.orderBy("id").reverse().toArray(),
      shopId
        ? storeCacheDb.pendingNonSaleMutations
            .where("shopId")
            .equals(shopId)
            .reverse()
            .toArray()
        : Promise.resolve([] as PendingNonSaleMutation[])
    ]);
    const scopedDrafts = shopId
      ? allDrafts.filter((d) => !d.shopId || d.shopId === shopId)
      : allDrafts;
    setDrafts(scopedDrafts);
    setMutations(allMutations);
  }, [shopId]);

  useEffect(() => {
    if (open) {
      void loadQueue();
    }
  }, [open, loadQueue]);

  const handleSyncNow = async () => {
    setIsSyncing(true);
    setLastRunNotice(null);
    try {
      const summary = await runOfflineSync({
        ...(shopId ? { shopId } : {}),
        onProgress: () => {
          void loadQueue();
        }
      });
      await loadQueue();
      onSyncCompleted?.();

      if (summary.skippedReason === "unauthenticated") {
        setLastRunNotice("Sign in or complete 1-minute Store Setup to sync queued drafts to PostgreSQL.");
      } else if (summary.skippedReason === "offline") {
        setLastRunNotice("Device is offline. Queue will auto-sync as soon as connection returns.");
      } else {
        setLastRunNotice(
          `Synced ${summary.syncedDrafts} bills & ${summary.syncedMutations} updates. ${
            summary.needsAttentionCount > 0
              ? `${summary.needsAttentionCount} item(s) need attention.`
              : ""
          }`
        );
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRetry = async (source: "draft" | "mutation", id: number) => {
    await retrySyncItem(source, id);
    await loadQueue();
    if (isOnline && isAuthenticated) {
      await handleSyncNow();
    }
  };

  const handleDiscard = async (source: "draft" | "mutation", id: number) => {
    await discardSyncItem(source, id);
    await loadQueue();
    onSyncCompleted?.();
  };

  const handleClearSynced = async () => {
    await clearSyncedItems(shopId);
    await loadQueue();
    onSyncCompleted?.();
  };

  const renderStatusBadge = (status: SyncBadgeKind) => {
    switch (status) {
      case "synced":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.sync.syncedBadge}
          </span>
        );
      case "needs_attention":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-800">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.sync.needsAttentionBadge}
          </span>
        );
      case "syncing":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-800">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            {labels.sync.syncingBadge}
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.sync.pendingBadge}
          </span>
        );
    }
  };

  const hasSynced =
    drafts.some((d) => resolveDraftStatus(d) === "synced") ||
    mutations.some((m) => m.syncStatus === "synced");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogTitle className="text-xl font-bold text-slate-900">
          {labels.sync.drawerTitle}
        </DialogTitle>
        <DialogDescription className="mt-1 text-base text-slate-600">
          {labels.sync.drawerSubtitle}
        </DialogDescription>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-center gap-2 text-base font-medium">
            {isOnline ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <Wifi className="h-4 w-4" aria-hidden="true" />
                {labels.sync.onlineLabel}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-amber-700">
                <WifiOff className="h-4 w-4" aria-hidden="true" />
                {labels.sync.offlineLabel}
              </span>
            )}
            <span className="text-slate-400">·</span>
            <span className="text-sm text-slate-600">
              {isAuthenticated ? "Live Shop" : labels.sync.sandboxModeLabel}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {hasSynced ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleClearSynced()}
                className="min-h-[48px] px-4 text-sm"
              >
                {labels.sync.clearSynced}
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={isSyncing || !isOnline || !isAuthenticated}
              onClick={() => void handleSyncNow()}
              className="min-h-[48px] px-4 text-base"
            >
              <RefreshCw
                className={`h-4 w-4 ${isSyncing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {isSyncing ? labels.sync.syncing : labels.sync.syncNow}
            </Button>
          </div>
        </div>

        {lastRunNotice ? (
          <p className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800">
            {lastRunNotice}
          </p>
        ) : null}

        {drafts.length === 0 && mutations.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-300 p-6 text-center text-base text-slate-600">
            {labels.sync.emptyState}
          </div>
        ) : (
          <div className="mt-4 space-y-5">
            {mutations.length > 0 ? (
              <section className="space-y-2.5">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                  {labels.sync.mutationsSection} ({mutations.length})
                </h3>
                {mutations.map((mut) => {
                  const mutId = mut.id;
                  return (
                    <div
                      key={mut.id ?? mut.idempotencyKey}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-base font-semibold text-slate-900">{mut.label}</span>
                        {renderStatusBadge(mut.syncStatus)}
                      </div>
                      <p className="text-xs text-slate-500">
                        {mut.kind} · {new Date(mut.createdAt).toLocaleString("en-IN")}
                      </p>
                      {mut.lastError ? (
                        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
                          {mut.lastError}
                        </p>
                      ) : null}
                      {mut.syncStatus !== "synced" && mutId !== undefined ? (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {mut.syncStatus === "needs_attention" ? (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => void handleRetry("mutation", mutId)}
                              className="min-h-[48px] px-4 text-sm"
                            >
                              <RefreshCw className="h-4 w-4" aria-hidden="true" />
                              {labels.sync.retryButton}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void handleDiscard("mutation", mutId)}
                            className="min-h-[48px] px-4 text-sm text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            {labels.sync.discardButton}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </section>
            ) : null}

            {drafts.length > 0 ? (
              <section className="space-y-2.5">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                  {labels.sync.salesSection} ({drafts.length})
                </h3>
                {drafts.map((row) => {
                  const status = resolveDraftStatus(row);
                  const rowId = row.id;
                  return (
                    <div
                      key={row.id ?? row.idempotencyKey}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-semibold text-white">
                            {row.billNumber ?? `Draft #${row.id ?? "?"}`}
                          </span>
                          {row.customerName ? (
                            <span className="text-base font-semibold text-slate-900">
                              {row.customerName}
                            </span>
                          ) : null}
                        </div>
                        {renderStatusBadge(status)}
                      </div>

                      <p className="text-base text-slate-800">{row.rawTranscript}</p>

                      <div className="flex flex-wrap items-center gap-4 text-sm text-slate-600 tabular-nums">
                        <span>
                          Total: ₹{formatPaiseAsRupees(row.subtotalPaise ?? 0)}
                        </span>
                        {row.draft ? (
                          <span>
                            Udhaar: ₹{formatPaiseAsRupees(row.draft.paymentSplit.udhaarPaise)}
                          </span>
                        ) : null}
                        <span>{new Date(row.createdAt).toLocaleString("en-IN")}</span>
                      </div>

                      {row.lastError ? (
                        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
                          {row.lastError}
                        </p>
                      ) : null}

                      {status !== "synced" && rowId !== undefined ? (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {status === "needs_attention" ? (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => void handleRetry("draft", rowId)}
                              className="min-h-[48px] px-4 text-sm"
                            >
                              <RefreshCw className="h-4 w-4" aria-hidden="true" />
                              {labels.sync.retryButton}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void handleDiscard("draft", rowId)}
                            className="min-h-[48px] px-4 text-sm text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            {labels.sync.discardButton}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </section>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

import type { ReactNode } from "react";
import type { SandboxParseResult, SeedCustomer, StorePreset } from "@voicekhata/shared";
import type { GeneratedBill } from "../../lib/bill";
import type { AppLocale } from "../../messages/translations";

export interface CounterShopContext {
  shopId: string;
  shopName: string;
  preset: StorePreset;
  upiVpa?: string | null;
}

export interface QuickTapSkuInput {
  skuId: string;
  canonicalName: string;
  skuType: "packed" | "loose";
  unitLabel: string;
  baseMultiplier: number;
  sellPricePaise: number;
  gstPercent: number;
  quantityBaseToAdd?: number;
}

export interface CounterActiveCartBridge {
  activeCartId: string;
  transcript: string;
  dueDateIso: string;
  parsed: SandboxParseResult | null;
  selectedCustomer: SeedCustomer | null;
  isListening: boolean;
  isParsing: boolean;
  /** Safely adds/increments 1 SKU or custom base quantity into the active cart using exact integer paise math. */
  addQuickTapItem: (sku: QuickTapSkuInput) => void;
  /** Adjusts an existing cart item quantity in base units or removes it when reaching 0. */
  adjustCartItemQty?: (skuId: string, nextQtyBase: number) => void;
  /** Sends a spoken/text command through the voice parser pipeline for the active cart. */
  runVoiceText: (transcript: string) => Promise<void>;
  /** Clears or resets the active cart after confirmed API commit or offline queuing. */
  markCommittedAndReset: (notice: string) => void;
}

export interface CounterBenchSlots {
  quickTapCatalog?: (bridge: CounterActiveCartBridge) => ReactNode;
  customerRiskBanner?: (customer: SeedCustomer | null, udhaarPaise: number) => ReactNode;
  queryResultCard?: (bridge: CounterActiveCartBridge) => ReactNode;
  expenseConfirmCard?: (bridge: CounterActiveCartBridge) => ReactNode;
  commitActionButton?: (bridge: CounterActiveCartBridge) => ReactNode;
}

export interface CounterBenchProps {
  /** "embedded" hides the standalone header and outer Offline/Catalog tabs for the teammate shell. */
  mode?: "standalone" | "embedded";
  shopContext?: CounterShopContext;
  locale?: AppLocale;
  onLocaleChange?: (next: AppLocale) => void;
  onOfflineQueueChanged?: () => void;
  onCommitBill?: (bill: GeneratedBill, bridge: CounterActiveCartBridge) => Promise<void>;
  /** Optional catalog/customers synced from IndexedDB/Postgres for offline/custom-shop parsing. */
  injectedCatalogContext?: {
    catalog?: SandboxParseResult["candidateSkus"];
    customers?: SeedCustomer[];
  };
  slots?: CounterBenchSlots;
}

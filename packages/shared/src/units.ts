export type BaseUnit = "g" | "ml" | "pcs";
export type UnitCategory = "weight" | "volume" | "count";

export interface UnitDefinition {
  code: string;
  label: string;
  category: UnitCategory;
  baseUnit: BaseUnit;
  multiplierToBase: number;
}

export interface ProductUnitPresetView {
  id?: string;
  label: string;
  qtyBase: number;
  unitName: string;
  sortOrder?: number;
}

export interface QuickQuantityOption {
  label: string;
  qtyBase: number;
  unitName: string;
  pricePaise: number;
}

const WEIGHT_UNITS: UnitDefinition[] = [
  { code: "g", label: "g", category: "weight", baseUnit: "g", multiplierToBase: 1 },
  { code: "kg", label: "kg", category: "weight", baseUnit: "g", multiplierToBase: 1000 },
  { code: "quintal", label: "quintal", category: "weight", baseUnit: "g", multiplierToBase: 100000 }
];

const VOLUME_UNITS: UnitDefinition[] = [
  { code: "ml", label: "ml", category: "volume", baseUnit: "ml", multiplierToBase: 1 },
  { code: "litre", label: "L", category: "volume", baseUnit: "ml", multiplierToBase: 1000 }
];

const COUNT_UNITS: UnitDefinition[] = [
  { code: "pcs", label: "pcs", category: "count", baseUnit: "pcs", multiplierToBase: 1 },
  { code: "pack", label: "pack", category: "count", baseUnit: "pcs", multiplierToBase: 1 },
  { code: "dozen", label: "dozen", category: "count", baseUnit: "pcs", multiplierToBase: 12 }
];

const UNIT_ALIAS_MAP: Record<string, string> = {
  g: "g",
  gm: "g",
  gms: "g",
  gram: "g",
  grams: "g",
  kg: "kg",
  kgs: "kg",
  kilogram: "kg",
  kilograms: "kg",
  quintal: "quintal",
  ml: "ml",
  millilitre: "ml",
  milliliter: "ml",
  l: "litre",
  ltr: "litre",
  litre: "litre",
  litres: "litre",
  liter: "litre",
  liters: "litre",
  pc: "pcs",
  pcs: "pcs",
  piece: "pcs",
  pieces: "pcs",
  unit: "pcs",
  units: "pcs",
  pkt: "pack",
  pack: "pack",
  packs: "pack",
  packet: "pack",
  packets: "pack",
  bottle: "pack",
  box: "pack",
  pouch: "pack",
  bar: "pack",
  dozen: "dozen",
  doz: "dozen"
};

export function inferUnitCategory(baseUnit: BaseUnit): UnitCategory {
  if (baseUnit === "g") return "weight";
  if (baseUnit === "ml") return "volume";
  return "count";
}

export function getCompatibleUnits(baseUnit: BaseUnit, sellUnitName?: string, sellUnitBaseQty?: number): UnitDefinition[] {
  if (baseUnit === "g") {
    return WEIGHT_UNITS;
  }
  if (baseUnit === "ml") {
    return VOLUME_UNITS;
  }
  const normalizedSell = sellUnitName?.trim();
  const effectiveQty = sellUnitBaseQty && sellUnitBaseQty > 0 ? sellUnitBaseQty : 1;
  if (normalizedSell && !["pcs", "pc", "piece", "pieces", "pack", "dozen"].includes(normalizedSell.toLowerCase())) {
    return [
      { code: "sell_unit", label: normalizedSell, category: "count", baseUnit: "pcs", multiplierToBase: effectiveQty },
      ...COUNT_UNITS
    ];
  }
  return COUNT_UNITS.map((u) =>
    u.code === "pack" && effectiveQty > 1 ? { ...u, multiplierToBase: effectiveQty } : u
  );
}

export function convertQtyToBase(
  quantity: number,
  unitCode: string,
  productBaseUnit: BaseUnit,
  sellUnitBaseQty = 1
): number | null {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return null;
  }
  const rawCode = unitCode.trim().toLowerCase();
  if (rawCode === "sell_unit") {
    const qty = Math.round(quantity * Math.max(1, sellUnitBaseQty));
    return qty > 0 ? qty : null;
  }
  const canonical = UNIT_ALIAS_MAP[rawCode] ?? rawCode;
  const compatible = getCompatibleUnits(productBaseUnit, undefined, sellUnitBaseQty);
  const match = compatible.find((u) => u.code === canonical);
  if (!match) {
    // Allow "sell_unit" multiplier for pack/pcs when item is sold by custom pack
    if (productBaseUnit === "pcs") {
      const qty = Math.round(quantity * Math.max(1, canonical === "dozen" ? 12 : 1));
      return qty > 0 ? qty : null;
    }
    return null;
  }
  const converted = Math.round(quantity * match.multiplierToBase);
  return converted > 0 ? converted : null;
}

export function computeLinePricePaise(qtyBase: number, sellPricePaise: number, sellUnitBaseQty: number): number {
  const safeBase = Math.max(1, sellUnitBaseQty);
  return Math.max(0, Math.round((sellPricePaise * qtyBase) / safeBase));
}

export function formatBaseQty(
  qtyBase: number,
  baseUnit: BaseUnit,
  sellUnitName?: string,
  sellUnitBaseQty = 1
): string {
  const abs = Math.abs(qtyBase);
  const sign = qtyBase < 0 ? "-" : "";
  if (baseUnit === "g") {
    if (abs >= 1000) {
      const kg = Number((abs / 1000).toFixed(2));
      return `${sign}${kg} kg`;
    }
    return `${sign}${abs} g`;
  }
  if (baseUnit === "ml") {
    if (abs >= 1000) {
      const l = Number((abs / 1000).toFixed(2));
      return `${sign}${l} L`;
    }
    return `${sign}${abs} ml`;
  }
  const unitText = sellUnitName?.trim() || "pcs";
  if (sellUnitBaseQty > 1 && abs % sellUnitBaseQty === 0) {
    return `${sign}${abs / sellUnitBaseQty} ${unitText}`;
  }
  return `${sign}${abs} ${unitText}`;
}

export function buildDynamicQuickQuantities(product: {
  baseUnit: BaseUnit;
  skuType: "packed" | "loose";
  sellUnitName: string;
  sellUnitBaseQty: number;
  sellPricePaise: number;
  unitPresets?: ProductUnitPresetView[];
}): QuickQuantityOption[] {
  const safeSellBase = Math.max(1, product.sellUnitBaseQty);
  const explicitPresets = [...(product.unitPresets ?? [])].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
  );
  if (explicitPresets.length > 0) {
    return explicitPresets.map((preset) => ({
      label: preset.label,
      qtyBase: preset.qtyBase,
      unitName: preset.unitName,
      pricePaise: computeLinePricePaise(preset.qtyBase, product.sellPricePaise, safeSellBase)
    }));
  }

  if (product.skuType === "loose" && product.baseUnit === "g") {
    const baseOptions = [
      { label: "250 g", qtyBase: 250, unitName: "g" },
      { label: "500 g", qtyBase: 500, unitName: "g" },
      { label: "1 kg", qtyBase: 1000, unitName: "kg" },
      { label: "2 kg", qtyBase: 2000, unitName: "kg" },
      { label: "5 kg", qtyBase: 5000, unitName: "kg" }
    ];
    return baseOptions.map((opt) => ({
      ...opt,
      pricePaise: computeLinePricePaise(opt.qtyBase, product.sellPricePaise, safeSellBase)
    }));
  }

  if (product.skuType === "loose" && product.baseUnit === "ml") {
    const baseOptions = [
      { label: "250 ml", qtyBase: 250, unitName: "ml" },
      { label: "500 ml", qtyBase: 500, unitName: "ml" },
      { label: "1 L", qtyBase: 1000, unitName: "litre" },
      { label: "2 L", qtyBase: 2000, unitName: "litre" }
    ];
    return baseOptions.map((opt) => ({
      ...opt,
      pricePaise: computeLinePricePaise(opt.qtyBase, product.sellPricePaise, safeSellBase)
    }));
  }

  const labelUnit = product.sellUnitName.trim() || product.baseUnit;
  const multipliers = product.baseUnit === "pcs" && product.skuType === "loose" ? [1, 2, 6, 12] : [1, 2, 3, 5];
  return multipliers.map((m) => {
    const qtyBase = safeSellBase * m;
    return {
      label: `${m} ${labelUnit}`,
      qtyBase,
      unitName: labelUnit,
      pricePaise: computeLinePricePaise(qtyBase, product.sellPricePaise, safeSellBase)
    };
  });
}

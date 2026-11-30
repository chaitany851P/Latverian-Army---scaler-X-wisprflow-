import type { FeatureLabels } from "./feature-types";
import { EN_LABELS, HI_LABELS } from "./packs/en-hi";
import { GU_LABELS, MR_LABELS } from "./packs/gu-mr";
import { BN_LABELS, KN_LABELS, PA_LABELS } from "./packs/pa-bn-kn";
import { ML_LABELS, TA_LABELS, TE_LABELS } from "./packs/ta-te-ml";
import type { AppLocale } from "./translations";

export type { FeatureLabels } from "./feature-types";

export const FEATURE_TRANSLATIONS: Record<AppLocale, FeatureLabels> = {
  en: EN_LABELS,
  hi: HI_LABELS,
  gu: GU_LABELS,
  mr: MR_LABELS,
  pa: PA_LABELS,
  ta: TA_LABELS,
  te: TE_LABELS,
  ml: ML_LABELS,
  bn: BN_LABELS,
  kn: KN_LABELS
};

export function getFeatureLabels(locale: AppLocale): FeatureLabels {
  return FEATURE_TRANSLATIONS[locale] ?? FEATURE_TRANSLATIONS.en;
}

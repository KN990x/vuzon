import { useI18n } from '@vuzon/panel'
import type { ExtraCatalogues, MessageParams } from '@vuzon/panel'

import { cloudEn } from './cloud.en'
import type { CloudKey } from './cloud.en'
import { cloudEs } from './cloud.es'

export type { CloudKey }

/** Extra catalogues for `I18nProvider` (outside components: stable reference). */
export const cloudCatalogues: ExtraCatalogues = { en: cloudEn, es: cloudEs }

/** The panel translator plus `tc`, typed with the hosted service's keys. */
export function useCloudI18n() {
  const i18n = useI18n()
  const tc = (key: CloudKey, params?: MessageParams): string => i18n.tRaw(key, params) ?? cloudEn[key]
  return { ...i18n, tc }
}

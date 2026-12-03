/**
 * @vuzon/panel: vuzon's Email Routing panel UI, as React components shipped as TSX source
 * (no build step: the host's bundler compiles it, and its TypeScript checks it).
 *
 * The host provides the data (`PanelApi`, or `createHttpPanelApi` over the HTTP contract
 * of @vuzon/core), the profile and its own chrome (`DashboardSlots`), and wraps the tree in
 * `I18nProvider`. Styles: see theme.css.
 */
export { Dashboard } from './Dashboard';
export type { DashboardHandle, DashboardProps, DashboardSlots, PanelProfile } from './Dashboard';

export { createHttpPanelApi } from './lib/panel-api';
export type { PanelApi } from './lib/panel-api';
export { ApiError, apiRequest, UnauthorizedError } from './lib/api';
// The panel's own reading of a destination's `verified` field (checked against core's
// verified-status-cases.json), for host screens that wait on a destination.
export { isVerifiedStatus } from './lib/verification';
export type {
  CatchAllPatch,
  Destination,
  Profile,
  Rule,
  RuleAction,
  RuleActionInput,
  RuleMatcher,
  RulePatch,
} from './lib/types';

export { I18nProvider } from './i18n/I18nProvider';
export { I18nContext, useI18n } from './i18n/context';
export type { I18nValue } from './i18n/context';
export { translateApiError } from './i18n/api-errors';
export { createTranslator, DEFAULT_LOCALE, LOCALES } from './i18n/locale';
export type { ExtraCatalogues, Locale, MessageParams, Translator } from './i18n/locale';
export { en } from './i18n/en';
export type { MessageKey, Messages } from './i18n/en';
export { es } from './i18n/es';

// Building blocks for the host's own screens (login, setup, account), so they match.
export type { AccountMenuItem } from './components/AccountMenu';
// Row style of the header menus, so a host's own menu (a zone switcher) matches them.
export { menuItemClass } from './components/primitives';
// The language rows of the panel's menus, for a host's own language picker.
export { LanguageOptions } from './components/LanguageOptions';
export { useLocaleLabel } from './i18n/locale-label';
export { PanelSkeleton } from './components/PanelSkeleton';
export { ConfirmDialog } from './components/ConfirmDialog';
export type { ConfirmRequest } from './components/ConfirmDialog';
export { ErrorBoundary } from './components/ErrorBoundary';
export { LanguageMenu } from './components/LanguageMenu';
export {
  authFieldClass,
  fieldLabelClass,
  formErrorClass,
  GitHubIcon,
  iconButtonClass,
  pillButtonClass,
  VuzonMark,
} from './components/primitives';
export { useDialog } from './lib/use-dialog';
export { useMenu } from './lib/use-menu';

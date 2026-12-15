import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { skResources } from '../locales/sk';

/** Initialises the shared i18next instance with Slovak (`sk`) as the default language. */
void i18next.use(initReactI18next).init({
  lng: 'sk',
  fallbackLng: 'sk',
  defaultNS: 'common',
  ns: Object.keys(skResources),
  resources: {
    sk: skResources,
  },
  returnNull: false,
  interpolation: {
    escapeValue: false,
  },
});

type ErrorTranslationKey = keyof typeof skResources.errors;

/**
 * Translates a machine-readable server error code into Slovak user-facing copy (I18N-001 AC3).
 * Unknown codes fall back to `errors:INTERNAL_ERROR` so raw codes are never shown to users.
 */
export function translateErrorCode(code: string): string {
  if (code in skResources.errors) {
    return i18next.t(code as ErrorTranslationKey, { ns: 'errors' });
  }
  return i18next.t('INTERNAL_ERROR', { ns: 'errors' });
}

export default i18next;

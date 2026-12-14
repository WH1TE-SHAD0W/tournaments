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

export default i18next;

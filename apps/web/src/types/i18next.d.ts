import 'i18next';
import type { skResources } from '../locales/sk';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    resources: typeof skResources;
    returnNull: false;
  }
}

import { labelsSk, type ExportLabels } from './labels.sk.js';

export type { ExportLabels };

/** Language of the first event is Slovak only (I18N-001); add a language by adding its labels file here. */
export const exportLabels: Record<string, ExportLabels> = { sk: labelsSk };
export const defaultExportLanguage = 'sk';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const webSrcDir = path.resolve(__dirname, '../src');
const localesDir = path.resolve(webSrcDir, 'locales/sk');

function loadLocales() {
  const keys = new Set();
  if (!fs.existsSync(localesDir)) {
    console.error(`Locales directory not found: ${localesDir}`);
    process.exit(1);
  }

  function readDir(dir, prefix = '') {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        readDir(fullPath, prefix ? `${prefix}.${entry.name}` : entry.name);
      } else if (entry.isFile() && entry.name.endsWith('.json')) {
        const namespace = entry.name.replace(/\.json$/, '');
        const content = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        function flatten(obj, currentKey) {
          for (const k of Object.keys(obj)) {
            const val = obj[k];
            const fullKey = currentKey ? `${currentKey}.${k}` : k;
            if (val && typeof val === 'object' && !Array.isArray(val)) {
              flatten(val, fullKey);
            } else {
              keys.add(fullKey);
              keys.add(`${namespace}:${fullKey}`);
              if (namespace === 'common') {
                keys.add(k);
              }
            }
          }
        }
        flatten(content, '');
      }
    }
  }

  readDir(localesDir);
  return keys;
}

function scanFiles(dir, callback) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'locales' || entry.name === '__tests__') continue;
      scanFiles(fullPath, callback);
    } else if (entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name)) {
      if (entry.name.endsWith('.test.tsx') || entry.name.endsWith('.test.ts')) continue;
      callback(fullPath);
    }
  }
}

function main() {
  const localeKeys = loadLocales();
  const missingKeys = new Set();
  // Regex to match t('key') or t("key") or i18next.t('key') etc.
  const tRegex = /\b(?:t|i18next\.t)\(\s*['"]([^'"]+)['"]\s*[),]/g;

  scanFiles(webSrcDir, (filePath) => {
    const code = fs.readFileSync(filePath, 'utf8');
    let match;
    while ((match = tRegex.exec(code)) !== null) {
      const key = match[1];
      if (!localeKeys.has(key)) {
        missingKeys.add(`${path.relative(webSrcDir, filePath)}: ${key}`);
      }
    }
  });

  if (missingKeys.size > 0) {
    console.error('Error: Found translation keys used in code that are missing from apps/web/src/locales/sk/:');
    for (const mk of missingKeys) {
      console.error(`  - ${mk}`);
    }
    process.exit(1);
  } else {
    console.log('All translation keys verified successfully against locales/sk/.');
  }
}

main();

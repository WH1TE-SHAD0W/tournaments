import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Checks the Slovak translation files against the code, both ways (I18N-001):
 * 1. every key the code uses exists in `src/locales/sk/`;
 * 2. every key in `src/locales/sk/*.json` is used by some source file, or is listed in
 *    `scripts/i18n-runtime-keys.json` (keys built at run time or read outside `apps/web/src`).
 *
 * A key counts as used when a string literal in the code equals it (with or without its namespace,
 * and without a plural suffix), when a literal names its parent (`'setup.pin'` used as a prefix),
 * or when a template literal with a static start matches it (`` t(`status.${s}`) ``).
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webSrcDir = path.resolve(__dirname, '../src');
const localesDir = path.resolve(webSrcDir, 'locales/sk');
const allowFile = path.resolve(__dirname, 'i18n-runtime-keys.json');

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

/** Every leaf key of every `<namespace>.json` in `dir`, as `{ ns, key }`. */
export function loadLocaleKeys(dir) {
  if (!fs.existsSync(dir)) throw new Error(`Locales directory not found: ${dir}`);
  const keys = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const ns = name.replace(/\.json$/, '');
    const walk = (obj, prefix) => {
      for (const [k, val] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (val && typeof val === 'object' && !Array.isArray(val)) walk(val, key);
        else keys.push({ ns, key });
      }
    };
    walk(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')), '');
  }
  return keys;
}

/** The source files under `dir` (no locales, no tests). */
export function sourceFiles(dir) {
  const files = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'locales' || entry.name === '__tests__') continue;
        walk(full);
      } else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        files.push(full);
      }
    }
  };
  walk(dir);
  return files;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The string literals and the template-literal patterns in `code`. */
export function collectUsage(code, usage = { literals: new Set(), templates: [] }) {
  for (const m of code.matchAll(/(['"])((?:\\.|(?!\1)[^\\\n])*)\1/g)) usage.literals.add(m[2]);
  for (const m of code.matchAll(/`((?:\\.|[^`\\])*)`/g)) {
    if (!m[1].includes('${')) {
      usage.literals.add(m[1]);
      continue;
    }
    const parts = m[1].split(/\$\{[^}]*\}/);
    // A template without a static start (`${prefix}.title`) is covered by its prefix literal instead.
    if (!parts[0]) continue;
    usage.templates.push(new RegExp(`^${parts.map(escapeRe).join('.+')}$`));
  }
  return usage;
}

/** `pattern` is `<ns>:<key>` with `*` for any characters. */
const allowRe = (pattern) => new RegExp(`^${pattern.split('*').map(escapeRe).join('.*')}$`);

/** The keys of `keys` that `usage` never reaches and `allow` does not list, as `<ns>:<key>`. */
export function findUnused(keys, usage, allow = []) {
  const allowed = allow.map((a) => allowRe(a.key));
  const literals = [...usage.literals];
  return keys
    .filter(({ ns, key }) => {
      const full = `${ns}:${key}`;
      if (allowed.some((re) => re.test(full))) return false;
      const base = key.replace(PLURAL_SUFFIX, '');
      const candidates = [key, base, `${ns}:${key}`, `${ns}:${base}`];
      if (candidates.some((c) => usage.literals.has(c) || usage.templates.some((re) => re.test(c)))) return false;
      // A literal naming a parent subtree (it contains a dot, so not a lone word) marks the subtree.
      return !literals.some((l) => l.includes('.') && candidates.some((c) => c.startsWith(`${l}.`)));
    })
    .map(({ ns, key }) => `${ns}:${key}`);
}

/** The keys the code calls with `t('…')` that the locale files lack, as `<file>: <key>`. */
export function findMissing(keys, files, baseDir) {
  const known = new Set();
  for (const { ns, key: leaf } of keys) {
    // i18next resolves `t('x', { count })` to `x_one`, `x_few`, …, so the plural base counts as present.
    for (const key of new Set([leaf, leaf.replace(PLURAL_SUFFIX, '')])) {
      known.add(key);
      known.add(`${ns}:${key}`);
      if (ns === 'common') known.add(key.split('.').pop());
    }
  }
  const missing = new Set();
  const tRegex = /\b(?:t|i18next\.t)\(\s*['"]([^'"]+)['"]\s*[),]/g;
  for (const file of files) {
    const code = fs.readFileSync(file, 'utf8');
    for (const m of code.matchAll(tRegex)) {
      if (!known.has(m[1])) missing.add(`${path.relative(baseDir, file)}: ${m[1]}`);
    }
  }
  return [...missing];
}

export function main({ srcDir = webSrcDir, locDir = localesDir, allowPath = allowFile } = {}) {
  const keys = loadLocaleKeys(locDir);
  const files = sourceFiles(srcDir);
  const allow = fs.existsSync(allowPath) ? JSON.parse(fs.readFileSync(allowPath, 'utf8')) : [];
  const usage = { literals: new Set(), templates: [] };
  for (const file of files) collectUsage(fs.readFileSync(file, 'utf8'), usage);

  const missing = findMissing(keys, files, srcDir);
  const unused = findUnused(keys, usage, allow);
  const errors = [];
  if (missing.length) {
    errors.push('Error: Found translation keys used in code that are missing from apps/web/src/locales/sk/:');
    for (const k of missing) errors.push(`  - ${k}`);
  }
  if (unused.length) {
    errors.push(
      'Error: Found translation keys in apps/web/src/locales/sk/ that no source file uses. Remove them, or list a key ' +
        'built at run time in apps/web/scripts/i18n-runtime-keys.json with the reason:',
    );
    for (const k of unused) errors.push(`  - ${k}`);
  }
  return { ok: errors.length === 0, errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { ok, errors } = main();
  if (!ok) {
    for (const line of errors) console.error(line);
    process.exit(1);
  }
  console.log('All translation keys verified successfully against locales/sk/ (none missing, none unused).');
}

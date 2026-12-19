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
 * or when a template literal with a static start matches it (`` t(`status.${s}`) ``). A bare key
 * counts only in a file that reads its namespace, or in a helper file that names no namespace.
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

/**
 * The namespaces a file reads (`useTranslation('ns')`, `useTranslation(['a', 'b'])`, `getFixedT(lng, 'ns')`,
 * `{ ns: 'ns' }`), plus `common`, the default namespace. `null` when it names none: a helper that gets `t`
 * from its caller, whose literals may belong to any namespace.
 */
export function fileNamespaces(code) {
  const found = new Set();
  const quoted = /['"]([\w-]+)['"]/g;
  for (const m of code.matchAll(/useTranslation\(\s*\[([^\]]*)\]/g)) for (const q of m[1].matchAll(quoted)) found.add(q[1]);
  for (const m of code.matchAll(/useTranslation\(\s*['"]([\w-]+)['"]/g)) found.add(m[1]);
  for (const m of code.matchAll(/getFixedT\([^,)]*,\s*['"]([\w-]+)['"]/g)) found.add(m[1]);
  for (const m of code.matchAll(/\bns:\s*['"]([\w-]+)['"]/g)) found.add(m[1]);
  if (found.size === 0 && !/useTranslation\(\s*\)/.test(code)) return null;
  found.add('common');
  return found;
}

/**
 * The string literals and template-literal patterns of one file, with the namespaces they can belong to.
 * Block comments and whole-line `//` comments are dropped first, so an apostrophe in prose cannot pair
 * with a real quote.
 */
export function collectUsage(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const usage = { namespaces: fileNamespaces(code), literals: new Set(), templates: [] };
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

/** Does one file's `usage` reach any of `candidates`? */
function reaches(usage, candidates) {
  if (candidates.some((c) => usage.literals.has(c) || usage.templates.some((re) => re.test(c)))) return true;
  // A literal naming a parent subtree (it contains a dot, so not a lone word) marks the subtree.
  for (const l of usage.literals) {
    if (l.includes('.') && candidates.some((c) => c.startsWith(`${l}.`))) return true;
  }
  return false;
}

/**
 * The keys of `keys` that no file's usage reaches and `allow` does not list, as `<ns>:<key>`. A bare key counts
 * only in a file that reads its namespace (or names none); `<ns>:<key>` counts in any file.
 */
export function findUnused(keys, usages, allow = []) {
  const allowed = allow.map((a) => allowRe(a.key));
  return keys
    .filter(({ ns, key }) => {
      if (allowed.some((re) => re.test(`${ns}:${key}`))) return false;
      const base = key.replace(PLURAL_SUFFIX, '');
      const bare = [...new Set([key, base])];
      const prefixed = bare.map((k) => `${ns}:${k}`);
      return !usages.some((u) => reaches(u, prefixed) || ((u.namespaces === null || u.namespaces.has(ns)) && reaches(u, bare)));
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
  const usages = files.map((file) => collectUsage(fs.readFileSync(file, 'utf8')));

  const missing = findMissing(keys, files, srcDir);
  const unused = findUnused(keys, usages, allow);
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

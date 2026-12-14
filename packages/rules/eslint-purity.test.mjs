import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../..');
const RULES_SRC_FILE = join(REPO_ROOT, 'packages', 'rules', 'src', '__purity-check__.ts');
const SERVER_SRC_FILE = join(REPO_ROOT, 'apps', 'server', 'src', '__purity-check__.ts');

const eslint = new ESLint({ cwd: REPO_ROOT });

async function lintRuleSource(code, filePath = RULES_SRC_FILE) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages;
}

test('PLT-009 AC1: packages/rules/src rejects Date.now()', async () => {
  const messages = await lintRuleSource('export const now = (): number => Date.now();\n');
  assert.ok(
    messages.some((m) => m.ruleId === 'no-restricted-syntax' && m.severity === 2),
    `Expected no-restricted-syntax error, got: ${JSON.stringify(messages)}`,
  );
});

test('PLT-009 AC1: packages/rules/src rejects new Date() and Date()', async () => {
  const newDateMessages = await lintRuleSource('export const d = (): Date => new Date();\n');
  assert.ok(
    newDateMessages.some((m) => m.ruleId === 'no-restricted-syntax' && m.severity === 2),
    `Expected no-restricted-syntax error for new Date(), got: ${JSON.stringify(newDateMessages)}`,
  );

  const callDateMessages = await lintRuleSource('export const s = (): string => Date();\n');
  assert.ok(
    callDateMessages.some((m) => m.ruleId === 'no-restricted-syntax' && m.severity === 2),
    `Expected no-restricted-syntax error for Date(), got: ${JSON.stringify(callDateMessages)}`,
  );
});

test('PLT-009 AC1: packages/rules/src rejects Math.random()', async () => {
  const messages = await lintRuleSource('export const roll = (): number => Math.random();\n');
  assert.ok(
    messages.some((m) => m.ruleId === 'no-restricted-syntax' && m.severity === 2),
    `Expected no-restricted-syntax error, got: ${JSON.stringify(messages)}`,
  );
});

test('PLT-009 AC1: packages/rules/src rejects fetch(...) and runtime globals', async () => {
  const fetchMessages = await lintRuleSource(
    "export const ping = (): Promise<Response> => fetch('https://example.test');\n",
  );
  assert.ok(
    fetchMessages.some((m) => m.ruleId === 'no-restricted-globals' && m.severity === 2),
    `Expected no-restricted-globals error for fetch, got: ${JSON.stringify(fetchMessages)}`,
  );

  const consoleMessages = await lintRuleSource(
    'export const log = (msg: string): void => console.log(msg);\n',
  );
  assert.ok(
    consoleMessages.some((m) => m.ruleId === 'no-restricted-globals' && m.severity === 2),
    `Expected no-restricted-globals error for console, got: ${JSON.stringify(consoleMessages)}`,
  );
});

test('PLT-009 AC1: packages/rules/src rejects node:* and Node I/O imports', async () => {
  const nodeBuiltinMessages = await lintRuleSource(
    "import fs from 'node:fs';\nexport const exists = (p: string): boolean => fs.existsSync(p);\n",
  );
  assert.ok(
    nodeBuiltinMessages.some((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
    `Expected no-restricted-imports error for node:fs, got: ${JSON.stringify(nodeBuiltinMessages)}`,
  );

  const bareNodeMessages = await lintRuleSource(
    "import path from 'path';\nexport const base = (p: string): string => path.basename(p);\n",
  );
  assert.ok(
    bareNodeMessages.some((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
    `Expected no-restricted-imports error for path, got: ${JSON.stringify(bareNodeMessages)}`,
  );
});

test('PLT-009 AC1: packages/rules/src passes pure functions with injected clock and rng', async () => {
  const pureCode = [
    'export function pickSeeded(',
    '  items: readonly string[],',
    '  nextRandom: () => number,',
    '  nowMs: number,',
    '): { item: string; at: number } {',
    '  const index = Math.floor(nextRandom() * items.length);',
    '  return { item: items[index] ?? "", at: nowMs };',
    '}',
    '',
  ].join('\n');
  const messages = await lintRuleSource(pureCode);
  assert.deepEqual(messages, []);
});

test('PLT-009 AC1: apps/server allows Node I/O imports and Date.now()', async () => {
  const serverCode = [
    "import { readFileSync } from 'node:fs';",
    'export function readStamp(path: string): { size: number; at: number } {',
    '  return { size: readFileSync(path).length, at: Date.now() };',
    '}',
    '',
  ].join('\n');
  const messages = await lintRuleSource(serverCode, SERVER_SRC_FILE);
  assert.deepEqual(messages, []);
});

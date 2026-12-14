import assert from 'node:assert/strict';
import test from 'node:test';
import i18n from './i18n';

test('I18N-001 AC1: i18n defaults to Slovak and resolves strings from locales/sk', () => {
  assert.equal(i18n.language, 'sk');
  assert.deepEqual(i18n.options.fallbackLng, ['sk']);
  assert.equal(i18n.options.defaultNS, 'common');
  assert.equal(i18n.t('app.title'), 'Turnaj v stolnom tenise');
  assert.equal(i18n.t('common:terms.match'), 'Zápas');
  assert.equal(i18n.t('actions.back'), 'Späť');
  assert.equal(i18n.hasResourceBundle('sk', 'common'), true);
  assert.equal(i18n.hasResourceBundle('sk', 'registration'), true);
});

// Compile-time guard: missing keys and unknown namespaces must fail `tsc --noEmit`.
// eslint-disable-next-line no-constant-condition
if (false) {
  // @ts-expect-error missing key in default namespace must fail typecheck
  void i18n.t('nonexistent.key');
  // @ts-expect-error missing key in feature namespace must fail typecheck
  void i18n.t('registration:nonexistent');
  // @ts-expect-error unknown namespace must fail typecheck
  void i18n.t('unknown:key');
}

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../../lib/logger.js';
import { createRegisterFromEnv, parseRegisterEnv, usesRealRegister } from '../register-env.js';

const root = resolve(fileURLToPath(new URL('../../../../../../', import.meta.url)));
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');

describe('the settings of the register', () => {
  it('DET-001 AC6: only a production server without SSTZ_REGISTER=fake asks the real register', () => {
    const real = (NODE_ENV: string, SSTZ_REGISTER?: string) => usesRealRegister({ ...parseRegisterEnv({ SSTZ_REGISTER }), NODE_ENV });
    expect(real('production')).toBe(true);
    expect(real('production', '')).toBe(true); // Compose passes an unset variable as empty text
    expect(real('production', ' fake ')).toBe(false);
    for (const env of ['development', 'test']) expect(real(env)).toBe(false);
  });

  it('DET-001 AC6: every server but a production one without the setting gets the fake register and sends nothing', async () => {
    const sent: string[] = [];
    const spy = (async (url: string) => {
      sent.push(url);
      return new Response('', { status: 403 });
    }) as unknown as typeof fetch;
    const register = (NODE_ENV: string, SSTZ_REGISTER?: string) =>
      createRegisterFromEnv({ ...parseRegisterEnv({ SSTZ_REGISTER }), NODE_ENV }, { logger: createLogger(() => undefined), fetch: spy });
    for (const fake of [register('production', 'fake'), register('development'), register('test')]) {
      expect(await fake.search({ term: 'hruska', menOnly: false })).toMatchObject({ foundCount: 1 });
    }
    expect(sent).toEqual([]);
    await expect(register('production').search({ term: 'hruska', menOnly: false })).rejects.toMatchObject({ reason: 'REFUSED' });
    expect(sent).toEqual(['https://www.sstz.sk/hraci']);
  });

  it('DET-001 AC6: the server checks the settings when it starts', () => {
    expect(read('apps/server/src/index.ts')).toContain('\n  registerEnv = { ...parseRegisterEnv(), NODE_ENV: env.NODE_ENV };\n} catch');
  });

  it('DET-001 AC6: any other value stops the start and names the variable, never the value', () => {
    for (const wrong of ['Fake', 'true', 'off', 'https://example.test']) {
      expect(() => parseRegisterEnv({ SSTZ_REGISTER: wrong })).toThrow(/SSTZ_REGISTER/);
      expect(() => parseRegisterEnv({ SSTZ_REGISTER: wrong })).not.toThrow(new RegExp(wrong));
    }
  });

  it('DET-002 AC3: an answer is valid for 7 days unless the configuration says 1 to 30', () => {
    expect(parseRegisterEnv({}).SSTZ_CACHE_DAYS).toBe(7);
    expect(parseRegisterEnv({ SSTZ_CACHE_DAYS: '' }).SSTZ_CACHE_DAYS).toBe(7);
    expect(parseRegisterEnv({ SSTZ_CACHE_DAYS: '14' }).SSTZ_CACHE_DAYS).toBe(14);
    for (const wrong of ['0', '31', '1.5', 'week']) expect(() => parseRegisterEnv({ SSTZ_CACHE_DAYS: wrong })).toThrow(/SSTZ_CACHE_DAYS/);
  });

  it.each(['compose/compose.yml', 'compose/production.yml', 'compose/staging.yml', 'compose/cluster/cluster.yml'])(
    'DET-001 AC6, DET-002 AC3: %s passes both settings to the app as optional',
    (file) => {
      for (const name of ['SSTZ_REGISTER', 'SSTZ_CACHE_DAYS']) expect(read(file)).toContain(`      ${name}: \${${name}:-}\n`);
    },
  );

  it.each(['.env.example', 'compose/.env.example', 'compose/cluster/prod.env.example'])('DET-001 AC6: %s lists both settings empty', (file) => {
    expect(read(file)).toMatch(/^(# )?SSTZ_REGISTER=\n(# )?SSTZ_CACHE_DAYS=$/m);
  });
});

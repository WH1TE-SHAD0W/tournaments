import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, transformWithEsbuild, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { tanstackRouter } from '@tanstack/router-plugin/vite';

const WORKER_FILE = 'sw.js';

/** Every file under `dir`, as `/`-separated paths relative to it. */
function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path, `${prefix}${name}/`) : [`${prefix}${name}`];
  });
}

/**
 * Builds `/sw.js` from `src/sw.ts` (PLT-010 AC2, #196): the worker gets this build's shell (the page,
 * JS, CSS, fonts, icons, manifest) and a version taken from those files' contents, so a new build
 * always installs a new cache and drops the old one. Build only: no worker in dev or in tests.
 */
export function shellWorker(): Plugin {
  let publicDir = '';
  return {
    name: 'rally-shell-worker',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    async generateBundle(_options, bundle) {
      const contents = new Map<string, string | Uint8Array>();
      for (const [fileName, item] of Object.entries(bundle)) {
        if (fileName.endsWith('.map') || fileName === WORKER_FILE) continue;
        contents.set(fileName, item.type === 'chunk' ? item.code : item.source);
      }
      if (publicDir) {
        for (const fileName of listFiles(publicDir)) {
          if (fileName === WORKER_FILE || fileName.startsWith('.')) continue;
          contents.set(fileName, readFileSync(join(publicDir, fileName)));
        }
      }
      const names = [...contents.keys()].sort();
      const hash = createHash('sha256');
      for (const name of names) hash.update(name).update('\0').update(contents.get(name)!).update('\0');
      const shell = { version: hash.digest('hex').slice(0, 16), files: names.map((n) => `/${n}`) };

      const source = readFileSync(fileURLToPath(new URL('./src/sw.ts', import.meta.url)), 'utf8');
      const { code } = await transformWithEsbuild(source, 'sw.ts', { format: 'iife', target: 'es2020' });
      this.emitFile({
        type: 'asset',
        fileName: WORKER_FILE,
        source: `self.__SHELL__ = ${JSON.stringify(shell)};\n${code}`,
      });
    },
  };
}

export default defineConfig({
  plugins: [
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
    }),
    react(),
    shellWorker(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/ws': {
        target: 'http://localhost:3000',
        ws: true,
      },
    },
  },
});

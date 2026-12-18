import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

let port = '3000';
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg.startsWith('--port=')) {
    port = arg.slice('--port='.length) || '3000';
  } else if ((arg === '--port' || arg === '-p') && args[i + 1]) {
    port = args[i + 1];
    i++;
  }
}

// Clear any stale lockfile left behind after container restarts
const lockFile = path.resolve(process.cwd(), '.next', 'dev', 'lock');
try {
  if (fs.existsSync(lockFile)) {
    fs.unlinkSync(lockFile);
  }
} catch {
  // Ignore if lockfile is held or inaccessible
}

const nextBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'next');
const child = spawn(nextBin, ['dev', '-p', port, '-H', '0.0.0.0'], {
  stdio: 'inherit',
  env: { ...process.env, PORT: port, NEXT_TELEMETRY_DISABLED: '1' },
});

const forwardSignal = (signal) => {
  if (!child.killed) {
    child.kill(signal);
  }
};

process.on('SIGINT', () => forwardSignal('SIGINT'));
process.on('SIGTERM', () => forwardSignal('SIGTERM'));

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});

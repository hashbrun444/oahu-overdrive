import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const wrangler = 'node_modules/wrangler/bin/wrangler.js';
const vite = 'node_modules/vite/bin/vite.js';
const apiOnly = process.argv.includes('--api-only');
const localVars = new URL('../.dev.vars', import.meta.url);

if (!existsSync(localVars)) {
  writeFileSync(localVars, 'SCORE_SECRET=' + randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
}
chmodSync(localVars, 0o600);
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const migrated = spawnSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'DB', '--local'], { cwd, env, stdio: 'inherit' });
if (migrated.status !== 0) process.exit(migrated.status || 1);
const children = [
  spawn(process.execPath, [wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', '8787', '--inspector-port', '0'], { cwd, env, stdio: 'inherit' }),
];
if (!apiOnly) children.push(spawn(process.execPath, [vite], { cwd, env, stdio: 'inherit' }));
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
}
for (const child of children) {
  child.on('exit', code => stop(code ?? 0));
  child.on('error', error => { console.error(error.message); stop(1); });
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

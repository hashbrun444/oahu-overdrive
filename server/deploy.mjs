import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const wrangler = 'node_modules/wrangler/bin/wrangler.js';
const configPath = '.wrangler.deploy.json';
const stateFile = '.wrangler/production.json';
const [originArg, nameArg] = process.argv.slice(2);
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: '.wrangler/logs' };

function run(args, { capture = false, config = configPath, allowFailure = false } = {}) {
  const invocation = [wrangler, ...args, '--config', config];
  const result = spawnSync(process.execPath, invocation, {
    cwd, env, encoding: 'utf8', stdio: capture ? ['inherit', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFailure) throw new Error(result.stderr?.trim() || 'Wrangler exited with status ' + result.status);
  return result;
}

function loadConfig(path) { return JSON.parse(readFileSync(resolve(cwd, path), 'utf8')); }

async function deploy() {
  if (!originArg || !nameArg) throw new Error('Usage: npm run deploy:leaderboard -- https://OWNER.github.io WORKER-NAME');
  const url = new URL(originArg);
  if (url.protocol !== 'https:' || url.origin !== originArg || !/^[a-z][a-z0-9-]{2,43}$/.test(nameArg)) {
    throw new Error('Use a bare HTTPS origin and a lowercase Worker name.');
  }
  const [origin, name] = [url.origin, nameArg];
  const accountConfig = 'wrangler.jsonc';
  const existing = () => JSON.parse(run(['d1', 'list', '--json'], { capture: true, config: accountConfig }).stdout);
  let database = existing().find(db => db.name === name);
  if (!database) {
    run(['d1', 'create', name], { config: accountConfig });
    database = existing().find(db => db.name === name);
  }
  if (!database?.uuid) throw new Error('Unable to confirm the production D1 database.');
  const production = loadConfig(accountConfig);
  production.name = name;
  production.workers_dev = true;
  production.preview_urls = false;
  production.vars.ALLOWED_ORIGINS = origin;
  production.d1_databases[0].database_name = name;
  production.d1_databases[0].database_id = database.uuid;
  writeFileSync(resolve(cwd, configPath), JSON.stringify(production, null, 2) + '\n');
  run(['d1', 'migrations', 'apply', 'DB', '--remote']);

  const localState = existsSync(resolve(cwd, stateFile)) ? loadConfig(stateFile) : null;
  const secrets = run(['secret', 'list', '--format', 'json'], { capture: true, allowFailure: true });
  const missingWorker = /\[code:\s*(?:10007|10090)\]|worker.*(?:does not exist|was not found)|could not find.*(?:worker|script)/i.test(secrets.stderr);
  if (secrets.status !== 0 && !missingWorker) throw new Error(secrets.stderr.trim() || 'Unable to check Worker secrets.');
  const knownSecret = secrets.status === 0 && JSON.parse(secrets.stdout).some(secret => secret.name === 'SCORE_SECRET');
  let temporary;
  try {
    const args = ['deploy', '--minify', '--no-autoconfig'];
    if (!knownSecret) {
      mkdirSync(resolve(cwd, '.wrangler'), { recursive: true });
      temporary = mkdtempSync(resolve(cwd, '.wrangler', 'deploy-'));
      const secretFile = resolve(temporary, 'secrets.json');
      writeFileSync(secretFile, JSON.stringify({ SCORE_SECRET: randomBytes(32).toString('hex') }), { mode: 0o600 });
      args.push('--secrets-file', secretFile);
    }
    const output = run(args, { capture: true }).stdout;
    process.stdout.write(output);
    const api = output.match(/https:\/\/[a-z0-9.-]+\.workers\.dev(?=\s|$)/i)?.[0]
      ?? (localState?.name === name ? localState.api : null);
    if (!api) throw new Error('Worker deployed. Confirm its workers.dev URL in the Cloudflare dashboard.');
    writeFileSync(resolve(cwd, stateFile), JSON.stringify({ name, api, database: database.uuid }, null, 2) + '\n');
    const response = await fetch(api + '/api/leaderboard', { headers: { Origin: origin }, signal: AbortSignal.timeout(15000) });
    if (!response.ok || response.headers.get('access-control-allow-origin') !== origin) {
      throw new Error('Deployed Worker did not pass its leaderboard and origin check.');
    }
    console.log('Verified leaderboard API at ' + api);
  } finally {
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}

deploy().catch(error => { console.error(error.message); process.exitCode = 1; });

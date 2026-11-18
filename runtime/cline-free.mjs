#!/usr/bin/env node
// Official Cline CLI bridge for text-only requests to current free promotions.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, mkdtempSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, basename } from 'node:path';

const CATALOG = 'https://api.cline.bot/api/v1/ai/cline/recommended-models';
const HELP = `Usage: node cline_free.mjs doctor | models | ask [options]
  --prompt-file PATH   UTF-8 text to send
  --prompt TEXT        Alternative short prompt
  --model ID           Must appear in Cline's current free list
  --timeout SECONDS    Total request timeout, 10-300; default 60
  --work-dir PATH      Parent for empty request directories
  CLINE_CLI_PATH       Optional path to the installed CLI launcher/executable
Existing Cline login is used. No API keys or paid fallback are accepted.`;

function fail(code, message, details = {}) {
  const error = new Error(message);
  Object.assign(error, { code, details });
  throw error;
}

function cli() {
  const candidates = [process.env.CLINE_CLI_PATH];
  if (process.platform === 'win32') {
    candidates.push(join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'npm', 'node_modules', 'cline', 'bin', 'cline'));
  } else {
    candidates.push('/usr/local/lib/node_modules/cline/bin/cline', '/usr/lib/node_modules/cline/bin/cline');
  }
  for (const dir of (process.env.PATH || '').split(process.platform === 'win32' ? ';' : ':')) {
    candidates.push(join(dir, 'node_modules', 'cline', 'bin', 'cline'));
    if (process.platform !== 'win32') candidates.push(join(dir, 'cline'));
  }
  const path = candidates.find(p => p && existsSync(p));
  if (!path) fail('CLI_MISSING', 'Cline CLI was not found. Install/sign in to Cline or set CLINE_CLI_PATH to its launcher.');
  if (/\.(cmd|ps1|bat)$/i.test(path)) fail('CLI_PATH', 'CLINE_CLI_PATH must identify the Node launcher or executable, not a shell shim.');
  return /\.exe$/i.test(path) ? { exe: path, prefix: [] } : { exe: process.execPath, prefix: [path] };
}

function authentication() {
  const path = join(process.env.CLINE_DIR || join(homedir(), '.cline'), 'data', 'settings', 'providers.json');
  if (!existsSync(path)) return { present: false, secrets: [] };
  let config;
  try { config = JSON.parse(readFileSync(path, 'utf8')); }
  catch { fail('CONFIG_FORMAT', 'Existing Cline provider settings could not be read.'); }
  const settings = config.providers?.cline?.settings;
  const auth = settings?.auth;
  const secrets = [auth?.accessToken, auth?.refreshToken, settings?.apiKey].filter(v => typeof v === 'string' && v);
  return { present: secrets.length > 0, secrets, expiresAt: auth?.expiresAt ?? null, path, previousModel: settings?.model };
}

function restoreModel(auth, requestedModel) {
  // The CLI persists --model. Preserve refreshed credentials and concurrent choices.
  const config = JSON.parse(readFileSync(auth.path, 'utf8'));
  const settings = config.providers?.cline?.settings;
  if (!settings || settings.model !== requestedModel || settings.model === auth.previousModel) return;
  if (auth.previousModel === undefined) delete settings.model;
  else settings.model = auth.previousModel;
  const temporaryPath = `${auth.path}.codex-${process.pid}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporaryPath, auth.path);
}

function redact(value, secrets) {
  let text = String(value ?? '');
  for (const secret of secrets) text = text.split(secret).join('[REDACTED]');
  return text;
}

async function freeModels(timeoutMs = 15000) {
  let data;
  if(process.env.TENX_CLINE_CATALOG_FILE){
    const envelope=JSON.parse(readFileSync(process.env.TENX_CLINE_CATALOG_FILE,'utf8'));
    if(envelope.source!==CATALOG||!Number.isFinite(Date.parse(envelope.readAt))||Math.abs(Date.now()-Date.parse(envelope.readAt))>30000)fail('CATALOG_STALE','Native official catalog is stale or invalid.');
    data={free:envelope.models};
  } else {
    let response;
    try { response = await fetch(CATALOG, { signal: AbortSignal.timeout(timeoutMs) }); }
    catch (e) { fail('CATALOG_NETWORK', 'Could not retrieve the current Cline free list.', { reason: e.cause?.code || e.name }); }
    if (!response.ok) fail('CATALOG_HTTP', 'Cline free-list request failed.', { httpStatus: response.status });
    try { data = await response.json(); } catch { fail('CATALOG_FORMAT', 'Cline free list was not JSON.'); }
  }
  if (!Array.isArray(data.free)) fail('CATALOG_FORMAT', 'Cline free-list schema changed; refusing to assume any model is free.');
  return data.free.map(m => {
    if (!m || typeof m.id !== 'string' || !m.id || m.id.startsWith('-')) fail('CATALOG_FORMAT', 'Invalid model entry in the free list.');
    return { id: m.id, name: m.name || m.id };
  });
}

function parse(args) {
  const options = {};
  const allowed = new Set(['prompt-file', 'prompt', 'model', 'timeout', 'work-dir']);
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]?.replace(/^--/, '');
    if (!args[i]?.startsWith('--') || !allowed.has(key) || args[i + 1] === undefined || key in options) fail('ARGUMENTS', 'Invalid, duplicated, or missing option.');
    options[key] = args[i + 1];
  }
  if (('prompt-file' in options) === ('prompt' in options)) fail('ARGUMENTS', 'Choose exactly one of --prompt-file and --prompt.');
  const timeout = Number(options.timeout ?? 60);
  if (!Number.isInteger(timeout) || timeout < 10 || timeout > 300) fail('ARGUMENTS', 'Timeout must be an integer from 10 to 300 seconds.');
  return { ...options, timeout };
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || command === 'help') return console.log(HELP);
  if (!['doctor', 'models', 'ask'].includes(command)) fail('ARGUMENTS', 'Unknown command. Use --help.');
  if (command !== 'ask' && args.length) fail('ARGUMENTS', 'This command accepts no options.');
  if (Number(process.versions.node.split('.')[0]) < 22) fail('NODE_VERSION', 'Node.js 22 or newer is required.');
  if (command === 'models') {
    const models = await freeModels();
    return console.log(JSON.stringify({ ok: true, checkedAt: new Date().toISOString(), source: CATALOG, models }, null, 2));
  }
  const launcher = cli();
  const auth = authentication();
  if (command === 'doctor') {
    const p = spawnSync(launcher.exe, [...launcher.prefix, '--version'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    const output = redact(p.stdout || p.stderr, auth.secrets);
    const version = output.match(/\b\d+\.\d+\.\d+\b/)?.[0] ?? null;
    return console.log(JSON.stringify({ ok: p.status === 0 && auth.present, cliVersion: version, cliExecutable: basename(launcher.exe), authenticationPresent: auth.present, tokenExpired: auth.expiresAt ? Number(auth.expiresAt) <= Date.now() : null, note: 'Presence is not proof of successful authentication; CLI manages token refresh.' }, null, 2));
  }
  const options = parse(args);
  if (!auth.present) fail('AUTH_REQUIRED', 'Sign in using cline auth -p cline, then retry.');
  const startedAt = Date.now();
  const models = await freeModels(Math.min(15000, options.timeout * 1000));
  if (!models.length) fail('NO_FREE_MODELS', 'Cline currently advertises no free models. No paid fallback was attempted.');
  const model = options.model || models.find(m => /mini/i.test(m.id))?.id || models.find(m => /flash/i.test(m.id))?.id || models[0].id;
  if (!models.some(m => m.id === model)) fail('MODEL_NOT_FREE', 'Requested model is absent from the current free list; no model request was made.', { model });
  const prompt = options['prompt-file'] ? readFileSync(resolve(options['prompt-file']), 'utf8').replace(/^\uFEFF/, '') : options.prompt;
  if (!prompt?.trim()) fail('EMPTY_PROMPT', 'Prompt must contain text.');
  const parent = resolve(options['work-dir'] || join(process.cwd(), 'work', 'cline-free-runs'));
  mkdirSync(parent, { recursive: true });
  const cwd = mkdtempSync(join(parent, 'request-'));
  const remainingMs = options.timeout * 1000 - (Date.now() - startedAt);
  if (remainingMs < 1000) fail('TIMEOUT', 'Timeout was exhausted by catalog discovery.');
  const clineArgs = ['--json', '--plan', '--auto-approve', 'false', '--cwd', cwd,
    '--provider', 'cline', '--model', model, '--timeout', String(Math.floor(remainingMs / 1000)),
    '--retries', '0', '--compaction', 'off', '--system',
    'You are a text-only assistant responding to a prompt forwarded from 10XAgents. Answer in the language requested. Do not use tools, inspect local files, execute commands, browse, change settings, or delegate. Return your answer directly as text.', '--', prompt];
  // Windows Cline 3.0.71 did not consume inherited stdin in private verification.
  // Use its verified literal prompt argument; do not truncate input or impose a product count cap.
  let p;
  try {
    p = spawnSync(launcher.exe, [...launcher.prefix, ...clineArgs], {
      stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: remainingMs + 5000, maxBuffer: 16 * 1024 * 1024,
      windowsHide: true, env: { ...process.env, CLINE_SESSION_BACKEND_MODE: 'local' }
    });
  } finally {
    try { restoreModel(auth, model); }
    catch { fail('CONFIG_RESTORE', 'Could not restore the previous Cline model preference. Inspect Cline settings before the next request.'); }
  }
  const lines = (p.stdout || '').split(/\r?\n/).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  const result = lines.filter(x => x.type === 'run_result').at(-1);
  const errorEvent = lines.find(x => x.event?.type === 'error');
  const detail = redact(result?.text || errorEvent?.event?.error?.message || p.stderr || p.error?.message || 'No final run_result received.', auth.secrets);
  if (p.error || p.status !== 0 || !result || result.finishReason !== 'completed') fail(p.error?.code || 'CLINE_REQUEST', detail, { model, exitCode: p.status, finishReason: result?.finishReason ?? null });
  if (result.model?.id !== model || result.model?.provider !== 'cline') fail('MODEL_CHANGED', 'Cline did not report the explicitly selected free model/provider.', { requestedModel: model, reportedModel: result.model });
  const usage = result.aggregateUsage || result.usage || {};
  const cost = typeof usage.totalCost === 'number' ? usage.totalCost : null;
  if (cost !== null && cost !== 0) fail('NONZERO_COST', 'Cline reported a nonzero cost for this supposedly free request. Stop using it and inspect account usage.', { model, reportedCost: cost });
  if (typeof result.text !== 'string' || !result.text.trim()) fail('EMPTY_RESPONSE', 'Cline returned no text answer.', { model });
  console.log(JSON.stringify({ ok: true, model, text: redact(result.text, auth.secrets), finishReason: result.finishReason,
    usage, costVerified: cost === 0, durationMs: Date.now() - startedAt,
    checkedAt: new Date(startedAt).toISOString() }, null, 2));
}

try { await main(); }
catch (e) {
  console.error(JSON.stringify({ ok: false, code: e.code || 'ERROR', message: e.message, ...e.details }, null, 2));
  process.exitCode = 1;
}

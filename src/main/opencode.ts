/**
 * OpenCode version/capability and model-availability probes.
 *
 * These are the only places that run `opencode --version`, `--help` or
 * `models`. A team restore can start a dozen agents in one burst; probing each
 * one would add seconds and process churn for an answer that only changes when
 * the binary changes. The cache is keyed by the resolved path, mtime and size,
 * so upgrading OpenCode invalidates it without a restart.
 */
import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import type { OpenCodeCapabilities } from '../shared/opencode';

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

function run(binPath: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    const viaShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(binPath);
    try {
      execFile(
        viaShell ? `"${binPath}"` : binPath,
        args,
        { env, timeout: timeoutMs, windowsHide: true, encoding: 'utf8', shell: viaShell },
        (err, stdout) => resolve(err ? null : stripAnsi(stdout))
      );
    } catch {
      resolve(null);
    }
  });
}

function hasFlag(help: string | null, flag: string): boolean {
  if (!help) return false;
  const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|\\s)${escaped}(\\s|,|$)`, 'm').test(help);
}

export function parseOpenCodeVersion(output: string | null | undefined): string | undefined {
  const match = (output ?? '').match(/(\d+\.\d+\.\d+)/);
  return match?.[1];
}

function versionAtLeast(version: string, major: number, minor: number, patch: number): boolean {
  const parts = version.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.some((n) => !Number.isFinite(n))) return false;
  const [a, b, c] = parts;
  if (a !== major) return a > major;
  if (b !== minor) return b > minor;
  return c >= patch;
}

function binIdentity(binPath: string): string {
  try {
    const st = statSync(binPath);
    return `${binPath}|${st.size}|${st.mtimeMs}`;
  } catch {
    return binPath;
  }
}

const capabilityCache = new Map<string, Promise<OpenCodeCapabilities>>();

/** The conservative profile used when the probe cannot answer. It is the 2.x
 *  shape (which is the only supported shape), and it never adds a flag the
 *  main TUI is known to reject. */
function fallbackCapabilities(): OpenCodeCapabilities {
  return {
    supported: true,
    rootModelFlag: false,
    rootAutoFlag: true,
    miniModelFlag: true,
    miniAutoFlag: false,
    standalone: true
  };
}

export function resolveOpenCodeCapabilities(
  binPath: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<OpenCodeCapabilities> {
  const key = binIdentity(binPath);
  const cached = capabilityCache.get(key);
  if (cached) return cached;
  const probe = (async (): Promise<OpenCodeCapabilities> => {
    const [versionOut, rootHelp, miniHelp] = await Promise.all([
      run(binPath, ['--version'], env, 5000),
      run(binPath, ['--help'], env, 5000),
      run(binPath, ['mini', '--help'], env, 5000)
    ]);
    const version = parseOpenCodeVersion(versionOut);
    const rootModelFlag = hasFlag(rootHelp, '--model');
    const rootAutoFlag = hasFlag(rootHelp, '--auto');
    const miniModelFlag = hasFlag(miniHelp, '--model');
    const miniAutoFlag = hasFlag(miniHelp, '--auto');
    const standalone = hasFlag(rootHelp, '--standalone') || hasFlag(miniHelp, '--standalone');
    if (!version && !rootHelp && !miniHelp) return fallbackCapabilities();
    const supported = version ? versionAtLeast(version, 2, 0, 24) : rootAutoFlag && !rootModelFlag;
    return { version, supported, rootModelFlag, rootAutoFlag, miniModelFlag, miniAutoFlag, standalone };
  })().catch(() => fallbackCapabilities());
  capabilityCache.set(key, probe);
  return probe;
}

/** A cached `opencode models` answer. `null` means “could not tell”, which
 *  must never block a spawn. */
interface ModelListEntry { at: number; list: string[] | null }
const modelListCache = new Map<string, ModelListEntry>();
const MODEL_LIST_TTL_MS = 5 * 60_000;

function parseModelList(output: string): string[] {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[^\s/]+\/\S+$/.test(line));
}

export async function openCodeModelList(
  binPath: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<string[] | null> {
  const key = binIdentity(binPath);
  const cached = modelListCache.get(key);
  if (cached && Date.now() - cached.at < MODEL_LIST_TTL_MS) return cached.list;
  // `models` is a subcommand; --standalone is a global flag and keeps the
  // answer on a private server that sees this process's injected config.
  let output = await run(binPath, ['models', '--standalone'], env, 10_000);
  if (output === null) output = await run(binPath, ['models'], env, 10_000);
  const list = output === null ? null : parseModelList(output);
  modelListCache.set(key, { at: Date.now(), list });
  return list;
}

export interface ModelAvailability {
  ok: boolean;
  /** True when the list could not be read or the provider is custom/local. */
  unknown?: boolean;
  error?: string;
}

/** Check a model against OpenCode's own list, but only when the provider prefix
 *  is already known to that list. A custom provider that the current shared
 *  server does not expose is not a reason to refuse the agent. */
export async function openCodeModelAvailable(
  binPath: string,
  env: NodeJS.ProcessEnv,
  model: string | undefined
): Promise<ModelAvailability> {
  const value = (model ?? '').trim();
  if (!value) return { ok: true };
  if (value.startsWith('local/')) return { ok: true };
  const list = await openCodeModelList(binPath, env);
  if (!list || list.length === 0) return { ok: true, unknown: true };
  const base = value.split('#')[0];
  const prefix = base.split('/')[0];
  if (!prefix || !list.some((entry) => entry.startsWith(`${prefix}/`))) return { ok: true, unknown: true };
  if (list.includes(base)) return { ok: true };
  return {
    ok: false,
    error: `OpenCode does not list the model "${value}". Run \`opencode models\` to see the available ids, then pick one or use CLI default.`
  };
}

export interface OpenCodeConfigInput {
  model?: string;
  identityFile?: string;
  pluginDir?: string;
  local?: { baseUrl: string; model: string };
}

/** The per-process configuration OpenCode 2.x reads with --standalone. It
 *  contains no secrets: API keys still travel as environment variables. */
export function buildOpenCodeConfigContent(input: OpenCodeConfigInput): string {
  const content: Record<string, unknown> = {};
  if (input.model) content.model = input.model;
  if (input.identityFile) content.instructions = [input.identityFile];
  if (input.pluginDir) content.plugins = [input.pluginDir];
  if (input.local) {
    content.providers = {
      local: {
        name: 'Local (self-hosted)',
        package: '@opencode/ai/providers/openai-compatible',
        settings: { baseURL: input.local.baseUrl },
        models: { [input.local.model]: { name: input.local.model } }
      }
    };
  }
  return JSON.stringify(content);
}

/** Tests and a manual “refresh” can drop both caches. */
export function clearOpenCodeCaches(): void {
  capabilityCache.clear();
  modelListCache.clear();
}

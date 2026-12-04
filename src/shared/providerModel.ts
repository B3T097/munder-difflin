/**
 * Provider/model compatibility without a hardcoded model catalog.
 *
 * The bugs this answers are shape bugs, not "this list is stale" bugs:
 * `claude-opus-5-5` is not an OpenCode slug, and `deepseek/deepseek-flash` is
 * not a Claude Code id. A static allow-list would reject every new model and
 * every local provider, so the checks here are about the FORM each CLI accepts
 * in its model position. Availability is checked separately against the CLI's
 * own model list (`opencode models`) where that is cheap and safe.
 *
 * The one exact-id migration is deliberate: OpenCode's own provider renamed
 * `deepseek/deepseek-v4-flash` to `deepseek/deepseek-flash`. It must never
 * touch `openrouter/deepseek/deepseek-v4-flash`, which is a different provider.
 */
import type { AgentProvider } from './agentProvider';

export type ModelShape = 'slug' | 'bare' | 'label' | 'any';

export function modelShapeFor(provider: AgentProvider): ModelShape {
  switch (provider) {
    case 'opencode':
    case 'crush':
    case 'pi':
      return 'slug';
    case 'claude':
    case 'codex':
    case 'kimi':
    case 'grok':
    case 'gemini':
    case 'qwen':
      return 'bare';
    case 'antigravity':
      return 'label';
    default:
      return 'any';
  }
}

/** The direct-DeepSeek id OpenCode 2.x retired. Exact match only. */
const OPENCODE_MODEL_RENAMES: Readonly<Record<string, string>> = {
  'deepseek/deepseek-v4-flash': 'deepseek/deepseek-flash'
};

/** Move a known legacy id to the current one for THIS provider, or leave it
 *  untouched. Idempotent. */
export function normalizeModelForProvider(provider: AgentProvider, model: string | undefined | null): string | undefined {
  const value = (model ?? '').trim();
  if (!value) return undefined;
  if (provider === 'opencode') {
    const [base, variant] = value.split('#', 2);
    const renamed = OPENCODE_MODEL_RENAMES[base];
    return renamed ? `${renamed}${variant ? `#${variant}` : ''}` : value;
  }
  return value;
}

export interface ModelFit {
  ok: boolean;
  /** Human-readable reason for the UI; absent when ok. */
  reason?: string;
}

/** Prefixes that belong to another CLI's native model namespace, not to an
 *  OpenCode provider id. OpenCode's own providers are anthropic, openai,
 *  google, openrouter, deepseek, local, opencode/opencode-go, etc. */
const FOREIGN_OPENCODE_PREFIXES = new Set([
  'kimi-code', 'ollama', 'cursor', 'copilot', 'grok', 'gemini', 'antigravity', 'claude', 'codex'
]);

/** Whether a model id is in the shape this provider's model position takes.
 *  Empty is always valid: it means “CLI default”. */
export function modelFitsProvider(provider: AgentProvider, model: string | undefined | null): ModelFit {
  const value = (model ?? '').trim();
  if (!value) return { ok: true };
  switch (modelShapeFor(provider)) {
    case 'slug': {
      if (/\s/.test(value)) return { ok: false, reason: 'OpenCode model ids cannot contain spaces' };
      const prefix = value.split('/')[0].toLowerCase();
      if (provider === 'opencode' && FOREIGN_OPENCODE_PREFIXES.has(prefix)) {
        return { ok: false, reason: `"${prefix}/" is another CLI's model namespace, not an OpenCode provider` };
      }
      return value.includes('/')
        ? { ok: true }
        : { ok: false, reason: 'this engine expects provider/model (for example deepseek/deepseek-flash)' };
    }
    case 'bare':
      if (/\s/.test(value)) return { ok: false, reason: 'model ids cannot contain spaces' };
      // Kimi Code publishes managed aliases such as kimi-code/k3. They are
      // slash-shaped but are still this engine's own ids; other engines' slugs
      // (deepseek/..., anthropic/...) are not.
      if (provider === 'kimi' && value.startsWith('kimi-code/')) return { ok: true };
      return value.includes('/')
        ? { ok: false, reason: 'this engine expects a bare model id, not provider/model' }
        : { ok: true };
    case 'label':
      return value.includes('/')
        ? { ok: false, reason: 'this engine expects its display-name model label, not provider/model' }
        : { ok: true };
    case 'any':
      return { ok: true };
  }
}

/** What to do when a person changes an existing agent from one engine to another.
 *  Keep a model that still fits; otherwise fall back to CLI default (undefined).
 *  NEVER silently choose another paid model. */
export function modelOnProviderChange(
  provider: AgentProvider,
  previous: string | undefined
): { model: string | undefined; reset: boolean } {
  const normalized = normalizeModelForProvider(provider, previous);
  if (!normalized) return { model: undefined, reset: false };
  if (modelFitsProvider(provider, normalized).ok) return { model: normalized, reset: false };
  return { model: undefined, reset: true };
}

/** A default a picker may seed when the current model does not fit. It is only
 *  used for a NEW agent; changing an existing one falls back to CLI default. */
export function usableProviderDefault(
  provider: AgentProvider,
  configured: string | undefined,
  claudeDefault: string | undefined
): string | undefined {
  const candidate = normalizeModelForProvider(provider, provider === 'claude' ? claudeDefault : configured);
  return candidate && modelFitsProvider(provider, candidate).ok ? candidate : undefined;
}

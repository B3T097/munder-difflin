/**
 * OpenCode command rules, shared by the renderer and main.
 *
 * OpenCode 2.x split its interface in two: the main TUI has no `--model` but
 * does have `--auto`; `mini` has `--model` but no `--auto`; `run` has both but
 * exits after one turn. Munder spawns long-lived interactive agents, so the
 * command it persists and the one it actually runs must agree on which of
 * those interfaces is in use.
 *
 * This module is dependency-free apart from the shared command tokenizer. It
 * deliberately does not import agentProvider.ts: agentProvider imports the
 * auto-flag helper below, and a cycle there would make the preset table load
 * empty in one of the two processes.
 */
import { joinCommandLine, tokenizeCommand } from './commandLine';

export type OpenCodeCommandKind = 'root' | 'mini' | 'run' | 'other';

/** What the installed OpenCode says it can do. Kept in shared so the renderer
 *  can display the same contract the main process acts on. */
export interface OpenCodeCapabilities {
  /** `2.4.4`, without the leading `v`, when the probe answered. */
  version?: string;
  /** 2.0.24 or newer. Older versions are refused, not silently downgraded. */
  supported: boolean;
  rootModelFlag: boolean;
  rootAutoFlag: boolean;
  miniModelFlag: boolean;
  miniAutoFlag: boolean;
  /** `--standalone` exists (it is what makes per-process config real). */
  standalone: boolean;
}

const KNOWN_SUBCOMMANDS = new Set([
  'acp', 'api', 'auth', 'debug', 'machine', 'mcp', 'mini', 'models', 'pair',
  'plugin', 'reload', 'run', 'serve', 'service', 'session', 'stats', 'uninstall', 'upgrade'
]);

/** Flags that consume the next token, so it must not be mistaken for a
 *  subcommand (`opencode --prompt mini` is the root TUI, not `mini`). */
const VALUE_FLAGS = new Set([
  '--server', '--prompt', '--session', '-s', '--model', '-m', '--log-level',
  '--completions', '--agent', '--format', '--file', '--title'
]);

function leafBinary(token: string): string {
  const leaf = token.split(/[\\/]/).pop() ?? token;
  return leaf.replace(/\.(exe|cmd|bat|ps1)$/i, '').toLowerCase();
}

/** Which OpenCode surface this command line starts. */
export function openCodeCommandKind(command: string | undefined): OpenCodeCommandKind {
  const tokens = tokenizeCommand((command ?? '').trim());
  if (tokens.length === 0 || leafBinary(tokens[0]) !== 'opencode') return 'other';
  const second = tokens[1];
  if (second !== undefined && !second.startsWith('-') && KNOWN_SUBCOMMANDS.has(second)) {
    if (second === 'mini' || second === 'run') return second;
    return 'other';
  }
  // A global flag may precede the subcommand (`opencode --standalone mini`).
  // Do not look past a flag that consumes a value.
  if (second?.startsWith('-') && !VALUE_FLAGS.has(second) && KNOWN_SUBCOMMANDS.has(tokens[2] ?? '')) {
    if (tokens[2] === 'mini' || tokens[2] === 'run') return tokens[2];
    return 'other';
  }
  return 'root';
}

/** How OpenCode takes a model on this exact surface. */
export function openCodeModelFlagForCommand(command: string | undefined): string | undefined {
  const kind = openCodeCommandKind(command);
  return kind === 'mini' || kind === 'run' ? '--model' : undefined;
}

/** How OpenCode takes a permission stance on this exact surface. */
export function openCodeAutoFlagForCommand(command: string | undefined): string | undefined {
  const kind = openCodeCommandKind(command);
  return kind === 'root' || kind === 'run' ? '--auto' : undefined;
}

/** The model named by a legacy `--model` / `-m` flag, if any. */
export function modelFlagValue(tokens: readonly string[]): string | undefined {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === '--model' || token === '-m') {
      const value = tokens[i + 1];
      return value && !value.startsWith('-') ? value : undefined;
    }
    if (token.startsWith('--model=')) return token.slice('--model='.length) || undefined;
    if (token.startsWith('-m=')) return token.slice('-m='.length) || undefined;
  }
  return undefined;
}

function hasFlag(tokens: readonly string[], flag: string): boolean {
  return tokens.some((token) => token === flag || token.startsWith(`${flag}=`));
}

function withoutModelFlags(tokens: readonly string[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === '--model' || token === '-m') { i++; continue; }
    if (token.startsWith('--model=') || token.startsWith('-m=')) continue;
    kept.push(token);
  }
  return kept;
}

function withoutFlag(tokens: readonly string[], flag: string): string[] {
  return tokens.filter((token) => token !== flag && !token.startsWith(`${flag}=`));
}

function withStandalone(tokens: readonly string[]): { tokens: string[]; added: boolean } {
  if (hasFlag(tokens, '--standalone') || hasFlag(tokens, '--server')) return { tokens: [...tokens], added: false };
  const next = [...tokens];
  const insertAt = next[1] !== undefined && !next[1].startsWith('-') && KNOWN_SUBCOMMANDS.has(next[1]) ? 2 : 1;
  next.splice(insertAt, 0, '--standalone');
  return { tokens: next, added: true };
}

export interface NormalizeOpenCodeOptions {
  model?: string;
  /** true: add `--auto` when the surface supports it. false/undefined: do not
   *  add; an explicit `--auto` typed by the person is left alone except where
   *  the surface rejects it outright (`mini`). */
  autoMode?: boolean;
  /** Add `--standalone` when the detected CLI supports it. */
  standalone?: boolean;
}

export interface NormalizedOpenCodeCommand {
  command: string;
  kind: OpenCodeCommandKind;
  model?: string;
  warnings: string[];
}

/**
 * The single normalizer for every OpenCode command line Munder builds or
 * replays. It returns a command whose flags the chosen surface accepts, plus
 * the model that must travel separately (config for the root TUI).
 */
export function normalizeOpenCodeCommand(
  command: string | undefined,
  opts: NormalizeOpenCodeOptions = {}
): NormalizedOpenCodeCommand {
  const original = (command ?? '').trim();
  if (!original) return { command: original, kind: 'other', model: opts.model, warnings: [] };
  const kind = openCodeCommandKind(original);
  let tokens = tokenizeCommand(original);
  const warnings: string[] = [];
  let model = opts.model?.trim() || undefined;

  const named = modelFlagValue(tokens);
  if (!model && named) model = named;

  if (kind === 'root') {
    // The main TUI has no model flag. A saved line may carry one from 0.6.0;
    // take its value as the agent's model and remove it from argv.
    tokens = withoutModelFlags(tokens);
    if (opts.autoMode === true && !hasFlag(tokens, '--auto')) tokens.push('--auto');
  } else if (kind === 'mini') {
    // `mini` understands --model, but rejects --auto. Removing it is the only
    // safe normalization; the agent runs ask-first and the caller is told.
    if (hasFlag(tokens, '--auto')) {
      tokens = withoutFlag(tokens, '--auto');
      warnings.push('OpenCode mini does not accept --auto; this agent starts in ask-first mode.');
    } else if (opts.autoMode === true) {
      warnings.push('OpenCode mini has no auto-approve flag; this agent starts in ask-first mode.');
    }
    if (model) {
      tokens = withoutModelFlags(tokens);
      tokens.push('--model', model);
    }
  } else if (kind === 'run') {
    // `run` accepts both flags, but it is one-shot. It is only reachable as a
    // custom command; leave its flags alone and tell the caller why it cannot
    // be a long-lived hive agent.
    warnings.push('OpenCode run is one-shot and exits after a turn; use the OpenCode engine for a permanent agent.');
    if (opts.autoMode === true && !hasFlag(tokens, '--auto')) tokens.push('--auto');
  } else {
    warnings.push('This OpenCode subcommand is not an interactive agent surface; Munder will not add agent flags to it.');
  }

  if (opts.standalone === true && (kind === 'root' || kind === 'mini' || kind === 'run')) {
    const standalone = withStandalone(tokens);
    tokens = standalone.tokens;
    if (!standalone.added && hasFlag(tokens, '--server')) {
      warnings.push('A custom --server disables per-agent OpenCode configuration; the selected model may not apply.');
    }
  }

  return { command: joinCommandLine(tokens), kind, model, warnings };
}

/** True when this is the root TUI command that needs config-delivered model. */
export function isOpenCodeRootCommand(command: string | undefined): boolean {
  return openCodeCommandKind(command) === 'root';
}

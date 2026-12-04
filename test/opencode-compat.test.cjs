'use strict';

/**
 * OpenCode 2.x compatibility contracts:
 *   - the root TUI has no --model but accepts --auto/--standalone;
 *   - mini accepts --model but rejects --auto;
 *   - the model is delivered by config on the root surface;
 *   - the retired direct-DeepSeek id migrates without touching OpenRouter.
 *
 * These are pure tests. The real-CLI integration lives in
 * test/opencode-integration.test.cjs and is gated by MD_OPENCODE_INTEGRATION.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const loadTs = require('./load-ts.cjs');

const { normalizeOpenCodeCommand, openCodeCommandKind, openCodeAutoFlagForCommand } = loadTs('src/shared/opencode.ts');
const { modelInCommand, commandWithModel, normalizeCommandForProvider } = loadTs('src/shared/liveModel.ts');
const { modelFitsProvider, normalizeModelForProvider, modelOnProviderChange } = loadTs('src/shared/providerModel.ts');
const { buildOpenCodeConfigContent, parseOpenCodeVersion } = loadTs('src/main/opencode.ts');
const { planAgentRestart } = loadTs('src/shared/agentRestart.ts');

test('the version probe reads the v-prefixed real output', () => {
  assert.equal(parseOpenCodeVersion('opencode v2.4.4\n'), '2.4.4');
  assert.equal(parseOpenCodeVersion('2.0.24'), '2.0.24');
  assert.equal(parseOpenCodeVersion('nonsense'), undefined);
});

test('OpenCode root: --model is removed; standalone and auto are added', () => {
  const n = normalizeOpenCodeCommand('opencode --model deepseek/deepseek-flash', {
    autoMode: true,
    standalone: true
  });
  assert.equal(n.kind, 'root');
  assert.equal(n.model, 'deepseek/deepseek-flash');
  assert.equal(n.command, 'opencode --standalone --auto');
});

test('OpenCode root keeps CLI default when it carried no model', () => {
  const n = normalizeOpenCodeCommand('opencode', { autoMode: false, standalone: true });
  assert.equal(n.model, undefined);
  assert.equal(n.command, 'opencode --standalone');
});

test('OpenCode mini: --model stays, --auto is removed with a warning', () => {
  const n = normalizeOpenCodeCommand('opencode mini --model deepseek/deepseek-flash --auto', {
    autoMode: true,
    standalone: true
  });
  assert.equal(n.kind, 'mini');
  assert.equal(n.model, 'deepseek/deepseek-flash');
  assert.equal(n.command, 'opencode mini --standalone --model deepseek/deepseek-flash');
  assert.ok(n.warnings.some((w) => /mini/.test(w) && /ask-first/.test(w)));
});

test('OpenCode mini never receives --auto when autonomy is on', () => {
  assert.equal(openCodeAutoFlagForCommand('opencode mini'), undefined);
  assert.equal(openCodeAutoFlagForCommand('opencode'), '--auto');
  const n = normalizeOpenCodeCommand('opencode mini', { model: 'deepseek/deepseek-flash', autoMode: true, standalone: true });
  assert.equal(n.command, 'opencode mini --standalone --model deepseek/deepseek-flash');
  assert.ok(n.warnings.some((w) => /ask-first/.test(w)));
});

test('a --model in a saved root line is read before it is removed', () => {
  assert.equal(modelInCommand('opencode --model deepseek/deepseek-flash', 'opencode'), 'deepseek/deepseek-flash');
  assert.equal(commandWithModel('opencode --model deepseek/deepseek-flash', 'deepseek/deepseek-flash', 'opencode'),
    'opencode');
  assert.equal(normalizeCommandForProvider('opencode --model deepseek/deepseek-flash', 'opencode'), 'opencode');
});

test('a restart plan moves a legacy OpenCode --model into the model field', () => {
  const plan = planAgentRestart('opencode --model deepseek/deepseek-flash', 'opencode', 'opencode', undefined);
  assert.equal(plan.command, 'opencode');
  assert.equal(plan.model, 'deepseek/deepseek-flash');
  assert.equal(plan.conflict, null);
});

test('command lines are classified by their real subcommand', () => {
  assert.equal(openCodeCommandKind('opencode'), 'root');
  assert.equal(openCodeCommandKind('/usr/local/bin/opencode --standalone'), 'root');
  assert.equal(openCodeCommandKind('opencode mini --model x'), 'mini');
  assert.equal(openCodeCommandKind('opencode --standalone mini'), 'mini');
  assert.equal(openCodeCommandKind('opencode --prompt mini'), 'root');
  assert.equal(openCodeCommandKind('opencode run "hi"'), 'run');
  assert.equal(openCodeCommandKind('codex'), 'other');
});

test('direct DeepSeek migrates; OpenRouter and other providers do not', () => {
  assert.equal(normalizeModelForProvider('opencode', 'deepseek/deepseek-v4-flash'), 'deepseek/deepseek-flash');
  assert.equal(normalizeModelForProvider('opencode', 'deepseek/deepseek-flash'), 'deepseek/deepseek-flash');
  assert.equal(normalizeModelForProvider('opencode', 'deepseek/deepseek-v4-flash#max'), 'deepseek/deepseek-flash#max');
  assert.equal(normalizeModelForProvider('opencode', 'openrouter/deepseek/deepseek-v4-flash'),
    'openrouter/deepseek/deepseek-v4-flash');
  assert.equal(normalizeModelForProvider('claude', 'deepseek/deepseek-v4-flash'), 'deepseek/deepseek-v4-flash');
});

test('provider/model shape prevents the old cross-engine ids', () => {
  assert.equal(modelFitsProvider('opencode', 'deepseek/deepseek-flash').ok, true);
  assert.equal(modelFitsProvider('opencode', 'claude-opus-5-5').ok, false);
  assert.equal(modelFitsProvider('opencode', 'kimi-code/k3').ok, false);
  assert.equal(modelFitsProvider('opencode', 'ollama/llama3').ok, false);
  assert.equal(modelFitsProvider('claude', 'claude-opus-5-5').ok, true);
  assert.equal(modelFitsProvider('claude', 'deepseek/deepseek-flash').ok, false);
  assert.equal(modelFitsProvider('antigravity', 'Gemini 3.1 Pro (High)').ok, true);
  assert.equal(modelFitsProvider('kimi', 'kimi-code/k3').ok, true);
  assert.equal(modelFitsProvider('kimi', 'deepseek/deepseek-flash').ok, false);
  assert.equal(modelFitsProvider('custom', 'anything at all').ok, true);
});

test('changing provider keeps a valid model and resets an invalid one to CLI default', () => {
  assert.deepEqual(modelOnProviderChange('opencode', 'deepseek/deepseek-flash'), {
    model: 'deepseek/deepseek-flash', reset: false
  });
  assert.deepEqual(modelOnProviderChange('claude', 'deepseek/deepseek-flash'), {
    model: undefined, reset: true
  });
  assert.deepEqual(modelOnProviderChange('opencode', 'claude-opus-5-5'), {
    model: undefined, reset: true
  });
});

test('injected OpenCode config carries model/instructions/plugins and no permission grants', () => {
  const json = JSON.parse(buildOpenCodeConfigContent({
    model: 'deepseek/deepseek-flash',
    identityFile: '/tmp/agent/hive-identity.md',
    pluginDir: '/tmp/agent/.opencode/hive-bridge'
  }));
  assert.equal(json.model, 'deepseek/deepseek-flash');
  assert.deepEqual(json.instructions, ['/tmp/agent/hive-identity.md']);
  assert.deepEqual(json.plugins, ['/tmp/agent/.opencode/hive-bridge']);
  assert.equal(json.permission, undefined);
  assert.equal(json.permissions, undefined);
});

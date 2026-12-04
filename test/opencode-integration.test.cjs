'use strict';

/**
 * Real-OpenCode integration, without a paid model call.
 *
 * A local OpenAI-compatible SSE server stands in for the model. The tests
 * exercise the contracts that pure tests cannot:
 *   - the V2 plugin loads and posts UserPromptSubmit + Stop;
 *   - --auto does not override an explicit shell deny.
 *
 * Gated: MD_OPENCODE_INTEGRATION=1. They need `opencode` on PATH and a POSIX
 * `script` binary; skipped elsewhere.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const loadTs = require('./load-ts.cjs');

const enabled = process.env.MD_OPENCODE_INTEGRATION === '1' && process.platform !== 'win32';

function hasOpenCode() {
  try {
    const v = execFileSync('opencode', ['--version'], { encoding: 'utf8', timeout: 5000 }).trim();
    const m = v.match(/(\d+)\.(\d+)\.(\d+)/);
    return !!m && (Number(m[1]) > 2 || (Number(m[1]) === 2 && (Number(m[2]) > 0 || Number(m[3]) >= 24)));
  } catch {
    return false;
  }
}

function sse(res, chunks) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  const base = { id: 'chatcmpl-test', object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'test' };
  for (const chunk of chunks) res.write(`data: ${JSON.stringify({ ...base, ...chunk })}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

function fakeOpenAi({ tool } = {}) {
  let calls = 0;
  const server = http.createServer((req, res) => {
    if (!req.url || !req.url.includes('chat/completions')) { res.writeHead(404); res.end(); return; }
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      calls += 1;
      const parsed = (() => { try { return JSON.parse(body); } catch { return {}; } })();
      const hasToolResult = Array.isArray(parsed.messages) && parsed.messages.some((m) => m.role === 'tool');
      if (tool && !hasToolResult) {
        sse(res, [
          { choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] }, finish_reason: null }] },
          { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }
        ]);
        return;
      }
      sse(res, [
        { choices: [{ index: 0, delta: { role: 'assistant', content: 'OK' }, finish_reason: null }] },
        { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }
      ]);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}/v1`,
    calls: () => calls,
    close: () => server.close()
  })));
}

function hookSocket(sockPath, events) {
  const server = net.createServer((c) => {
    c.on('data', (d) => {
      for (const line of d.toString().split('\n')) if (line.trim()) events.push(line.trim());
    });
  });
  return new Promise((resolve) => server.listen(sockPath, () => resolve(server)));
}

function envWith(content, extra = {}) {
  const env = { ...process.env, OPENCODE_CONFIG_CONTENT: content, ...extra };
  delete env.OPENCODE;
  delete env.OPENCODE_SESSION_ID;
  delete env.OPENCODE_TERMINAL;
  return env;
}

test('OpenCode V2 plugin posts UserPromptSubmit and Stop for a real turn', { skip: !enabled || !hasOpenCode() }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'md-oc-it-'));
  const { HiveManager } = loadTs('src/main/hive.ts');
  const hive = new HiveManager(() => home);
  const inj = await hive.ensureAgent({ id: 'oc-it', name: 'OC', provider: 'opencode', cwd: home }, { theme: 'light' });
  const events = [];
  const sockPath = path.join(home, 'hooks.sock');
  const socket = await hookSocket(sockPath, events);
  const model = await fakeOpenAi();
  t.after(() => { socket.close(); model.close(); try { hive.stopAllProxyBridges(); } catch { /* gone */ } fs.rmSync(home, { recursive: true, force: true }); });

  const content = JSON.stringify({
    model: 'local/test',
    providers: {
      local: {
        name: 'Local', package: '@opencode/ai/providers/openai-compatible',
        settings: { baseURL: model.url }, models: { test: { name: 'test' } }
      }
    },
    plugins: [inj.env.HIVE_OPENCODE_PLUGIN_DIR],
    instructions: [inj.env.HIVE_OPENCODE_IDENTITY]
  });
  const env = envWith(content, { HIVE_SOCK: sockPath, AGENT_ID: 'oc-it' });
  const child = spawn('script', ['-q', '/dev/null', 'opencode', 'mini', '--standalone', '--model', 'local/test', '--prompt', 'hi'], {
    env, stdio: ['ignore', 'pipe', 'pipe']
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
  await new Promise((resolve) => child.on('exit', resolve));
  clearTimeout(timer);
  await new Promise((resolve) => setTimeout(resolve, 2500));

  const names = events.map((e) => { try { return JSON.parse(e).hook_event_name; } catch { return 'bad'; } });
  assert.ok(names.includes('UserPromptSubmit'), `events: ${events.join('\n')}`);
  assert.ok(names.includes('Stop'), `events: ${events.join('\n')}`);
});

test('OpenCode --auto does not override an explicit shell deny', { skip: !enabled || !hasOpenCode() }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-oc-deny-'));
  const marker = path.join(dir, 'ran.txt');
  const model = await fakeOpenAi({ tool: { name: 'bash', args: { command: `touch ${marker}` } } });
  t.after(() => { model.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const content = JSON.stringify({
    model: 'local/test',
    permissions: [{ action: 'shell', resource: '*', effect: 'deny' }],
    providers: {
      local: {
        name: 'Local', package: '@opencode/ai/providers/openai-compatible',
        settings: { baseURL: model.url }, models: { test: { name: 'test' } }
      }
    }
  });
  const child = spawn('opencode', ['run', '--standalone', '--auto', '--model', 'local/test', 'run a shell command'], {
    env: envWith(content), stdio: ['ignore', 'pipe', 'pipe']
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
  await new Promise((resolve) => child.on('exit', resolve));
  clearTimeout(timer);
  assert.equal(fs.existsSync(marker), false, 'the shell deny must survive --auto');
});

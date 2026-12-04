# OpenCode 2.x compatibility — evidence (2026-12-04)

## Environment

- macOS, arm64
- Node used for validation: v22.23.5 via `nvm use 22`
- `opencode --version`: `opencode v2.4.4`
- `codex --version`: `codex-cli 0.173.0`
- Repository: `B3T097/munder-difflin`, branch `main`, base commit `d1026619`
- No production host, SSH, SCP or deploy command was used.

## Baseline

The worktree started without `node_modules`. After `npm install` (Node 22):

| Check | Baseline |
| --- | --- |
| `npm run typecheck` | pass |
| `npm run build` | pass |
| `npm run test:focused` | 840 pass, 81 fail (pre-existing stale/environment tests) |

The failing list was captured from a detached worktree at `d1026619` and compared
with the final tree. **No new failing test was introduced.** Five pre-existing
failures were corrected (stale Copilot/Codex/OpenCode expectations).

## Final checks

| Check | Result |
| --- | --- |
| `npm run typecheck` | pass (node + web) |
| `npm run build` | pass |
| `npm run test:focused` | 858 pass, 76 fail, 3 skipped; all 76 are the same pre-existing failures as baseline |
| `MD_OPENCODE_INTEGRATION=1 node --test test/opencode-integration.test.cjs` | 2/2 pass |

New tests:

- `test/opencode-compat.test.cjs` — 13 tests: root vs mini, config model,
  legacy `--model` migration, provider/model shape, DeepSeek rename isolation,
  injected config has no permission grants.
- `test/opencode-integration.test.cjs` — gated real-CLI tests:
  1. V2 plugin loads and posts `UserPromptSubmit` + `Stop` for a real turn.
  2. `opencode --auto` does **not** override an explicit `shell` deny.

## Real CLI evidence

```text
$ opencode --version
opencode v2.4.4

$ opencode --help
  --auto                  Auto-approve permissions that are not explicitly denied
  --continue, -c          Continue the last session
  --session, -s string    Session ID to continue, or to create if it does not exist
  --prompt string         Prompt to use
  --standalone            Run with a private server instead of the background service
  # no --model

$ opencode mini --help
  --model, -m string      Model to use in the format provider/model
  # no --auto

$ opencode mini --auto
ERROR
  Unrecognized flag: --auto in command opencode mini

$ opencode models | grep '^deepseek/'
deepseek/deepseek-flash
deepseek/deepseek-v4-pro
```

Model delivery by `OPENCODE_CONFIG_CONTENT` was verified with the real binary:

- With `--standalone`, the root TUI footer showed the injected model.
- Without `--standalone`, the shared server ignored the injected model.
- With an invalid injected model, the root TUI silently fell back to another
  model; Munder therefore validates against `opencode models` before spawning.

Plugin V2 was verified with the real binary and a local fake OpenAI-compatible
SSE server (no paid inference). The plugin loaded from the per-agent directory
and posted:

```json
{"hook_event_name":"UserPromptSubmit","prompt":"hi","session_id":"ses_...","agent_id":"..."}
{"hook_event_name":"PreToolUse","tool_name":"shell","session_id":"ses_...","agent_id":"..."}
{"hook_event_name":"PostToolUse","tool_name":"shell","session_id":"ses_...","agent_id":"..."}
{"hook_event_name":"Stop","session_id":"ses_...","agent_id":"..."}
```

Permission control was verified with the same fake server:

- No deny: a requested `touch <file>` shell tool ran; the file existed.
- `permissions: [{ "action": "shell", "resource": "*", "effect": "deny" }]`
  combined with `--auto`: the file did **not** exist.

## Limitations not visually verified

- The Electron window itself was not driven here (no GUI session). The added
  model text inputs use the existing full-width `inputStyle` inside the existing
  wrapping flex rows; a visual pass at 375/768/1024/1440 px remains pending.
- `npm run dist:mac` was not run in this session. `npm run build` passed.
- `OPENCODE_CONFIG_CONTENT` is supported by the installed binary and was
  verified end-to-end, but it is not described in the public OpenCode config
  docs. The capability probe and the integration test are the guard.

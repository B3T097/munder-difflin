# OpenCode 2.x with Munder Difflin

Munder Difflin drives OpenCode as an interactive, long-lived agent. OpenCode
2.x split that interface in two:

| Surface | Model flag | Auto flag | Use in Munder |
| --- | --- | --- | --- |
| `opencode` (main TUI) | **no** `--model` | `--auto` | **Yes.** Permanent agents. |
| `opencode mini` | `--model` | **no** `--auto` | Only as a custom command; it runs ask-first. |
| `opencode run` | `--model` | `--auto` | **No.** It exits after one turn, so it cannot be a hive agent. |

Munder now uses the main TUI, a private server per agent (`--standalone`), the
model through `OPENCODE_CONFIG_CONTENT.model`, and `--auto` for autonomy.

## Requirements

- OpenCode **2.0.24 or newer**. `opencode --version` must answer; older
  versions are refused with a clear error instead of starting a broken agent.
- Your existing OpenCode configuration (`~/.config/opencode`) is left alone.
  Credentials, instructions, MCP servers, skills, plugins and permissions are
  read by OpenCode as usual.

## Choose a model

The model is a separate field on the agent; it is not written into the command
line for the main TUI.

1. Add or edit an agent.
2. Pick **OpenCode** as the engine.
3. Pick a model preset, or type a custom `provider/model` id.
4. For direct DeepSeek, use `deepseek/deepseek-flash` (or
   `deepseek/deepseek-v4-pro`). The retired `deepseek/deepseek-v4-flash` id is
   migrated automatically for the direct DeepSeek provider only. OpenRouter's
   `openrouter/deepseek/deepseek-v4-flash` is a different provider and is not
   changed.

If Munder cannot find the model in `opencode models`, it refuses the spawn with
a message instead of letting OpenCode silently fall back to a different model.
Pick another model or **CLI default** to recover.

A direct DeepSeek key can also be stored in **Settings → Keys & Secrets**
(`DEEPSEEK_API_KEY`). If it is not there, OpenCode uses the credentials already
configured in its own `auth` store.

## Autonomy and permissions

- **Ask-first (auto mode off):** no extra flags and no injected permission
  rules. OpenCode follows your configuration.
- **Autonomous (auto mode on):** Munder adds `--auto`. OpenCode approves only
  operations that are **not explicitly denied**; your `permissions` deny rules
  still apply.
- Munder does **not** write `permission`/`permissions` allow rules into your
  configuration. An injected allow could override a deny, which is why the old
  approach was removed.
- `opencode mini` has no `--auto`. If a saved custom command uses it, Munder
  removes the incompatible flag, starts the agent ask-first, and logs a warning.
  Use the OpenCode engine for autonomy.

## Restarting and resuming

Restart, wake, restore and ephemeral workers all pass the same model field.
For the main TUI, a saved `--model` from an older Munder version is read,
moved to the model field, and removed from the command before launch. The
session resume flag remains `--session <id>`.

## Switching engines

When an agent changes engine, its model is kept only if the id fits the new
engine:

- OpenCode expects `provider/model`.
- Claude Code, Codex, Kimi, Grok and Gemini expect a bare model id.
- Antigravity expects its display-name label.
- Custom accepts anything.

An incompatible model is reset to **CLI default**, never to a different paid
model chosen silently. You can pick a new model in the same dialog.

## Troubleshooting

| Symptom | Meaning / fix |
| --- | --- |
| `Unrecognized flag: --model in command opencode` | An old custom command still names the main TUI with `--model`. Edit it to `opencode`; the model belongs in the model field. |
| `Unrecognized flag: --auto in command opencode mini` | Use the OpenCode engine, or remove `--auto`; mini has no autonomy flag. |
| `OpenCode 2.0.24 or newer is required` | Update OpenCode with its installer or package manager. |
| `OpenCode does not list the model ...` | Run `opencode models` and pick an id it prints, or use CLI default. |
| Agent starts on a different model than selected | This build refuses unavailable ids instead of allowing OpenCode's silent fallback. Check the error and pick a listed id. |

## Development commands

```bash
nvm use 22
npm install
npm run typecheck
npm run test:focused
npm run build
npm run dev
npm run dist:mac
```

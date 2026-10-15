# Claude Selection Formatter (Obsidian)

Highlight text in a note, press **Ctrl+Shift+F**, and the selection is replaced in place with organized study-note Markdown: bold key terms, bullets, numbered steps, `- **Term** — definition` lines, optional `> **Key idea:**` callouts, and numbered `## 1.` / `### 1.1` headings when the text has enough structure. It only edits lightly: meaning and facts are kept. **Ctrl+Z** undoes it and **Ctrl+Y** redoes it.

Desktop only (it runs a local program).

## How it talks to Claude

The plugin runs your locally installed **Claude Code CLI** in its documented non-interactive mode (`claude -p`) and signs in with your own Claude subscription. It needs no API key and makes no separate API charges. Each run counts toward your plan's normal Claude Code usage limits.

Exact invocation (verified with Claude Code 2.1.299):

```
claude -p --output-format json --tools "" --strict-mcp-config --setting-sources "" --no-session-persistence --system-prompt <formatter rules>
```

- The selected text goes in on **stdin**. It is never passed as a command-line argument or through a shell.
- `--tools ""` and `--strict-mcp-config`: Claude gets no tools at all. No files, no shell, and none of your claude.ai connectors (Drive, Gmail and so on).
- `--setting-sources ""`: your Claude Code hooks, plugins and project settings are not loaded.
- `--no-session-persistence`: the request is not saved to Claude Code's session history.
- `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from the child process's environment, so a stray key can never switch billing to the API.
- The process runs in your temp folder, not in your vault.

**Terms:** Anthropic's Claude Code legal page says subscription (OAuth) sign-in is meant for "ordinary use of Claude Code". It also says that signing in to the unmodified Claude Code binary with your own subscription is not restricted. This plugin does only that: it runs the official, unmodified `claude` binary on your machine, for you. It never reads, stores or forwards your credentials. If you shared this plugin with others, each person would run their own Claude Code with their own login.

## Setup

1. Install Claude Code and sign in once: open a terminal, run `claude`, then `/login`. Check with `claude auth status`, which should show `"authMethod": "claude.ai"`.
2. Build the plugin (`npm install`, then `npm run build`, which writes `main.js`), and copy `main.js` and `manifest.json` into `<vault>/.obsidian/plugins/claude-selection-formatter/`.
3. In Obsidian: **Settings → Community plugins**, turn off Restricted mode if needed, click reload, then enable **Claude Selection Formatter**.
4. **Settings → Claude Selection Formatter → Test connection.** It should say "signed in via claude.ai (subscription)".

### Hotkey

The default is **Ctrl+Shift+F**. That is also Obsidian's built-in **Search: Search in all files** shortcut. Open **Settings → Hotkeys**, search for "search in all files", and remove its binding (or give it another key). Then search for "Format Selected Text with Claude" to confirm or change this plugin's key. The command is also in the Command Palette (Ctrl+P).

## Settings

| Setting | Default | |
|---|---|---|
| Claude Code CLI path | auto | Auto-detects `%USERPROFILE%\.local\bin\claude.exe`, then `claude` on PATH |
| Request timeout | 120 s | The note is left untouched if Claude takes longer |
| Maximum selection size | 20,000 chars | Larger selections are refused |
| Preserve existing heading numbering | on | Existing `## 3.` headings keep their numbers |
| Enable key-idea callouts | on | Turn off to never get `> **Key idea:**` blocks |

## Safety guarantees

- Only the highlighted text is sent. Never the rest of the note, other notes, or anything else in the vault.
- No selection means nothing happens (it tells you to highlight text first).
- Before replacing, it checks that the same note is still open in the active editor, the selection hasn't moved, and the selected text is unchanged. If anything changed, the result is discarded and the note stays as it was.
- Replacement is one editor transaction, so it is a single undo step, and only the selected range changes.
- Errors, timeouts, empty or malformed output, and CLI diagnostics are shown as a short notice. They are never inserted into the note.
- Only one request runs at a time.
- No telemetry, no logging of note text, no temp files.

Limits: heading numbers are local to the selection. The plugin can't see the rest of the note, so `## 1.` may not match the note's own numbering. The model is told to treat the selection as data, which held up in testing against a sample prompt injection, but no model-based tool can guarantee that.

**Privacy:** the selected text goes to Anthropic through Claude Code and falls under the data-handling terms of your Claude plan.

## Troubleshooting

| Message | Fix |
|---|---|
| "Claude Code CLI not found" | Set the CLI path in settings. If Claude Code came from npm, point to the real `.exe` or `cli.js`; `claude.cmd` shims can't be run without a shell. |
| "Claude Code is not signed in" | In a terminal: `claude`, then `/login`. |
| "timed out" | Raise the timeout, or select less text. |
| "The note or selection changed while formatting" | Don't edit, click elsewhere or switch notes until the status bar stops showing "Claude: formatting…". |
| Ctrl+Shift+F opens search | See the Hotkey section above. |

## Development

```
npm install
npm run build       # typecheck + bundle main.js
npm test            # mocked tests (no Claude calls)
npm run test:live   # live tests: real Claude Code calls on your subscription
```

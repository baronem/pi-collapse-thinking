# pi-collapse-thinking

A display-only Pi extension (target: **Pi 1.12.0**) that collapses long visible assistant thinking traces to a compact preview plus a dim hint line, instead of rendering the full trace every time. It reuses Pi's existing global Ctrl+O tool-output expansion state — there is no separate keybinding or per-run expansion — and it never changes Pi's settings, session JSONL, model context, hidden-thinking labels, themes, or Pi core code. Short traces render unchanged.

## Requirements

- Pi **1.12.0**

## Installation

```bash
pi install git:github.com/baronem/pi-collapse-thinking
```

For local development from a clone of this repo, load only this checkout explicitly with `-ne` (no discovered extensions) and `-e`:

```bash
pi -ne -e ./index.ts
```

## What it does

When thinking is visible and tool output is collapsed (the Ctrl+O state), a long trace is replaced by a short preview and a hint. The defaults are:

| Setting | Default | Meaning |
| --- | --- | --- |
| `previewRows` | `5` | Visual rows shown in the preview. The hint line is additional. |
| `thresholdRows` | `2` | Extra rows allowed before collapsing kicks in. |
| `side` | `"tail"` | Show the last (`"tail"`) or first (`"head"`) rows of the trace. |
| `enabled` | `true` | Turn the preview on or off entirely. |

Collapse only happens when the total visual rows exceed `previewRows + thresholdRows` — at the defaults, a trace of 7 or fewer rows renders unchanged with no hint, and a trace of 8 or more rows collapses to 5 preview rows plus the hint.

Behavior details:

- **Tail by default, head optional.** `"tail"` shows the most recent reasoning, so a streaming preview rolls forward as new text arrives. With `"head"` it shows the first rows instead.
- **Whole source lines only.** Truncation never cuts in the middle of a Markdown source line, and at least one source line is always included — so a single long wrapped line may overshoot the preview budget.
- **Fences stay balanced.** If a slice starts or ends inside a fenced code block, the extension prepends/appends a matching fence line (synthetic fence lines don't count toward `previewRows`), and the hint is placed outside any fence, separated by a blank line.
- **Hint wording.** Once finished: `… {N} earlier, ctrl+o`, where `N` is the exact number of source lines omitted from the preview. While streaming: `… ctrl+o`, with no number until the message finishes and the exact count appears on the final render. The hint is styled with the current theme's dim style when a theme is available.
- **Short traces are untouched.** If no collapse is needed, or the extension is disabled, or tool output is expanded, the original Markdown is returned unchanged.

## Expanding and hiding

- **Ctrl+O (global expansion).** Pressing Pi's existing Ctrl+O (`app.tools.expand`) expands both tool output *and* thinking in full; pressing it again returns thinking to the preview. This is global across the whole conversation, not per-message or per-run, and the extension reads Pi's live expansion state rather than keeping its own toggle. It registers no new shortcut.
- **Ctrl+T (Hide thinking) stays authoritative.** Pi's `hideThinkingBlock` setting (default Ctrl+T) still hides thinking entirely and shows Pi's normal hidden label (e.g. `Thinking...`) — no preview or hint in that mode. Unhiding returns to the preview (if Ctrl+O is collapsed) or the full trace (if expanded). The extension never reads or changes that setting for rendering, and never touches the hidden label.
- **Mouse clicks are untouched.** Pi's existing per-run click behavior is left exactly as Pi implements it: clicking a visible thinking run collapses it to the hidden label, and clicking the hidden label reveals that run again (through this extension's preview when Ctrl+O is collapsed, or in full when expanded). Clicking does not toggle preview/full directly.

## Configuration

Settings are extension-owned and live in their own file inside Pi's agent directory (normally `~/.pi/agent`), i.e. `pi-collapse-thinking/settings.json` under that directory — separate from Pi's own `settings.json`, which this extension never edits. The file is **not created on startup**; with no file present, the defaults above apply. It is first created when you change a setting with the `/collapse-thinking` command (see below), and it is re-read on each session start, so hand edits take effect on reload/restart.

```json
{
  "enabled": true,
  "previewRows": 5,
  "thresholdRows": 2,
  "side": "tail"
}
```

| Field | Type / validation |
| --- | --- |
| `enabled` | boolean |
| `previewRows` | integer, 1–50 inclusive |
| `thresholdRows` | integer, 0–50 inclusive |
| `side` | `"tail"` or `"head"` |

An invalid or unparseable file falls back to the defaults for the affected fields and reports a warning once in the TUI on session start; unknown keys are ignored. It never crashes Pi.

## Command: `/collapse-thinking`

```text
/collapse-thinking              # same as: status
/collapse-thinking status       # show effective config, global expansion state, and Pi's Hide-thinking value (read-only); saves nothing
/collapse-thinking on           # enable previews
/collapse-thinking off          # disable previews (full traces always)
/collapse-thinking rows N       # set previewRows (1–50)
/collapse-thinking threshold N  # set thresholdRows (0–50)
/collapse-thinking side head|tail
```

A valid change applies immediately (and refreshes the TUI), updates the in-memory config, and saves the full config to the extension's settings file. Invalid arguments show usage and change nothing. If saving the file fails, you get a warning and the change is kept in memory for the current session only.

## Limitations

- **Estimated rows.** Visual row counts are estimated from the raw Markdown source lines wrapped at the current width, not from Pi's rendered Markdown layout. Headings, tables, nested lists, LaTeX/Mermaid-like constructs, or other unusual Markdown may differ by a few rows, and code-fence balancing is best-effort.
- **Literal `ctrl+o` in the hint.** The hint always says `ctrl+o`, even if you remap `app.tools.expand` to another key. Expansion still follows whatever key Pi uses, because the extension reads Pi's expansion state — only the wording is fixed.
- **Width fuzzing.** Previews are cached in 16-column width buckets to make resize handling cheap, so within a bucket the preview may be a row or two over/under the target budget. This is cosmetic only.
- **Other Markdown transformers.** If another extension also transforms `assistant-thinking` Markdown, it runs before or after this one (in load order); this extension operates on the Markdown it receives and keeps its hint simple plain text.
- **Exports and sessions keep everything.** HTML export, share output, and session JSONL contain the full thinking, unaffected by this extension — as does the model context. Only the interactive TUI rendering is collapsed.
- **Hidden mode shows the label, not a preview.** With Hide thinking on, you get Pi's normal `Thinking...` label. That is intentional: Ctrl+T remains authoritative.
- **Main-screen scrollback.** On the main (non-fullscreen) screen, lines already committed to scrollback may not be erased when a huge expanded trace collapses again; that is a Pi renderer characteristic, not something this extension controls.

## Persistence and restart behavior

- **Extension settings** persist in `pi-collapse-thinking/settings.json` in the agent directory once changed via the command.
- **Global expansion (Ctrl+O)** is Pi's in-memory state: it is not persisted by this extension and resets to collapsed when the Pi process restarts.
- **Hide thinking (Ctrl+T)** persists through Pi's own settings, independently of this extension; the extension never modifies it.

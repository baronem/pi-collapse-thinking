# pi-collapse-thinking

A display-only Pi extension for **Pi 1.12.0** that collapses long visible assistant thinking traces in the interactive TUI to a compact preview plus a dim hint line. It reuses Pi's existing global Ctrl+O tool-output expansion state instead of adding its own shortcut or state, and it never changes Pi's settings, hidden-thinking behavior, session JSONL, model context, exports, shares, or core code. The full thinking trace remains intact everywhere; only the interactive rendering is shortened.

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

## Behavior

When thinking is visible and tool output is collapsed (the Ctrl+O state), a thinking trace is shown as:

- **Fixed first-5-row preview.** The collapsed preview shows the first 5 visual rows of the trace at the current width, followed by a separate dim hint line. The hint line is additional to those 5 rows. The preview is head-only and does not roll: while a message streams, the preview stays anchored to the beginning of the trace, and a trace that starts short renders in full until it grows past the preview.
- **Short traces are unchanged.** A trace that fits within 5 visual rows renders exactly as received, with no hint.
- **Whole source lines only.** Preview selection takes whole Markdown source lines from the start until adding the next line would exceed the 5-row budget, always including at least the first line — so a single long wrapped line may overshoot the budget. If no source lines would be hidden, the trace renders unchanged with no hint.
- **Fences stay balanced.** When the selected head slice ends inside a fenced code block, a matching closing fence is appended before the hint. The hint stays outside any fence.
- **Hint wording.** When the message has finished, the hint reads `… N more, ctrl+o`, where `N` is the number of omitted source lines. While streaming, it reads `… ctrl+o` with no count. The hint uses the current theme's dim style when available.

## Expanding and hiding

- **Ctrl+O (global expansion).** Pi's existing Ctrl+O expansion state expands both tool output and thinking in full; toggling it back returns thinking to the preview. Expansion is global across the conversation and is read live from Pi, not tracked by the extension. No new shortcut is registered.
- **Ctrl+T (Hide thinking) stays authoritative.** Pi's hidden thinking mode still hides thinking entirely and shows Pi's normal hidden label (for example, `Thinking...`), with no preview or hint. Unhiding returns to the preview when Ctrl+O is collapsed or to the full trace when expanded. The extension never reads or modifies Pi's hidden-thinking setting or label.
- **Mouse clicks are untouched.** Pi's native per-run click behavior remains exactly as Pi implements it: clicking a visible thinking run collapses it to the hidden label, and clicking the hidden label reveals it again (through the preview when collapsed, or in full when expanded). Clicking does not toggle preview/full directly.

## Limitations

- **Estimated rows from raw Markdown.** Row counts come from wrapping the raw Markdown source lines at the current width, not from Pi's rendered layout. Headings, tables, nested lists, LaTeX/Mermaid-like constructs, or unusual Markdown may differ by a few rows, and fence balancing is best-effort.
- **Literal `ctrl+o` wording.** The hint always says `ctrl+o`, even if `app.tools.expand` is remapped. Expansion still follows whatever key Pi uses; only the hint text is fixed.
- **Width-cache drift.** Previews are cached in 16-column width buckets to keep resizing cheap, so within a bucket the preview may be a row or two over or under the target budget. This is cosmetic and recomputes when crossing a bucket.
- **Other Markdown transformers.** If another extension also transforms `assistant-thinking` Markdown, this extension operates on the Markdown it receives (in load order) and keeps its hint as simple plain text.
- **Exports and sessions keep full thinking.** HTML export, share output, session JSONL, and model context all contain the full thinking, unaffected by this extension. Only interactive TUI rendering is collapsed.
- **Hidden mode shows the label, not a preview.** With Hide thinking on, Pi's normal label is shown; the extension does not transform or replace it.
- **Main-screen scrollback.** On the main (non-fullscreen) screen, lines already committed to scrollback may not be erased when a large expanded trace collapses again. That is a Pi renderer characteristic, not something this extension controls.

## Persistence and restart

- **Expansion state is in memory.** Ctrl+O expansion is Pi's in-memory state; this extension does not persist it, so it resets to collapsed when Pi restarts.
- **Full thinking stays in the session.** Session JSONL and exports are never rewritten by this extension.
- **Hide thinking is Pi's own state.** Ctrl+T / `hideThinkingBlock` persists through Pi's settings independently of this extension, which never modifies it.
- **No extension-owned persisted state.** The extension writes no files and keeps only transient render caches for the current process.

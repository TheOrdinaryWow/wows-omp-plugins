# snippets reference

This page covers the file format, matching rules, settings, and state storage for maintainers and client authors. For day-to-day use, see the [README](README.md).

## Snippet files

Snippets live in two directories:

| Scope | Path | Notes |
|---|---|---|
| `global` | `<agent dir>/snippets/<key>.md` | `<agent dir>` is `getAgentDir()` (`~/.omp/agent` by default). |
| `workspace` | `<cwd>/.omp/snippets/<key>.md` | `<cwd>` is the session's working directory. |

A workspace snippet with the same key as a global snippet shadows it. The global entry stays listed as shadowed and never matches.

### Key

The key is the filename without `.md`. It must match:

```text
^[A-Za-z0-9_-]{1,64}$
```

Files whose names do not match are reported as problems and skipped. Problems never stop the plugin.

### Format

A file has an optional frontmatter block and a body:

```markdown
---
description: One line describing the snippet
---
Body text. Every line after the frontmatter is the body.
```

Rules:

- The frontmatter is optional. When present, it starts with a `---` line, ends with a `---` line, and may contain only `description: <value>`. The value is a bare one-line scalar, a double-quoted JSON string, or a single-quoted string with `''` escapes.
- Any other frontmatter key, a second `description`, or a block scalar is an error and the file is skipped.
- Without frontmatter, the whole file is the body. Trailing newlines are trimmed from the body. Other whitespace is kept.
- An empty body loads. Using such a snippet (insert or send) fails with an error and does not count a use.

Writes from the console use the same format (`formatSnippetSource`). Hand edits are read on the next load.

## Trigger words

A trigger word is the trigger setting, the key, and the trigger setting again (closed) or once (open):

| `matching` | Example with `trigger: "."` and key `review` |
|---|---|
| `closed` (default) | `.review.` |
| `open` | `.review` |

The trigger must not contain whitespace or any of these characters: `/ ! @ ^ # : $ \` \\`. An invalid trigger disables expansion, warns once, and never falls back to `.`.

An empty trigger turns off expansion and highlighting. Snippets are then usable only from `/snippets`.

## Matching

Matching is case-sensitive and uses the `u` flag. Only keys of enabled, non-shadowed snippets match.

Boundaries match the host highlight boundaries so the glow and the expansion agree:

```text
left:   (?<![\p{L}\p{N}_./\\-])(?<!::)
right:  (?![\p{L}\p{N}_/\\-])(?!\.[\p{L}\p{N}_-])(?!\()
```

Additional rules:

- Matches are found only in prose. The text is passed through `maskNonProse` from `@oh-my-pi/pi-coding-agent/modes/view-model/prompt/markdown-prose`, which blanks code spans, fenced code blocks, and XML or HTML sections while keeping the length. Only matches that land in prose expand.
- Shell and Python sigils (`!`, `$`) at the start of the trimmed text skip expansion entirely.
- Expansion is a single pass. Bodies are never expanded again.
- Each expansion counts one use in the state file.

### Escape

A backslash immediately before a trigger occurrence keeps it literal. The backslash is removed from the sent text only when what follows would be a match of an existing key. For example, `\.review.` sends `.review.`.

## Settings

Settings are read from the plugin's `omp.settings` entry with `getPluginSettings("wows-omp-plugin-snippets", cwd)` on every use.

| Key | Type | Default | Meaning |
|---|---|---|---|
| `trigger` | string | `"."` | Literal trigger prefix. Empty disables expansion and highlighting. |
| `matching` | `"closed"` \| `"open"` | `"closed"` | Trigger word shape. |

The plugin has no replace-mode setting. Expansion always happens at send.

## Expansion at send

Expansion runs in the extension `input` event (`pi.on("input", ...)`), which returns `{ text }`. It applies to sources `interactive` and `rpc`. Text from source `extension` is never expanded.

The store reloads on session start, on every `input` event, and after every console change. The highlighted words are refreshed after each reload, on `session_start` and `session_switch`.

Highlights are a composer decorator (`ctx.ui.composer.addDecorator`), attached once when the interactive TUI has a composer and removed on `session_shutdown`; RPC, ACP and headless sessions have no composer and get none. It marks each active trigger word standing as prose, found with `magicKeywordRanges` from `@oh-my-pi/pi-coding-agent/session/magic-keywords`, so it uses the host's magic-keyword boundaries. Snippet words take a still gradient over hues `190` to `290` in the terminal and the accent color in Tern.

## Console, form, and dialogs

The console and the form are each one pi-tui node tree that the terminal paints and Tern draws natively.

- The console is a `picker` shown in place of the editor, as the host's own pickers are. The terminal paints it as a framed sheet: the All, Global and Workspace tabs and the search field at the top, the rows, the preview below them, the key hints and the result and problem lines. A long body shows as much as fits the terminal height, and PgUp and PgDn scroll it. Tern draws its picker sheet with the whole body in the preview.
- The form is a `SnippetForm` overlay. Tern gets an `overlay` sheet with role `omp.overlay.snippets.form`; the terminal paints a framed card. It resolves to a draft of `key`, `scope`, `description`, and `body`. Keys reach the form, which edits the focused field; Tern edits arrive per field.
- On save, the command formats the draft with `formatSnippetSource(description, body)` and writes it with `store.write`. A changed key renames the file first with `store.rename`, keeping its state, then writes the text when it changed.
- Without the custom UI (`ctx.mode` not `tui`, or no `ctx.ui.custom`), the same draft comes from `ctx.ui.input`, `ctx.ui.select` (scope, new snippets only), and `ctx.ui.editor` (body). No path shows frontmatter.
- In the form, Enter moves to the next field from Key, Scope or Description, adds a line in Body, and presses Save or Cancel when one is focused. Left, Right or Space switches Scope. Saving with an invalid key moves the cursor to Key and shows the reason. In Tern, click a field to edit it.
- In the Tern console, the search field and the All, Global and Workspace tabs sit at the top, the preview sits below the list, and an action bar holds the actions with their shortcuts.
- In the native form, Save and Cancel sit in the overlay header, outside the scrollable body.
- `/snippets list` emits a `wows-omp-snippets.list` message. Tern renders it as a structured card with Open buttons. The terminal renders the Markdown `snippet:` links, which are handled by `link_activate`. Both open a read-only picker with the matching scope and key selected. Workspace links are valid only for the workspace that produced them.
- Deletion uses an approval select. Only `Delete <path>` authorizes removing the snippet.

## Without the terminal UI

| Host | Behavior |
|---|---|
| Terminal TUI | Full console, with highlights in the editor. |
| Tern | Expansion works. The console is a native picker sheet, and New and Edit open a native form. |
| RPC and ACP | Expansion works. `/snippets` uses selector dialogs for the list and actions. New and Edit ask one dialog per field: key, then scope when creating, then description, then body. On edit, an empty key or description keeps the current value, and `-` clears the description. Clients without an editor get no Insert action, and `/snippets <key>` shows an error pointing to `/snippets send <key>`. |
| No UI | `/snippets` posts the list and any problems as a message. Expansion still works. |

## State file

Personal state lives outside the repository:

```text
<agent dir>/wows-omp-plugins/snippets/state.json
```

Schema, version 1:

```json
{
  "version": 1,
  "entries": {
    "global:<key>": { "disabled": true, "pinned": true, "uses": 3 },
    "workspace:<absolute workspace dir>:<key>": { "uses": 1 }
  }
}
```

- `id` is `global:<key>` or `workspace:<absolute workspace dir>:<key>`.
- `disabled`, `pinned`, and `uses` are optional. Missing fields mean `false`, `false`, and `0`.
- A missing file is empty state. A corrupt file is empty state and triggers a warning. The plugin does not overwrite a corrupt file silently.

## Problems

Each load reports problems: unreadable files, invalid keys, bad frontmatter, and a corrupt state file. Problems appear as the console's persistent warning line (first problem plus a count) and in the headless list. Notices go to `ctx.ui.notify` when a UI exists; otherwise they are posted as a display message. Problems never stop expansion of other snippets.

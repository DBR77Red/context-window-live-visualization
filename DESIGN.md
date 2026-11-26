# Design notes

## Goal

A persistent two-line display at the bottom of every Claude Code session showing
context window usage, 5-hour session limit, weekly limit, conversation name, model,
effort level, folder and git branch — with colors that follow the active theme.

## Mechanism

Claude Code's native **status line** feature (`statusLine` in `settings.json`), not a
skill — skills run on demand and cannot render persistently. Claude Code pipes session
JSON to the configured command on stdin every time the display updates (throttled to
roughly 300ms) and renders whatever the command prints to stdout.

## Output

```
[ my-session ]  |  Opus 5 xhigh  |  my-project (feat/some-branch)
[▓▓▓▓░░░░░░] [ 38% ] ctx  |  5h [ 23% ] (resets 17:00)  |  wk [ 41% ] (resets Tue)
```

`[ … ]` denotes a badge: section-colored background with terminal-black text, matching
the native session-name pill. No emoji, by choice — the line should read as part of the
CLI's own chrome, not as decoration.

## Data sources (status line stdin JSON)

| Segment | Field | Absent/null behavior |
|---|---|---|
| Session name | `session_name` (set via `/rename`) | dim `unnamed — /rename` hint |
| Session pill color | last `{"type":"agent-color"}` line in `transcript_path` (written by `/color`), rendered via the theme palette; `theme` read from `settings.json` | cyan — same default as the native pill |
| Model | `model.display_name` | `Claude` |
| Effort level | `effort.level` — the reasoning effort set for the session (`low`, `medium`, `high`, `xhigh`, `max`); a change shows on the next refresh | omitted — the payload carries no `effort` for a model without the effort parameter |
| Folder | `workspace.current_dir` | omitted |
| Git branch | parsed from `.git/HEAD` (follows worktree `gitdir:` pointers; no git process) | omitted |
| Context | `context_window.used_percentage` | `0%` |
| 5h limit | `rate_limits.five_hour.used_percentage` / `.resets_at` | dim `5h …` (appears after the first API response; Pro/Max plans only) |
| Weekly limit | `rate_limits.seven_day.used_percentage` / `.resets_at` | dim `wk …` |

## Rules

- **One color for everything.** The session's `/color` tints the name pill, the context
  bar, the effort level's text (beside the bold model name, with no badge of its own),
  and all three percentage badges alike. There is deliberately *no* severity
  coloring — a bar that turns red at 80% trains you to read color instead of the number,
  and it collides with the pill color. Everything follows `/color`, always. Colors
  resolve through the active theme's palette; no raw ANSI except dim/bold.
- **Session pill matches the native one.** Truecolor background from `SESSION_PALETTES`
  plus terminal-black text. Change `/color` and the pill follows on the next refresh.
  Palettes exist for `dark`, `light`, `dark-daltonized`, `light-daltonized`, `dark-ansi`
  and `light-ansi`; an unknown theme falls back to `dark`. These values were extracted
  from the CLI binary's own theme objects (keys `*_FOR_SUBAGENTS_ONLY`) so they match the
  native UI exactly. If a CLI update changes them, re-extract:

  ```
  rg -a -o 'red_FOR_SUBAGENTS_ONLY:"[^"]+".{0,320}' <path-to-claude-binary>
  ```

- **Reset times:** 5-hour window renders as local `HH:mm`; weekly renders as a weekday
  name. A percentage without a horizon is not actionable.
- **Width:** read the `COLUMNS` env var (provided by Claude Code 2.1.153 and later) and
  truncate the session name first, with `…`, if line 1 would otherwise wrap.
- **Never blank.** A top-level try/catch prints a minimal fallback line, so a bad payload
  or a missing field degrades to `Claude` rather than to a stack trace or an empty bar.
- **No subprocesses.** The branch comes from reading `.git/HEAD` directly rather than
  shelling out to git. At a refresh every ~300ms, spawning a process is the difference
  between an instant status line and a laggy one.

## Testing

Pipe mock payloads to the script and inspect the output — see the README for the command.
Cover: a full payload · no `rate_limits` · no `effort` · null context and no session
name · a non-git directory. Then restart Claude Code (or open a new tab) to see it live.

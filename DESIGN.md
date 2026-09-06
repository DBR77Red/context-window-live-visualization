# Design notes

## Goal

A persistent two-line display at the bottom of every Claude Code session showing
context window usage, 5-hour session limit, weekly limit, conversation name, model,
folder and git branch — with colors that follow the active theme.

## Mechanism

Claude Code's native **status line** feature (`statusLine` in `settings.json`), not a
skill — skills run on demand and cannot render persistently. Claude Code pipes session
JSON to the configured command on stdin and renders whatever the command prints to stdout.

The command runs on **session-state changes** — a new message, a permission-mode or
vim-mode change — debounced by 300ms, plus once on mount. It is not a timer, and the
`statusLine` settings block exposes no refresh interval (only `type`, `command` and
`padding`), so an idle session keeps the last rendered values until the next turn. Nothing
these meters show moves while idle, so that is the right trade — but it does mean every run
sits on the display path, and a slow one is felt.

## Output

```
[ my-session ]  |  Opus 5  |  my-project (feat/some-branch)
[▓▓▓▓░░░░░░] [ 38% ] ctx  |  5h [ 23% ] (resets 17:00)  |  wk [ 41% ] (resets Tue)
```

`[ … ]` denotes a badge: section-colored background with terminal-black text, matching
the native session-name pill. No emoji, by choice — the line should read as part of the
CLI's own chrome, not as decoration.

## Data sources (status line stdin JSON)

| Segment | Field | Absent/null behavior |
|---|---|---|
| Session name | `session_name` (set via `/rename`) | dim `unnamed — /rename` hint |
| Session pill color | last `{"type":"agent-color"}` line in `transcript_path` (written by `/color`), rendered via the theme palette | cyan — same default as the native pill |
| Theme | managed settings → CLI global config (`$CLAUDE_CONFIG_DIR/.config.json`, `~/.claude.json`) → project → user `settings.json`, first hit wins | `dark` (also for `auto`, custom and unknown themes) |
| Model | `model.display_name` | `Claude` |
| Folder | `workspace.current_dir` | omitted |
| Git branch | parsed from `.git/HEAD` (follows worktree `gitdir:` pointers; no git process) | omitted |
| Context | `context_window.used_percentage` | `0%` |
| 5h limit | `rate_limits.five_hour.used_percentage` / `.resets_at` | dim `5h …` (appears after the first API response; Pro/Max plans only) |
| Weekly limit | `rate_limits.seven_day.used_percentage` / `.resets_at` | dim `wk …` |

## Rules

- **One color for everything.** The session's `/color` tints the name pill, the context
  bar, and all three percentage badges alike. There is deliberately *no* severity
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

- **Reset times:** 5-hour window renders as local `HH:mm`. A percentage without a horizon
  is not actionable. The weekly window renders as a weekday name, except at the two edges
  where a weekday is ambiguous: a reset later *today* shows `HH:mm`, and one a full seven
  days out — which lands on today's weekday and would read as "today" — shows `Tue 9/15`.
- **Width:** read the `COLUMNS` env var (provided by Claude Code 2.1.153 and later) and
  degrade until the row fits, rather than letting it wrap onto a third line. Line 1
  truncates the session name first (with `…`, down to 6 characters), then drops the branch,
  the folder and finally the model. Line 2 drops the `(resets …)` parentheticals, then the
  weekly and 5-hour windows. The context bar is the floor: below ~22 columns it is printed
  as-is.
- **Transcript reads are incremental.** The `/color` entry is written once, wherever in the
  session it was run, so it cannot simply be read off the tail — but re-reading a
  tens-of-MB transcript on every refresh is O(size) per message. The scan resumes from the
  byte offset and color recorded in a temp-dir cache file, re-reading a 1 KB overlap so an
  entry split by the previous scan is still matched, and starts over if the transcript
  shrank.
- **Never blank.** A top-level try/catch prints a minimal fallback line, so a bad payload
  or a missing field degrades to `Claude` rather than to a stack trace or an empty bar.
- **No subprocesses.** The branch comes from reading `.git/HEAD` directly rather than
  shelling out to git. On a line that re-renders after every message, spawning a process is
  the difference between an instant status line and a laggy one.

## Testing

Pipe mock payloads to the script and inspect the output — see the README for the command.
Cover: a full payload · no `rate_limits` · null context and no session name · a
non-git directory · `COLUMNS=40` and `COLUMNS=24` for the narrow-terminal ladder. Then
restart Claude Code (or open a new tab) to see it live.

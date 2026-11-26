# Context Window Live Visualization

A zero-dependency status line for [Claude Code](https://claude.com/claude-code) that keeps
your context window, 5-hour limit and weekly limit visible at all times — so you find out
you're at 90% *before* a compaction interrupts your work, not after.

```
[ my-session ]  |  Opus 5 xhigh  |  my-project (feat/some-branch)
[▓▓▓▓░░░░░░] [ 38% ] ctx  |  5h [ 23% ] (resets 17:00)  |  wk [ 41% ] (resets Tue)
```

**Line 1** — session name (`/rename`), model and its effort level, working folder and git
branch.
**Line 2** — context window as a 10-block bar plus a percentage, then both rate-limit
windows with the time each one resets.

Every color is lifted from Claude Code's own theme palette, so the badges match the native
`/color` pill exactly and the whole line re-tints when you change it. Daltonized (colorblind)
themes are supported, and no state is ever encoded in color alone — every value is also
printed as a number.

## Install

Requires Node 18+ (only Node's own `fs`, `path` and `os` — nothing to `npm install`).

**1. Copy the script** next to your Claude Code settings:

```bash
# macOS / Linux
curl -o ~/.claude/statusline.mjs https://raw.githubusercontent.com/DBR77Red/context-window-live-visualization/main/statusline.mjs
chmod +x ~/.claude/statusline.mjs
```

```powershell
# Windows (PowerShell)
Invoke-WebRequest -Uri https://raw.githubusercontent.com/DBR77Red/context-window-live-visualization/main/statusline.mjs -OutFile "$env:USERPROFILE\.claude\statusline.mjs"
```

**2. Register it** in `~/.claude/settings.json` (`%USERPROFILE%\.claude\settings.json` on
Windows):

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/absolute/path/to/.claude/statusline.mjs\""
  }
}
```

Use an absolute path — the command does not run from your home directory. On Windows,
forward slashes work fine inside the JSON string.

**3. Restart Claude Code**, or open a new tab.

## How it works

Claude Code pipes a JSON payload describing the current session to the configured command
on stdin, roughly every 300ms, and renders whatever it prints. This script reads that
payload, formats two lines, and writes them to stdout. That's the whole contract.

Two deliberate constraints keep it instant at that refresh rate: it spawns **no
subprocesses** (the git branch comes from reading `.git/HEAD` directly, worktree pointers
included), and it does **no network calls**.

If anything goes wrong — a malformed payload, a missing field, an unreadable transcript —
a top-level catch prints a minimal fallback line. The status line never goes blank and
never shows you a stack trace.

## Rate limit segments

The `5h` and `wk` segments come from `rate_limits` in the payload, which is populated on
Pro and Max plans and appears after the session's first API response. Until then, and on
plans without it, those segments render as a dim `5h …` placeholder rather than a
misleading `0%`.

## Testing changes

Pipe a mock payload straight into the script:

```bash
echo '{
  "session_name": "my-session",
  "model": { "display_name": "Opus 5" },
  "effort": { "level": "xhigh" },
  "workspace": { "current_dir": "/path/to/a/repo" },
  "context_window": { "used_percentage": 38 },
  "rate_limits": {
    "five_hour": { "used_percentage": 23, "resets_at": 1780000000 },
    "seven_day": { "used_percentage": 41, "resets_at": 1780400000 }
  }
}' | node statusline.mjs
```

Worth covering: a full payload, one with no `rate_limits`, one with no `effort`, one with
null context and no session name, and a run from a non-git directory.

## Customizing

- **Colors** — `SESSION_PALETTES` near the top maps each Claude Code theme to its eight
  pill colors. The active theme is read from your `settings.json`.
- **Bar width** — the `10` in `filled`/`"░".repeat(10 - filled)` inside `main()`.
- **Layout** — `line1` and `line2` are assembled at the bottom of `main()` from small
  segment helpers; reorder or drop segments there.

See [DESIGN.md](DESIGN.md) for the data-source table and the reasoning behind the rules
(one color for everything, no severity tinting, never blank).

## License

MIT — see [LICENSE](LICENSE).

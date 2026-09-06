#!/usr/bin/env node
// Global Claude Code status line — two lines:
//   [ session-name ]  |  Model  |  folder (branch)
//   [▓▓▓▓░░░░░░] [ 38% ] ctx  |  5h [ 23% ] (resets 17:00)  |  wk [ 41% ] (resets Tue)
// Every color comes from Claude Code's own theme palette (read from the same config
// the CLI itself paints from), so the badges match the native /color pill exactly.
// One color for everything — there is deliberately no severity tinting, see DESIGN.md.
// Nothing is hard-coded to raw ANSI except dim/bold.
// Design notes: DESIGN.md

import {
  readFileSync,
  writeFileSync,
  statSync,
  existsSync,
  openSync,
  readSync,
  closeSync,
} from "node:fs";
import { join, dirname, resolve, isAbsolute, basename } from "node:path";
import { homedir, tmpdir } from "node:os";

const RESET = "\x1b[0m";
const paint = (code, s) => `\x1b[${code}m${s}${RESET}`;
const dim = (s) => paint("2", s);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const width = (s) => strip(s).length;
const pad2 = (n) => String(n).padStart(2, "0");
// Truncate to `max` printable cells, marking the cut with an ellipsis.
const clip = (s, max) =>
  s.length <= max
    ? s
    : max <= 1
      ? s.slice(0, Math.max(0, max))
      : s.slice(0, max - 1) + "…";

// Color entries are either truecolor {r,g,b} or an ANSI base color {n, bright}.
const RGB = (r, g, b) => ({ r, g, b });
const ANSI = (n, bright = false) => ({ n, bright });
const toBg = (c) =>
  "r" in c ? `48;2;${c.r};${c.g};${c.b}` : String((c.bright ? 100 : 40) + c.n);
const toFg = (c) =>
  "r" in c ? `38;2;${c.r};${c.g};${c.b}` : String((c.bright ? 90 : 30) + c.n);

// Badge: section-colored background around the text, terminal-black (30) font —
// the same look as Claude Code's native session-name pill.
const badge = (color, s) => paint(`${toBg(color)};30`, ` ${s} `);

// Palettes lifted from Claude Code's own theme objects (*_FOR_SUBAGENTS_ONLY keys),
// so all colors match the native UI for the active theme. /color appends
// {"type":"agent-color",...} to the transcript; the last entry wins.
// Default (no /color) is cyan, same as the CLI.
const SESSION_PALETTES = {
  dark: {
    red: RGB(220, 38, 38),
    blue: RGB(106, 155, 204),
    green: RGB(22, 163, 74),
    yellow: RGB(202, 138, 4),
    purple: RGB(130, 125, 189),
    orange: RGB(217, 119, 87),
    pink: RGB(196, 102, 134),
    cyan: RGB(8, 145, 178),
  },
  "dark-daltonized": {
    red: RGB(255, 102, 102),
    blue: RGB(102, 178, 255),
    green: RGB(102, 255, 102),
    yellow: RGB(255, 255, 102),
    purple: RGB(178, 102, 255),
    orange: RGB(255, 178, 102),
    pink: RGB(255, 153, 204),
    cyan: RGB(102, 204, 204),
  },
  "light-daltonized": {
    red: RGB(204, 0, 0),
    blue: RGB(0, 102, 204),
    green: RGB(0, 204, 0),
    yellow: RGB(255, 204, 0),
    purple: RGB(128, 0, 128),
    orange: RGB(255, 128, 0),
    pink: RGB(255, 102, 178),
    cyan: RGB(0, 178, 178),
  },
  "dark-ansi": {
    red: ANSI(1, true),
    blue: ANSI(4, true),
    green: ANSI(2, true),
    yellow: ANSI(3, true),
    purple: ANSI(5, true),
    orange: ANSI(1, true),
    pink: ANSI(5, true),
    cyan: ANSI(6, true),
  },
  "light-ansi": {
    red: ANSI(1),
    blue: ANSI(4),
    green: ANSI(2),
    yellow: ANSI(3),
    purple: ANSI(5),
    orange: ANSI(1, true),
    pink: ANSI(5, true),
    cyan: ANSI(6),
  },
};
SESSION_PALETTES.light = SESSION_PALETTES.dark; // CLI uses the same set for both

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null; // missing or malformed — treat as "not configured here"
  }
}

// Where the active theme can live, highest precedence first. The CLI paints from
// its global config file (~/.claude.json, or $CLAUDE_CONFIG_DIR/.config.json when
// that exists), a managed policy file can pin it, and settings files carry it in
// some versions — reading only ~/.claude/settings.json silently gave everyone the
// dark palette.
function themeSources(cwd) {
  const home = homedir();
  const cfgDir = process.env.CLAUDE_CONFIG_DIR || home;
  const paths = [];

  // 1. Managed (admin) settings.
  if (process.platform === "darwin")
    paths.push("/Library/Application Support/ClaudeCode/managed-settings.json");
  else if (process.platform === "win32")
    paths.push(
      join(
        process.env.ProgramFiles || "C:\\Program Files",
        "ClaudeCode",
        "managed-settings.json",
      ),
      join(
        process.env.ProgramData || "C:\\ProgramData",
        "ClaudeCode",
        "managed-settings.json",
      ),
    );
  else paths.push("/etc/claude-code/managed-settings.json");

  // 2. The CLI's own global config — the value /theme actually writes.
  paths.push(join(cfgDir, ".config.json"), join(cfgDir, ".claude.json"));

  // 3. Project settings, nearest directory first, then user settings.
  let d = cwd ? resolve(cwd) : home;
  for (let i = 0; i < 40; i++) {
    paths.push(
      join(d, ".claude", "settings.local.json"),
      join(d, ".claude", "settings.json"),
    );
    const parent = dirname(d);
    if (d === home || parent === d) break;
    d = parent;
  }
  paths.push(join(home, ".claude", "settings.json"));
  return paths;
}

function loadPalette(cwd) {
  for (const path of themeSources(cwd)) {
    const theme = readJson(path)?.theme;
    // Values with no palette we can resolve ("auto", "custom:<slug>", anything a
    // newer CLI adds) fall through to the next source, then to dark.
    if (typeof theme === "string" && SESSION_PALETTES[theme])
      return SESSION_PALETTES[theme];
  }
  return SESSION_PALETTES.dark;
}

function lastAgentColor(text) {
  const i = text.lastIndexOf('"agentColor"');
  if (i === -1) return null;
  const m = text.slice(i, i + 60).match(/"agentColor"\s*:\s*"(\w+)"/);
  return m ? m[1] : null;
}

const CHUNK = 1 << 20;
const OVERLAP = 1 << 10; // one generous transcript line, so a split entry still matches

// Last "agentColor" in [from, to), read a chunk at a time so a huge transcript
// never lands in memory whole.
function scanRange(fd, from, to) {
  let found = null;
  let carry = "";
  for (let pos = from; pos < to; ) {
    const len = Math.min(CHUNK, to - pos);
    const buf = Buffer.allocUnsafe(len);
    readSync(fd, buf, 0, len, pos);
    pos += len;
    const text = carry + buf.toString("utf8");
    const color = lastAgentColor(text);
    if (color) found = color;
    carry = text.slice(-OVERLAP);
  }
  return found;
}

// The /color entry is written once, wherever in the session it was run, and
// transcripts grow to tens of MB — re-reading the whole file on every refresh is
// O(size) per assistant message. So the scan is incremental: remember how far we
// read and what we found in a small cache file, then look only at the bytes
// appended since. A truncated or replaced transcript re-scans from the start.
function colorCachePath(transcript) {
  const key = basename(transcript).replace(/[^\w.-]/g, "_");
  return join(tmpdir(), `claude-statusline-color-${key}.json`);
}

function readLastAgentColor(path) {
  const size = statSync(path).size;
  if (!size) return null;
  const cachePath = colorCachePath(path);
  const cache = readJson(cachePath);
  const resume =
    cache &&
    cache.path === path &&
    typeof cache.scanned === "number" &&
    cache.scanned <= size
      ? cache
      : null;
  let color = resume && typeof resume.color === "string" ? resume.color : null;
  const from = resume ? Math.max(0, resume.scanned - OVERLAP) : 0;
  if (resume && resume.scanned === size) return color; // nothing appended

  const fd = openSync(path, "r");
  try {
    color = scanRange(fd, from, size) ?? color;
  } finally {
    closeSync(fd);
  }
  try {
    writeFileSync(cachePath, JSON.stringify({ path, scanned: size, color }));
  } catch {
    /* unwritable temp dir — just re-scan next time */
  }
  return color;
}

function sessionPillColor(data, pal) {
  let colorName = "default";
  try {
    const tp = data.transcript_path;
    if (tp && existsSync(tp)) colorName = readLastAgentColor(tp) ?? "default";
  } catch {
    /* unreadable transcript — fall through to default */
  }
  return pal[colorName] ?? pal.cyan; // "default"/unknown → cyan, like the CLI
}

// Resolve the current branch by reading .git/HEAD directly — no git process,
// so the status line stays instant. Follows worktree "gitdir:" pointer files.
function gitBranch(startDir) {
  try {
    let d = resolve(startDir);
    for (let i = 0; i < 40; i++) {
      const g = join(d, ".git");
      if (existsSync(g)) {
        let gitDir = g;
        if (statSync(g).isFile()) {
          const m = readFileSync(g, "utf8").match(/gitdir:\s*(.+)/);
          if (!m) return null;
          gitDir = m[1].trim();
          if (!isAbsolute(gitDir)) gitDir = resolve(d, gitDir);
        }
        const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
        const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/);
        return ref ? ref[1] : head.slice(0, 7); // detached HEAD → short sha
      }
      const parent = dirname(d);
      if (parent === d) break;
      d = parent;
    }
  } catch {
    /* not a repo / unreadable — just omit the branch */
  }
  return null;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const startOfDay = (d) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

function fmtTime(epochSec) {
  const d = new Date(epochSec * 1000);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// Weekly resets: a bare weekday is ambiguous at the edges of a seven-day window —
// a reset seven days out lands on today's weekday and reads as "later today". So
// today's reset shows the clock time, and anything a full week out (or already
// past) carries the date.
function fmtDay(epochSec) {
  const d = new Date(epochSec * 1000);
  const days = Math.round((startOfDay(d) - startOfDay(new Date())) / 86400000);
  if (days === 0) return fmtTime(epochSec);
  const day = DAY_NAMES[d.getDay()];
  return days >= 7 || days < 0
    ? `${day} ${d.getMonth() + 1}/${d.getDate()}`
    : day;
}

function limitSeg(label, win, fmtReset, color, withReset = true) {
  if (!win || win.used_percentage == null) return dim(`${label} …`);
  const pct = Math.round(win.used_percentage);
  let seg = `${label} ${badge(color, `${pct}%`)}`;
  if (withReset && win.resets_at)
    seg += " " + dim(`(resets ${fmtReset(win.resets_at)})`);
  return seg;
}

// Pick the first row that fits `cols`; rows are ordered richest first, and the
// last one is the irreducible minimum, used as-is if even that overflows.
function fit(rows, cols, sep) {
  let line = "";
  for (const parts of rows) {
    line = parts.filter(Boolean).join(sep);
    if (width(line) <= cols) break;
  }
  return line;
}

function main() {
  let data = {};
  try {
    data = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    /* keep defaults — render placeholders */
  }
  const cols = parseInt(process.env.COLUMNS || "", 10) || 120;
  const sep = dim("  |  ");
  const cwd = data.workspace?.current_dir || data.cwd || "";
  const pal = loadPalette(cwd);
  // One color for every badge and the bar: the session's /color. Change /color,
  // the whole status line re-tints on the next refresh. Deliberately no severity
  // coloring — see DESIGN.md.
  const pill = sessionPillColor(data, pal);

  // ---- line 1: session name | model | folder (branch)
  const model = paint("1", data.model?.display_name || "Claude");
  const branch = cwd ? gitBranch(cwd) : null;
  const folder = cwd ? basename(cwd) : "";
  const named = Boolean(data.session_name);
  const name = named ? data.session_name : "unnamed — /rename";
  const wrapName = named ? (s) => badge(pill, s) : dim; // badge padding costs 2 cells
  const nameCost = named ? 2 : 0;

  // Fit line 1 to COLUMNS: shrink the name first (down to MIN_NAME), then drop the
  // branch, the folder and finally the model. A row that overflows wraps and eats a
  // third terminal line, so something always has to give — including at widths where
  // the name alone cannot save it.
  const MIN_NAME = 6;
  const tails = [
    [model, folder && branch ? `${folder} ${dim(`(${branch})`)}` : folder],
    [model, folder],
    [model],
    [],
  ];
  let line1 = "";
  for (const parts of tails) {
    const tail = parts.filter(Boolean).join(sep);
    const budget = cols - nameCost - (tail ? width(sep) + width(tail) : 0);
    const last = parts.length === 0;
    if (budget < Math.min(name.length, MIN_NAME) && !last) continue;
    const shown = clip(name, Math.max(budget, 1));
    line1 = tail ? wrapName(shown) + sep + tail : wrapName(shown);
    break;
  }

  // ---- line 2: context bar | 5h limit | weekly limit
  const ctxPct = Math.round(data.context_window?.used_percentage ?? 0);
  const filled = Math.min(10, Math.max(0, Math.round(ctxPct / 10)));
  const bar =
    "[" +
    paint(toFg(pill), "▓".repeat(filled)) +
    dim("░".repeat(10 - filled)) +
    "]";
  const ctxSeg = `${bar} ${badge(pill, `${ctxPct}%`)} ${dim("ctx")}`;
  const fiveHour = (withReset) =>
    limitSeg("5h", data.rate_limits?.five_hour, fmtTime, pill, withReset);
  const weekly = (withReset) =>
    limitSeg("wk", data.rate_limits?.seven_day, fmtDay, pill, withReset);

  // Same idea on line 2: drop the reset times, then the windows, rather than wrap.
  const line2 = fit(
    [
      [ctxSeg, fiveHour(true), weekly(true)],
      [ctxSeg, fiveHour(false), weekly(false)],
      [ctxSeg, fiveHour(false)],
      [ctxSeg],
    ],
    cols,
    sep,
  );

  process.stdout.write(line1 + "\n" + line2 + "\n");
}

try {
  main();
} catch {
  // Never leave the status line blank or show a stack trace.
  process.stdout.write("Claude" + "\n");
}

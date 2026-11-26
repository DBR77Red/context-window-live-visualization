#!/usr/bin/env node
// Global Claude Code status line — two lines:
//   [ session-name ]  |  Model effort  |  folder (branch)
//   [▓▓▓▓░░░░░░] [ 38% ] ctx  |  5h [ 23% ] (resets 17:00)  |  wk [ 41% ] (resets Tue)
// Every color comes from Claude Code's own theme palette (read from settings.json),
// so the pill matches the native /color pill exactly and the severity badges use the
// theme's red/yellow/green — nothing is hard-coded to raw ANSI except dim/bold.
// Design notes: DESIGN.md

import { readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve, isAbsolute, basename } from "node:path";
import { homedir } from "node:os";

const RESET = "\x1b[0m";
const paint = (code, s) => `\x1b[${code}m${s}${RESET}`;
const dim = (s) => paint("2", s);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const pad2 = (n) => String(n).padStart(2, "0");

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

function loadPalette() {
  let theme = "dark";
  try {
    theme =
      JSON.parse(
        readFileSync(join(homedir(), ".claude", "settings.json"), "utf8"),
      ).theme || "dark";
  } catch {
    /* keep dark */
  }
  return SESSION_PALETTES[theme] ?? SESSION_PALETTES.dark;
}

function sessionPillColor(data, pal) {
  let colorName = "default";
  try {
    const tp = data.transcript_path;
    if (tp && existsSync(tp)) {
      const txt = readFileSync(tp, "utf8");
      const i = txt.lastIndexOf('"agentColor"');
      if (i !== -1) {
        const m = txt.slice(i, i + 60).match(/"agentColor":"(\w+)"/);
        if (m) colorName = m[1];
      }
    }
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

function fmtTime(epochSec) {
  const d = new Date(epochSec * 1000);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fmtDay(epochSec) {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][
    new Date(epochSec * 1000).getDay()
  ];
}

function limitSeg(label, win, fmtReset, color) {
  if (!win || win.used_percentage == null) return dim(`${label} …`);
  const pct = Math.round(win.used_percentage);
  let seg = `${label} ${badge(color, `${pct}%`)}`;
  if (win.resets_at) seg += " " + dim(`(resets ${fmtReset(win.resets_at)})`);
  return seg;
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
  const pal = loadPalette();
  // One color for every badge and the bar: the session's /color. Change /color,
  // the whole status line re-tints on the next refresh. Deliberately no severity
  // coloring — see DESIGN.md.
  const pill = sessionPillColor(data, pal);

  // ---- line 1: session name | model effort | folder (branch)
  const model = data.model?.display_name || "Claude";
  // The reasoning effort set for the session, in the session color. Claude Code
  // leaves the field out for a model with no effort parameter, and then the model
  // name stands alone.
  const effort =
    typeof data.effort?.level === "string" ? data.effort.level : "";
  const modelSeg =
    paint("1", model) + (effort ? " " + paint(toFg(pill), effort) : "");
  const cwd = data.workspace?.current_dir || data.cwd || "";
  const branch = cwd ? gitBranch(cwd) : null;
  const dirSeg = cwd
    ? basename(cwd) + (branch ? ` ${dim(`(${branch})`)}` : "")
    : "";

  const tail = [modelSeg, dirSeg].filter(Boolean).join(sep);
  // Badge padding takes 2 cells; leave the rest of the row to name + tail
  const nameBudget = cols - 2 - strip(sep + tail).length;
  let nameSeg;
  if (data.session_name) {
    let name = data.session_name;
    if (name.length > nameBudget && nameBudget > 6)
      name = name.slice(0, nameBudget - 1) + "…";
    nameSeg = badge(pill, name); // /color pill, terminal-black text
  } else {
    nameSeg = dim("unnamed — /rename");
  }
  const line1 = nameSeg + sep + tail;

  // ---- line 2: context bar | 5h limit | weekly limit
  const ctxPct = Math.round(data.context_window?.used_percentage ?? 0);
  const filled = Math.min(10, Math.max(0, Math.round(ctxPct / 10)));
  const bar =
    "[" +
    paint(toFg(pill), "▓".repeat(filled)) +
    dim("░".repeat(10 - filled)) +
    "]";
  const ctxSeg = `${bar} ${badge(pill, `${ctxPct}%`)} ${dim("ctx")}`;

  const line2 = [
    ctxSeg,
    limitSeg("5h", data.rate_limits?.five_hour, fmtTime, pill),
    limitSeg("wk", data.rate_limits?.seven_day, fmtDay, pill),
  ].join(sep);

  process.stdout.write(line1 + "\n" + line2 + "\n");
}

try {
  main();
} catch {
  // Never leave the status line blank or show a stack trace.
  process.stdout.write("Claude" + "\n");
}

// checks.mjs — the harness's checks on a model's tool calls, kept apart from run.mjs so the
// unit tests (test/run-bench-checks.mjs) can reach them.
//
//   pathResolver(pkgDir)    pi's own path resolution (strips a leading "@", expands "~",
//                           takes file:// URLs and absolute paths), so a check sees the file
//                           pi will open, not the string the model typed.
//   fixtureEscapes(...)     tool calls in a pi stream whose path resolves outside the fixture.
//   liftedCallArgs(stdout)  the arguments of the call whose result the runner lifted.
//   argsMatch(...)          whether a worker's call is the prescribed call.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// pi's resolveToCwd when the pi package is at hand; otherwise the same rules written out.
export async function pathResolver(piPkgDir) {
  const f = piPkgDir ? join(piPkgDir, "dist/core/tools/path-utils.js") : "";
  if (f && existsSync(f)) {
    const m = await import(pathToFileURL(f).href);
    if (typeof m.resolveToCwd === "function") return (p, cwd) => m.resolveToCwd(p, cwd);
  }
  return fallbackResolve;
}
export function fallbackResolve(p, cwd) {
  let s = String(p).replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ");
  if (s.startsWith("@")) s = s.slice(1);
  if (s.startsWith("file://")) {
    try { s = fileURLToPath(s); } catch { /* leave as typed */ }
  }
  if (s === "~") s = homedir();
  else if (s.startsWith("~/")) s = join(homedir(), s.slice(2));
  return isAbsolute(s) ? resolve(s) : resolve(cwd, s);
}

const isOutside = (root, abs) => {
  const rel = relative(root, abs);
  return rel === ".." || rel.startsWith(`..${"/"}`) || rel.startsWith("..\\") || isAbsolute(rel);
};

// Every path-like argument pi's read, grep and ls take is `path`; a call with no path works
// in the cwd, which is inside. `allowed` lists more folders that hold nothing of the
// benchmark (the temp folder around the fixture, pi's own docs copy): looking there is
// harmless and is not counted.
export function fixtureEscapes(stdout, fixture, resolvePath, allowed = []) {
  let n = 0;
  for (const line of String(stdout).split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.type !== "tool_execution_start") continue;
    const p = e.args?.path;
    if (typeof p !== "string" || p === "") continue;
    const abs = resolvePath(p, fixture);
    if ([fixture, ...allowed].every((root) => isOutside(root, abs))) n++;
  }
  return n;
}

// The arguments of the call whose result the runner lifted: the last successful
// tool_execution_end with text (runner-core's lastToolResult rule), matched to its
// tool_execution_start by toolCallId. null if none.
export function liftedCallArgs(stdout) {
  const starts = new Map();
  let args = null;
  for (const line of String(stdout).split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.type === "tool_execution_start") starts.set(e.toolCallId, e.args ?? {});
    if (e?.type === "tool_execution_end" && e.isError !== true) {
      const c = e.result?.content;
      const text = typeof e.result === "string" ? e.result : Array.isArray(c) ? c.map((x) => x?.text ?? "").join("") : typeof c === "string" ? c : "";
      if (text !== "") args = starts.get(e.toolCallId) ?? null;
    }
  }
  return args;
}

// A pattern with no regex characters matches the same lines with literal on or off.
export const plainPattern = (p) => typeof p === "string" && !/[\\^$.*+?()[\]{}|]/.test(p);

// pi converts string arguments before it runs a tool ("false" -> false, "5" -> 5), while
// the stream records them as sent; compare them as pi will use them.
export const asRun = (v) => (v === "true" ? true : v === "false" ? false : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v);
// Values of pi's own defaults (pi 1.5.0 read/grep/ls): an extra key set to one of these
// gives the same output as leaving it out.
const DEFAULTS = {
  read: { offset: [0, 1], limit: [2000] },
  grep: { limit: [100], context: [0], ignoreCase: [false] },
  ls: { limit: [500] },
};

// Whether a worker's call is the prescribed one. `path` is compared as the file pi would
// open (so "./x", "x/", "@x" and the absolute path of x are the same). Every other value,
// grep patterns included, must be exactly the prescribed one. An extra key passes only if
// it changes nothing: null, the tool's own default (grep context 0, read offset 1, a limit
// equal to the default, ignoreCase false), or literal either way on a plain pattern.
// Anything else extra (a smaller limit, a context of 2, even limit 0) may change the output.
export function argsMatch(actual, prescribed, cwd, resolvePath = fallbackResolve, tool = "") {
  if (!actual || typeof actual !== "object" || Array.isArray(actual)) return false;
  const plain = plainPattern(prescribed.pattern);
  const defaults = DEFAULTS[tool] ?? { ignoreCase: [false] };
  const neutral = (k, raw) => {
    const v = asRun(raw);
    return v === null || v === undefined || (defaults[k] ?? []).includes(v) || (k === "literal" && plain && typeof v === "boolean");
  };
  for (const [k, v] of Object.entries(prescribed)) {
    const a = k === "path" ? actual[k] : asRun(actual[k]);
    if (a === undefined || a === null) {
      if (k === "literal" && plain) continue;
      return false;
    }
    if (k === "path") {
      if (typeof a !== "string" || resolvePath(a, cwd) !== resolvePath(v, cwd)) return false;
    } else if (k === "literal" && plain) {
      if (typeof a !== "boolean") return false;
    } else if (JSON.stringify(a) !== JSON.stringify(v)) return false;
  }
  return Object.keys(actual).every((k) => k in prescribed || neutral(k, actual[k]));
}

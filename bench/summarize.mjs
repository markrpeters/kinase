// summarize.mjs — turn <out>/runs.jsonl into the results tables (Markdown on stdout).
//   node bench/summarize.mjs bench/results/<run>
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) throw new Error("usage: node bench/summarize.mjs <results dir>");
const runs = readFileSync(join(dir, "runs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
  // A hybrid phased run (answer step on another model) is its own row.
  .map((r) => (r.phased?.answer_model && r.phased.answer_model !== r.model ? { ...r, mode: `${r.mode} (answer: ${r.phased.answer_model})` } : r));
const pct = (k, n) => (n ? `${((100 * k) / n).toFixed(0)}%` : "n/a");
// Wilson 95% interval, so n=50 results are not read as more precise than they are.
const wilson = (k, n) => {
  if (!n) return "n/a";
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return `${Math.round(100 * Math.max(0, c - h))}–${Math.round(100 * Math.min(1, c + h))}%`;
};
const group = (xs, f) => xs.reduce((m, x) => (m.set(f(x), [...(m.get(f(x)) ?? []), x]), m), new Map());
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

const out = [];
out.push("### Success rate by model and mode\n");
out.push("| model | mode | n | correct | success | 95% CI | lenient | answer line | mean tool calls | mean wall | timeouts / errors | answer pending |");
out.push("|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const [key, rs] of group(runs, (r) => `${r.model}\t${r.mode}`)) {
  const [model, mode] = key.split("\t");
  const n = rs.length, k = rs.filter((r) => r.correct).length;
  // answer_pending is a deferred run waiting for its answer pass, not a failure.
  const pending = rs.filter((r) => r.outcome === "answer_pending").length;
  const bad = rs.filter((r) => r.outcome !== "ok" && r.outcome !== "answer_pending").length;
  out.push(`| ${model} | ${mode} | ${n} | ${k} | **${pct(k, n)}** | ${wilson(k, n)} | ${pct(rs.filter((r) => r.lenient).length, n)} | ${pct(rs.filter((r) => r.has_answer_line).length, n)} | ${mean(rs.map((r) => r.tool_calls ?? 0)).toFixed(1)} | ${(mean(rs.map((r) => r.wall_ms ?? 0)) / 1000).toFixed(1)} s | ${bad} | ${pending} |`);
}

const phased = runs.filter((r) => r.mode.startsWith("phased") && r.phased);
if (phased.length) {
  out.push("\n### Phased mode: subagent statuses from the collection store\n");
  out.push("| model | mode | subagent calls | done | no_call | abort | tool_error | unknown | error / seam | runs with every step done | correct when every step done | steps retried / recovered | steps with wrong arguments | calls outside fixture |");
  out.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const [key, rs] of group(phased, (r) => `${r.model}\t${r.mode}`)) {
    const [model, mode] = key.split("\t");
    const s = (k) => rs.reduce((a, r) => a + (r.phased[k] ?? 0), 0);
    const calls = s("store_records");
    const clean = rs.filter((r) => r.phased.done === r.steps);
    out.push(`| ${model} | ${mode} | ${calls} | ${pct(s("done"), calls)} | ${pct(s("no_call"), calls)} | ${pct(s("abort"), calls)} | ${pct(s("tool_error"), calls)} | ${pct(s("unknown"), calls)} | ${pct(s("error") + s("seam"), calls)} | ${clean.length}/${rs.length} | ${clean.filter((r) => r.correct).length}/${clean.length} | ${s("steps_retried")} / ${s("steps_recovered")} | ${rs.some((r) => r.phased.steps_mismatched != null) ? s("steps_mismatched") : "not checked"} | ${rs.some((r) => r.phased.fixture_escapes != null) ? s("fixture_escapes") : "not checked"} |`);
  }
}

const loop = runs.filter((r) => r.mode === "loop");
if (loop.length) {
  out.push("\n### Loop mode: how runs ended\n");
  out.push("| model | n | answered, correct | answered, wrong | no ANSWER line | zero tool calls | timeout / error | calls outside fixture | not passed: called outside |");
  out.push("|---|---|---|---|---|---|---|---|---|");
  for (const [model, rs] of group(loop, (r) => r.model)) {
    const ok = rs.filter((r) => r.outcome === "ok");
    out.push(`| ${model} | ${rs.length} | ${ok.filter((r) => r.correct).length} | ${ok.filter((r) => r.has_answer_line && !r.correct && !r.contaminated).length} | ${ok.filter((r) => !r.has_answer_line).length} | ${ok.filter((r) => (r.tool_calls ?? 0) === 0).length} | ${rs.length - ok.length} | ${rs.some((r) => r.fixture_escapes != null) ? rs.reduce((a, r) => a + (r.fixture_escapes ?? 0), 0) : "not checked"} | ${rs.filter((r) => r.contaminated).length} |`);
  }
}

out.push("\n### Per task (correct / n)\n");
const modelsModes = [...group(runs, (r) => `${r.model} ${r.mode}`).keys()];
out.push(`| task | steps | ${modelsModes.join(" | ")} |`);
out.push(`|---|---|${modelsModes.map(() => "---").join("|")}|`);
for (const [task, rs] of group(runs, (r) => r.task)) {
  const cells = modelsModes.map((mm) => {
    const xs = rs.filter((r) => `${r.model} ${r.mode}` === mm);
    return `${xs.filter((r) => r.correct).length}/${xs.length}`;
  });
  out.push(`| ${task} | ${rs[0].steps} | ${cells.join(" | ")} |`);
}
// Hand verdicts applied by rescore.mjs (bench/adjudications.json), listed so they can be checked.
const adj = runs.filter((r) => r.adjudicated);
if (adj.length) {
  out.push(`\n### Hand verdicts (${adj.length})\n`);
  for (const r of adj) out.push(`- ${r.mode} ${r.task} r${r.rep}: scorer said ${r.scorer_correct ? "correct" : "wrong"}, verdict ${r.contaminated ? "not passed (evidence contaminated)" : r.correct ? "correct" : "wrong"}. ${r.adjudicated}`);
}

// Loop runs that reached outside the fixture: not passed whatever the reply says.
const tainted = runs.filter((r) => r.contaminated && !r.adjudicated);
if (tainted.length) {
  out.push(`\n### Runs not passed because a call reached outside the fixture (${tainted.length})\n`);
  for (const r of tainted) out.push(`- ${r.mode} ${r.task} r${r.rep}: ${r.fixture_escapes} call(s) outside; the scorer said ${r.scorer_correct ? "correct" : "wrong"}`);
}

// A reply that repeats another task's reply almost word for word points to crossed answers
// (in 2026-12-21's first 1.2B run, a worker that searched outside the fixture read an
// earlier reply from the results file), so flag any pair within this folder. Replies under
// 90 characters are skipped.
const norm = (t) => String(t ?? "").replace(/[`*_"]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const crossed = [];
for (let i = 0; i < runs.length; i++) {
  const x = norm(runs[i].final);
  if (x.length < 90) continue;
  const w = x.slice(10, 90);
  for (let j = 0; j < i; j++) if (runs[j].task !== runs[i].task && runs[j].model === runs[i].model && norm(runs[j].final).includes(w)) crossed.push([runs[j], runs[i]]);
}
if (crossed.length) {
  out.push(`\n### Replies that repeat another task's reply (${crossed.length})\n`);
  for (const [a, b] of crossed) out.push(`- ${b.mode} ${b.task} r${b.rep} repeats ${a.mode} ${a.task} r${a.rep}`);
}
console.log(out.join("\n"));

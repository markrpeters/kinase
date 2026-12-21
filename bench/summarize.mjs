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
out.push("| model | mode | n | correct | success | 95% CI | lenient | answer line | mean tool calls | mean wall | timeouts / errors |");
out.push("|---|---|---|---|---|---|---|---|---|---|---|");
for (const [key, rs] of group(runs, (r) => `${r.model}\t${r.mode}`)) {
  const [model, mode] = key.split("\t");
  const n = rs.length, k = rs.filter((r) => r.correct).length;
  const bad = rs.filter((r) => r.outcome !== "ok").length;
  out.push(`| ${model} | ${mode} | ${n} | ${k} | **${pct(k, n)}** | ${wilson(k, n)} | ${pct(rs.filter((r) => r.lenient).length, n)} | ${pct(rs.filter((r) => r.has_answer_line).length, n)} | ${mean(rs.map((r) => r.tool_calls ?? 0)).toFixed(1)} | ${(mean(rs.map((r) => r.wall_ms ?? 0)) / 1000).toFixed(1)} s | ${bad} |`);
}

const phased = runs.filter((r) => r.mode.startsWith("phased") && r.phased);
if (phased.length) {
  out.push("\n### Phased mode: subagent statuses from the collection store\n");
  out.push("| model | subagent calls | done | no_call | abort | tool_error | unknown | error / seam | runs with every step done | correct when every step done | steps retried / recovered |");
  out.push("|---|---|---|---|---|---|---|---|---|---|---|");
  for (const [model, rs] of group(phased, (r) => r.model)) {
    const s = (k) => rs.reduce((a, r) => a + (r.phased[k] ?? 0), 0);
    const calls = s("store_records");
    const clean = rs.filter((r) => r.phased.done === r.steps);
    out.push(`| ${model} | ${calls} | ${pct(s("done"), calls)} | ${pct(s("no_call"), calls)} | ${pct(s("abort"), calls)} | ${pct(s("tool_error"), calls)} | ${pct(s("unknown"), calls)} | ${pct(s("error") + s("seam"), calls)} | ${clean.length}/${rs.length} | ${clean.filter((r) => r.correct).length}/${clean.length} | ${s("steps_retried")} / ${s("steps_recovered")} |`);
  }
}

const loop = runs.filter((r) => r.mode === "loop");
if (loop.length) {
  out.push("\n### Loop mode: how runs ended\n");
  out.push("| model | n | answered, correct | answered, wrong | no ANSWER line | zero tool calls | timeout / error |");
  out.push("|---|---|---|---|---|---|---|");
  for (const [model, rs] of group(loop, (r) => r.model)) {
    const ok = rs.filter((r) => r.outcome === "ok");
    out.push(`| ${model} | ${rs.length} | ${ok.filter((r) => r.correct).length} | ${ok.filter((r) => r.has_answer_line && !r.correct).length} | ${ok.filter((r) => !r.has_answer_line).length} | ${ok.filter((r) => (r.tool_calls ?? 0) === 0).length} | ${rs.length - ok.length} |`);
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
console.log(out.join("\n"));

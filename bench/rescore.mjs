// rescore.mjs — score an existing runs.jsonl again with the current score.mjs and
// tasks.json, without re-running any model. Each record keeps the final reply, so a
// scorer fix applies to old runs exactly as to new ones, in both modes alike. Hand verdicts
// in adjudications.json then override the scorer for the runs they name (by folder name).
//   node bench/rescore.mjs <results dir>    -> <results dir>/rescored/runs.jsonl
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { scoreAnswer } from "./score.mjs";

const dir = process.argv[2];
if (!dir) throw new Error("usage: node bench/rescore.mjs <results dir>");
const tasks = new Map(JSON.parse(readFileSync(new URL("./tasks.json", import.meta.url), "utf8")).tasks.map((t) => [t.id, t]));
const runs = readFileSync(join(dir, "runs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
// Hand verdicts (bench/adjudications.json) override the scorer for named runs only.
const set = basename(resolve(dir));
const verdicts = JSON.parse(readFileSync(new URL("./adjudications.json", import.meta.url), "utf8")).verdicts.filter((v) => v.set === set);
const verdictFor = (r) => verdicts.find((v) => v.mode === r.mode && v.task === r.task && v.rep === r.rep);
let changed = 0, adjudicated = 0;
const out = runs.map((r) => {
  const s = scoreAnswer(r.final, tasks.get(r.task));
  const v = verdictFor(r);
  // A run the harness marked contaminated (a loop call outside the fixture) stays not passed.
  if (r.contaminated) Object.assign(s, { scorer_correct: s.correct, correct: false, contaminated: true });
  if (v) {
    adjudicated++;
    s.scorer_correct = s.correct;
    s.correct = v.correct;
    s.adjudicated = v.reason;
    if (v.contaminated) s.contaminated = true;
  }
  if (s.correct !== r.correct) {
    changed++;
    console.log(`${r.model} ${r.mode} ${r.task} r${r.rep}: ${r.correct ? "PASS" : "fail"} -> ${s.correct ? "PASS" : "fail"}${v ? " (hand verdict)" : ""}  ${JSON.stringify((s.answer ?? "").slice(0, 90))}`);
  }
  return { ...r, ...s, original_correct: r.correct };
});
mkdirSync(join(dir, "rescored"), { recursive: true });
writeFileSync(join(dir, "rescored", "runs.jsonl"), out.map((r) => JSON.stringify(r)).join("\n") + "\n");
const unused = verdicts.filter((v) => !runs.some((r) => verdictFor(r) === v));
if (unused.length) throw new Error(`adjudications name runs not in ${dir}: ${unused.map((v) => `${v.mode} ${v.task} r${v.rep}`).join(", ")}`);
console.log(`\n${changed} of ${runs.length} runs changed score (${adjudicated} by hand verdict). Wrote ${join(dir, "rescored", "runs.jsonl")}`);
console.log(`next: node bench/summarize.mjs ${join(dir, "rescored")}`);

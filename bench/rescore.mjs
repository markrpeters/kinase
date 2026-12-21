// rescore.mjs — score an existing runs.jsonl again with the current score.mjs and
// tasks.json, without re-running any model. Each record keeps the final reply, so a
// scorer fix applies to old runs exactly as to new ones, in both modes alike.
//   node bench/rescore.mjs <results dir>    -> <results dir>/rescored/runs.jsonl
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scoreAnswer } from "./score.mjs";

const dir = process.argv[2];
if (!dir) throw new Error("usage: node bench/rescore.mjs <results dir>");
const tasks = new Map(JSON.parse(readFileSync(new URL("./tasks.json", import.meta.url), "utf8")).tasks.map((t) => [t.id, t]));
const runs = readFileSync(join(dir, "runs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
let changed = 0;
const out = runs.map((r) => {
  const s = scoreAnswer(r.final, tasks.get(r.task));
  if (s.correct !== r.correct) {
    changed++;
    console.log(`${r.model} ${r.mode} ${r.task} r${r.rep}: ${r.correct ? "PASS" : "fail"} -> ${s.correct ? "PASS" : "fail"}  ${JSON.stringify((s.answer ?? "").slice(0, 90))}`);
  }
  return { ...r, ...s, original_correct: r.correct };
});
mkdirSync(join(dir, "rescored"), { recursive: true });
writeFileSync(join(dir, "rescored", "runs.jsonl"), out.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log(`\n${changed} of ${runs.length} runs changed score. Wrote ${join(dir, "rescored", "runs.jsonl")}`);
console.log(`next: node bench/summarize.mjs ${join(dir, "rescored")}`);

// run-bench-score.mjs — offline checks for the benchmark's scorer (bench/score.mjs) and
// task file (bench/tasks.json). No model, no network, no subprocess.
import { readFileSync } from "node:fs";
import { scoreAnswer, extractAnswer } from "../bench/score.mjs";

let fails = 0;
const check = (name, cond) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) fails++;
};

const t = { expect: ["api", "2.4.1", "search", "0.7.5"], forbid: ["1.9.0"] };
check("score: all tokens on the ANSWER line -> correct", scoreAnswer("blah\nANSWER: api 2.4.1, search 0.7.5", t).correct === true);
check("score: bold markdown ANSWER line accepted", scoreAnswer("**Answer:** api (2.4.1) and search (0.7.5)", t).correct === true);
check("score: bare ANSWER: line takes the text below it", scoreAnswer("ANSWER:\napi 2.4.1 and search 0.7.5", t).correct === true);
check("score: last ANSWER line wins", extractAnswer("ANSWER: x\nmore\nANSWER: y") === "y");
check("score: missing token -> wrong", scoreAnswer("ANSWER: api 2.4.1", t).correct === false);
check("score: forbidden token -> wrong", scoreAnswer("ANSWER: api 2.4.1, search 0.7.5, worker 1.9.0", t).correct === false);
check("score: no ANSWER line -> wrong but lenient", (() => {
  const s = scoreAnswer("api is 2.4.1 and search is 0.7.5", t);
  return s.correct === false && s.lenient === true && s.has_answer_line === false;
})());
check("score: whole tokens only (2.4.1 is not 2.4.10, 6 is not 16)", (() => {
  const a = scoreAnswer("ANSWER: api 2.4.10, search 0.7.5", t).correct === false;
  const b = scoreAnswer("ANSWER: 16 lines", { expect: ["6"], forbid: [] }).correct === false;
  const c = scoreAnswer("ANSWER: 6 lines", { expect: ["6"], forbid: [] }).correct === true;
  return a && b && c;
})());
check("score: version token at the end of a sentence still matches", scoreAnswer("ANSWER: worker runs 1.9.0.", { expect: ["1.9.0"], forbid: [] }).correct === true);
check("score: case-insensitive names", scoreAnswer("ANSWER: e300, QUEUE, bram okafor", { expect: ["E300", "queue", "Bram Okafor"], forbid: [] }).correct === true);
check("score: v-prefixed versions match (v2.4.1), but not inside a word", (() => {
  const a = scoreAnswer("ANSWER: api (v2.4.1) and search (v0.7.5)", t).correct === true;
  const b = scoreAnswer("ANSWER: api x2.4.1, search 0.7.5", t).correct === false;
  return a && b;
})());
check("score: hyphen and space read alike (team-lyra = Team lyra)", scoreAnswer("ANSWER: Team lyra, lyra-primary", { expect: ["team-lyra", "lyra-primary"], forbid: [] }).correct === true);
check("score: alternatives in an expect entry", (() => {
  const x = { expect: [["postgres", "postgresql"], "15"], forbid: [] };
  return scoreAnswer("ANSWER: PostgreSQL 15", x).correct && scoreAnswer("ANSWER: postgres 15", x).correct && !scoreAnswer("ANSWER: mysql 15", x).correct;
})());
check("score: answer paragraph ends at a blank line (echoed tool output below is ignored)", (() => {
  const a = scoreAnswer("ANSWER: api 2.4.1 and search 0.7.5\n\n### call 1: read\nworker 1.9.0", t).correct === true;
  const b = extractAnswer("ANSWER: api 2.4.1\nand search 0.7.5\n\nlater") === "api 2.4.1 and search 0.7.5";
  return a && b;
})());
check("score: ANSWER line ending in a colon takes the paragraph below it", extractAnswer("ANSWER: For the search service:\n\n1. Version: 0.7.5\n2. Port: 8099\n\nNotes") === "For the search service: 1. Version: 0.7.5 2. Port: 8099");
check("score: paths and file names are not answers (api/config.yaml, cache.yaml)", (() => {
  const a = scoreAnswer("ANSWER: services/api/config.yaml and services/search/config.yaml", { expect: ["api", "search"], forbid: [] }).correct === false;
  const b = scoreAnswer("ANSWER: db on 5432, owned by team-vega (see cache.yaml)", { expect: ["db", "5432", "team-vega"], forbid: ["cache"] }).correct === true;
  return a && b;
})());
check("score: 6 does not match inside 15.6 or 2.6", scoreAnswer("ANSWER: 15.6 lines, 2.6", { expect: ["6"], forbid: [] }).correct === false);
check("score: lenient ignores '### call N:' labels", scoreAnswer("### call 6: read x\nsomething", { expect: ["6"], forbid: [] }).lenient === false);
check("score: empty / null text -> wrong, no throw", scoreAnswer(null, t).correct === false && scoreAnswer("", t).correct === false);

const spec = JSON.parse(readFileSync(new URL("../bench/tasks.json", import.meta.url), "utf8"));
check("tasks: ten tasks with unique ids", spec.tasks.length === 10 && new Set(spec.tasks.map((x) => x.id)).size === 10);
check("tasks: every task has 5-10 read-only steps", spec.tasks.every((x) => x.steps.length >= 5 && x.steps.length <= 10 && x.steps.every((s) => ["read", "grep", "ls"].includes(s.tool))));
check("tasks: each canonical answer scores correct against its own task", spec.tasks.every((x) => scoreAnswer(`ANSWER: ${x.canonical}`, x).correct));

if (fails) {
  console.log(`\n${fails} FAILED`);
  process.exit(1);
}
console.log("\nALL PASSED");

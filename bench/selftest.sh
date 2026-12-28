#!/usr/bin/env bash
# selftest.sh — prove the benchmark harness end to end with NO real model.
#
# Starts bench/mock-llm.mjs (a scripted OpenAI-compatible server), points an isolated pi
# agent dir at it, runs every task once per mode for two mock models, and checks that:
#   - mock/oracle scores 100% in both modes (the tasks, tools, fixture and scorer agree);
#   - mock/flaky's planted failures are caught: no_call and abort show up in the phased
#     store, and the loop mode loses runs.
# The numbers it prints are about the harness, never about any model.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${MOCK_LLM_PORT:-11999}"
TMP="$(mktemp -d)"
trap 'kill $MOCK 2>/dev/null || true; rm -rf "$TMP"' EXIT
sed "s#127.0.0.1:11999#127.0.0.1:$PORT#" bench/mock-models.json > "$TMP/models.json"
# --forbid: the mock counts any request that names this repository's folder
node bench/mock-llm.mjs --port "$PORT" --forbid "$PWD" 2> "$TMP/mock.log" &
MOCK=$!
for _ in $(seq 50); do grep -q listening "$TMP/mock.log" && break; sleep 0.1; done
grep -q listening "$TMP/mock.log" || { echo "mock-llm did not start:"; cat "$TMP/mock.log"; exit 1; }
export PI_CODING_AGENT_DIR="$TMP" PI_OFFLINE=1
# each run starts from the mock's first draws, so results do not depend on run order
reset() { node -e 'fetch(process.argv[1], { method: "POST" }).then((r) => process.exit(r.ok ? 0 : 1))' "http://127.0.0.1:$PORT/reset"; }
reset
node bench/run.mjs --models mock/oracle,mock/flaky --reps "${REPS:-1}" --out "$TMP/out" > "$TMP/run.log"
node bench/summarize.mjs "$TMP/out"
reset
# hybrid: flaky workers, oracle answer step (phased only)
node bench/run.mjs --models mock/flaky --answer-model mock/oracle --modes phased --reps 1 --retry-empty 0 --out "$TMP/hybrid" > "$TMP/hybrid.log"
reset
# the oracle's worker evidence, to check every flaky step's evidence against
node bench/run.mjs --models mock/oracle --modes phased --reps 1 --answer-step 2 --defer-answer --out "$TMP/oracle-workers" > "$TMP/oracle.log"
reset
# the same hybrid in two passes (workers first, then every answer step), for one-model servers
node bench/run.mjs --models mock/flaky --answer-model mock/oracle --modes phased --reps 1 --answer-step 2 --defer-answer --out "$TMP/twopass" > "$TMP/twopass.log"
node bench/run.mjs --answer-pass "$TMP/twopass" >> "$TMP/twopass.log"
# re-answer those saved workers with answer step 3 (missing results marked unknown)
node bench/run.mjs --answer-pass "$TMP/twopass" --out "$TMP/reanswer" --keep-streams >> "$TMP/twopass.log"
STATS="$(node -e 'fetch(process.argv[1]).then((r) => r.text()).then((t) => console.log(t))' "http://127.0.0.1:$PORT/stats")"
node - "$TMP/out/runs.jsonl" "$STATS" <<'JS'
const runs = require("node:fs").readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean).map(JSON.parse);
const of = (m, mode) => runs.filter((r) => r.model === m && r.mode === mode);
const fails = [];
for (const mode of ["loop", "phased"]) {
  const o = of("mock/oracle", mode);
  if (!o.length || !o.every((r) => r.correct)) fails.push(`oracle ${mode}: ${o.filter((r) => r.correct).length}/${o.length} correct, want all`);
}
const fp = of("mock/flaky", "phased");
const op = of("mock/oracle", "phased");
const sum = (k) => fp.reduce((a, r) => a + (r.phased?.[k] ?? 0), 0);
if (sum("no_call") === 0) fails.push("flaky phased: no no_call recorded in the store");
if (sum("abort") === 0) fails.push("flaky phased: no abort recorded in the store");
if (sum("unknown") === 0) fails.push("flaky phased: no unknown recorded in the store");
// answer step 2 must keep real output from every step whose call ran, unknown included
const kept = fp.reduce((a, r) => a + (r.phased?.steps_with_output ?? 0), 0);
// retries (default 1) re-run steps with no output; recovered steps add to the kept evidence
const recovered = sum("steps_recovered");
if (sum("steps_retried") === 0 || recovered === 0) fails.push("flaky phased: no empty step was retried and recovered");
// a call made with other arguments than prescribed gives no output (and is retried)
if (sum("steps_mismatched") === 0) fails.push("flaky phased: no call with wrong arguments was caught");
const want = sum("done") + sum("unknown") - sum("steps_mismatched") + recovered;
if (kept !== want) fails.push(`flaky phased: answer step kept ${kept} outputs, want done + unknown - mismatched + recovered = ${want}`);
if (sum("unaligned") !== 0) fails.push("flaky phased: worker streams and store records did not pair up");
if (sum("fixture_escapes") === 0) fails.push("flaky phased: no call outside the fixture was counted");
if (op.some((r) => r.phased?.fixture_escapes !== 0 || r.phased?.steps_mismatched !== 0)) fails.push("oracle phased: a prescribed call was counted as wrong or outside the fixture");
if (op.some((r) => r.phased?.steps_with_output !== r.steps)) fails.push("oracle phased: answer step did not keep every step's output");
const fl = of("mock/flaky", "loop");
if (fl.every((r) => r.correct)) fails.push("flaky loop: every run scored correct; planted failures were not caught");
// a loop run that called outside the fixture is not a pass, even with the right answer
const peeked = fl.filter((r) => r.fixture_escapes > 0);
if (peeked.length === 0) fails.push("flaky loop: no call outside the fixture was counted");
if (peeked.some((r) => r.correct || !r.contaminated)) fails.push("flaky loop: a run that called outside the fixture still passed");
if (!peeked.some((r) => r.scorer_correct)) fails.push("flaky loop: no run with a right answer was held back for calling outside the fixture");
if (of("mock/oracle", "loop").some((r) => r.fixture_escapes !== 0)) fails.push("oracle loop: a call inside the fixture was counted as outside");
const hy = require("node:fs").readFileSync(process.argv[2].replace("/out/runs.jsonl", "/hybrid/runs.jsonl"), "utf8").split("\n").filter(Boolean).map(JSON.parse);
if (!hy.length || !hy.every((r) => r.phased?.answer_model === "mock/oracle" && r.model === "mock/flaky")) fails.push("hybrid: answer model not recorded as mock/oracle with mock/flaky workers");
if (!hy.every((r) => r.correct)) fails.push(`hybrid: ${hy.filter((r) => r.correct).length}/${hy.length} correct, want all (the oracle answers)`);
if (hy.reduce((a, r) => a + (r.phased?.no_call ?? 0) + (r.phased?.abort ?? 0), 0) === 0) fails.push("hybrid: workers were not the flaky model");
if (hy.some((r) => r.phased?.steps_retried !== 0 || r.phased?.retry_calls !== 0)) fails.push("hybrid with --retry-empty 0: a step was retried");
const tp = require("node:fs").readFileSync(process.argv[2].replace("/out/runs.jsonl", "/twopass/runs.jsonl"), "utf8").split("\n").filter(Boolean).map(JSON.parse);
// every output block in a saved answer prompt must be that step's own call: a read step's
// block equals the file it names (the flaky mock reads README.md instead, now and then)
{
  const fs = require("node:fs"), path = require("node:path");
  const fixture = path.resolve("bench/fixture");
  const tasks = new Map(JSON.parse(fs.readFileSync("bench/tasks.json", "utf8")).tasks.map((t) => [t.id, t]));
  const workers = fs.readFileSync(process.argv[2].replace("/out/runs.jsonl", "/twopass/runs.workers.jsonl"), "utf8").split("\n").filter(Boolean).map(JSON.parse);
  let checked = 0, wrong = 0;
  for (const r of workers) {
    const blocks = r.phased.pending.prompt.split(/\n(?=### call \d+: )/);
    tasks.get(r.task).steps.forEach((st, i) => {
      const b = blocks.find((x) => x.startsWith(`### call ${i + 1}: `));
      if (st.tool !== "read" || !b || !b.includes("[output]\n")) return;
      const out = b.slice(b.indexOf("[output]\n") + 9).replace(/\n\nAnswer the question\.$/, "");
      checked++;
      if (out.trim() !== fs.readFileSync(path.join(fixture, st.args.path), "utf8").trim()) wrong++;
    });
  }
  if (checked === 0) fails.push("evidence check: no read output found in the saved answer prompts");
  if (wrong) fails.push(`evidence check: ${wrong} of ${checked} read steps carry output that is not their file`);
  // every step, read, grep or ls: a flaky step's output block must equal the oracle's
  const block = (prompt, i) => (prompt.split(/\n(?=### call \d+: )/).find((x) => x.startsWith(`### call ${i + 1}: `)) ?? "").replace(/\n\nAnswer the question\.$/, "");
  const oracle = new Map(fs.readFileSync(process.argv[2].replace("/out/runs.jsonl", "/oracle-workers/runs.jsonl"), "utf8").split("\n").filter(Boolean).map(JSON.parse).map((r) => [r.task, r.phased.pending.prompt]));
  let all = 0, off = 0;
  for (const r of workers) {
    tasks.get(r.task).steps.forEach((st, i) => {
      const b = block(r.phased.pending.prompt, i);
      if (!b.includes("[output]\n")) return;
      all++;
      // grep lists matches in no fixed order, so compare the lines as a set
      const lines = (x) => x.split("\n").map((l) => l.trimEnd()).filter(Boolean).sort().join("\n");
      if (lines(b) !== lines(block(oracle.get(r.task), i))) off++;
    });
  }
  if (all === 0 || off) fails.push(`evidence check: ${off} of ${all} steps with output differ from the oracle's evidence for that step`);
}
if (tp.length !== 10 || tp.some((r) => r.outcome !== "ok" || r.phased?.pending || r.phased?.answer_pass !== "deferred")) fails.push("two-pass: not every answer step ran in the second pass");
if (!tp.every((r) => r.correct && r.phased?.answer_model === "mock/oracle")) fails.push(`two-pass: ${tp.filter((r) => r.correct).length}/${tp.length} correct with the oracle answering, want all`);
const ra = require("node:fs").readFileSync(process.argv[2].replace("/out/runs.jsonl", "/reanswer/runs.jsonl"), "utf8").split("\n").filter(Boolean).map(JSON.parse);
if (ra.length !== 10 || ra.some((r) => r.phased?.answer_step !== 3 || r.phased?.answer_pass !== "reanswered" || r.outcome !== "ok")) fails.push("re-answer: not every run was answered again with answer step 3");
{
  const fs = require("node:fs"), path = require("node:path");
  const sdir = process.argv[2].replace("/out/runs.jsonl", "/reanswer/streams");
  const texts = fs.readdirSync(sdir).flatMap((d) => fs.readdirSync(path.join(sdir, d)).filter((f) => f.endsWith(".ndjson")).map((f) => fs.readFileSync(path.join(sdir, d, f), "utf8")));
  if (!texts.some((t) => t.includes("its result is unknown"))) fails.push("re-answer: no prompt marked a missing result as unknown");
  if (texts.some((t) => t.includes("[no output]"))) fails.push("re-answer: a step-2 marker survived the move to step 3");
}
// no prompt may tell a model where the repository is (pi's docs path once did)
{
  const st = JSON.parse(process.argv[3]);
  if (!(st.requests > 0) || st.forbidden !== 0) fails.push(`repo path: ${st.forbidden} of ${st.requests} model requests named the repository's folder`);
}
if (fails.length) { console.error("\nSELFTEST FAILED\n  " + fails.join("\n  ")); process.exit(1); }
console.log("\nSELFTEST OK");
JS

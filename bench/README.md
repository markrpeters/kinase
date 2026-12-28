# Benchmark: phased workers vs one long loop

Kinase rests on one claim (see the top-level README, "The idea"): a small local model
fails at open-ended multi-step work, but succeeds when code hands it one prescribed call
at a time. This directory measures that claim instead of asserting it (issue #2).

Results so far: [RESULTS.md](RESULTS.md).

## What it compares

Ten read-only tasks over a fixed, made-up service fleet in `fixture/` (services, infra,
teams, logs, a runbook). Each task has a known answer and a 5- or 6-step prescribed plan of
`read`, `grep` and `ls` calls (`tasks.json`). Every task is run in two modes, with the same
model for every model call:

| mode | what the model gets | who plans |
|---|---|---|
| `loop` | One `pi -p` session with the `read`, `grep` and `ls` tools and the question. It calls tools as often as it likes, then answers. | the model |
| `phased` | Kinase's real `fanout` tool runs the plan: one bounded subagent per step, each told the exact call, statuses filed to the collection store. Then one more bounded call with no tools gets the question and the collected results and answers. | code |

The phased mode is given the plan and the loop mode is not. That asymmetry is the claim
under test (code owns the plan, the small model owns one call), not a flaw in the
harness: the benchmark asks whether that division of labour turns a model that cannot
finish a multi-step task into one that can.

Scoring (`score.mjs`): a run is **correct** when the reply's last `ANSWER:` line contains
every expected token (whole tokens, any case) and none of the forbidden ones. **Lenient**
also accepts the tokens anywhere in the reply, so a format slip shows up as such.
For the phased mode the `no_call`, `abort` and other subagent statuses are read back from
each run's collection store, as the issue asks.

## Running it against real models (llama.cpp)

Needs Node ≥ 22.19, `npm ci && npm run setup`, and llama.cpp's `llama-server` with the
GGUF files for the models under test. The tested route treats `llama-server` as a plain
OpenAI-compatible endpoint, the same path the self-test exercises:

```bash
# one model per server process; --jinja is what lets llama-server parse tool calls
llama-server -m qwen2.5-7b-instruct-q4_k_m.gguf --jinja --ctx-size 16384 --parallel 1 --port 8080

mkdir -p /tmp/kinase-bench-agent
cp bench/llamacpp-models.example.json /tmp/kinase-bench-agent/models.json
export PI_CODING_AGENT_DIR=/tmp/kinase-bench-agent

node bench/run.mjs --models llamacpp/qwen2.5-7b-instruct --reps 5 \
     --out bench/results/$(date +%Y-%m-%d)-qwen2.5-7b
node bench/summarize.mjs bench/results/<that dir> > bench/results/<that dir>/summary.md
```

Then stop the server, start it on the `llama3.1-8b-instruct` GGUF, and run again with
`--models llamacpp/llama3.1-8b-instruct`. A single-model `llama-server` ignores the model
id in the request, so the id only labels the results: keep it matching the file you loaded.
`--parallel 1` keeps each request's context at the full `--ctx-size` (llama-server splits
it across slots); the phased mode's concurrent jobs simply queue.

**Router mode.** If `llama-server` runs as a router over many models (one service, a
models directory) with autoload off, load the model before the run with
`curl -X POST http://127.0.0.1:<port>/models/load -d '{"model":"<id>"}'`, take the exact
ids from `GET /v1/models`, and set `baseUrl` and the model ids in `models.json` to match.
Load the next model the same way before its run. The 2026-12-21 results ran this way.

pi's built-in `llama.cpp/<id>` provider (configured with `/login llama.cpp` or
`LLAMA_BASE_URL`) should also work: `run.mjs` loads it back for its own calls the way the
runner does for subagents. That route has not been tried against a real server yet.

The issue's cheapest test is 10 tasks × 5 reps × 2 modes = 100 runs per model. One model
makes about 300 subagent calls in the phased mode (51 steps × 5 reps, plus 50 answer
calls) and 50 open-ended sessions in the loop mode. At the demo's ~6 s per subagent call
on a GPU that is roughly an hour per model; on CPU only, expect many times that.

Options: `--modes loop|phased`, `--tasks t01,t02`, `--reps N`, `--loop-timeout-ms`
(default 600000; a loop that has not answered by then counts as a timeout and a failure),
`--fanout-batch N` (split a task's steps into fanout calls of N, for a server that
serialises requests anyway), `--keep-streams` (save each loop session's, worker's and
answer step's raw `pi` event stream under `<out>/streams/`, to see why a run came back empty).
`--answer-step 3` (default) hands the phased answer step every result for which the runner
lifted real tool output, whatever status line the worker typed, and marks a step with no
output as unknown, never empty or zero. `--answer-step 2` is the same without the unknown
wording (the 2026-12-21 re-run and hybrid); `--answer-step 1` reproduces the first
2026-12-21 runs, where only `done` results were used. From answer step 2 on, a worker's
output counts only if the call that produced it used the prescribed arguments, read from
the worker's own stream (paths compared by pi's own path rules, everything else exactly;
an extra key passes only if it changes nothing, so even `limit: 0` fails while `limit` at the tool's default passes); otherwise the
step counts as having no output (and is retried), and the summary counts it as a step
with wrong arguments. The checks live in `checks.mjs`, with unit tests in
`test/run-bench-checks.mjs`. `--retry-empty N` (default 1; 0 and the
only choice with `--answer-step 1`)
re-runs a phased step whose call left no real tool output, up to N times, before the answer
step sees the results, so code rather than the answer model handles a missing result;
status counts stay those of the first attempt, and `--retry-empty 0` reproduces runs made
before 2026-12-21's retry change. `--answer-pass <dir> --out <new>` (an empty or new folder)
answers a two-pass run's saved worker results again (from `runs.workers.jsonl`) with the
current answer step and answer model, without re-running the workers.
`--answer-model provider/id` (phased only) runs the answer step on a different model from
the workers, for example 1.2B workers with a 9B answer step; the summary shows it as its own
row, `phased (answer: <model>)`. On a router-mode `llama-server`, load both models first and
check `GET /models` shows both as loaded: with autoload off, a request to a model that was
unloaded to make room fails instead of waiting. A server that holds one model at a time (router
`--models-max 1`) can run the hybrid in two passes instead: load the worker model and run
with `--defer-answer` (workers only; each answer prompt is stored), then load the answer
model and run `node bench/run.mjs --answer-pass <out dir>`, which runs and scores every
pending answer step and keeps the workers-only file as `runs.workers.jsonl` (written once,
never overwritten). `runs.jsonl` holds one record per run, including the final reply, so
every score can be re-checked by hand. Models work in a copy of `fixture/` in a fresh temporary folder, so nothing of the
benchmark (tasks, answers, earlier results) sits around it, and pi is pointed at a copy of
its own docs (`PI_PACKAGE_DIR`), so its system prompt does not name a folder in this
repository. A model can still type an absolute path, so the summary counts every call
whose path resolves (by pi's own rules) outside the fixture's temporary folder and pi's
docs copy; a loop run with such a call is not counted as a pass, whatever a hand verdict
says, and a phased worker's output from any path but the prescribed one is never used.
Arguments are compared as pi runs them (`"false"` as false, `"1"` as 1), and an extra key
set to the tool's own default passes. With `--answer-step 1`, kept to reproduce the
first runs, worker output is used without the argument or path check. The temporary folders
are removed on exit and on Ctrl+C. One `--out` folder holds one run: the harness
refuses a folder that already has `runs.jsonl`. `meta.json` records the settings and the
git commit (and whether the tree had other changes); an answer pass writes its own meta.

To score old runs again after a scorer change: `node bench/rescore.mjs <results dir>`,
then `node bench/summarize.mjs <results dir>/rescored`. Replies the scorer's rules get
wrong carry a hand verdict, with its reason, in `adjudications.json`; the summary lists
them, and also lists any reply that repeats another task's reply.

## Testing the harness with no model

```bash
bash bench/selftest.sh      # or: just bench-selftest
```

`mock-llm.mjs` is a scripted OpenAI-compatible server, not a model. `mock/oracle` always
makes the prescribed call and gives the right answer; `mock/flaky` plants repeatable
failures (echoing a call as text, typing ABORT, calling with other arguments than
prescribed, stopping early with a wrong answer, looping until the turn cap). The self-test
checks that the oracle scores 100% in both modes, so the tasks, real tools, fixture and
scorer agree, that the flaky model's failures are caught, and that every read step's
evidence in the saved answer prompts is that step's own file. Its numbers describe the harness, never a model.

`test/run-bench-score.mjs` (part of `npm test`) checks the scorer and that every task's
canonical answer scores correct against itself.

## Files

| file | role |
|---|---|
| `tasks.json` | the ten tasks: question, prescribed steps, expected and forbidden tokens |
| `fixture/` | the fixed tree the tasks read; do not edit without re-checking every answer |
| `run.mjs` | runs model × mode × task × rep, writes `runs.jsonl` and per-run stores |
| `score.mjs` | strict and lenient scoring |
| `rescore.mjs` | score an existing `runs.jsonl` again after a scorer fix, without re-running models |
| `summarize.mjs` | Markdown tables from `runs.jsonl` |
| `llamacpp-models.example.json` | pi model config for `llama-server` as an OpenAI-compatible endpoint |
| `mock-llm.mjs`, `mock-models.json`, `selftest.sh` | the no-model self-test |

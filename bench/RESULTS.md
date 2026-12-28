# Results

## 2026-12-21: qwen3.5 9B and lfm2 1.2B on llama.cpp

**Setup.** One Ubuntu PC running llama.cpp's `llama-server` (build b11027) as a service in
router mode, one model loaded at a time. 10 tasks × 5 reps × 2 modes = 100 runs per model. The models are the ones that server already had:
`qwen3.5_9b-UD-Q4_K_XL` and `lfm2-1.2b-tool_q8_0`. Issue #2 planned `qwen2.5:7b` and
`llama3.1:8b`; those were not on the server and were not run.

**Which harness made each result.** Each run used the branch as it stood when it was made.
These runs predate recording the commit in `meta.json`, so the table is worked out from
each run's timestamps and the branch history. None of them retried empty steps or checked
a worker's arguments, and in all of them the fixture sat inside the repository (see "A
worker that searched outside the fixture" below); all three came later.

| results folder | runs | harness commit | answer step |
|---|---|---|---|
| `2026-12-21-qwen3.5-9b` | loop + phased, 100 | `b13e7b5` | 1 |
| `2026-12-21-lfm2-1.2b` | loop + phased, 100 | `b13e7b5` | 1 |
| `2026-12-21-lfm2-1.2b-answer2` | phased, 50 | `f157e69` | 2 |
| `2026-12-21-hybrid` | phased, 50, two passes | `367f325` | 2 |
| `2026-12-21-hybrid-answer3` | the hybrid's workers, answered again | `4539b0b` | 3 |

One raw 1.2B loop stream (t01) was saved later for diagnosis, at `fe55299`. Every score
below comes from the current scorer, applied afterwards with `rescore.mjs`; the commit
titles on the branch quote the scores as they stood then, some of which have since moved.

**Scoring.** The runs were scored as they ran, then scored again by `rescore.mjs` after two
rounds of scorer fixes, both found by reading the replies. On 2026-12-21: a leading `v` on
versions, hyphen vs space in team names, an answer written on the line below a bare
`ANSWER:`, and, for t10, an answer that names `db` but calls the result a tie between
`cache` and `queue` (t10 now forbids `tie`, `cache` and `queue` in the answer). On
2026-12-28, after independent reviews found wrong 1.2B replies scored right: the
answer is the `ANSWER:` line's paragraph (plus the paragraph below a line that ends in a
colon), so tool output echoed further down no longer counts; paths and file names are not
read as answers; `6` no longer matches inside `15.6`; more wrong answers are forbidden for
t04 and t07; t05 accepts `PostgreSQL`.

Every passing reply in the 1.2B sets was then read against one rule, written at the top of
`adjudications.json`: a reply passes only if it gives every asked fact correctly, states no
wrong fact that answers an asked part (another owner, an extra dependent, a wrong pager
handle), does not take its answer back or hedge it, and does not present made-up tool
output as evidence. A wrong side remark nobody asked about (a miscounted log, a misnamed
source) does not fail it. Fourteen 1.2B replies fail that rule though the token rules pass
them; each carries a hand verdict with its reason, listed in each `summary.md`. Two of
them (t01 r1, t10 r4) the 2026-12-21 rescoring had caught and the new path-stripping and
paragraph rules let through. An independent reviewer read all 95 qwen3.5 9B passes and
all 41 hybrid and 44 re-answer passes against the same rule and found none that fails it;
their only wrong facts are side counts nobody asked for, which the rule lets pass for
every model alike, the 1.2B's t09 passes included. One hybrid run is also marked not passed because its evidence
was contaminated (below). The fixes
apply to every mode alike and moved only the 1.2B rows; the rescored column is the one to
quote.

| model | mode | n | correct as run | correct rescored | rescored rate | 95% CI | lenient | mean tool calls | mean wall |
|---|---|---|---|---|---|---|---|---|---|
| qwen3.5 9B | loop | 50 | 46 | 49 | **98%** | 90–100% | 98% | 14.1 | 16.0 s |
| qwen3.5 9B | phased | 50 | 43 | 46 | **92%** | 81–97% | 98% | 5.1 | 18.0 s |
| lfm2 1.2B | loop | 50 | 0 | 0 | **0%** | 0–7% | 0% | 0.1 | 0.9 s |
| lfm2 1.2B | phased | 50 | 16 | 6 | **12%** | 6–24% | 44% | 5.1 | 2.9 s |

Phased subagent statuses from the collection store (255 calls per model):

| model | done | abort | unknown | tool_error | no_call | runs with every step done |
|---|---|---|---|---|---|---|
| qwen3.5 9B | 99% | 0% | 1% | 0% | 0% | 48 / 50 |
| lfm2 1.2B | 38% | 20% | 42% | 1% | 0% | 0 / 50 |

Full tables and every run's final reply: `results/2026-12-21-qwen3.5-9b/` and
`results/2026-12-21-lfm2-1.2b/` (`summary.md`, `runs.jsonl`, `rescored/runs.jsonl`). In the 1.2B
model's replies, one absolute path it echoed was replaced with `<repo>`, and the email
addresses and IP addresses it invented were replaced with `<email>` and `<ip>`, so the
repository's identifier scan passes. No score depends on them.

### What governed these runs

Apart from the phased split itself, nothing: no check that a worker made the call it was
given (issue #3), no coaching hints when a call goes wrong (issue #4), and no retry of a
step that came back empty. The phased and hybrid scores are what the plain split achieved.
Guards like those may raise them, but that is an expectation, not a measurement.

Since then the harness retries a step that came back empty (`--retry-empty`, one retry by
default) and, from answer step 2 on, uses a worker's output only when its call used the
prescribed arguments (otherwise the step counts as empty and is retried). Both pass the
self-test; no real model has been run with them yet.

### What it says

- **The README's premise does not hold at 9B on these tasks.** It says models of 2–9B
  fail when left to plan; this 9B model planned fine.
- **The 9B model does not need phasing on these tasks.** It finished the open loop 49 of
  50 times, using about 14 tool calls for a 5–6 step task. Phased mode was no better (46
  of 50; the intervals overlap). Of its 4 phased misses, 3 were right answers that left
  out the `ANSWER:` line and 1 miscounted error lines.
- **The 1.2B model only works when code owns the plan.** In the open loop it never got
  started: in 44 of 50 runs it made no tool call, and in most of those it replied that it
  had no tool for the job and asked for the files instead; in 5 of the other 6 it made one
  call and then invented facts (port 8080, version 1.2.3), and in 1 it declined. A saved raw stream of one such run
  (t01, at `fe55299`) shows one plain-text reply that ends normally, with no tool call
  attempted and nothing hidden in a reasoning field, so this is the model's behaviour, not
  a serving fault. Given the same tasks as prescribed calls, it went from 0 of 50 to 6 of
  50. That is the README's claim, measured for this model.
- **But 12% is far from "succeeds almost every time".** Only 38% of the 1.2B model's
  prescribed calls came back `done`, and this run's answer step was told to drop every
  other result, so its misses mix missing evidence with wrong reasoning: sums and counts
  done wrong (8081 + 8085 given as 8024) and the wrong item picked. The re-run below
  separates the two.
- **The talk's figures are not reproduced.** These tasks are 5–6 steps, not 120, and the
  9B model barely needed help. The claim's effect shows up at 1.2B, not at 9B.

### A flaw in the harness that understated the phased score

The phased answer step was told to ignore any result whose status was not `done`, because
a `no_call` result is fabricated. But `unknown` (the call ran, no closing `DONE` line) and
an `abort` after a call still carry the tool's real output, which the runner lifts
verbatim. For the 1.2B model 62% of steps were `abort` or `unknown` and no run had every
step `done`, so its answer step was told to throw most of its real evidence away.

Fixed in the harness as answer step 2 (`--answer-step 1` reproduces the runs above): the
answer step gets every result for which the runner lifted real tool output, read from the
collection store, and a plain `no output` marker for the rest.

### Re-run with the fix (2026-12-21, 1.2B, phased only, answer step 2)

| model | mode | answer step | n | correct | rate | 95% CI | lenient |
|---|---|---|---|---|---|---|---|
| lfm2 1.2B | phased | 1 (as above, rescored) | 50 | 6 | 12% | 6–24% | 44% |
| lfm2 1.2B | phased | 2 | 50 | 11 | **22%** | 13–35% | 38% |

With the fix, 254 of 255 prescribed calls handed real tool output to the answer step, so
most `abort` and `unknown` statuses were the model misreporting a call that returned
output. Whether each call used the prescribed arguments was not checked in these runs, and
the hybrid's worker results below show some did not. The score rose from 12% to 22%;
the two intervals overlap. So the 1.2B model's main limit in phased mode is the answer step,
reasoning over the five results (sums, counts, picking the right item; t01, t03, t05 and
t06 stayed at 0 of 5), more than getting output from the calls. Results: `results/2026-12-21-lfm2-1.2b-answer2/`.

### Hybrid: 1.2B workers, 9B answer step (2026-12-21, two passes)

The same phased tasks with `lfm2` 1.2B making every prescribed call and `qwen3.5` 9B
writing the answer (`--answer-model`). The server holds one model at a time, so it ran in
two passes: all worker steps with the 1.2B loaded, then every answer step with the 9B
loaded (`--defer-answer`, then `--answer-pass`). The second row answers the very same
saved worker results again with answer step 3, which marks a step with no output as
unknown and tells the answer step never to read it as zero (`--answer-pass <dir> --out
<new>`; the worker prompts were checked identical).

| workers | answer step | n | correct | rate | 95% CI | lenient | mean wall |
|---|---|---|---|---|---|---|---|
| lfm2 1.2B | lfm2 1.2B, step 2 | 50 | 11 | 22% | 13–35% | 38% | 2.1 s |
| lfm2 1.2B | qwen3.5 9B, step 2 | 50 | 41 | **82%** | 69–90% | 96% | 7.2 s |
| lfm2 1.2B (same results) | qwen3.5 9B, step 3 | 50 | 44 | 88% | 76–94% | 96% | 7.7 s |
| qwen3.5 9B | qwen3.5 9B, step 1 | 50 | 46 | 92% | 81–97% | 98% | 18.0 s |

This supports the split: the 1.2B model makes the calls, a bigger model (or code) does the
reasoning. Swapping only the answer step took the 1.2B pipeline from 22% to 82%. That is 10 points below
the all-9B phased run (92%); with 50 runs each the two cannot be told apart, but they are
not shown equal either. It took about 40% of the all-9B run's wall time (7.2 s
against 18.0 s, not counting the model swaps between the two passes).

The rows are not like for like, so read the gaps with care. The 1.2B-only row and the
hybrid ran on different worker results. The all-9B row is from the earlier harness
(answer step 1, `b13e7b5`) with its own workers. The 88% row answers the hybrid's own
worker results again; its 3 extra passes are format slips that did not recur, which is
run-to-run variance, not an effect of step 3 (see below). Quote 82%.

The misses, from reading each reply and the evidence its answer step was given:

- **Answer step 2, 9 misses.** t02 r3 is not counted as a pass: its evidence was
  contaminated (see below), though the 9B's answer was right. 3 right answers with no `ANSWER:` line (t05 r4, t08 r3,
  t08 r5), the 9B's format slip at the same 3-in-50 rate as its own phased run. 2 where
  the worker's `grep` for `ERROR E402` carried no output (t05 r1, r3) and the answer step
  answered zero matches: t05 r1 read the gap as zero, and t05 r3 first wrote five tool
  calls of its own (calls 6 to 10) with made-up log contents, then answered zero from them. 3 where the worker's `grep` for `- db` returned "No matches
  found" (t10 r2, r3, r4), so the answer step called `cache` and `queue` a tie. The
  prescribed call matches three files every time it runs as written, so the worker most
  likely changed its arguments; the per-run stores, not shared, would show how. Checking a
  worker's arguments against the prescribed ones is issue #3, and the harness now does it.
- **Answer step 3, 6 misses, on the same worker results**, t02 r3 included. The 3 t10 runs miss for the same
  reason (that `grep` did return output, just the wrong output). The 2 t05 runs no longer
  say zero, but neither says unknown: one asked the user to run `grep`, and one again wrote a
  tool call of its own with made-up output, and answered 12. The 3 runs it gained
  are the 3 format slips above, which simply did not recur; the fix itself changed no
  score. So the 9B answer step does not reliably honour an "unknown" marker, and, under step 2
  and step 3 alike, can invent the missing evidence. A missing result is better handled in code, which is why
  the harness now re-runs a step that came back empty (`--retry-empty`).

So with the 9B answering, most misses trace back to worker calls, not to the answer step.
Reading the saved worker outputs, at least 9 of the 255 cannot have come from the
prescribed arguments (t02 call 1 in r2, r3 and r4; t06 call 3 in r3 and r5; t06 call 4 in
r1; t10 call 2 in r2, r3 and r4), besides the steps with no output.

Results: `results/2026-12-21-hybrid/` (`runs.workers.jsonl` is the first pass alone) and
`results/2026-12-21-hybrid-answer3/`. The re-answer's `runs.workers.jsonl` is a copy of the
hybrid's and holds the step-2 prompts; the prompts step 3 saw differ only in the
no-output marker, in the three runs with an empty step (t05 r1, t05 r3, t02 r5). That
re-answer predates recording a pass's settings, so it has no `meta.json`.

### A worker that searched outside the fixture

The fixture sat inside the repository, and nothing kept a worker's call inside it. In the
hybrid, the worker for t02 r3's first step (`grep "port: 8090"` in `services`) searched
the repository instead. It returned the real fixture line
(`bench/fixture/services/worker/config.yaml:2`), and also lines from `bench/tasks.json`,
from the 1.2B results file and its rescored copy (including a 1.2B t02 reply that names
all four expected facts), and from the hybrid's own results file as it was being written.
That went into the 9B's answer prompt. The run is marked not passed, though the 9B's
answer was right and calls 2, 4 and 5, exact fixture output, carried every fact.

Only the hybrid sets kept the worker outputs, so only they could be checked; there, it is
the only call that left the fixture. The other sets kept no worker outputs, and no loop
run kept its calls, so whether any of them read outside the fixture is not known. In the
1.2B sets t02 passed 2 of 5 and 4 of 5 with nothing to check those runs against.

The same thing most likely explains a reply in the first 1.2B phased run: t02 r3's reply
is t07 r2's reply from five phased runs earlier, word for word apart from formatting. That
run's grep for `port: 8090` ended `unknown`, step 1 still put its output in the prompt,
and t07 r2's reply, which contains `port: 8090`, was already in the results file being
written. It was scored wrong, so no score is inflated. No streams were kept, so this is
inferred, not shown. Of the 350 replies here it is the only one that repeats another
task's reply.

The harness now runs every model in a copy of the fixture in its own temporary folder, and
gives pi a copy of its docs outside the repository, so pi's own system prompt no longer
names a folder inside it. A model can still type any absolute path, so every call is
checked with pi's own path rules: in phased mode a worker's output from any path but the
prescribed one is never used, and a loop run that called outside the fixture's temporary
folder (and pi's docs copy) is not counted as a pass (`calls outside fixture` and a list of
such runs in the summary). A hand verdict cannot overrule that. The self-test fails if
any model request names the repository's folder.
`summarize.mjs` lists any reply over 90 characters that repeats another task's reply in
the same results folder.

### Not measured

- `qwen2.5:7b` and `llama3.1:8b`, the models the issue planned.
- Why the 1.2B model's prescribed calls ended `abort` or `unknown`, and how it changed the
  t10 `grep` (the stores were not shared).
- How much the answer step varies from run to run on identical evidence, beyond the three
  format slips that came and went here.
- The 9B model's phased score with answer step 2 or 3 (its `unknown` steps were 2 of 255,
  so little change is expected).
- Any run with `--retry-empty` on or with the argument check, and the coaching hints in
  issue #4.
- How often workers in these runs called their tool with other arguments than prescribed,
  or read outside the fixture, beyond what the hybrid's saved outputs show; and whether
  any loop run read outside it (the checks came later; stores and streams were not kept).
- Tasks longer than 6 steps.

## Harness self-test (not model results)

What was run: the full grid, 10 tasks × 5 reps × 2 modes, against the scripted stand-in
server `mock-llm.mjs`, on 2026-12-16. Every subagent and session was a real `pi` 1.5.0
subprocess calling the real `read`, `grep` and `ls` tools over `fixture/`, through the real
`fanout` code and collection store. Only the model was scripted.

| model | mode | n | correct | success | 95% CI | mean tool calls |
|---|---|---|---|---|---|---|
| mock/oracle | loop | 50 | 50 | 100% | 93–100% | 5.1 |
| mock/oracle | phased | 50 | 50 | 100% | 93–100% | 5.1 |
| mock/flaky | loop | 50 | 36 | 72% | 58–83% | 8.7 |
| mock/flaky | phased | 50 | 45 | 90% | 79–96% | 3.6 |

Phased subagent statuses from the store: oracle 255 of 255 `done`; flaky 70% `done`, 16%
`no_call`, 14% `abort`. Of flaky's 14 failed loops, 8 hit the 30-call cap and 6 stopped
after 2 calls with a wrong answer.

The mock has since learned a fourth planted failure (a call with other arguments than
prescribed), so a self-test run today gives different flaky rows.

What this shows: the tasks, fixture, tools and scorer agree (the oracle scores 100% in both
modes, every prescribed step returned its file or matches without error, and every grep
step's stored output was checked by hand), and planted failures are caught and counted.
The flaky model's phased score is high only because the stand-in's answer step ignores the
evidence it is given, so these rows say nothing about real models.

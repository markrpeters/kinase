# Results

## 2026-12-21: qwen3.5 9B and lfm2 1.2B on llama.cpp

**Setup.** One Ubuntu PC running llama.cpp's `llama-server` (build b11027) as a service in
router mode, one model loaded at a time. Harness at commit `b13e7b5`, 10 tasks × 5 reps ×
2 modes = 100 runs per model. The models are the ones that server already had:
`qwen3.5_9b-UD-Q4_K_XL` and `lfm2-1.2b-tool_q8_0`. Issue #2 planned `qwen2.5:7b` and
`llama3.1:8b`; those were not on the server and were not run.

**Scoring.** The runs were scored as they ran, then scored again by `rescore.mjs` after
three scorer fixes found while reading these runs (a leading `v` on versions, hyphen vs
space in team names, an answer written on the line below a bare `ANSWER:`). The fixes are
applied to both modes alike; the rescored column is the one to quote.

| model | mode | n | correct as run | correct rescored | rescored rate | 95% CI | lenient | mean tool calls | mean wall |
|---|---|---|---|---|---|---|---|---|---|
| qwen3.5 9B | loop | 50 | 46 | 49 | **98%** | 90–100% | 98% | 14.1 | 16.0 s |
| qwen3.5 9B | phased | 50 | 43 | 46 | **92%** | 81–97% | 98% | 5.1 | 18.0 s |
| lfm2 1.2B | loop | 50 | 0 | 0 | **0%** | 0–7% | 0% | 0.1 | 0.9 s |
| lfm2 1.2B | phased | 50 | 16 | 18 | **36%** | 24–50% | 48% | 5.1 | 2.9 s |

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

### What it says

- **The 9B model does not need phasing on these tasks.** It finished the open loop 49 of
  50 times, using about 14 tool calls for a 5–6 step task. Phased mode was no better (46
  of 50; the intervals overlap). Of its 4 phased misses, 3 were right answers that left
  out the `ANSWER:` line and 1 miscounted error lines.
- **The 1.2B model only works when code owns the plan.** In the open loop it never got
  started: in 44 of 50 runs it made no tool call, and in most of those it replied that it
  had no tool for the job and asked for the files instead; in the other 6 it made one call and then invented
  facts (port 8080, version 1.2.3). A saved raw stream of one such run (t01, at `fe55299`)
  shows one plain-text reply that ends normally, with no tool call attempted and nothing
  hidden in a reasoning field, so this is the model's behaviour, not a serving fault. Given the same tasks as prescribed calls, it went from
  0 of 50 to 18 of 50. That is the README's claim, measured for this model.
- **But 36% is far from "succeeds almost every time".** Only 38% of the 1.2B model's
  prescribed calls came back `done` (though nearly all of them really ran; see the re-run
  below). Most misses are in the answer step itself: sums and
  counts done wrong (8081 + 8085 given as 8024) and the wrong item picked.
- **The talk's figures are not reproduced.** These tasks are 5–6 steps, not 120, and the
  9B model barely needed help. The claim's effect shows up at 1.2B, not at 9B.

### A flaw in the harness that understates the phased score

The phased answer step is told to ignore any result whose status is not `done`, because a
`no_call` result is fabricated. But `unknown` (the call ran, no closing `DONE` line) and
an `abort` after a call still carry the tool's real output, which the runner lifts
verbatim. For the 1.2B model 62% of steps were `abort` or `unknown` and no run had every
step `done`, so its answer step was told to throw most of its real evidence away, and its 36%
was a floor.

Fixed in the harness as answer step 2 (now the default; `--answer-step 1` reproduces the
runs above): the answer step gets every result for which the runner lifted real tool
output, read from the collection store, and a plain `no output` marker for the rest.

### Re-run with the fix (2026-12-21, 1.2B, phased only, answer step 2)

| model | mode | answer step | n | correct | rate | 95% CI | lenient |
|---|---|---|---|---|---|---|---|
| lfm2 1.2B | phased | 1 (as above, rescored) | 50 | 18 | 36% | 24–50% | 48% |
| lfm2 1.2B | phased | 2 | 50 | 20 | **40%** | 28–54% | 44% |

With the fix, 254 of 255 prescribed calls handed real tool output to the answer step: the
workers ran almost every call correctly, and the `abort` and `unknown` statuses were
mostly the model misreporting a call that worked. Yet the score barely moved (36% to 40%,
intervals overlapping). So the 1.2B model's limit in phased mode is the answer step,
reasoning over five correct results (sums, counts, picking the right item; t01, t03 and
t05 stayed at 0 of 5), not making the calls. Results: `results/2026-12-21-lfm2-1.2b-answer2/`.

### Hybrid: 1.2B workers, 9B answer step (2026-12-21, two passes)

The same phased tasks with `lfm2` 1.2B making every prescribed call and `qwen3.5` 9B
writing the answer (`--answer-model`, answer step 2). The server holds one model at a
time, so it ran in two passes: all worker steps with the 1.2B loaded, then every answer
step with the 9B loaded (`--defer-answer`, then `--answer-pass`).

| workers | answer step | n | correct | rate | 95% CI | lenient | mean wall |
|---|---|---|---|---|---|---|---|
| lfm2 1.2B | lfm2 1.2B | 50 | 20 | 40% | 28–54% | 44% | 2.1 s |
| lfm2 1.2B | qwen3.5 9B | 50 | 43 | **86%** | 74–93% | 98% | 7.2 s |
| qwen3.5 9B | qwen3.5 9B | 50 | 46 | 92% | 81–97% | 98% | 18.0 s |

This supports the split: the 1.2B model makes the calls, a bigger model (or code) does the
reasoning. Swapping only the answer step took the 1.2B pipeline from 40% to 86%, level
with the all-9B phased run within the intervals, at well under half its wall time (the
hybrid's time leaves out the one model swap).

The 7 misses, from reading each reply and the evidence its answer step was given:

- 3 right answers with no `ANSWER:` line (t05 r4, t08 r3, t08 r5): the 9B's format slip,
  the same 3-in-50 rate as its own phased run.
- 2 where a worker step carried no output (t05 r1 and r3, the `grep` for `ERROR E402`):
  the answer step read the missing result as zero matches and answered 0.
- 2 where a worker's `grep` for `- db` returned "No matches found" (t10 r2 and r4). The
  prescribed call matches three files every time it runs as written, so the worker most
  likely changed its arguments; the per-run stores, not shared, would show how. Checking a
  worker's arguments against the prescribed ones is issue #3.

Results: `results/2026-12-21-hybrid/` (`runs.workers.jsonl` is the first pass alone).

### Not measured

- `qwen2.5:7b` and `llama3.1:8b`, the models the issue planned.
- Why the 1.2B model's prescribed calls ended `abort` or `unknown` (the stores were not
  shared).
- The hybrid with answer step 3, which marks a missing result as unknown rather than
  letting it read as zero (re-answer of the same worker results pending).
- The 9B model's phased score with answer step 2 (its `unknown` steps were 2 of 255, so
  little change is expected).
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

What this shows: the tasks, fixture, tools and scorer agree (the oracle scores 100% in both
modes, every prescribed step returned its file or matches without error, and every grep
step's stored output was checked by hand), and planted failures are caught and counted.
The flaky model's phased score is high only because the stand-in's answer step ignores the
evidence it is given, so these rows say nothing about real models.

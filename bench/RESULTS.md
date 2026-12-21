# Results

## Status: no real-model results yet

The benchmark has **not** been run against a real model. The environment that built it
(a cloud container, 4 CPU cores, 15 GB RAM, no GPU) could not download any model: the
Ollama registry and Hugging Face were both refused by its network policy, and it has no
Ollama install. So there are no completion rates for `qwen2.5:7b` or `llama3.1:8b` here,
and the README's claim stays unmeasured until someone runs `bench/run.mjs` on a machine
with a model server; the steps for llama.cpp are in [README.md](README.md#running-it-against-real-models-llamacpp).

Not measured yet, specifically:

- success rate per mode for `qwen2.5:7b` (n = 50 per mode planned) and `llama3.1:8b`;
- `no_call` and `abort` rates of real subagents in the phased mode;
- how often a real long loop runs away, stops early or never writes an `ANSWER:` line;
- wall time per mode on real hardware.

The talk figures that motivated this (about 85% for 10 short phases against about 29% for
one long loop on a 120-step task) remain the speaker's and are not reproduced here.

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
step's stored output was checked by hand), and planted failures are caught and counted. What it does **not** show: the
flaky model's phased score is high only because the stand-in's answer step ignores the
evidence it is given. A real model's answer step depends on that evidence, so these rows
say nothing about real models.

## When real runs exist

Add one section per run with: date, machine (GPU or CPU), model server and version, the
`summarize.mjs` tables, and the run directory (`bench/results/<run>/runs.jsonl`). Then
the top-level README can cite the measured rates instead of asserting the claim, which is
the issue's "done when".

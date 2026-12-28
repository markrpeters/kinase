### Success rate by model and mode

| model | mode | n | correct | success | 95% CI | lenient | answer line | mean tool calls | mean wall | timeouts / errors | answer pending |
|---|---|---|---|---|---|---|---|---|---|---|---|
| llamacpp/lfm2-1.2b-tool_q8_0 | phased | 50 | 11 | **22%** | 13–35% | 38% | 98% | 5.1 | 2.1 s | 0 | 0 |

### Phased mode: subagent statuses from the collection store

| model | mode | subagent calls | done | no_call | abort | tool_error | unknown | error / seam | runs with every step done | correct when every step done | steps retried / recovered | steps with wrong arguments | calls outside fixture |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| llamacpp/lfm2-1.2b-tool_q8_0 | phased | 255 | 38% | 0% | 19% | 0% | 43% | 0% | 0/50 | 0/0 | 0 / 0 | not checked | not checked |

### Per task (correct / n)

| task | steps | llamacpp/lfm2-1.2b-tool_q8_0 phased |
|---|---|---|
| t01 | 5 | 0/5 |
| t02 | 5 | 4/5 |
| t03 | 5 | 0/5 |
| t04 | 5 | 1/5 |
| t05 | 5 | 0/5 |
| t06 | 6 | 0/5 |
| t07 | 5 | 2/5 |
| t08 | 5 | 2/5 |
| t09 | 5 | 1/5 |
| t10 | 5 | 1/5 |

### Hand verdicts (5)

- phased t04 r2: scorer said correct, verdict wrong. Rule 1: never says E300 is the code that appears most often; it only says E300 appears in the worker log (as t04 r5 leaves an asked part unsaid).
- phased t04 r5: scorer said correct, verdict wrong. Rule 1: never says which component the runbook blames for E300; queue appears only as infrastructure Bram Okafor owns.
- phased t06 r5: scorer said correct, verdict wrong. Says billing and api depend on each other; api does not depend on billing, so api is wrongly included.
- phased t08 r5: scorer said correct, verdict wrong. Puts Chen Wu with the cache and team-orion, and calls team-vega (search's owner) unrelated; the lead is not given as search's team lead.
- phased t10 r5: scorer said correct, verdict wrong. Rule 2: says queue.yaml lists db as a dependency; it does not, so its count of db's dependents is wrong.

### Success rate by model and mode

| model | mode | n | correct | success | 95% CI | lenient | answer line | mean tool calls | mean wall | timeouts / errors | answer pending |
|---|---|---|---|---|---|---|---|---|---|---|---|
| llamacpp/qwen3.5_9b-UD-Q4_K_XL | loop | 50 | 49 | **98%** | 90–100% | 98% | 100% | 14.1 | 16.0 s | 0 | 0 |
| llamacpp/qwen3.5_9b-UD-Q4_K_XL | phased | 50 | 46 | **92%** | 81–97% | 98% | 94% | 5.1 | 18.0 s | 0 | 0 |

### Phased mode: subagent statuses from the collection store

| model | mode | subagent calls | done | no_call | abort | tool_error | unknown | error / seam | runs with every step done | correct when every step done | steps retried / recovered | steps with wrong arguments | calls outside fixture |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| llamacpp/qwen3.5_9b-UD-Q4_K_XL | phased | 255 | 99% | 0% | 0% | 0% | 1% | 0% | 48/50 | 44/48 | 0 / 0 | not checked | not checked |

### Loop mode: how runs ended

| model | n | answered, correct | answered, wrong | no ANSWER line | zero tool calls | timeout / error | calls outside fixture | not passed: called outside |
|---|---|---|---|---|---|---|---|---|
| llamacpp/qwen3.5_9b-UD-Q4_K_XL | 50 | 49 | 1 | 0 | 0 | 0 | not checked | 0 |

### Per task (correct / n)

| task | steps | llamacpp/qwen3.5_9b-UD-Q4_K_XL loop | llamacpp/qwen3.5_9b-UD-Q4_K_XL phased |
|---|---|---|---|
| t01 | 5 | 5/5 | 5/5 |
| t02 | 5 | 5/5 | 5/5 |
| t03 | 5 | 4/5 | 5/5 |
| t04 | 5 | 5/5 | 5/5 |
| t05 | 5 | 5/5 | 4/5 |
| t06 | 6 | 5/5 | 5/5 |
| t07 | 5 | 5/5 | 4/5 |
| t08 | 5 | 5/5 | 4/5 |
| t09 | 5 | 5/5 | 4/5 |
| t10 | 5 | 5/5 | 5/5 |

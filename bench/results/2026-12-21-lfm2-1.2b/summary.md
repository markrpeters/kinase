### Success rate by model and mode

| model | mode | n | correct | success | 95% CI | lenient | answer line | mean tool calls | mean wall | timeouts / errors |
|---|---|---|---|---|---|---|---|---|---|---|
| llamacpp/lfm2-1.2b-tool_q8_0 | loop | 50 | 0 | **0%** | 0–7% | 0% | 0% | 0.1 | 0.9 s | 0 |
| llamacpp/lfm2-1.2b-tool_q8_0 | phased | 50 | 17 | **34%** | 22–48% | 48% | 100% | 5.1 | 2.9 s | 0 |

### Phased mode: subagent statuses from the collection store

| model | subagent calls | done | no_call | abort | tool_error | unknown | error / seam | runs with every step done | correct when every step done | steps retried / recovered |
|---|---|---|---|---|---|---|---|---|---|---|
| llamacpp/lfm2-1.2b-tool_q8_0 | 255 | 38% | 0% | 20% | 1% | 42% | 0% | 0/50 | 0/0 | 0 / 0 |

### Loop mode: how runs ended

| model | n | answered, correct | answered, wrong | no ANSWER line | zero tool calls | timeout / error |
|---|---|---|---|---|---|---|
| llamacpp/lfm2-1.2b-tool_q8_0 | 50 | 0 | 0 | 50 | 44 | 0 |

### Per task (correct / n)

| task | steps | llamacpp/lfm2-1.2b-tool_q8_0 loop | llamacpp/lfm2-1.2b-tool_q8_0 phased |
|---|---|---|---|
| t01 | 5 | 0/5 | 0/5 |
| t02 | 5 | 0/5 | 3/5 |
| t03 | 5 | 0/5 | 0/5 |
| t04 | 5 | 0/5 | 2/5 |
| t05 | 5 | 0/5 | 0/5 |
| t06 | 6 | 0/5 | 0/5 |
| t07 | 5 | 0/5 | 4/5 |
| t08 | 5 | 0/5 | 2/5 |
| t09 | 5 | 0/5 | 3/5 |
| t10 | 5 | 0/5 | 3/5 |

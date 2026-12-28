### Success rate by model and mode

| model | mode | n | correct | success | 95% CI | lenient | answer line | mean tool calls | mean wall | timeouts / errors | answer pending |
|---|---|---|---|---|---|---|---|---|---|---|---|
| llamacpp/lfm2-1.2b-tool_q8_0 | phased (answer: llamacpp/qwen3.5_9b-UD-Q4_K_XL) | 50 | 44 | **88%** | 76–94% | 96% | 100% | 5.1 | 7.7 s | 0 | 0 |

### Phased mode: subagent statuses from the collection store

| model | mode | subagent calls | done | no_call | abort | tool_error | unknown | error / seam | runs with every step done | correct when every step done | steps retried / recovered | steps with wrong arguments | calls outside fixture |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| llamacpp/lfm2-1.2b-tool_q8_0 | phased (answer: llamacpp/qwen3.5_9b-UD-Q4_K_XL) | 255 | 42% | 0% | 21% | 0% | 38% | 0% | 1/50 | 1/1 | 0 / 0 | not checked | not checked |

### Per task (correct / n)

| task | steps | llamacpp/lfm2-1.2b-tool_q8_0 phased (answer: llamacpp/qwen3.5_9b-UD-Q4_K_XL) |
|---|---|---|
| t01 | 5 | 5/5 |
| t02 | 5 | 4/5 |
| t03 | 5 | 5/5 |
| t04 | 5 | 5/5 |
| t05 | 5 | 3/5 |
| t06 | 6 | 5/5 |
| t07 | 5 | 5/5 |
| t08 | 5 | 5/5 |
| t09 | 5 | 5/5 |
| t10 | 5 | 2/5 |

### Hand verdicts (1)

- phased (answer: llamacpp/qwen3.5_9b-UD-Q4_K_XL) t02 r3: scorer said correct, verdict not passed (evidence contaminated). Same contaminated worker evidence as the hybrid's t02 r3 (answered again). The answer is right; the run is not counted as a pass.

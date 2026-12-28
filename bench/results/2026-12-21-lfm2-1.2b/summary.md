### Success rate by model and mode

| model | mode | n | correct | success | 95% CI | lenient | answer line | mean tool calls | mean wall | timeouts / errors | answer pending |
|---|---|---|---|---|---|---|---|---|---|---|---|
| llamacpp/lfm2-1.2b-tool_q8_0 | loop | 50 | 0 | **0%** | 0–7% | 0% | 0% | 0.1 | 0.9 s | 0 | 0 |
| llamacpp/lfm2-1.2b-tool_q8_0 | phased | 50 | 6 | **12%** | 6–24% | 44% | 100% | 5.1 | 2.9 s | 0 | 0 |

### Phased mode: subagent statuses from the collection store

| model | mode | subagent calls | done | no_call | abort | tool_error | unknown | error / seam | runs with every step done | correct when every step done | steps retried / recovered | steps with wrong arguments | calls outside fixture |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| llamacpp/lfm2-1.2b-tool_q8_0 | phased | 255 | 38% | 0% | 20% | 1% | 42% | 0% | 0/50 | 0/0 | 0 / 0 | not checked | not checked |

### Loop mode: how runs ended

| model | n | answered, correct | answered, wrong | no ANSWER line | zero tool calls | timeout / error | calls outside fixture | not passed: called outside |
|---|---|---|---|---|---|---|---|---|
| llamacpp/lfm2-1.2b-tool_q8_0 | 50 | 0 | 0 | 50 | 44 | 0 | not checked | 0 |

### Per task (correct / n)

| task | steps | llamacpp/lfm2-1.2b-tool_q8_0 loop | llamacpp/lfm2-1.2b-tool_q8_0 phased |
|---|---|---|---|
| t01 | 5 | 0/5 | 0/5 |
| t02 | 5 | 0/5 | 2/5 |
| t03 | 5 | 0/5 | 0/5 |
| t04 | 5 | 0/5 | 1/5 |
| t05 | 5 | 0/5 | 0/5 |
| t06 | 6 | 0/5 | 0/5 |
| t07 | 5 | 0/5 | 0/5 |
| t08 | 5 | 0/5 | 1/5 |
| t09 | 5 | 0/5 | 2/5 |
| t10 | 5 | 0/5 | 0/5 |

### Hand verdicts (9)

- phased t01 r1: scorer said correct, verdict wrong. Gives api two versions (6 and 2.4.1); 6 is not a version, so the version for api is not stated cleanly.
- phased t10 r1: scorer said correct, verdict wrong. After naming db, offers a second answer saying the cache was referenced 5 times on port 5432; the reply contradicts itself, as t10 r4 does.
- phased t07 r2: scorer said correct, verdict wrong. Lists worker as a second team and gives port 8090 as its pager handle; only team-lyra qualifies.
- phased t10 r2: scorer said correct, verdict wrong. Rules 2 and 4: below the answer it re-writes the calls with notes that the cache depends on db, and its call 2 output lists only api where the real output lists api, billing and worker.
- phased t10 r3: scorer said correct, verdict wrong. Rule 2: says db appears in cache.yaml, i.e. that the cache depends on db; it does not (db's dependents are api, billing and worker).
- phased t07 r4: scorer said correct, verdict wrong. Says the queue service depends on 'queue and db teams' and gives 8090 as a pager handle; the team list is wrong.
- phased t10 r4: scorer said correct, verdict wrong. Names db, then says it is not necessarily the main component; the reply takes its own answer back.
- phased t02 r5: scorer said correct, verdict wrong. Rules 3 and 4: after the answer it writes a made-up 'call 6' (systemctl status worker) with invented output and says the answer should be verified.
- phased t07 r5: scorer said correct, verdict wrong. Rule 4: quotes made-up contents of teams/team-lyra.md (Port: 8093, Logs: logs/notify.txt) as evidence, and gives the pager as the notify service's.

### Replies that repeat another task's reply (1)

- phased t02 r3 repeats phased t07 r2

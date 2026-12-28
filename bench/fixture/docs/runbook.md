# Runbook: error codes

Each service logs errors as `ERROR <code> <message>`. The code says which
infrastructure component is at fault.

| code | component | meaning |
|------|-----------|---------|
| E300 | queue | consumer backlog over threshold |
| E402 | db | query timeout |
| E511 | cache | eviction storm |

Page the team that owns the component (see infra/<component>.yaml), not the
team that owns the service that logged the error.

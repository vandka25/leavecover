# LeaveCover (Codegeist 2026)

**Live demo video:** https://youtu.be/9fO2vZkrgjc

LeaveCover finds the Jira issues that cannot wait while their owner
is on leave, ranks them by handover risk, and creates the finished
handover: cover subtasks with due dates inside the leave
window, assigned when a cover owner is suggested and left unassigned with that stated plainly when none is found, a Confluence handover page ranked by risk with a checklist
per issue, a comment on each original issue, and a stored receipt
that is read back from Jira before it is reported. Running execute
twice creates no duplicates.

One deterministic engine backs three surfaces: the Jira issue
panel, a Rovo agent, and MCP tools (`plan-cover`, `execute-cover`,
`get-cover-receipt`). The model only supplies dates or a receipt
key. Scores, cover owners, due dates and artifacts are decided by
code from issue fields, never named by a model. The core loop runs
fully in the Jira panel with no Rovo required.

## Try it in minutes

1. Install the app on a Jira site that also has Confluence.
2. Open any issue, open the LeaveCover panel.
3. Pick leave dates, click "Load demo workspace" (18 seeded issues,
   safe to delete later), then "Plan cover", then
   uncheck any rows you do not want covered, then click "Execute cover for approved N".
4. Execute again. Every row reports already-covered, the same
   Confluence page is reused, and read-back still verifies.

## How the score works

`src/engine.mjs` is pure and deterministic. Points come from due
date inside the leave window or already overdue, how many issues
this one blocks, priority, sole knowledge of the area, and stale
high-priority work. Work due more than 3 days after return never
enters the plan, however scary it looks. Every score ships with
factual reasons shown to the human reviewer.

Cover owner suggestion uses a bounded sample: issues updated in
the last 90 days in the owner's projects. Familiarity with the
issue's labels and components wins, sampled open load penalizes,
the owner is never suggested. It is a sample, not a census, and
when no teammate is found the app says so instead of guessing.

## Benchmark

Offline, one command, no keys: `npm run benchmark`.
60 synthetic fixture issues with ground truth labeled by a rule
written before threshold tuning. Synthetic data, not a claim
about real Jira data.

```
due-date-only baseline : recall 64.5%  precision 76.9%  (TP 20 FP 6 FN 11)
LeaveCover engine      : recall 93.5%  precision 90.6%  (TP 29 FP 3 FN 2)
```

Known misses: two overdue Medium/Low issues that block 1 to 2
others score just under threshold. Known false alarms: two
no-due-date Highest/High blockers in sole-knowledge areas
(arguably correct to flag) and one due-3-days-after-return High
issue. Tests: `npm test` (17 tests, including the benchmark gate,
hostile-text escaping for the Confluence page, and handover space
selection).

## Honest limits

- Teammate familiarity and sole knowledge come from the 90-day
  sampled issues, capped at 100. On a solo site there is nobody
  to suggest and cover tasks stay unassigned, said plainly.
- The handover page goes to a dedicated LeaveCover space, created
  by the acting user on first Execute with site default space
  permissions, so the owner, cover owners and judges can open it.
  If space creation is not permitted, the receipt records the
  fallback space used. Space choice is not configurable yet.
- If Confluence is not installed or the page write fails, cover
  subtasks still stand and the receipt records the page error.
- Plan scans at most 100 open issues assigned to the owner.

## AI disclosure

Built with an AI coding assistant under the entrant's direction.
The entrant can explain the engine, the idempotency design and
the benchmark. No model runs inside the app at runtime.

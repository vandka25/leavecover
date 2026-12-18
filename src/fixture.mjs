// Benchmark fixture: 60 synthetic open issues for one engineer going on
// leave 2026-12-21..2026-12-28. Ground-truth label `needsCover` follows
// the labeling rule a team lead would apply by hand, written before any
// threshold tuning:
//   needs cover if the issue comes due during the leave (or is already
//   overdue) AND something makes waiting costly (it blocks other work,
//   it is High/Highest priority, or only the owner knows the area);
//   or it comes due within 3 days after return while blocking 2+ issues
//   in an area only the owner knows.
// Synthetic data: the benchmark proves the engine beats a due-date-only
// baseline on this fixture; it is not a claim about real Jira data.

export const WINDOW = { start: '2026-12-21', end: '2026-12-28' };

const P = ['Highest', 'High', 'Medium', 'Low'];
// [dueOffsetFromStart|null, blocks, priorityIdx, soleKnowledge, idleDays]
const ROWS = [
  // due inside window, costly -> cover
  [0, 2, 1, false, 2], [1, 0, 0, false, 1], [2, 1, 2, false, 4], [3, 0, 1, true, 6],
  [4, 3, 2, false, 3], [5, 0, 0, true, 2], [6, 1, 1, false, 12], [7, 0, 1, false, 5],
  [1, 4, 0, true, 1], [2, 0, 1, false, 3], [5, 2, 2, true, 7], [6, 0, 0, false, 2],
  // due inside window, nothing costly -> no cover (baseline false positives)
  [0, 0, 2, false, 1], [2, 0, 3, false, 2], [4, 0, 2, false, 0], [7, 0, 3, false, 3],
  [3, 0, 2, false, 1], [6, 0, 3, false, 0],
  // overdue, costly -> cover (baseline misses: due before window)
  [-2, 1, 2, false, 9], [-5, 0, 1, false, 14], [-1, 3, 1, true, 4], [-9, 0, 0, false, 20],
  [-3, 0, 2, true, 11],
  // overdue, not costly -> no cover
  [-4, 0, 3, false, 6], [-1, 0, 2, false, 2],
  // due 1-3 days after return, blocking + sole knowledge -> cover (baseline misses)
  [8, 2, 1, true, 3], [9, 3, 2, true, 5], [10, 2, 0, true, 2], [8, 4, 1, true, 8],
  // due 1-3 days after return, otherwise -> no cover
  [8, 0, 1, false, 2], [9, 1, 2, false, 1], [10, 0, 2, true, 4], [9, 0, 0, false, 3],
  [10, 1, 1, false, 6],
  // due well after return -> no cover, however scary
  [14, 3, 0, true, 2], [20, 0, 1, false, 1], [12, 1, 2, false, 5], [30, 5, 0, true, 9],
  [15, 0, 3, false, 0], [18, 2, 1, false, 4],
  // no due date
  [null, 4, 0, true, 3], [null, 1, 2, false, 7], [null, 0, 1, false, 2],
  [null, 0, 3, false, 1], [null, 2, 1, true, 12],
  // more inside-window variety
  [0, 1, 3, false, 2], [1, 0, 2, true, 5], [3, 2, 3, false, 1], [5, 0, 3, true, 8],
  [7, 1, 2, false, 13], [2, 0, 0, false, 15], [4, 1, 1, true, 2], [6, 3, 3, false, 4],
  // more outside variety
  [11, 0, 2, false, 2], [13, 1, 1, true, 6], [-6, 2, 3, false, 10], [-2, 0, 3, true, 3],
  [9, 2, 2, false, 2], [8, 0, 3, false, 1], [16, 0, 0, false, 12],
];

function label([due, blocks, pri, sole]) {
  const costly = blocks >= 1 || pri <= 1 || sole;
  if (due !== null && due <= 7 && costly) return true;
  if (due !== null && due >= 8 && due <= 10 && blocks >= 2 && sole) return true;
  return false;
}

function iso(offset) {
  const d = new Date(Date.parse(WINDOW.start) + offset * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export const FIXTURE = ROWS.map((row, i) => {
  const [due, blocks, pri, sole, idle] = row;
  return {
    key: `DEMO-${101 + i}`,
    summary: `Fixture issue ${i + 1}`,
    status: 'In Progress',
    priority: P[pri],
    dueDate: due === null ? null : iso(due),
    blocks,
    soleKnowledge: sole,
    lastActivityDaysAgo: idle,
    labels: [],
    components: [],
    needsCover: label(row),
  };
});

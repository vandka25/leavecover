// npm run benchmark — LeaveCover engine vs due-date-only baseline.
// One command, offline, no keys. Prints recall/precision for both and
// every disagreement, so the number can be checked, not just trusted.
import { planCover, RISK_THRESHOLD } from './src/engine.mjs';
import { FIXTURE, WINDOW } from './src/fixture.mjs';

function metrics(predictedKeys) {
  const truth = new Set(FIXTURE.filter((i) => i.needsCover).map((i) => i.key));
  const tp = [...predictedKeys].filter((k) => truth.has(k)).length;
  const fp = predictedKeys.size - tp;
  const fn = truth.size - tp;
  return {
    tp, fp, fn,
    recall: tp / truth.size,
    precision: predictedKeys.size ? tp / predictedKeys.size : 0,
  };
}

// Baseline: the naive rule a spreadsheet filter would use —
// flag everything due inside the leave window, nothing else.
const baseline = new Set(
  FIXTURE.filter((i) => i.dueDate && i.dueDate >= WINDOW.start && i.dueDate <= WINDOW.end)
    .map((i) => i.key),
);

const plan = planCover(FIXTURE, WINDOW);
const engine = new Set(plan.map((r) => r.issue.key));

const b = metrics(baseline);
const e = metrics(engine);
const pct = (x) => `${(x * 100).toFixed(1)}%`;

console.log(`LeaveCover benchmark — ${FIXTURE.length} fixture issues, leave ${WINDOW.start}..${WINDOW.end}`);
console.log(`Ground truth needs-cover: ${FIXTURE.filter((i) => i.needsCover).length}`);
console.log('');
console.log(`due-date-only baseline : recall ${pct(b.recall)}  precision ${pct(b.precision)}  (TP ${b.tp} FP ${b.fp} FN ${b.fn})`);
console.log(`LeaveCover engine      : recall ${pct(e.recall)}  precision ${pct(e.precision)}  (TP ${e.tp} FP ${e.fp} FN ${e.fn}, threshold ${RISK_THRESHOLD})`);
console.log('');
console.log('Engine misses (needs cover, not flagged):');
for (const i of FIXTURE.filter((x) => x.needsCover && !engine.has(x.key))) {
  console.log(`  ${i.key} due=${i.dueDate ?? 'none'} blocks=${i.blocks} pri=${i.priority} sole=${i.soleKnowledge}`);
}
console.log('Engine false alarms (flagged, no cover needed):');
for (const r of plan.filter((x) => !x.issue.needsCover)) {
  console.log(`  ${r.issue.key} score=${r.score} due=${r.issue.dueDate ?? 'none'} blocks=${r.issue.blocks} pri=${r.issue.priority} sole=${r.issue.soleKnowledge}`);
}
console.log('');
console.log('Top of the handover plan:');
for (const r of plan.slice(0, 5)) {
  console.log(`  ${r.issue.key} score=${r.score} — ${r.reasons.join('; ')}`);
}

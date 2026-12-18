import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreIssue, planCover, suggestCoverOwner, coverKey, coverDueDate, validateWindow, selectPlanRows, riskBand } from '../src/engine.mjs';
import { buildHandoverHtml, escapeHtml } from '../src/handover.mjs';
import { ownerSpaceKey, userCanViewSpace, isHandoverSpaceKey } from '../src/space.mjs';
import { FIXTURE, WINDOW } from '../src/fixture.mjs';

const base = {
  key: 'DEMO-1', summary: 'x', status: 'In Progress', priority: 'Medium',
  dueDate: null, blocks: 0, soleKnowledge: false, lastActivityDaysAgo: 0,
  labels: [], components: [],
};

test('fixture has 60 issues', () => assert.equal(FIXTURE.length, 60));

test('due inside window + blocking outranks due inside window alone', () => {
  const a = scoreIssue({ ...base, dueDate: '2026-12-23', blocks: 2 }, WINDOW);
  const b = scoreIssue({ ...base, dueDate: '2026-12-23' }, WINDOW);
  assert.ok(a.score > b.score);
  assert.ok(a.reasons.some((r) => r.includes('Blocks 2')));
});

test('due more than 3 days after return never enters the plan', () => {
  const scary = { ...base, key: 'DEMO-9', dueDate: '2027-01-20', blocks: 5, priority: 'Highest', soleKnowledge: true };
  assert.equal(planCover([scary], WINDOW).length, 0);
});

test('done issues are excluded', () => {
  const done = { ...base, status: 'Done', dueDate: '2026-12-23', blocks: 3, priority: 'Highest' };
  assert.equal(planCover([done], WINDOW).length, 0);
});

test('cover owner: familiarity wins, owner never suggested, load penalized', () => {
  const issue = { ...base, labels: ['payments'], components: ['api'] };
  const team = [
    { accountId: 'owner', displayName: 'Owner', openLoad: 0, labelTouches: { payments: 99 }, componentTouches: { api: 99 } },
    { accountId: 'a', displayName: 'Ana', openLoad: 12, labelTouches: { payments: 3 }, componentTouches: { api: 2 } },
    { accountId: 'b', displayName: 'Ben', openLoad: 1, labelTouches: {}, componentTouches: {} },
  ];
  assert.equal(suggestCoverOwner(issue, 'owner', team).teammate.accountId, 'a');
});

test('coverKey is stable and order-independent', () => {
  assert.equal(
    coverKey('u1', WINDOW, ['DEMO-2', 'DEMO-1']),
    coverKey('u1', WINDOW, ['DEMO-1', 'DEMO-2']),
  );
  assert.notEqual(coverKey('u1', WINDOW, ['DEMO-1']), coverKey('u2', WINDOW, ['DEMO-1']));
});

test('benchmark gate: recall >= 90% and precision >= 80% on fixture', () => {
  const plan = new Set(planCover(FIXTURE, WINDOW).map((r) => r.issue.key));
  const truth = FIXTURE.filter((i) => i.needsCover);
  const tp = truth.filter((i) => plan.has(i.key)).length;
  assert.ok(tp / truth.length >= 0.9, `recall ${tp}/${truth.length}`);
  assert.ok(tp / plan.size >= 0.8, `precision ${tp}/${plan.size}`);
});

test('coverDueDate clamps into the leave window', () => {
  assert.equal(coverDueDate({ dueDate: '2026-12-19' }, WINDOW), '2026-12-21');
  assert.equal(coverDueDate({ dueDate: '2026-12-24' }, WINDOW), '2026-12-24');
  assert.equal(coverDueDate({ dueDate: '2026-12-31' }, WINDOW), '2026-12-28');
  assert.equal(coverDueDate({ dueDate: null }, WINDOW), '2026-12-28');
});

test('validateWindow rejects bad input with a named reason', () => {
  assert.throws(() => validateWindow({ start: 'soon', end: '2026-12-28' }), /YYYY-MM-DD/);
  assert.throws(() => validateWindow({ start: '2026-12-28', end: '2026-12-21' }), /before/);
  assert.throws(() => validateWindow(null), /YYYY-MM-DD/);
  assert.equal(validateWindow(WINDOW), WINDOW);
});

test('suggestCoverOwner returns null when the team is only the owner', () => {
  const team = [{ accountId: 'owner', displayName: 'Owner', openLoad: 0, labelTouches: {}, componentTouches: {} }];
  assert.equal(suggestCoverOwner(base, 'owner', team), null);
});

test('handover page escapes hostile issue text', () => {
  const html = buildHandoverHtml({
    window: WINDOW, receiptKey: 'leavecover-x',
    rows: [{ key: 'DEMO-1', summary: '<script>alert(1)</script>', score: 80,
      reasons: ['Due <b>soon</b>'], cover: 'DEMO-2', coverOwnerName: null, dueDate: '2026-12-24' }],
  });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('Unassigned, needs a human to pick'));
  assert.equal(escapeHtml('a & "b"'), 'a &amp; &quot;b&quot;');
});

test('zero familiarity is not a suggestion', () => {
  const team = [{ accountId: 'b', displayName: 'Ben', openLoad: 0, labelTouches: {}, componentTouches: {} }];
  assert.equal(suggestCoverOwner({ ...base, labels: ['payments'] }, 'owner', team), null);
});

test('validateWindow rejects impossible calendar dates', () => {
  assert.throws(() => validateWindow({ start: '2026-02-31', end: '2026-03-05' }), /YYYY-MM-DD/);
  assert.throws(() => validateWindow({ start: '2026-13-01', end: '2026-12-28' }), /YYYY-MM-DD/);
  assert.throws(() => validateWindow({ start: '2026-00-10', end: '2026-12-28' }), /YYYY-MM-DD/);
});

test('shipped engine copy matches the tested source', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../src/engine.mjs', import.meta.url), 'utf8');
  const shipped = await readFile(new URL('../app/src/resolvers/engine.js', import.meta.url), 'utf8');
  assert.equal(shipped, src);
  const hsrc = await readFile(new URL('../src/handover.mjs', import.meta.url), 'utf8');
  const hshipped = await readFile(new URL('../app/src/resolvers/handover.js', import.meta.url), 'utf8');
  assert.equal(hshipped, hsrc);
  const ssrc = await readFile(new URL('../src/space.mjs', import.meta.url), 'utf8');
  const sshipped = await readFile(new URL('../app/src/resolvers/space.js', import.meta.url), 'utf8');
  assert.equal(sshipped, ssrc);
});

test('handover space: owner key stable, view check needs real access', () => {
  assert.equal(ownerSpaceKey('712020:abc'), ownerSpaceKey('712020:abc'));
  assert.notEqual(ownerSpaceKey('712020:abc'), ownerSpaceKey('712020:xyz'));
  assert.match(ownerSpaceKey('712020:abc'), /^LEAVECOVER[A-Z0-9]{6}$/);
  assert.equal(isHandoverSpaceKey('LEAVECOVER'), true);
  assert.equal(isHandoverSpaceKey('EO'), false);
  assert.equal(isHandoverSpaceKey(undefined), false);
  const space = { key: 'EO', authorId: 'someone-else', spaceOwnerId: 'someone-else' };
  assert.equal(userCanViewSpace(space, [], 'owner'), false);
  assert.equal(userCanViewSpace({ ...space, spaceOwnerId: 'owner' }, [], 'owner'), true);
  assert.equal(userCanViewSpace(space, [
    { principal: { principalId: 'owner' }, operations: [{ key: 'read', target: 'space' }] },
  ], 'owner'), true);
  assert.equal(userCanViewSpace(space, [
    { principal: { principalId: 'app-user' }, operations: [{ key: 'read', target: 'space' }] },
  ], 'owner'), false);
});

test('deselect executes exactly the approved subset, empty means none', () => {
  const plan = [{ issue: { key: 'A-1' } }, { issue: { key: 'A-2' } }, { issue: { key: 'A-3' } }];
  assert.deepEqual(selectPlanRows(plan, null).map((r) => r.issue.key), ['A-1', 'A-2', 'A-3']);
  assert.deepEqual(selectPlanRows(plan, ['A-3', 'A-1', 'A-1', 'ZZ-9']).map((r) => r.issue.key), ['A-1', 'A-3']);
  assert.deepEqual(selectPlanRows(plan, []), []);
});

test('riskBand thresholds are stable', () => {
  assert.equal(riskBand(70), 'critical');
  assert.equal(riskBand(69), 'high');
  assert.equal(riskBand(55), 'high');
  assert.equal(riskBand(54), 'watch');
});

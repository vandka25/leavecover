// LeaveCover core engine — pure, deterministic, no I/O.
// Shared by the Jira UI, the Rovo agent actions and the MCP tools.
// The model never names a person or a date: every output below is
// computed from issue fields and team context by code alone.

const DAY = 86_400_000;

function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / DAY);
}

/**
 * Score one open issue for handover risk during a leave window.
 * issue: { key, summary, priority: 'Highest'|'High'|'Medium'|'Low',
 *          dueDate: 'YYYY-MM-DD'|null, blocks: number (issues it blocks),
 *          lastActivityDaysAgo: number, soleKnowledge: boolean,
 *          labels: string[], components: string[], status: string }
 * window: { start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' }
 * Returns { score: 0..100, reasons: string[] } — reasons are shown to
 * the human reviewer verbatim, so they must stay factual.
 */
export function scoreIssue(issue, window) {
  const reasons = [];
  let score = 0;

  if (issue.dueDate) {
    const dueIn = daysBetween(window.start, issue.dueDate);
    const windowLen = daysBetween(window.start, window.end);
    if (dueIn >= 0 && dueIn <= windowLen) {
      score += 40;
      reasons.push(`Due ${issue.dueDate}, inside the leave window`);
    } else if (dueIn > windowLen && dueIn <= windowLen + 3) {
      score += 22;
      reasons.push(`Due ${issue.dueDate}, within 3 days after return`);
    } else if (dueIn < 0) {
      score += 30;
      reasons.push(`Already overdue (due ${issue.dueDate})`);
    }
  } else if (issue.blocks > 0) {
    score += 10;
    reasons.push('No due date, but other work is waiting on it');
  }

  if (issue.blocks >= 3) {
    score += 25;
    reasons.push(`Blocks ${issue.blocks} other issues`);
  } else if (issue.blocks >= 1) {
    score += 14;
    reasons.push(`Blocks ${issue.blocks} other issue${issue.blocks > 1 ? 's' : ''}`);
  }

  if (issue.priority === 'Highest') {
    score += 18;
    reasons.push('Highest priority');
  } else if (issue.priority === 'High') {
    score += 11;
    reasons.push('High priority');
  }

  if (issue.soleKnowledge) {
    score += 16;
    reasons.push('No teammate activity sampled in this area recently');
  }

  if (issue.lastActivityDaysAgo >= 10 && (issue.priority === 'High' || issue.priority === 'Highest')) {
    score += 8;
    reasons.push(`No activity for ${issue.lastActivityDaysAgo} days despite priority`);
  }

  // Product rule: work due more than 3 days after the owner returns is
  // the owner's own problem again, however scary it looks. It never
  // enters the handover plan.
  if (issue.dueDate && daysBetween(window.end, issue.dueDate) > 3) {
    return { score: Math.min(score, 30), reasons };
  }

  return { score: Math.min(100, score), reasons };
}

export const RISK_THRESHOLD = 45;

/** Rank issues, keep those at/above threshold, highest risk first. */
export function planCover(issues, window, threshold = RISK_THRESHOLD) {
  return issues
    .filter((i) => i.status !== 'Done')
    .map((issue) => ({ issue, ...scoreIssue(issue, window) }))
    .filter((r) => r.score >= threshold)
    .sort((a, b) => b.score - a.score || a.issue.key.localeCompare(b.issue.key));
}

/**
 * Suggest a cover owner from team context.
 * teammates: [{ accountId, displayName, openLoad: number,
 *               labelTouches: {label: count}, componentTouches: {component: count} }]
 * Familiarity with the issue's labels/components wins; open load breaks
 * ties downward. The owner themself is never suggested.
 */
export function suggestCoverOwner(issue, ownerId, teammates) {
  const ranked = teammates
    .filter((t) => t.accountId !== ownerId)
    .map((t) => {
      let familiarity = 0;
      for (const l of issue.labels ?? []) familiarity += t.labelTouches?.[l] ?? 0;
      for (const c of issue.components ?? []) familiarity += 2 * (t.componentTouches?.[c] ?? 0);
      return { teammate: t, familiarity, fit: familiarity * 10 - t.openLoad };
    })
    .sort((a, b) => b.fit - a.fit || a.teammate.displayName.localeCompare(b.teammate.displayName));
  // Zero familiarity is a guess, not a suggestion. Say none found.
  return ranked[0]?.familiarity > 0 ? ranked[0] : null;
}

/** Validate a leave window. Throws with a named reason, never guesses. */
export function validateWindow(window) {
  const ok = (d) => {
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    const parsed = new Date(`${d}T00:00:00Z`);
    // Month 13 or 00 parses to Invalid Date; toISOString would
    // throw a raw RangeError instead of the named reason below.
    return !Number.isNaN(parsed.getTime())
      && parsed.toISOString().slice(0, 10) === d;
  };
  if (!window || !ok(window.start) || !ok(window.end)) {
    throw new Error('Leave window needs start and end dates as YYYY-MM-DD');
  }
  if (daysBetween(window.start, window.end) < 0) {
    throw new Error('Leave end date is before the start date');
  }
  if (daysBetween(window.start, window.end) > 90) {
    throw new Error('Leave window is longer than 90 days');
  }
  return window;
}

/**
 * Due date for the cover subtask: clamped into the leave window.
 * Overdue work is due when leave starts, work due after return is
 * due on the last leave day, no due date means the last leave day.
 */
export function coverDueDate(issue, window) {
  if (!issue.dueDate) return window.end;
  if (daysBetween(window.start, issue.dueDate) < 0) return window.start;
  if (daysBetween(window.end, issue.dueDate) > 0) return window.end;
  return issue.dueDate;
}

/** Idempotency key for one execute run: same plan re-run = same key. */
export function coverKey(ownerId, window, issueKeys) {
  const raw = `${ownerId}|${window.start}|${window.end}|${[...issueKeys].sort().join(',')}`;
  // Two independent 32-bit hashes: a single djb2 key is guessable
  // and collision-prone across users sharing a site.
  let h1 = 5381;
  let h2 = 0;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 = ((h1 << 5) + h1 + c) >>> 0;
    h2 = (c + (h2 << 6) + (h2 << 16) - h2) >>> 0;
  }
  return `leavecover-${h1.toString(36)}${h2.toString(36)}`;
}

/** Risk band for display: same thresholds everywhere, never ad hoc. */
export function riskBand(score) {
  if (score >= 70) return 'critical';
  if (score >= 55) return 'high';
  return 'watch';
}

/**
 * Human deselect: execute exactly the approved subset of the plan.
 * selectedKeys null means approve all. Unknown keys are ignored,
 * duplicates collapse, plan order is preserved. An empty selection
 * is a valid human decision and executes nothing.
 */
export function selectPlanRows(plan, selectedKeys) {
  if (selectedKeys === null || selectedKeys === undefined) return plan;
  const wanted = new Set(selectedKeys.filter((k) => typeof k === 'string'));
  return plan.filter((r) => wanted.has(r.issue.key));
}

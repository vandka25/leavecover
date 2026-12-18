// LeaveCover shared core: one engine behind the Jira panel, the
// Rovo agent actions and the MCP tools. All calls run asUser, so
// the app only ever sees and writes what the person can.
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  planCover, suggestCoverOwner, coverKey, coverDueDate, validateWindow,
  selectPlanRows, riskBand,
} from './engine.js';
import { buildHandoverHtml } from './handover.js';
import {
  HANDOVER_SPACE_KEY, HANDOVER_SPACE_NAME, ownerSpaceKey,
  userCanViewSpace, isHandoverSpaceKey,
} from './space.js';

const clientFor = (mode) => (mode === 'app' ? api.asApp() : api.asUser());

async function jira(mode, routePath, options = {}) {
  const res = await clientFor(mode).requestJira(routePath, {
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) throw new Error(`Jira request -> ${res.status}: ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null; // issueLink returns 201 empty
}

async function confluence(mode, routePath, options = {}) {
  const res = await clientFor(mode).requestConfluence(routePath, {
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) throw new Error(`Confluence request -> ${res.status}: ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function adf(text) {
  return {
    type: 'doc', version: 1,
    content: text.split('\n').map((line) => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : [],
    })),
  };
}

function toEngineIssue(raw) {
  const f = raw.fields;
  const blocks = (f.issuelinks ?? []).filter(
    (l) => l.type?.name === 'Blocks' && l.outwardIssue,
  ).length;
  return {
    key: raw.key,
    summary: f.summary,
    priority: f.priority?.name ?? 'Medium',
    dueDate: f.duedate ?? null,
    blocks,
    lastActivityDaysAgo: f.updated
      ? Math.floor((Date.now() - Date.parse(f.updated)) / 86_400_000)
      : 0,
    soleKnowledge: false,
    labels: f.labels ?? [],
    components: (f.components ?? []).map((c) => c.name),
    status: f.status?.name ?? '',
    projectKey: f.project?.key,
  };
}

const ISSUE_FIELDS = ['summary', 'priority', 'duedate', 'issuelinks', 'labels',
  'components', 'status', 'project', 'updated'];

async function searchIssues(mode, jql, fields = ISSUE_FIELDS, maxResults = 100) {
  const data = await jira(mode, route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: JSON.stringify({ jql, maxResults, fields }),
  });
  return data.issues ?? [];
}

/**
 * Teammate context from a bounded sample: issues updated in the last
 * 90 days in the owner's projects. Familiarity counts sampled issues
 * per label/component; openLoad counts sampled open issues. This is
 * a sample, not a full census, and the UI says so.
 */
async function fetchTeammates(mode, ownerId, projectKeys) {
  if (projectKeys.length === 0) return [];
  const projects = projectKeys.map((k) => `"${k}"`).join(',');
  const raw = await searchIssues(
    mode,
    `project IN (${projects}) AND updated >= -90d AND assignee IS NOT EMPTY ORDER BY updated DESC`,
    ['assignee', 'labels', 'components', 'status'],
  );
  const byId = new Map();
  for (const issue of raw) {
    const assignee = issue.fields.assignee;
    if (!assignee || assignee.accountId === ownerId) continue;
    let t = byId.get(assignee.accountId);
    if (!t) {
      t = {
        accountId: assignee.accountId,
        displayName: assignee.displayName ?? assignee.accountId,
        openLoad: 0, labelTouches: {}, componentTouches: {},
      };
      byId.set(t.accountId, t);
    }
    if (issue.fields.status?.statusCategory?.key !== 'done') t.openLoad += 1;
    for (const label of issue.fields.labels ?? []) {
      t.labelTouches[label] = (t.labelTouches[label] ?? 0) + 1;
    }
    for (const comp of issue.fields.components ?? []) {
      t.componentTouches[comp.name] = (t.componentTouches[comp.name] ?? 0) + 1;
    }
  }
  return [...byId.values()];
}

export async function buildPlan(mode, ownerId, window) {
  validateWindow(window);
  if (!ownerId) throw new Error('No accountId in context; cannot plan cover');
  const raw = await searchIssues(
    mode,
    `assignee = "${ownerId}" AND statusCategory != Done ORDER BY duedate ASC`,
  );
  const issues = raw.map(toEngineIssue);
  const projectKeys = [...new Set(issues.map((i) => i.projectKey).filter(Boolean))];
  const teammates = await fetchTeammates(mode, ownerId, projectKeys);
  for (const issue of issues) {
    const tagged = issue.labels.length > 0 || issue.components.length > 0;
    // With no teammates in the sample, sole knowledge is unknown,
    // not true. Claiming it on a solo site inflates every score.
    issue.soleKnowledge = tagged && teammates.length > 0
      && !teammates.some((t) => suggestCoverOwner(issue, ownerId, [t])?.familiarity > 0);
  }
  const plan = planCover(issues, window).map((r) => {
    const suggestion = suggestCoverOwner(r.issue, ownerId, teammates);
    return {
      ...r,
      suggestion: suggestion
        ? {
          accountId: suggestion.teammate.accountId,
          displayName: suggestion.teammate.displayName,
          familiarity: suggestion.familiarity,
          openLoad: suggestion.teammate.openLoad,
        }
        : null,
    };
  });
  return { issues, teammates, plan };
}

export function serializePlan({ issues, teammates, plan }, window) {
  return {
    window,
    scanned: issues.length,
    // Search is capped at 100; say so instead of implying a census.
    scanTruncated: issues.length >= 100,
    teammatesSampled: teammates.length,
    plan: plan.map((r) => ({
      key: r.issue.key,
      summary: r.issue.summary,
      score: r.score,
      band: riskBand(r.score),
      reasons: r.reasons,
      dueDate: r.issue.dueDate,
      coverDueDate: coverDueDate(r.issue, window),
      suggestedCoverOwner: r.suggestion,
    })),
  };
}

async function findSpaceByKey(mode, key) {
  const data = await confluence(mode, route`/wiki/api/v2/spaces?keys=${key}&limit=1`);
  return (data.results ?? [])[0] ?? null;
}

async function spaceAssignments(mode, spaceId) {
  try {
    const data = await confluence(
      mode, route`/wiki/api/v2/spaces/${String(spaceId)}/permissions?limit=100`,
    );
    return data.results ?? [];
  } catch {
    return [];
  }
}

async function createSpace(mode, key) {
  return confluence(mode, route`/wiki/api/v2/spaces`, {
    method: 'POST',
    body: JSON.stringify({
      key,
      name: HANDOVER_SPACE_NAME,
      description: {
        value: 'Leave handover pages created by LeaveCover. '
          + 'Each page lists the issues that cannot wait, their cover tasks and the receipt.',
        representation: 'plain',
      },
      // Not private: site default space permissions apply, so the
      // cover owners and judges can open the handover, and the
      // acting user who creates the space is its admin.
      createPrivateSpace: false,
    }),
  });
}

/**
 * Pick a space the acting human can actually open. The first
 * global space on a site can be a restricted demo space that the
 * app can write to while the person gets Page Not Found, which is
 * exactly what happened on the dev site. Prefer LeaveCover's own
 * shared space, created by the acting user; fall back to a
 * per-owner space, then to any space the user can view.
 */
async function ensureHandoverSpace(mode, ownerId) {
  let createError = null;
  const shared = await findSpaceByKey(mode, HANDOVER_SPACE_KEY).catch(() => null);
  if (shared && userCanViewSpace(shared, await spaceAssignments(mode, shared.id), ownerId)) {
    return { space: shared, selection: 'shared-existing', createError };
  }
  if (!shared) {
    try {
      const space = await createSpace(mode, HANDOVER_SPACE_KEY);
      return { space, selection: 'shared-created', createError };
    } catch (e) {
      createError = String(e).slice(0, 300);
    }
  }
  const ownKey = ownerSpaceKey(ownerId);
  const own = await findSpaceByKey(mode, ownKey).catch(() => null);
  if (own && userCanViewSpace(own, await spaceAssignments(mode, own.id), ownerId)) {
    return { space: own, selection: 'owner-existing', createError };
  }
  if (!own) {
    try {
      const space = await createSpace(mode, ownKey);
      return { space, selection: 'owner-created', createError };
    } catch (e) {
      createError = createError ?? String(e).slice(0, 300);
    }
  }
  const spaces = await confluence(mode, route`/wiki/api/v2/spaces?limit=25`);
  const list = (spaces.results ?? []).filter((s) => s.status === 'current');
  for (const candidate of list.filter((s) => s.type === 'global')) {
    if (userCanViewSpace(candidate, await spaceAssignments(mode, candidate.id), ownerId)) {
      return { space: candidate, selection: 'fallback-visible', createError };
    }
  }
  const space = list.find((s) => s.type === 'global') ?? list[0];
  if (!space) throw new Error('No Confluence space found on this site');
  return { space, selection: 'fallback-first-global', createError };
}

async function createHandoverPage(mode, ownerId, window, receiptKey, rows) {
  const { space, selection, createError } = await ensureHandoverSpace(mode, ownerId);
  const title = `LeaveCover handover ${window.start} to ${window.end} (${receiptKey})`;
  try {
    const page = await confluence(mode, route`/wiki/api/v2/pages`, {
      method: 'POST',
      body: JSON.stringify({
        spaceId: String(space.id),
        status: 'current',
        title,
        body: {
          representation: 'storage',
          value: buildHandoverHtml({ window, receiptKey, rows }),
        },
      }),
    });
    return {
      id: String(page.id),
      title: page.title,
      spaceKey: space.key,
      spaceSelection: selection,
      spaceCreateError: createError,
      url: page._links?.base && page._links?.webui
        ? `${page._links.base}${page._links.webui}` : null,
    };
  } catch (e) {
    // Title already exists in this space: a previous run created
    // the page but its receipt was lost. Find it in this space
    // only, never an older page in a space the user cannot open.
    const found = await confluence(
      mode,
      route`/wiki/api/v2/pages?title=${encodeURIComponent(title)}&space-id=${String(space.id)}&limit=1`,
    ).catch(() => null);
    const page = (found?.results ?? []).find(
      (p) => String(p.spaceId) === String(space.id),
    );
    if (!page) throw e;
    return {
      id: String(page.id), title: page.title, spaceKey: space.key,
      spaceSelection: selection,
      spaceCreateError: createError,
      url: page._links?.base && page._links?.webui
        ? `${page._links.base}${page._links.webui}` : null,
      reused: true,
    };
  }
}

export async function executeCover(mode, ownerId, window, selectedKeys = null) {
  const built = await buildPlan(mode, ownerId, window);
  // Execute exactly the subset the human approved in the panel.
  // Rovo and MCP callers pass no selection and approve the full plan.
  const plan = selectPlanRows(built.plan, selectedKeys);
  const receiptKey = coverKey(ownerId, window, plan.map((r) => r.issue.key));
  let prior = null;
  let storageError = null;
  try {
    prior = await kvs.get(`receipt:${receiptKey}`);
  } catch (e) {
    storageError = String(e);
  }

  const subtaskTypes = {};
  const rows = [];
  for (const r of plan) {
    const key = coverKey(ownerId, window, [r.issue.key]);
    const dueDate = coverDueDate(r.issue, window);
    const existing = await searchIssues(
      mode, `parent = ${r.issue.key} AND labels = "${key}"`,
      ['summary', 'assignee', 'duedate'], 1,
    );
    if (existing.length > 0) {
      rows.push({
        key: r.issue.key, summary: r.issue.summary, score: r.score,
        reasons: r.reasons, action: 'already-covered',
        cover: existing[0].key, receiptKey: key, dueDate,
        coverOwnerName: existing[0].fields.assignee?.displayName
          ?? r.suggestion?.displayName ?? null,
      });
      continue;
    }
    if (!subtaskTypes[r.issue.projectKey]) {
      const meta = await jira(
        mode, route`/rest/api/3/issue/createmeta/${r.issue.projectKey}/issuetypes`,
      );
      const types = meta.issueTypes ?? meta.values ?? [];
      subtaskTypes[r.issue.projectKey] = types.find((t) => t.subtask);
      if (!subtaskTypes[r.issue.projectKey]) {
        throw new Error(`Project ${r.issue.projectKey} has no subtask issue type`);
      }
    }
    const fields = {
      project: { key: r.issue.projectKey },
      parent: { key: r.issue.key },
      issuetype: { id: subtaskTypes[r.issue.projectKey].id },
      summary: `Cover while owner is on leave (${window.start} to ${window.end}): ${r.issue.summary}`.slice(0, 240),
      labels: [key, 'leavecover-cover'],
      duedate: dueDate,
      description: adf(
        `LeaveCover risk ${r.score}/100.\n${r.reasons.join('\n')}\n`
        + `Suggested cover owner: ${r.suggestion?.displayName ?? 'none found in sampled team data'}\n`
        + `Receipt key: ${key}`,
      ),
    };
    if (r.suggestion) fields.assignee = { id: r.suggestion.accountId };
    // Per-row isolation: one bad row (unassignable teammate, field
    // not on the create screen) must not kill the whole handover.
    let created = null;
    let rowError = null;
    try {
      created = await jira(mode, route`/rest/api/3/issue`, {
        method: 'POST', body: JSON.stringify({ fields }),
      });
    } catch (e) {
      rowError = String(e).slice(0, 300);
      if (fields.assignee) {
        delete fields.assignee;
        try {
          created = await jira(mode, route`/rest/api/3/issue`, {
            method: 'POST', body: JSON.stringify({ fields }),
          });
          rowError = `Assignee rejected, created unassigned. ${rowError}`;
        } catch (e2) {
          rowError = String(e2).slice(0, 300);
        }
      }
    }
    rows.push({
      key: r.issue.key, summary: r.issue.summary, score: r.score,
      reasons: r.reasons,
      action: created ? 'created' : 'failed',
      cover: created?.key ?? null,
      receiptKey: key, dueDate,
      coverOwnerName: created && !rowError?.startsWith('Assignee rejected')
        ? r.suggestion?.displayName ?? null : null,
      error: rowError,
    });
  }

  // A prior page outside the LeaveCover space may be invisible to
  // the human (restricted demo space). Recreate it in the
  // LeaveCover space instead of reusing a dead link.
  let page = isHandoverSpaceKey(prior?.page?.spaceKey) ? prior.page : null;
  let pageError = null;
  if (!page && rows.length > 0) {
    try {
      page = await createHandoverPage(mode, ownerId, window, receiptKey, rows);
    } catch (e) {
      // Subtasks are already real; a Confluence failure must not
      // pretend otherwise. The receipt records the error honestly.
      pageError = String(e).slice(0, 500);
    }
  }

  for (const row of rows.filter((x) => x.action === 'created')) {
    try {
      await jira(mode, route`/rest/api/3/issue/${row.key}/comment`, {
        method: 'POST',
        body: JSON.stringify({
          body: adf(
            `LeaveCover: cover subtask ${row.cover} created for the leave window `
            + `${window.start} to ${window.end}. Risk ${row.score}/100. `
            + `${row.reasons.join('; ')}. `
            + (page ? `Handover page: ${page.title} (id ${page.id}). ` : '')
            + `Receipt key: ${receiptKey}`,
          ),
        }),
      });
    } catch (e) {
      row.commentError = String(e).slice(0, 300);
    }
  }

  const readBack = rows.length === 0 ? [] : (await searchIssues(
    mode,
    `labels IN (${rows.map((x) => `"${x.receiptKey}"`).join(',')}) ORDER BY created ASC`,
    ['summary', 'parent', 'assignee', 'duedate'], 100,
  )).map((i) => ({
    key: i.key,
    parent: i.fields.parent?.key,
    assignee: i.fields.assignee?.displayName ?? null,
    dueDate: i.fields.duedate ?? null,
  }));

  const receipt = {
    receiptKey,
    ownerId,
    window,
    scanned: built.issues.length,
    scanTruncated: built.issues.length >= 100,
    planned: built.plan.length,
    approved: plan.length,
    teammatesSampled: built.teammates.length,
    rows,
    page,
    pageError,
    readBack,
    verified: readBack.length === rows.length
      && rows.every((x) => readBack.some((y) => y.key === x.cover && y.parent === x.key)),
    executedAt: new Date().toISOString(),
  };
  try {
    await kvs.set(`receipt:${receiptKey}`, receipt);
    await kvs.set(`latest:${ownerId}`, receiptKey);
  } catch (e) {
    storageError = String(e);
  }
  return { ...receipt, storageError };
}

export async function getReceipt(receiptKey, callerId) {
  if (!/^leavecover-[a-z0-9]+$/.test(receiptKey ?? '')) {
    throw new Error('Receipt key must look like leavecover-xxxx');
  }
  const receipt = await kvs.get(`receipt:${receiptKey}`);
  // A receipt names issues and people; only its owner may read it.
  if (!receipt || (callerId && receipt.ownerId !== callerId)) {
    return { found: false, receiptKey };
  }
  return { found: true, ...receipt };
}

/**
 * Panel status on open: cover subtasks already on this issue, plus
 * the owner's latest receipt summary. Read only, creates nothing.
 */
export async function getStatus(mode, ownerId, issueKey) {
  let covers = [];
  if (issueKey && /^[A-Z][A-Z0-9]+-\d+$/.test(issueKey)) {
    covers = (await searchIssues(
      mode, `parent = ${issueKey} AND labels = "leavecover-cover" ORDER BY created DESC`,
      ['summary', 'assignee', 'duedate', 'status'], 10,
    )).map((i) => ({
      key: i.key,
      summary: i.fields.summary,
      assignee: i.fields.assignee?.displayName ?? null,
      dueDate: i.fields.duedate ?? null,
      status: i.fields.status?.name ?? null,
    }));
  }
  let latest = null;
  if (ownerId) {
    const key = await kvs.get(`latest:${ownerId}`).catch(() => null);
    if (key) {
      const receipt = await kvs.get(`receipt:${key}`).catch(() => null);
      if (receipt && receipt.ownerId === ownerId) {
        latest = {
          receiptKey: receipt.receiptKey,
          window: receipt.window,
          rows: receipt.rows?.length ?? 0,
          verified: receipt.verified === true,
          pageTitle: receipt.page?.title ?? null,
          pageUrl: receipt.page?.url ?? null,
          executedAt: receipt.executedAt ?? null,
        };
      }
    }
  }
  return { issueKey: issueKey ?? null, covers, latest };
}

// Demo workspace: 18 issues rich enough for a judge to run the full
// loop in minutes. Due dates are offsets from the leave start so
// the demo works for any window the judge picks. Idempotent by
// summary under one label; rerunning refreshes dates, never dupes.
const SEED_LABEL = 'leavecover-demo-v2';
const SEEDS = [
  { summary: 'LeaveCover demo: payment webhook retry storm', due: 2, priority: 'Highest', labels: ['payments', 'api'] },
  { summary: 'LeaveCover demo: overdue security patch rollout', due: -3, priority: 'Highest', labels: ['security', 'infra'] },
  { summary: 'LeaveCover demo: checkout error budget burn', due: 0, priority: 'High', labels: ['payments'] },
  { summary: 'LeaveCover demo: mobile release signing key rotation', due: 5, priority: 'High', labels: ['mobile', 'security'] },
  { summary: 'LeaveCover demo: database failover drill sign-off', due: 7, priority: 'Medium', labels: ['infra', 'data'] },
  { summary: 'LeaveCover demo: invoice export for finance close', due: 9, priority: 'High', labels: ['data', 'payments'] },
  { summary: 'LeaveCover demo: API rate limit for partner launch', due: 10, priority: 'Medium', labels: ['api'] },
  { summary: 'LeaveCover demo: stale cache serving old prices', due: null, priority: 'Highest', labels: ['api', 'payments'] },
  { summary: 'LeaveCover demo: flaky end to end test suite', due: 3, priority: 'Medium', labels: ['api'] },
  { summary: 'LeaveCover demo: onboarding email deliverability', due: 1, priority: 'Low', labels: ['data'] },
  { summary: 'LeaveCover demo: tidy backlog labels next month', due: 21, priority: 'Low', labels: ['data'] },
  { summary: 'LeaveCover demo: quarterly access review prep', due: 14, priority: 'Medium', labels: ['security'] },
  { summary: 'LeaveCover demo: search indexing lag on catalog', due: -1, priority: 'High', labels: ['data', 'api'] },
  { summary: 'LeaveCover demo: push notification certificate expiry', due: 4, priority: 'Highest', labels: ['mobile'] },
  { summary: 'LeaveCover demo: refund reconciliation mismatch', due: 6, priority: 'High', labels: ['payments', 'data'] },
  { summary: 'LeaveCover demo: update runbook screenshots', due: 18, priority: 'Low', labels: ['infra'] },
  { summary: 'LeaveCover demo: vendor contract renewal signature', due: 8, priority: 'Medium', labels: ['infra'] },
  { summary: 'LeaveCover demo: experiment flag cleanup', due: null, priority: 'Low', labels: ['mobile'] },
];
// [blockerIndex, blockedIndex] pairs into SEEDS.
const SEED_LINKS = [[0, 2], [0, 14], [7, 0], [7, 8], [12, 5], [1, 3]];

function offsetDate(start, days) {
  if (days === null) return null;
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function seedDemo(mode, ownerId, window) {
  validateWindow(window);
  if (!ownerId) throw new Error('No accountId in context; cannot seed demo');
  const existing = await searchIssues(
    mode, `labels = "${SEED_LABEL}" ORDER BY created ASC`,
    ['summary', 'project'], 50,
  );
  const bySummary = new Map(existing.map((i) => [i.fields.summary, i]));
  let projectKey = existing[0]?.fields.project?.key;
  if (!projectKey) {
    const projects = await jira(mode, route`/rest/api/3/project/search?maxResults=${50}`);
    const project = (projects.values ?? []).find((p) => !p.archived);
    if (!project) throw new Error('No Jira project found on this site to seed into');
    projectKey = project.key;
  }
  const meta = await jira(mode, route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  const types = meta.issueTypes ?? meta.values ?? [];
  const taskType = types.find((t) => !t.subtask && /task/i.test(t.name))
    ?? types.find((t) => !t.subtask);
  if (!taskType) throw new Error(`Project ${projectKey} has no non-subtask issue type`);

  const keys = [];
  const created = [];
  for (const seed of SEEDS) {
    const fields = {
      duedate: offsetDate(window.start, seed.due),
      priority: { name: seed.priority },
      assignee: { id: ownerId },
      labels: [SEED_LABEL, ...seed.labels],
    };
    const found = bySummary.get(seed.summary);
    if (found) {
      await jira(mode, route`/rest/api/3/issue/${found.key}`, {
        method: 'PUT', body: JSON.stringify({ fields }),
      });
      keys.push(found.key);
    } else {
      const issue = await jira(mode, route`/rest/api/3/issue`, {
        method: 'POST',
        body: JSON.stringify({
          fields: {
            ...fields,
            project: { key: projectKey },
            issuetype: { id: taskType.id },
            summary: seed.summary,
            description: adf('Seeded by the LeaveCover demo workspace button. Safe to delete after trying the app.'),
          },
        }),
      });
      keys.push(issue.key);
      created.push(issue.key);
    }
  }

  let linksCreated = 0;
  let linkErrors = 0;
  let firstLinkError = null;
  for (const [blocker, blocked] of SEED_LINKS) {
    try {
      await jira(mode, route`/rest/api/3/issueLink`, {
        method: 'POST',
        body: JSON.stringify({
          type: { name: 'Blocks' },
          inwardIssue: { key: keys[blocker] },
          outwardIssue: { key: keys[blocked] },
        }),
      });
      linksCreated += 1;
    } catch (e) {
      linkErrors += 1; // already linked on rerun, or link type absent
      firstLinkError = firstLinkError ?? String(e).slice(0, 300);
    }
  }
  return {
    project: projectKey, total: SEEDS.length,
    created, existing: keys.filter((k) => !created.includes(k)),
    linksCreated, linkErrors, firstLinkError,
  };
}

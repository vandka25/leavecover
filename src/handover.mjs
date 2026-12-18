// Handover page builder: pure string building, no I/O.
// Every value that came from Jira is escaped before it lands in
// Confluence storage format, so a hostile issue summary cannot
// inject markup into the handover page.

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * rows: [{ key, summary, score, reasons, cover, coverOwnerName, dueDate }]
 * Returns Confluence storage-format XHTML for one handover page,
 * ranked in the order given (engine order, highest risk first).
 */
export function buildHandoverHtml({ window, receiptKey, rows }) {
  const items = rows.map((r) => {
    const reasons = (r.reasons ?? [])
      .map((reason) => `<li>${escapeHtml(reason)}</li>`)
      .join('');
    const owner = r.coverOwnerName
      ? escapeHtml(r.coverOwnerName)
      : 'Unassigned, needs a human to pick';
    return [
      `<h3>${escapeHtml(r.key)}: ${escapeHtml(r.summary)} (risk ${Number(r.score) || 0}/100)</h3>`,
      `<ul>${reasons}</ul>`,
      '<p>Cover task: ', escapeHtml(r.cover ?? 'not created'),
      ' | Suggested cover owner: ', owner,
      ' | Cover due: ', escapeHtml(r.dueDate ?? window.end), '</p>',
      '<p>Checklist for the cover owner:</p>',
      '<ul>',
      '<li>Read the original issue and its latest comments before acting.</li>',
      '<li>Post progress on the cover task, not only in chat.</li>',
      '<li>If blocked for more than a day, escalate to the team lead.</li>',
      '<li>Hand back with a short comment when the owner returns.</li>',
      '</ul>',
    ].join('');
  }).join('\n');
  return [
    `<h2>LeaveCover handover, ${escapeHtml(window.start)} to ${escapeHtml(window.end)}</h2>`,
    `<p>${rows.length} issue(s) cannot wait until the owner returns, ranked by handover risk. `,
    'Scores and reasons are computed by the LeaveCover engine from issue fields. ',
    `Receipt key: ${escapeHtml(receiptKey)}</p>`,
    items,
  ].join('\n');
}

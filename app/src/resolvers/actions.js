// Rovo agent actions, also exposed as MCP tools. Same core as the
// Jira panel: the model only supplies dates or a receipt key, code
// decides scores, people and artifacts.
import { buildPlan, serializePlan, executeCover, getReceipt } from './core.js';

function windowOf(payload) {
  return {
    start: payload?.startDate ?? payload?.window?.start,
    end: payload?.endDate ?? payload?.window?.end,
  };
}

function accountOf(payload, context) {
  // Identity comes only from the platform context, never from
  // model-supplied payload fields.
  return context?.accountId;
}

export async function planCoverAction(payload, context) {
  const window = windowOf(payload);
  const built = await buildPlan('user', accountOf(payload, context), window);
  return serializePlan(built, window);
}

export async function executeCoverAction(payload, context) {
  return executeCover('user', accountOf(payload, context), windowOf(payload));
}

export async function getCoverReceiptAction(payload, context) {
  return getReceipt(payload?.receiptKey, accountOf(payload, context));
}

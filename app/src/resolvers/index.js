// LeaveCover Jira issue panel resolver. All logic lives in core.js,
// shared with the Rovo agent actions and MCP tools.
import Resolver from '@forge/resolver';
import {
  buildPlan, serializePlan, executeCover, seedDemo, getReceipt, getStatus,
} from './core.js';

const resolver = new Resolver();

resolver.define('getStatus', async ({ context }) => {
  console.log('leavecover panel getStatus invoked');
  return getStatus(
    'user',
    context.accountId,
    context.extension?.issue?.key ?? null,
  );
});

resolver.define('planCover', async ({ payload, context }) => {
  const built = await buildPlan('user', context.accountId, payload.window);
  return serializePlan(built, payload.window);
});

resolver.define('executeCover', async ({ payload, context }) => {
  // Only an array of issue keys from the panel counts as a human
  // selection. Anything else approves the full ranked plan.
  const selected = Array.isArray(payload.selectedKeys)
    ? payload.selectedKeys.filter((k) => typeof k === 'string').slice(0, 100)
    : null;
  return executeCover('user', context.accountId, payload.window, selected);
});

resolver.define('seedDemo', async ({ payload, context }) =>
  seedDemo('user', context.accountId, payload.window));

resolver.define('getReceipt', async ({ payload, context }) =>
  getReceipt(payload.receiptKey, context.accountId));

export const handler = resolver.getDefinitions();

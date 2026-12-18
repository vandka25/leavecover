// Handover space selection. The first global space on a site is not
// necessarily visible to the human: demo and restricted spaces can
// be writable by the app while the person gets Page Not Found.
// LeaveCover therefore uses its own shared space, created by the
// acting user so that user is space admin, with site default
// permissions so teammates and judges can open the handover.

export const HANDOVER_SPACE_KEY = 'LEAVECOVER';
export const HANDOVER_SPACE_NAME = 'LeaveCover handovers';

/**
 * Deterministic per-owner fallback key, used only when the shared
 * LEAVECOVER key already exists but the acting user has no access
 * to it. Space keys are uppercase alphanumeric.
 */
export function ownerSpaceKey(ownerId) {
  let hash = 0;
  const text = String(ownerId ?? '');
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  }
  const suffix = Math.abs(hash).toString(36).toUpperCase().padStart(6, '0').slice(-6);
  return `${HANDOVER_SPACE_KEY}${suffix}`;
}

/**
 * Does a space permission assignment list give this user read
 * access, directly or as space owner or author? Group access is
 * deliberately not guessed: group membership is not in the list.
 */
export function userCanViewSpace(space, assignments, ownerId) {
  if (!space || !ownerId) return false;
  if (space.spaceOwnerId === ownerId || space.authorId === ownerId) return true;
  return (assignments ?? []).some((a) => {
    const principalId = a?.principal?.id ?? a?.principal?.principalId
      ?? a?.principalId ?? a?.subject?.id ?? a?.user?.accountId ?? null;
    if (principalId !== ownerId) return false;
    const ops = a?.operations ?? a?.operation ?? a?.permissions ?? [];
    const text = JSON.stringify(ops).toLowerCase();
    return text.includes('read') || text.includes('view')
      || text.includes('administer') || text.includes('admin')
      || a?.role != null || a?.roleId != null;
  });
}

export function isHandoverSpaceKey(key) {
  return typeof key === 'string' && key.startsWith(HANDOVER_SPACE_KEY);
}

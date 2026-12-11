/**
 * Operational Transformation — core transform function.
 *
 * Given an incoming operation and an existing (already-applied) operation,
 * return a new version of `incoming` that accounts for the effect of `existing`.
 *
 * Both ops act on the SAME document state, so we need to adjust positions
 * so the incoming op still makes sense after `existing` has been applied.
 */

function transformOp(incoming, existing) {
  // Same client sent both — no need to transform against yourself
  if (incoming.clientId === existing.clientId) {
    return { ...incoming };
  }

  if (incoming.type === 'insert' && existing.type === 'insert') {
    return transformInsertInsert(incoming, existing);
  }
  if (incoming.type === 'insert' && existing.type === 'delete') {
    return transformInsertDelete(incoming, existing);
  }
  if (incoming.type === 'delete' && existing.type === 'insert') {
    return transformDeleteInsert(incoming, existing);
  }
  if (incoming.type === 'delete' && existing.type === 'delete') {
    return transformDeleteDelete(incoming, existing);
  }

  // Unknown op type — pass through unchanged
  return { ...incoming };
}

/**
 * Insert vs Insert:
 * Two users insert text at the same time. If the existing insert is before
 * our position (or at the same spot — tie-break by clientId), we need to
 * shift right to make room for the text that was already inserted.
 */
function transformInsertInsert(incoming, existing) {
  const op = { ...incoming };

  if (existing.position < op.position) {
    // Existing insert is before us — shift right by its text length
    op.position += existing.text.length;
  } else if (existing.position === op.position) {
    // Same position — break tie using clientId order so both sides agree
    if (existing.clientId < op.clientId) {
      op.position += existing.text.length;
    }
  }
  // If existing is after us, our position stays the same

  return op;
}

/**
 * Insert vs Delete:
 * We want to insert, but someone else deleted text before us.
 * If the deletion is entirely before our position, shift left.
 * If it overlaps or is after, clamp to the deletion start.
 */
function transformInsertDelete(incoming, existing) {
  const op = { ...incoming };
  const delEnd = existing.position + existing.length;

  if (existing.position >= op.position) {
    // Deletion starts at or after our insert — no effect on our position
  } else if (delEnd <= op.position) {
    // Deletion is entirely before us — shift left by the number of deleted chars
    op.position -= existing.length;
  } else {
    // Deletion straddles our insert position — place us at the deletion start
    op.position = existing.position;
  }

  return op;
}

/**
 * Delete vs Insert:
 * We want to delete a range, but someone inserted text before/inside our range.
 * If the insert is before our range, shift our delete right.
 * If it's inside our range, expand our delete length to skip over the new text.
 */
function transformDeleteInsert(incoming, existing) {
  const op = { ...incoming };
  const delEnd = op.position + op.length;

  if (existing.position <= op.position) {
    // Insert is at or before our delete start — shift right
    op.position += existing.text.length;
  } else if (existing.position < delEnd) {
    // Insert is inside our delete range — our delete still covers the same
    // original characters, but they've been pushed apart by the insert.
    // Increase length to also span the newly inserted text.
    op.length += existing.text.length;
  }
  // If insert is after our delete range, nothing changes

  return op;
}

/**
 * Delete vs Delete:
 * Both sides deleted text. We need to shrink or eliminate our delete
 * if the existing delete already removed some of the same characters.
 */
function transformDeleteDelete(incoming, existing) {
  const op = { ...incoming };
  const inEnd = op.position + op.length;
  const exEnd = existing.position + existing.length;

  if (existing.position >= inEnd) {
    // Existing delete is entirely after ours — no effect
  } else if (exEnd <= op.position) {
    // Existing delete is entirely before ours — shift left
    op.position -= existing.length;
  } else if (existing.position <= op.position && exEnd >= inEnd) {
    // Existing delete fully contains our range — nothing left to delete
    op.position = existing.position;
    op.length = 0;
  } else if (existing.position <= op.position) {
    // Existing delete overlaps the start of our range
    const overlap = exEnd - op.position;
    op.position = existing.position;
    op.length -= overlap;
  } else if (exEnd >= inEnd) {
    // Existing delete overlaps the end of our range
    const overlap = inEnd - existing.position;
    op.length -= overlap;
  } else {
    // Existing delete is entirely inside our range — shrink by its size
    op.length -= existing.length;
  }

  // Safety: length can't go negative
  if (op.length < 0) op.length = 0;

  return op;
}

module.exports = { transformOp };

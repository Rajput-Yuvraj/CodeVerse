/**
 * Apply a single operation to a document string, returning the new document.
 * This is a pure function — no side effects.
 */

function applyOp(document, op) {
  if (op.type === 'insert') {
    return applyInsert(document, op);
  }
  if (op.type === 'delete') {
    return applyDelete(document, op);
  }
  // Unknown op type — return document unchanged
  return document;
}

/** Splice `op.text` into the document at `op.position`. */
function applyInsert(document, op) {
  const pos = clampPosition(op.position, document.length);
  return document.slice(0, pos) + op.text + document.slice(pos);
}

/** Remove `op.length` characters starting at `op.position`. */
function applyDelete(document, op) {
  const pos = clampPosition(op.position, document.length);
  const end = Math.min(pos + op.length, document.length);

  // Nothing to delete
  if (pos >= document.length || op.length <= 0) return document;

  return document.slice(0, pos) + document.slice(end);
}

/** Clamp position to valid range [0, maxLen]. */
function clampPosition(pos, maxLen) {
  if (pos < 0) return 0;
  if (pos > maxLen) return maxLen;
  return pos;
}

module.exports = { applyOp };

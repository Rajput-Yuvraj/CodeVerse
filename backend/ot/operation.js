const { v4: uuidv4 } = require('uuid');

/**
 * Create an insert operation.
 * Inserts `text` at the given character `position` in the document.
 */
function createInsert(clientId, revision, position, text) {
  return {
    id: generateId(),
    clientId,
    revision,
    type: 'insert',
    position,
    text,
    length: text.length,
  };
}

/**
 * Create a delete operation.
 * Removes `length` characters starting at `position`.
 */
function createDelete(clientId, revision, position, length) {
  return {
    id: generateId(),
    clientId,
    revision,
    type: 'delete',
    position,
    text: '',
    length,
  };
}

/** Generate a unique operation ID. */
function generateId() {
  return uuidv4();
}

module.exports = { createInsert, createDelete, generateId };

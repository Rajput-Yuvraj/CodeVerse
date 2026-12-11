import { v4 as uuidv4 } from 'uuid';

/**
 * Create an insert operation.
 * Inserts `text` at the given character `position` in the document.
 */
export function createInsert(clientId, revision, position, text) {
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
export function createDelete(clientId, revision, position, length) {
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
export function generateId() {
  return uuidv4();
}

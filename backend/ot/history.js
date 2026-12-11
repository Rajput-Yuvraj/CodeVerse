const { transformOp } = require('./transform');
const { applyOp } = require('./apply');

/**
 * DocumentManager — holds the server-side OT state for every active document.
 *
 * Each document is identified by a composite key "workspaceId:fileId".
 * State includes the current text, revision number, and operation history
 * needed to transform late-arriving operations.
 */

const MAX_HISTORY = 1000;

class DocumentManager {
  constructor() {
    // Map<string, { document, revision, operations[] }>
    this.documents = new Map();
  }

  /** Build the composite key used to index documents. */
  _key(workspaceId, fileId) {
    return `${workspaceId}:${fileId}`;
  }

  /**
   * Initialize (or re-initialize) a document's OT state.
   * Called when the first client opens a file in a workspace.
   */
  initDocument(workspaceId, fileId, content) {
    const key = this._key(workspaceId, fileId);
    this.documents.set(key, {
      document: content || '',
      revision: 0,
      operations: [],
    });
    return this.getDocument(workspaceId, fileId);
  }

  /** Get the current document state, or null if not initialized. */
  getDocument(workspaceId, fileId) {
    const state = this.documents.get(this._key(workspaceId, fileId));
    if (!state) return null;
    return {
      document: state.document,
      revision: state.revision,
    };
  }

  /** Check whether we already have state for this document. */
  hasDocument(workspaceId, fileId) {
    return this.documents.has(this._key(workspaceId, fileId));
  }

  /**
   * Receive an operation from a client.
   *
   * 1. If the client's revision is behind, transform the incoming op
   *    against every op the client hasn't seen yet.
   * 2. Apply the (possibly transformed) op to the server document.
   * 3. Store it in history, increment revision, and return it.
   */
  receiveOp(workspaceId, fileId, clientOp) {
    const key = this._key(workspaceId, fileId);
    const state = this.documents.get(key);

    if (!state) {
      throw new Error(`No document state for ${key}. Call initDocument first.`);
    }

    let op = { ...clientOp };
    const clientRevision = op.revision;

    // Transform against every op the client hasn't acknowledged yet
    if (clientRevision < state.revision) {
      const missedOps = state.operations.slice(clientRevision);
      for (const existingOp of missedOps) {
        op = transformOp(op, existingOp);
      }
    }

    // Apply to server document
    state.document = applyOp(state.document, op);
    state.revision += 1;

    // Store in history (for future transformations)
    op.revision = state.revision;
    state.operations.push(op);

    // Prune old history to bound memory usage
    if (state.operations.length > MAX_HISTORY) {
      const excess = state.operations.length - MAX_HISTORY;
      state.operations.splice(0, excess);
    }

    return {
      op,
      revision: state.revision,
      document: state.document,
    };
  }

  /** Remove a document's state when the room empties. */
  cleanup(workspaceId, fileId) {
    this.documents.delete(this._key(workspaceId, fileId));
  }

  /** Remove ALL documents for a workspace (when workspace room empties). */
  cleanupWorkspace(workspaceId) {
    for (const key of this.documents.keys()) {
      if (key.startsWith(workspaceId + ':')) {
        this.documents.delete(key);
      }
    }
  }
}

// Singleton — one manager for the entire server
module.exports = new DocumentManager();

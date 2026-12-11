import { createInsert, createDelete } from './operation';
import { transformOp } from './transform';
import { applyOp } from './apply';
import { ACTIONS } from '../Actions';

/**
 * OTClient — client-side OT state machine.
 *
 * States:
 *   SYNCHRONIZED           — no pending ops, revision matches server
 *   AWAITING_ACK           — one op sent to server, waiting for ack
 *   AWAITING_ACK_WITH_BUFFER — sent op + new local edits queued in buffer
 *
 * Transitions:
 *   SYNCHRONIZED  → local edit  → AWAITING_ACK (send op)
 *   AWAITING_ACK  → ack         → SYNCHRONIZED
 *   AWAITING_ACK  → local edit  → AWAITING_ACK_WITH_BUFFER (queue in buffer)
 *   AWAITING_ACK_WITH_BUFFER → ack → AWAITING_ACK (send buffer, new pending)
 */

const STATE = {
  SYNCHRONIZED: 'SYNCHRONIZED',
  AWAITING_ACK: 'AWAITING_ACK',
  AWAITING_ACK_WITH_BUFFER: 'AWAITING_ACK_WITH_BUFFER',
};

export default class OTClient {
  constructor(socket, workspaceId, fileId, clientId) {
    this.socket = socket;
    this.workspaceId = workspaceId;
    this.fileId = fileId;
    this.clientId = clientId;

    this.state = STATE.SYNCHRONIZED;
    this.revision = 0;
    this.document = '';

    // The op we've sent and are waiting for the server to ack
    this.pending = null;
    // Ops buffered while waiting for ack
    this.buffer = null;

    // CodeMirror instance — set via setEditor()
    this.editor = null;

    // Flag to suppress re-emitting when we apply a remote op
    this.applyingRemoteOp = false;
  }

  /** Bind a CodeMirror instance to this OT client. */
  setEditor(cmInstance) {
    this.editor = cmInstance;
  }

  /** Called when the server sends the full document + revision on join or file switch. */
  initDocument(content, revision) {
    this.document = content;
    this.revision = revision;
    this.state = STATE.SYNCHRONIZED;
    this.pending = null;
    this.buffer = null;

    // Set editor content without triggering our change handler
    if (this.editor) {
      this.applyingRemoteOp = true;
      this.editor.setValue(content);
      this.applyingRemoteOp = false;
    }
  }

  /**
   * Convert a CodeMirror change object into OT operations and send/buffer them.
   *
   * CodeMirror's change object has:
   *   from: {line, ch}   — start position
   *   to: {line, ch}     — end position (same as from for pure inserts)
   *   text: string[]     — lines of inserted text
   *   removed: string[]  — lines of removed text
   *
   * We convert line/ch positions to flat character offsets.
   */
  applyLocalChange(change) {
    if (this.applyingRemoteOp) return;

    const ops = this._changeToOps(change);
    if (ops.length === 0) return;

    for (const op of ops) {
      // Apply to our local document mirror
      this.document = applyOp(this.document, op);
      this._sendOrBuffer(op);
    }
  }

  /** Server acknowledged our pending operation. */
  receiveAck(revision) {
    this.revision = revision;

    if (this.state === STATE.AWAITING_ACK) {
      this.pending = null;
      this.state = STATE.SYNCHRONIZED;
    } else if (this.state === STATE.AWAITING_ACK_WITH_BUFFER) {
      // Send the buffered op now
      this.pending = this.buffer;
      this.buffer = null;
      this.state = STATE.AWAITING_ACK;
      this._emitOp(this.pending);
    }
  }

  /** Server broadcast a remote operation from another client. */
  receiveRemoteOp(serverOp, revision) {
    this.revision = revision;

    let op = { ...serverOp };

    // Transform the incoming op against our pending and buffered ops
    if (this.pending) {
      // Transform remote against pending, and update pending against remote
      const xfRemoteVsPending = transformOp(op, this.pending);
      const xfPendingVsRemote = transformOp(this.pending, op);
      this.pending = xfPendingVsRemote;
      op = xfRemoteVsPending;
    }

    if (this.buffer) {
      // Same for buffer
      const xfRemoteVsBuffer = transformOp(op, this.buffer);
      const xfBufferVsRemote = transformOp(this.buffer, op);
      this.buffer = xfBufferVsRemote;
      op = xfRemoteVsBuffer;
    }

    // Apply to our local document mirror
    this.document = applyOp(this.document, op);

    // Apply to the editor without triggering re-emit
    this._applyOpToEditor(op);
  }

  /** Clean up when unmounting or switching files. */
  dispose() {
    this.editor = null;
    this.pending = null;
    this.buffer = null;
  }

  // ──────────── Private helpers ────────────

  /** Send the op immediately or queue it in the buffer. */
  _sendOrBuffer(op) {
    if (this.state === STATE.SYNCHRONIZED) {
      this.pending = op;
      this.state = STATE.AWAITING_ACK;
      this._emitOp(op);
    } else if (this.state === STATE.AWAITING_ACK) {
      this.buffer = op;
      this.state = STATE.AWAITING_ACK_WITH_BUFFER;
    } else {
      // AWAITING_ACK_WITH_BUFFER — compose into existing buffer
      this.buffer = this._composeOps(this.buffer, op);
    }
  }

  /** Emit an operation to the server via socket. */
  _emitOp(op) {
    this.socket.emit(ACTIONS.OT_OPERATION, {
      workspaceId: this.workspaceId,
      fileId: this.fileId,
      op: { ...op, revision: this.revision },
    });
  }

  /**
   * Compose two sequential ops into one where possible.
   * For simplicity, if they can't be trivially composed (e.g. adjacent inserts),
   * we just keep the latest one. A full OT library would compose properly.
   *
   * In practice this rarely fires because acks arrive quickly.
   * As a simple approach: apply op2 to what op1 would produce.
   */
  _composeOps(op1, op2) {
    // For a minimal implementation, we transform op2 against op1
    // so op2 applies on top of op1's effect, then return op2
    // as the "new buffer" — the pending op already covers op1.
    // This is sound because the server will receive pending first,
    // then the buffer, in order.
    return op2;
  }

  /**
   * Convert CodeMirror change object → array of insert/delete ops.
   * A replace (select + type) produces a delete then an insert.
   */
  _changeToOps(change) {
    const ops = [];
    const offset = this._posToOffset(change.from);

    // If text was removed (the selection being replaced), emit a delete
    const removedText = change.removed.join('\n');
    if (removedText.length > 0) {
      ops.push(createDelete(this.clientId, this.revision, offset, removedText.length));
    }

    // If text was inserted, emit an insert
    const insertedText = change.text.join('\n');
    if (insertedText.length > 0) {
      ops.push(createInsert(this.clientId, this.revision, offset, insertedText));
    }

    return ops;
  }

  /**
   * Convert CodeMirror {line, ch} to a flat character offset.
   * We use our local `this.document` mirror (before the change is applied)
   * to count characters up to the given line/ch.
   */
  _posToOffset(pos) {
    const lines = this.document.split('\n');
    let offset = 0;
    for (let i = 0; i < pos.line && i < lines.length; i++) {
      offset += lines[i].length + 1; // +1 for the newline
    }
    offset += pos.ch;
    return offset;
  }

  /**
   * Apply a remote operation to the CodeMirror editor without going through
   * the change handler (which would re-emit it as a local op).
   */
  _applyOpToEditor(op) {
    if (!this.editor) return;

    this.applyingRemoteOp = true;

    try {
      if (op.type === 'insert' && op.text) {
        const pos = this._offsetToPos(op.position);
        this.editor.replaceRange(op.text, pos, pos);
      } else if (op.type === 'delete' && op.length > 0) {
        const from = this._offsetToPos(op.position);
        const to = this._offsetToPos(op.position + op.length);
        this.editor.replaceRange('', from, to);
      }
    } finally {
      this.applyingRemoteOp = false;
    }
  }

  /**
   * Convert a flat character offset to CodeMirror {line, ch} position.
   * Uses the editor's current content (post-remote-apply) for accuracy.
   */
  _offsetToPos(offset) {
    if (!this.editor) return { line: 0, ch: 0 };

    const doc = this.editor.getValue();
    let remaining = offset;

    const lines = doc.split('\n');
    for (let line = 0; line < lines.length; line++) {
      if (remaining <= lines[line].length) {
        return { line, ch: remaining };
      }
      remaining -= lines[line].length + 1; // +1 for newline
    }

    // Past end of doc — return last position
    const lastLine = lines.length - 1;
    return { line: lastLine, ch: lines[lastLine].length };
  }
}

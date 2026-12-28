const { randomUUID } = require("crypto");

class Component {
  constructor(sdk) {
    this.id = randomUUID();
    this.sdk = sdk;
    this._props = {};
    this._eventHandlers = {};
    this._children = [];
    this._created = false;
    this._updatePending = null;
    sdk._register(this);
  }

  // Sets a prop. In update mode, buffers it; otherwise sets directly on _props.
  _setProp(key, val) {
    if (this._updatePending !== null) {
      this._updatePending[key] = val;
    } else {
      this._props[key] = val;
    }
    return this;
  }

  style(styleObj) {
    // CSS values are flat. Snapshot them before the caller reuses the object.
    return this._setProp("style", styleObj == null ? styleObj : { ...styleObj });
  }

  // Registers an event handler server-side. Tells the client to emit this event via WS.
  // Must be called before the component is flushed (create-time only).
  on(event, handler) {
    this._eventHandlers[event] = handler;
    return this;
  }

  // Before creation, the initial message already includes the child IDs.
  children(...components) {
    this._children = components;
    if (this._created) {
      this.sdk._enqueue({
        type: "children",
        id: this.id,
        children: components.map((c) => c.id),
      });
    }
    return this;
  }

  // Enters update mode. Subsequent prop calls are buffered until .flush().
  update() {
    this._updatePending = {};
    return this;
  }

  // Commit the diff locally. Pending creates will pick up the new props directly.
  flush() {
    if (this._updatePending !== null) {
      Object.assign(this._props, this._updatePending);
      if (this._created) {
        this.sdk._enqueue({ type: "update", id: this.id, props: this._updatePending });
      }
      this._updatePending = null;
    }
    return this;
  }

  _createMessage() {
    this._created = true;
    return {
      type: "create",
      id: this.id,
      kind: this.constructor.name,
      props: { ...this._props },
      events: Object.keys(this._eventHandlers),
      children: this._children.map((c) => c.id),
    };
  }

  _dispatch(event, payload) {
    const handler = this._eventHandlers[event];
    if (handler) handler(payload);
  }

  destroy() {
    this.sdk._unregister(this);
  }
}

class Button extends Component {
  text(val) {
    return this._setProp("text", val);
  }
}

class Text extends Component {
  text(val) {
    return this._setProp("text", val);
  }
}

class Container extends Component {}

class Input extends Component {
  _dispatch(event, payload, editId) {
    if (event === "change") {
      this._editId = Number.isSafeInteger(editId) && editId > 0 ? editId : undefined;
    }
    super._dispatch(event, payload);
  }

  placeholder(val) {
    return this._setProp("placeholder", val);
  }

  value(val) {
    // Bind the value to the edit known now, not to a later edit at flush time.
    if (this._editId !== undefined) this._setProp("editId", this._editId);
    return this._setProp("value", val);
  }
}

class SDK {
  constructor(ws) {
    this.ws = ws;
    this._registry = new Map();
    this._pendingCreates = new Set();
    this._pendingMessages = [];
    this._flushScheduled = false;

    ws.on("message", (rawData) => {
      try {
        const msg = JSON.parse(rawData);
        if (msg.type === "event") {
          const component = this._registry.get(msg.id);
          if (component) component._dispatch(msg.event, msg.payload ?? null, msg.editId);
        }
      } catch (err) {
        console.error("Failed to parse client message:", err);
      }
    });
  }

  _register(component) {
    this._registry.set(component.id, component);
    this._pendingCreates.add(component);
    this._scheduleFlush();
  }

  _unregister(component) {
    if (!this._registry.delete(component.id)) return;
    // The client never saw a pending component, so cancel both operations.
    if (this._pendingCreates.delete(component)) return;
    this._enqueue({ type: "destroy", id: component.id });
  }

  _enqueue(message) {
    this._pendingMessages.push(message);
    this._scheduleFlush();
  }

  _scheduleFlush() {
    if (!this._flushScheduled) {
      this._flushScheduled = true;
      Promise.resolve().then(() => this._flush());
    }
  }

  _flush() {
    this._flushScheduled = false;

    // Topological sort (post-order DFS) so children are created before parents.
    const visited = new Set();
    const batch = [];

    const visit = (c) => {
      if (visited.has(c.id)) return;
      visited.add(c.id);
      for (const child of c._children) {
        if (this._pendingCreates.has(child)) visit(child);
      }
      batch.push(c._createMessage());
    };

    for (const c of this._pendingCreates) visit(c);
    this._pendingCreates.clear();

    // Destruction supersedes any queued changes to the same component.
    for (const message of this._pendingMessages) {
      if (message.type !== "destroy" && !this._registry.has(message.id)) continue;
      batch.push(message);
    }
    this._pendingMessages = [];
    if (this.ws.readyState !== 1 /* OPEN */ || !batch.length) return;

    // Both create and children messages can reference a child removed this turn.
    for (const message of batch) {
      if (message.children) {
        message.children = message.children.filter((id) => this._registry.has(id));
      }
    }

    const frame = batch.length === 1 ? batch[0] : { type: "batch", messages: batch };
    this.ws.send(JSON.stringify(frame));
  }

  button() {
    return new Button(this);
  }

  text() {
    return new Text(this);
  }

  container() {
    return new Container(this);
  }

  input() {
    return new Input(this);
  }
}

module.exports = { SDK };

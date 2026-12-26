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
    return this._setProp("style", styleObj);
  }

  // Registers an event handler server-side. Tells the client to emit this event via WS.
  // Must be called before the component is flushed (create-time only).
  on(event, handler) {
    this._eventHandlers[event] = handler;
    return this;
  }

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

  // Commits the buffered prop diff and exits update mode.
  flush() {
    if (this._updatePending !== null) {
      if (this._created) {
        this.sdk._enqueue({ type: "update", id: this.id, props: this._updatePending });
      }
      Object.assign(this._props, this._updatePending);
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
    if (!this.sdk._registry.delete(this.id) || !this._created) return;
    this.sdk._enqueue({ type: "destroy", id: this.id });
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
  _revision = 0;

  _dispatch(event, payload, revision) {
    if (event === "change" && Number.isSafeInteger(revision) && revision > this._revision) {
      this._revision = revision;
    }
    super._dispatch(event, payload);
  }

  placeholder(val) {
    return this._setProp("placeholder", val);
  }

  value(val) {
    // Capture the edit known at write time, even if flush() happens later.
    if (this._created) this._setProp("ackRevision", this._revision);
    return this._setProp("value", val);
  }
}

class SDK {
  constructor(ws) {
    this.ws = ws;
    this._registry = new Map();
    this._pendingCreates = [];
    this._pendingMessages = [];
    this._flushScheduled = false;

    ws.on("message", (rawData) => {
      try {
        const msg = JSON.parse(rawData);
        if (msg.type === "event") {
          const component = this._registry.get(msg.id);
          if (component) component._dispatch(msg.event, msg.payload ?? null, msg.revision);
        }
      } catch (err) {
        console.error("Failed to parse client message:", err);
      }
    });
  }

  _register(component) {
    this._registry.set(component.id, component);
    this._pendingCreates.push(component);
    this._scheduleFlush();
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
    const pending = this._pendingCreates.splice(0);
    const pendingSet = new Set(pending);
    const visited = new Set();
    const batch = [];

    const visit = (c) => {
      if (!this._registry.has(c.id) || visited.has(c.id)) return;
      visited.add(c.id);
      for (const child of c._children) {
        if (pendingSet.has(child)) visit(child);
      }
      batch.push(c._createMessage());
    };

    for (const c of pending) visit(c);

    // A component may have been removed since the operation was queued.
    for (const message of this._pendingMessages) {
      if (message.type === "destroy" || this._registry.has(message.id)) {
        batch.push(message);
      }
    }
    this._pendingMessages = [];

    if (this.ws.readyState !== 1 /* OPEN */) return;
    for (const message of batch) {
      if (message.children) {
        message.children = message.children.filter((id) => this._registry.has(id));
      }
    }

    if (batch.length === 1) {
      this.ws.send(JSON.stringify(batch[0]));
    } else if (batch.length > 1) {
      this.ws.send(JSON.stringify({ type: "batch", messages: batch }));
    }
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

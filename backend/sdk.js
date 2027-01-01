const { randomUUID } = require("crypto");

const PROTOCOL_VERSION = 1;

function orderChanged(previousIds, nextIds) {
  if (previousIds.length !== nextIds.length) return true;
  for (let i = 0; i < nextIds.length; i += 1) {
    if (previousIds[i] !== nextIds[i]) return true;
  }
  return false;
}

// Per-component event contract. Anything outside this map is rejected so a
// malformed or unexpected client event cannot reach business logic.
const EVENT_CONTRACTS = {
  Button: { click: (payload) => payload === null },
  Input: { change: (payload) => typeof payload === "string" },
};

class Component {
  constructor(sdk) {
    this.id = randomUUID();
    this.sdk = sdk;
    this._props = {};
    this._eventHandlers = {};
    this._children = [];
    this._created = false;
    this._destroyed = false;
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

  className(val) {
    return this._setProp("className", val);
  }

  // Registers an event handler server-side. Tells the client to emit this event via WS.
  // Must be called before the component is flushed (create-time only).
  on(event, handler) {
    if (this._destroyed) return this;
    this._eventHandlers[event] = handler;
    return this;
  }

  // Sets or replaces children. Removed children are destroyed so they cannot be
  // orphaned in the registry or left enabled on the client. This also applies
  // before creation, so a pending parent does not send removed children.
  // Children that stay in the list are reused, and a children message is only
  // sent when the resulting order actually changes.
  children(...components) {
    const previous = this._created ? this._children : this._pendingChildren || [];
    const previousIds = previous.map((c) => c.id);
    const nextIds = components.map((c) => c.id);

    this._pendingChildren = components;
    this._children = components;

    const keep = new Set(nextIds);
    for (const oldChild of previous) {
      if (!keep.has(oldChild.id) && !oldChild._destroyed) oldChild.destroy();
    }

    if (this._created && orderChanged(previousIds, nextIds)) {
      this.sdk._scheduleCallback(() => {
        this.sdk._send({ type: "children", id: this.id, children: nextIds });
      });
    }
    return this;
  }

  // Enters update mode. Subsequent prop calls are buffered until .flush().
  update() {
    if (this._updatePending === null) this._updatePending = {};
    return this;
  }

  // Sends the buffered prop diff and exits update mode.
  flush() {
    if (this._updatePending !== null) {
      this.sdk._send({ type: "update", id: this.id, props: this._updatePending });
      Object.assign(this._props, this._updatePending);
      this._updatePending = null;
    }
    return this;
  }

  _sendCreate() {
    if (this._destroyed || this._created) return;
    this._created = true;
    this.sdk._send({
      type: "create",
      id: this.id,
      kind: this.constructor.name,
      nodeType: this.type,
      props: { ...this._props },
      events: Object.keys(this._eventHandlers),
      children: this._children.map((c) => c.id),
    });
  }

  _dispatch(event, payload) {
    const handler = this._eventHandlers[event];
    if (!handler) return;

    const contract = EVENT_CONTRACTS[this.constructor.name];
    if (!contract || !contract[event]) {
      console.warn(`Ignoring unknown event "${event}" for ${this.constructor.name}`);
      return;
    }
    if (!contract[event](payload)) {
      console.warn(`Ignoring invalid payload for "${event}" on ${this.constructor.name}`);
      return;
    }
    handler(payload);
  }

  destroy() {
    if (this._destroyed) return this;
    this._destroyed = true;

    // Destroy children first so removing a container does not leave orphans.
    for (const child of this._children) {
      if (!child._destroyed) child.destroy();
    }

    this.sdk._registry.delete(this.id);
    this.sdk._pendingCreates.delete(this);

    if (this._created) {
      this.sdk._scheduleCallback(() => {
        this.sdk._send({ type: "destroy", id: this.id });
      });
    }
    return this;
  }
}

class Button extends Component {
  get type() {
    return "Button";
  }

  text(val) {
    return this._setProp("text", val);
  }

  autoFocus(val) {
    return this._setProp("autoFocus", val);
  }

  role(val) {
    return this._setProp("role", val);
  }
}

class Text extends Component {
  get type() {
    return "Text";
  }

  text(val) {
    return this._setProp("text", val);
  }
}

class Container extends Component {
  get type() {
    return "Container";
  }
}

class Input extends Component {
  get type() {
    return "Input";
  }

  placeholder(val) {
    return this._setProp("placeholder", val);
  }

  value(val) {
    return this._setProp("value", val);
  }

  autoFocus(val) {
    return this._setProp("autoFocus", val);
  }

  label(val) {
    return this._setProp("label", val);
  }

  submitId(val) {
    return this._setProp("submitId", val);
  }

  role(val) {
    return this._setProp("role", val);
  }

  maxLength(val) {
    return this._setProp("maxLength", val);
  }
}

class SDK {
  constructor(ws) {
    this.ws = ws;
    this._registry = new Map();
    this._pendingCreates = new Set();
    this._pendingCallbacks = [];
    this._flushScheduled = false;

    ws.on("message", (rawData) => {
      try {
        const msg = JSON.parse(rawData);
        if (msg.type === "event") {
          if (msg.version !== undefined && msg.version !== PROTOCOL_VERSION) {
            console.warn(`Ignoring event with protocol version ${msg.version}`);
            return;
          }
          if (typeof msg.id !== "string" || typeof msg.event !== "string") {
            console.warn("Ignoring malformed event message:", rawData);
            return;
          }
          const component = this._registry.get(msg.id);
          if (component && !component._destroyed) component._dispatch(msg.event, msg.payload ?? null);
        }
      } catch (err) {
        console.error("Failed to parse client message:", err.message);
      }
    });
  }

  _register(component) {
    this._registry.set(component.id, component);
    this._pendingCreates.add(component);
    this._scheduleFlush();
  }

  // Schedules a callback to run after the next create flush.
  // Used for deferred children updates that depend on pending creates.
  _scheduleCallback(cb) {
    this._pendingCallbacks.push(cb);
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
    const batch = [];
    this._batchBuffer = batch;

    try {
      // Topological sort (post-order DFS) so children are created before parents.
      const pending = [...this._pendingCreates].filter((c) => !c._destroyed);
      this._pendingCreates.clear();
      const pendingSet = new Set(pending);
      const visited = new Set();
      const sorted = [];

      const visit = (c) => {
        if (visited.has(c.id) || c._destroyed) return;
        visited.add(c.id);
        for (const child of c._children) {
          if (pendingSet.has(child) && !child._destroyed) visit(child);
        }
        sorted.push(c);
      };

      for (const c of pending) visit(c);
      for (const c of sorted) c._sendCreate();

      // Run deferred callbacks (e.g. dynamic children updates on already-created components).
      const callbacks = this._pendingCallbacks.splice(0);
      for (const cb of callbacks) {
        try {
          cb();
        } catch (err) {
          console.error("Failed to run deferred SDK callback:", err.message);
        }
      }
    } catch (err) {
      console.error("Failed to flush SDK updates:", err.message);
    } finally {
      this._batchBuffer = null;
      // A callback that scheduled another flush must not be swallowed by this one.
      if (this._pendingCallbacks.length > 0 || this._pendingCreates.size > 0) {
        this._scheduleFlush();
      }
    }

    if (batch.length === 1) this._send(batch[0]);
    else if (batch.length > 1) this._send({ type: "batch", messages: batch });
  }

  _send(msg) {
    if (this.ws.readyState !== 1 /* OPEN */) return;
    const payload = { ...msg, version: PROTOCOL_VERSION };
    // If we're inside a flush, buffer the message into the batch.
    if (this._batchBuffer !== null) {
      this._batchBuffer.push(payload);
      return;
    }
    this.ws.send(JSON.stringify(payload));
  }

  notify(content) {
    if (typeof content !== "string") {
      console.warn("notify expects a string");
      return this;
    }
    this._send({ type: "notification", content });
    return this;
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

module.exports = { SDK, PROTOCOL_VERSION, Component, Button, Text, Container, Input };
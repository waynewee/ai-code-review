const { randomUUID } = require("crypto");

class Component {
  static kind = "Component";

  constructor(sdk) {
    this.id = randomUUID();
    this.sdk = sdk;
    this._props = {};
    this._eventHandlers = {};
    this._children = [];
    this._created = false;
    this._updatePending = null;
    this._destroyed = false;
    sdk._register(this);
  }

  _assertAlive(op) {
    if (this._destroyed) {
      const kind = this.constructor.kind ?? this.constructor.name;
      const msg = `[sdk] cannot ${op} on destroyed component ${this.id} (${kind})`;
      console.warn(JSON.stringify({
        evt: "sdk.destroyed_component_op",
        componentId: this.id, kind, op, ts: Date.now(),
      }));
      throw new Error(msg);
    }
  }

  _setProp(key, val) {
    this._assertAlive("setProp");
    if (this._updatePending !== null) {
      this._updatePending[key] = val;
    } else {
      this._props[key] = val;
    }
    return this;
  }

  style(styleObj) { return this._setProp("style", styleObj); }

  on(event, handler) {
    this._assertAlive("on");
    this._eventHandlers[event] = handler;
    return this;
  }

  children(...components) {
    this._assertAlive("children");
    for (const old of this._children) {
      if (this.sdk._parentOf.get(old.id) === this) {
        this.sdk._parentOf.delete(old.id);
      }
    }
    this._children = components;
    for (const c of components) {
      this.sdk._parentOf.set(c.id, this);
    }
    if (this._created) {
      this.sdk._scheduleCallback(() => {
        this.sdk._send({
          type: "children",
          id: this.id,
          children: components.map((c) => c.id),
        });
      });
    }
    return this;
  }

  update() {
    this._assertAlive("update");
    if (this._updatePending !== null) {
      const msg = `[sdk] update() called while already in update mode on ${this.id}; call flush() first`;
      console.warn(JSON.stringify({
        evt: "sdk.nested_update", componentId: this.id, ts: Date.now(),
      }));
      throw new Error(msg);
    }
    this._updatePending = {};
    return this;
  }

  flush() {
    this._assertAlive("flush");
    if (this._updatePending !== null) {
      this.sdk._send({ type: "update", id: this.id, props: this._updatePending });
      Object.assign(this._props, this._updatePending);
      this._updatePending = null;
    }
    return this;
  }

  _sendCreate() {
    this._created = true;
    this.sdk._send({
      type: "create",
      id: this.id,
      kind: this.constructor.kind, // use constructor.kind instead of constructor.name
      props: { ...this._props },
      events: Object.keys(this._eventHandlers),
      children: this._children.map((c) => c.id),
    });
  }

  _dispatch(event, payload) {
    if (this._destroyed) return;
    const handler = this._eventHandlers[event];
    if (!handler) {
        console.warn(JSON.stringify({ evt: "sdk.unhandled_event", id: this.id, event, ts: Date.now() }));
        return;
    }
    try {
        handler(payload);
    } catch (err) {
        console.error(JSON.stringify({
            evt: "sdk.event_handler_error",
            id: this.id, event,
            err: err?.message ?? String(err),
            ts: Date.now(),
        }));
        this.sdk._send({ type: "error", id: this.id, event, message: "event handler failed" });
    }
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;

    for (const child of [...this._children]) {
      child.destroy();
    }
    this._children = [];

    const parent = this.sdk._parentOf.get(this.id);
    if (parent && !parent._destroyed) {
      parent._children = parent._children.filter((c) => c.id !== this.id);
      if (parent._created) {
        this.sdk._scheduleCallback(() => {
          this.sdk._send({
            type: "children",
            id: parent.id,
            children: parent._children.map((c) => c.id),
          });
        });
      }
    }
    this.sdk._parentOf.delete(this.id);

    this.sdk._registry.delete(this.id);

    this.sdk._scheduleCallback(() => {
      this.sdk._send({ type: "destroy", id: this.id });
    });
  }
}

module.exports = { Component };
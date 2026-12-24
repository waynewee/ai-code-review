const { Component } = require("./component");
const { Button, Text, Container, Input, BUILTIN_COMPONENTS } = require("./components");

class SDK {
  constructor(ws) {
    this.ws = ws;
    this._registry = new Map();
    this._parentOf = new Map();
    this._componentKinds = new Map();        // ← regestedComponents map
    this._pendingCreates = [];
    this._pendingCallbacks = [];
    this._flushScheduled = false;
    this._batchBuffer = null;

    for (const C of BUILTIN_COMPONENTS) {     //  register components
      this.registerComponent(C);
    }

    ws.on("message", (rawData) => {
      try {
        const msg = JSON.parse(rawData);
        if (msg.type === "event") {
          const component = this._registry.get(msg.id);
          if (component) component._dispatch(msg.event, msg.payload ?? null);
        }
      } catch (err) {
        console.error("Failed to parse client message:", err);
      }
    });
  }

  // register components
  registerComponent(Class) {
    const kind = Class.kind;
    if (!kind || typeof kind !== "string") {
      throw new Error(`[sdk] component class ${Class.name} must define a static kind string`);
    }
    if (this._componentKinds.has(kind)) {
      const existing = this._componentKinds.get(kind);
      throw new Error(
        `[sdk] duplicate component kind "${kind}": ${existing.name} vs ${Class.name}`
      );
    }
    this._componentKinds.set(kind, Class);
  }

  // check if the component has registed, and if no throw error.
  create(Class) {
    if (!this._componentKinds.has(Class.kind)) {
      throw new Error(
        `[sdk] component kind "${Class.kind}" (${Class.name}) is not registered; call sdk.registerComponent(${Class.name}) first`
      );
    }
    return new Class(this);
  }

  _register(component) {
    this._registry.set(component.id, component);
    this._pendingCreates.push(component);
    this._scheduleFlush();
  }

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
    this._batchBuffer = [];

    const pending = this._pendingCreates.splice(0);
    const pendingSet = new Set(pending);
    const visited = new Set();
    const sorted = [];

    const visit = (c) => {
      if (visited.has(c.id)) return;
      visited.add(c.id);
      for (const child of c._children) {
        if (pendingSet.has(child)) visit(child);
      }
      sorted.push(c);
    };

    for (const c of pending) visit(c);
    for (const c of sorted) c._sendCreate();

    const callbacks = this._pendingCallbacks.splice(0);
    for (const cb of callbacks) cb();

    const batch = this._batchBuffer;
    this._batchBuffer = null;
    if (batch.length === 1) {
      this.ws.send(JSON.stringify(batch[0]));
    } else if (batch.length > 1) {
      this.ws.send(JSON.stringify({ type: "batch", messages: batch }));
    }
  }

  _send(msg) {
    if (this.ws.readyState !== 1) return;
    if (this._batchBuffer !== null) {
      this._batchBuffer.push(msg);
      return;
    }
    this.ws.send(JSON.stringify(msg));
  }

  button()    { return this.create(Button); }
  text()      { return this.create(Text); }
  container() { return this.create(Container); }
  input()     { return this.create(Input); }
}

module.exports = { SDK };
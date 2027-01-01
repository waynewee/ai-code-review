const WebSocket = require("ws");

function createClient(url) {
  const ws = new WebSocket(url);
  const nodes = new Map();
  const notifications = [];
  const readyWaiters = [];

  const hasApp = () =>
    [...nodes.values()].some((n) => n.props.className === "todo-app");

  ws.on("message", (data) => {
    const apply = (m) => {
      if (m.type === "create") nodes.set(m.id, m);
      else if (m.type === "update") {
        const n = nodes.get(m.id);
        if (n) n.props = { ...n.props, ...m.props };
      } else if (m.type === "children") {
        const n = nodes.get(m.id);
        if (n) n.children = m.children;
      } else if (m.type === "destroy") nodes.delete(m.id);
      else if (m.type === "notification") notifications.push(m.content);
    };

    const msg = JSON.parse(data);
    if (msg.type === "batch") msg.messages.forEach(apply);
    else apply(msg);
    if (hasApp()) readyWaiters.splice(0).forEach((r) => r());
  });

  const waitForApp = () =>
    new Promise((res) => {
      if (hasApp()) res();
      else readyWaiters.push(res);
    });

  const waitFor = (pred, timeout = 3000) =>
    new Promise((res, rej) => {
      const start = Date.now();
      const tick = () => {
        const found = [...nodes.values()].find(pred);
        if (found) return res(found);
        if (Date.now() - start > timeout)
          return rej(new Error(`timeout waiting for ${pred}`));
        setTimeout(tick, 20);
      };
      tick();
    });

  const waitForNotification = (substr, timeout = 3000) =>
    new Promise((res, rej) => {
      const start = Date.now();
      const tick = () => {
        const found = notifications.find((n) => String(n).includes(substr));
        if (found) return res(found);
        if (Date.now() - start > timeout)
          return rej(new Error(`timeout notification: ${substr}`));
        setTimeout(tick, 20);
      };
      tick();
    });

  const send = (id, event, payload) => {
    if (typeof id !== "string") {
      throw new TypeError(`send requires an id string, got ${typeof id} for "${event}"`);
    }
    return ws.send(
      JSON.stringify({ type: "event", id, event, payload: payload ?? null, version: 1 }),
    );
  };

  const find = (pred) => [...nodes.values()].find(pred);
  const labels = () =>
    [...nodes.values()]
      .filter((n) => n.props.className === "todo-label")
      .map((n) => n.props.text);
  const items = () =>
    [...nodes.values()].filter((n) => n.props.className === "todo-item");
  const child = (item, text) =>
    item.children
      .map((id) => nodes.get(id))
      .find((n) => n.props.text === text);

  const ready = waitForApp();

  return {
    ws,
    nodes,
    notifications,
    ready,
    waitForApp,
    waitFor,
    waitForNotification,
    send,
    find,
    labels,
    items,
    child,
    close: () => ws.close(),
  };
}

async function connect(url) {
  const client = createClient(url);
  await client.ready;
  return client;
}

module.exports = { createClient, connect };
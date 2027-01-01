const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SDK } = require("../sdk");

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakeSocket() {
  const messages = [];
  return {
    readyState: 1,
    messages,
    send(raw) {
      messages.push(JSON.parse(raw));
    },
    on() {},
  };
}

const messagesOfType = (messages, type) =>
  messages.flatMap((m) => (m.type === "batch" ? m.messages : [m])).filter(
    (m) => m.type === type,
  );

test("SDK batches creates and sends children before parents", async () => {
  const socket = fakeSocket();
  const sdk = new SDK(socket);
  const root = sdk.container().className("root");
  const child = sdk.text().text("hello");
  const button = sdk.button().text("Go");
  root.children(child, button);

  await flush();

  assert.equal(socket.messages.length, 1);
  assert.equal(socket.messages[0].type, "batch");
  const creates = messagesOfType(socket.messages, "create");
  const rootCreate = creates.find((m) => m.id === root.id);
  const childCreate = creates.find((m) => m.id === child.id);
  const buttonCreate = creates.find((m) => m.id === button.id);

  assert.ok(rootCreate);
  assert.ok(childCreate);
  assert.ok(buttonCreate);
  assert.ok(creates.indexOf(childCreate) < creates.indexOf(rootCreate));
  assert.ok(creates.indexOf(buttonCreate) < creates.indexOf(rootCreate));
  assert.deepEqual(rootCreate.children, [child.id, button.id]);
  assert.equal(rootCreate.props.className, "root");
  assert.equal(childCreate.props.text, "hello");
  assert.equal(buttonCreate.props.text, "Go");
});

test("SDK drops removed children before the parent is created", async () => {
  const socket = fakeSocket();
  const sdk = new SDK(socket);
  const parent = sdk.container();
  const oldChild = sdk.text().text("old");
  parent.children(oldChild);

  const newChild = sdk.text().text("new");
  parent.children(newChild);
  await flush();

  const creates = messagesOfType(socket.messages, "create");
  assert.ok(!creates.some((m) => m.id === oldChild.id));
  const parentCreate = creates.find((m) => m.id === parent.id);
  assert.ok(parentCreate);
  assert.deepEqual(parentCreate.children, [newChild.id]);
  assert.ok(!sdk._registry.has(oldChild.id));
});

test("SDK destroys removed children and cascades parent destruction", async () => {
  const socket = fakeSocket();
  const sdk = new SDK(socket);
  const root = sdk.container();
  const child = sdk.text().text("child");
  root.children(child);
  await flush();

  socket.messages.length = 0;
  const replacement = sdk.text().text("replacement");
  root.children(replacement);
  await flush();

  assert.deepEqual(
    messagesOfType(socket.messages, "destroy").map((m) => m.id),
    [child.id],
  );

  socket.messages.length = 0;
  root.destroy();
  await flush();

  assert.deepEqual(
    messagesOfType(socket.messages, "destroy").map((m) => m.id),
    [replacement.id, root.id],
  );
  assert.ok(!sdk._registry.has(root.id));
  assert.ok(!sdk._registry.has(child.id));
});

test("SDK buffers updates until flush and exits update mode", async () => {
  const socket = fakeSocket();
  const sdk = new SDK(socket);
  const input = sdk.input().value("a");
  await flush();

  socket.messages.length = 0;
  input.update().value("b").flush();
  await flush();

  assert.equal(socket.messages.length, 1);
  assert.equal(socket.messages[0].type, "update");
  assert.deepEqual(socket.messages[0].props, { value: "b" });
  assert.deepEqual(input._props, { value: "b" });
});

test("SDK ignores sends while the socket is not open", async () => {
  const socket = fakeSocket();
  socket.readyState = 3;
  const sdk = new SDK(socket);
  sdk.text().text("hidden");
  await flush();

  assert.equal(socket.messages.length, 0);
});
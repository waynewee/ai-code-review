const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createTodoServer } = require("../index");
const { connect } = require("./harness");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startServer(dataFile) {
  const server = createTodoServer({
    port: 0,
    host: "127.0.0.1",
    dataFile,
  });
  await new Promise((resolve, reject) => {
    server.wss.once("listening", resolve);
    server.wss.once("error", reject);
  });
  const { port } = server.wss.address();
  return { server, url: `ws://127.0.0.1:${port}` };
}

const stoppedServers = new WeakSet();

function stopServer(server) {
  if (stoppedServers.has(server)) return Promise.resolve();
  stoppedServers.add(server);
  return new Promise((resolve) => server.close(() => resolve()));
}

const mainInput = (client) =>
  client.find((n) => n.props.className === "todo-input");
const addButton = (client) => client.find((n) => n.props.text === "Add");
const editInput = (client) =>
  client.find((n) => n.props.className === "todo-edit-input");
const saveButton = (client) =>
  client.find((n) => n.props.className === "todo-save-button");

const change = (client, node, value) => client.send(node.id, "change", value);
const click = (client, node) => client.send(node.id, "click");

async function add(client, text) {
  change(client, mainInput(client), text);
  await delay(20);
  click(client, addButton(client));
}

test("server handles add, duplicate, empty, edit, cancel, and delete across clients", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todo-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const { server, url } = await startServer(path.join(dir, "todos.json"));
  t.after(() => stopServer(server));

  const a = await connect(url);
  const b = await connect(url);

  await add(a, "alpha");
  await a.waitFor((n) => n.props.className === "todo-label" && n.props.text === "alpha");
  await b.waitFor((n) => n.props.className === "todo-label" && n.props.text === "alpha");

  await add(a, "alpha");
  await a.waitForNotification("existed");
  assert.deepEqual(a.labels(), ["alpha"]);
  assert.deepEqual(b.labels(), ["alpha"]);

  await add(a, "   ");
  await a.waitForNotification("Please enter a task");
  assert.deepEqual(a.labels(), ["alpha"]);

  const item = a.items()[0];
  click(a, a.child(item, "Edit"));
  const edit = await a.waitFor((n) => n.props.className === "todo-edit-input");
  const save = saveButton(a);
  assert.equal(edit.props.autoFocus, true);
  assert.equal(edit.props.label, "Edit task");
  assert.equal(edit.props.submitId, save.id);

  change(a, edit, "   ");
  await delay(20);
  click(a, save);
  await a.waitForNotification("cannot be empty");
  assert.ok(editInput(a));
  assert.equal(a.items().length, 1);
  assert.deepEqual(a.labels(), []);

  change(a, edit, "beta");
  await delay(20);
  click(a, save);
  await a.waitFor((n) => n.props.className === "todo-label" && n.props.text === "beta");
  await b.waitFor((n) => n.props.className === "todo-label" && n.props.text === "beta");
  assert.ok(!editInput(a));
  const editAfterSave = a.child(a.items()[0], "Edit");
  assert.equal(editAfterSave.props.autoFocus, true);

  await add(a, "gamma");
  await b.waitFor((n) => n.props.className === "todo-label" && n.props.text === "gamma");

  click(a, editAfterSave);
  const edit2 = await a.waitFor((n) => n.props.className === "todo-edit-input");
  const save2 = saveButton(a);
  change(a, edit2, "gamma");
  await delay(20);
  click(a, save2);
  await a.waitForNotification("existed");
  assert.ok(editInput(a));
  // The rejected todo stays in edit mode, so its label is temporarily replaced
  // by the editor and only the untouched todos are still rendered as labels.
  assert.deepEqual(a.labels().sort(), ["gamma"]);

  click(a, a.find((n) => n.props.text === "Cancel"));
  await a.waitFor((n) => n.props.className === "todo-label" && n.props.text === "beta");
  assert.ok(!editInput(a));
  assert.deepEqual(a.labels().sort(), ["beta", "gamma"]);

  click(a, a.child(a.items().find((i) => a.labels().includes("beta")), "Edit"));
  const editAfterSaveAgain = await a.waitFor(
    (n) => n.props.className === "todo-edit-input",
  );
  const save3 = saveButton(a);
  change(a, editAfterSaveAgain, "gamma");
  await delay(20);
  click(a, save3);
  await a.waitForNotification("existed");
  assert.ok(editInput(a));

  change(a, editAfterSaveAgain, "delta");
  await delay(20);
  click(a, save3);
  await a.waitFor((n) => n.props.className === "todo-label" && n.props.text === "delta");
  await b.waitFor((n) => n.props.className === "todo-label" && n.props.text === "delta");

  click(a, a.child(a.items().find((i) => a.labels().includes("delta")), "Edit"));
  const edit3 = await a.waitFor((n) => n.props.className === "todo-edit-input");
  change(a, edit3, "ignored");
  await delay(20);
  click(a, a.find((n) => n.props.text === "Cancel"));
  await a.waitFor((n) => n.props.className === "todo-label" && n.props.text === "delta");
  assert.ok(!editInput(a));
  const editAfterCancel = a.child(
    a.items().find((i) => a.labels().includes("delta")),
    "Edit",
  );
  assert.equal(editAfterCancel.props.autoFocus, true);

  click(a, a.child(a.items().find((i) => a.labels().includes("delta")), "Delete"));
  await b.waitFor(() => b.labels().length === 1);
  assert.deepEqual(a.labels().sort(), ["gamma"]);
  assert.deepEqual(b.labels().sort(), ["gamma"]);

  a.close();
  b.close();
});

test("server rejects editing a todo that another client is editing", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todo-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const { server, url } = await startServer(path.join(dir, "todos.json"));
  t.after(() => stopServer(server));

  const a = await connect(url);
  const b = await connect(url);
  await add(a, "shared");
  await b.waitFor((n) => n.props.className === "todo-label" && n.props.text === "shared");

  click(a, a.child(a.items()[0], "Edit"));
  await a.waitFor((n) => n.props.className === "todo-edit-input");

  click(b, b.child(b.items()[0], "Edit"));
  await b.waitForNotification("Another client is editing");
  assert.ok(!editInput(b));
  assert.deepEqual(b.labels(), ["shared"]);

  click(a, a.find((n) => n.props.className === "todo-save-button"));
  await a.waitFor((n) => n.props.className === "todo-label" && n.props.text === "shared");
  await b.waitFor((n) => n.props.className === "todo-label" && n.props.text === "shared");

  click(b, b.child(b.items()[0], "Edit"));
  await b.waitFor((n) => n.props.className === "todo-edit-input");
  b.close();
  a.close();
});

test("persists todos across restarts", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todo-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const dataFile = path.join(dir, "todos.json");
  const first = await startServer(dataFile);
  const a = await connect(first.url);
  await add(a, "persisted");
  await a.waitFor((n) => n.props.className === "todo-label" && n.props.text === "persisted");
  a.close();
  await stopServer(first.server);

  const second = await startServer(dataFile);
  t.after(() => stopServer(second.server));
  const b = await connect(second.url);
  await b.waitFor((n) => n.props.className === "todo-label" && n.props.text === "persisted");
  assert.deepEqual(b.labels(), ["persisted"]);
  b.close();
});

test("server rejects text longer than the maximum length", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todo-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const { server, url } = await startServer(path.join(dir, "todos.json"));
  t.after(() => stopServer(server));

  const a = await connect(url);
  await add(a, "x".repeat(201));
  await a.waitForNotification("too long");
  assert.deepEqual(a.labels(), []);

  await add(a, "y".repeat(200));
  await a.waitFor((n) => n.props.className === "todo-label");
  assert.deepEqual(a.labels(), ["y".repeat(200)]);
  assert.equal(mainInput(a).props.maxLength, 200);

  a.close();
});

test("editing lock is released when the editing client disconnects", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todo-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const { server, url } = await startServer(path.join(dir, "todos.json"));
  t.after(() => stopServer(server));

  const a = await connect(url);
  const b = await connect(url);
  await add(a, "orphan");
  await b.waitFor((n) => n.props.className === "todo-label" && n.props.text === "orphan");

  click(a, a.child(a.items()[0], "Edit"));
  await a.waitFor((n) => n.props.className === "todo-edit-input");
  a.close();
  await delay(200);

  click(b, b.child(b.items()[0], "Edit"));
  await b.waitFor((n) => n.props.className === "todo-edit-input");
  assert.ok(!b.notifications.some((n) => String(n).includes("Another client")));

  b.close();
});

test("repeated children updates do not re-create unchanged children", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todo-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const { server, url } = await startServer(path.join(dir, "todos.json"));
  t.after(() => stopServer(server));

  const a = await connect(url);
  await add(a, "first");
  await a.waitFor((n) => n.props.className === "todo-label" && n.props.text === "first");

  const editBefore = a.child(a.items()[0], "Edit").id;
  await add(a, "second");
  await a.waitFor((n) => n.props.className === "todo-label" && n.props.text === "second");
  assert.equal(a.child(a.items().find((i) => a.child(i, "first")), "Edit").id, editBefore);

  click(a, a.child(a.items().find((i) => a.child(i, "first")), "Edit"));
  const edit = await a.waitFor((n) => n.props.className === "todo-edit-input");
  assert.equal(edit.id.length > 0, true);

  a.close();
});
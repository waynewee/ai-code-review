const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: nextTurn } = require("node:timers/promises");
const { SDK } = require("./sdk");

function setup() {
  const frames = [];
  const ws = new EventEmitter();
  ws.readyState = 1; // OPEN
  ws.send = (data) => frames.push(JSON.parse(data));
  return { sdk: new SDK(ws), ws, frames };
}

function singleBatch(frames) {
  assert.equal(frames.length, 1);
  assert.equal(frames[0].type, "batch");
  return frames[0].messages;
}

test("creates children before their parent in a single frame", async () => {
  const { sdk, frames } = setup();
  const row = sdk.container();
  const label = sdk.text().text("Buy milk");
  row.children(label);
  await nextTurn();

  const messages = singleBatch(frames);
  assert.deepEqual(messages.map(({ type, id }) => [type, id]), [
    ["create", label.id],
    ["create", row.id],
  ]);
  assert.deepEqual(messages[1].children, [label.id]);
});

test("replaces a label with an editor without exposing an intermediate tree", async () => {
  const { sdk, frames } = setup();
  const label = sdk.text();
  const row = sdk.container().children(label);
  await nextTurn();
  frames.length = 0;

  const editor = sdk.input();
  label.destroy();
  row.children(editor);
  await nextTurn();

  const messages = singleBatch(frames);
  assert.equal(messages.length, 3);
  assert.equal(messages[0].type, "create");
  assert.equal(messages[0].id, editor.id);
  assert.deepEqual(messages.find((m) => m.type === "children"), {
    type: "children", id: row.id, children: [editor.id],
  });
  assert.ok(messages.some((m) => m.type === "destroy" && m.id === label.id));
});

test("stops dispatching client events after a component is destroyed", async () => {
  const { sdk, ws } = setup();
  const values = [];
  const input = sdk.input().on("change", (value) => values.push(value));
  function change(payload) {
    const message = { type: "event", id: input.id, event: "change", payload };
    ws.emit("message", JSON.stringify(message));
  }
  await nextTurn();

  change("before");
  input.destroy();
  change("after");
  assert.deepEqual(values, ["before"]);
});

test("destroying the same component again sends no extra frame", async () => {
  const { sdk, frames } = setup();
  const button = sdk.button();
  await nextTurn();
  frames.length = 0;

  button.destroy();
  await nextTurn();
  button.destroy();
  await nextTurn();

  assert.deepEqual(frames, [{ type: "destroy", id: button.id }]);
});

test("destroy before the first flush sends no frame", async () => {
  const { sdk, frames } = setup();
  sdk.button().destroy();
  await nextTurn();

  assert.deepEqual(frames, []);
});

test("destroy drops stale updates without dropping a sibling's update", async () => {
  const { sdk, frames } = setup();
  const removed = sdk.text();
  const kept = sdk.text();
  await nextTurn();
  frames.length = 0;

  removed.update().text("stale").flush();
  kept.update().text("current").flush();
  removed.destroy();
  removed.update().text("late").flush();
  await nextTurn();

  assert.deepEqual(singleBatch(frames), [
    { type: "update", id: kept.id, props: { text: "current" } },
    { type: "destroy", id: removed.id },
  ]);
});

test("new and existing parents only reference children still alive at flush", async () => {
  const { sdk, frames } = setup();
  const list = sdk.container();
  const old = sdk.text();
  await nextTurn();
  frames.length = 0;

  const row = sdk.container();
  const temporary = sdk.button();
  const label = sdk.text();
  row.children(temporary, label);
  list.children(old, row);
  temporary.destroy();
  old.destroy();
  await nextTurn();

  const messages = singleBatch(frames);
  assert.deepEqual(messages.map((m) => m.id), [label.id, row.id, list.id, old.id]);
  assert.deepEqual(messages[1].children, [label.id]);
  assert.deepEqual(messages[2].children, [row.id]);
});

test("an update before the first flush is included in the create message", async () => {
  const { sdk, frames } = setup();
  const input = sdk.input().placeholder("New todo");
  input.update().value("Buy milk").flush();
  await nextTurn();

  assert.equal(frames.length, 1);
  assert.equal(frames[0].type, "create");
  assert.equal(frames[0].id, input.id);
  assert.deepEqual(frames[0].props, { placeholder: "New todo", value: "Buy milk" });
});

test("reusing a style object cannot change an already flushed update", async () => {
  const { sdk, frames } = setup();
  const first = sdk.text();
  const second = sdk.text();
  await nextTurn();
  frames.length = 0;

  const style = { color: "red" };
  first.update().style(style).flush();
  style.color = "blue";
  second.update().style(style).flush();
  await nextTurn();

  assert.deepEqual(singleBatch(frames).map((m) => m.props.style.color), ["red", "blue"]);
});

test("a reset identifies the edit it was written for, even if a later change arrives", async () => {
  const { sdk, ws, frames } = setup();
  const values = [];
  const input = sdk.input().on("change", (value) => values.push(value));
  await nextTurn();
  frames.length = 0;
  function change(payload, editId) {
    ws.emit("message", JSON.stringify({ type: "event", id: input.id, event: "change", payload, editId }));
  }

  change("Alpha", 1);
  input.update().value("");
  change("Beta", 2);
  input.flush();
  input.update().value("").flush();
  await nextTurn();

  assert.deepEqual(values, ["Alpha", "Beta"]);
  assert.deepEqual(singleBatch(frames).map((m) => m.props), [
    { value: "", editId: 1 },
    { value: "", editId: 2 },
  ]);
});

test("adding a todo clears the input and inserts the item in one frame", async () => {
  const { sdk, frames } = setup();
  const input = sdk.input();
  const list = sdk.container();
  await nextTurn();
  frames.length = 0;

  input.update().value("").flush();
  const item = sdk.text().text("Buy milk");
  list.children(item);
  await nextTurn();

  const messages = singleBatch(frames);
  assert.equal(messages.length, 3);
  assert.deepEqual(messages.find((m) => m.type === "update"), {
    type: "update", id: input.id, props: { value: "" },
  });
  assert.equal(messages[0].type, "create");
  assert.equal(messages[0].id, item.id);
  assert.deepEqual(messages.find((m) => m.type === "children"), {
    type: "children", id: list.id, children: [item.id],
  });
});

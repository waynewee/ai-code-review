const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { SDK } = require("./sdk");

function setup() {
  const frames = [];
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.send = (data) => frames.push(JSON.parse(data));
  return { sdk: new SDK(ws), ws, frames };
}

test("updates before the first flush become initial props", async () => {
  const { sdk, frames } = setup();
  const input = sdk.input().value("old");
  input.update().value("new").flush();
  assert.equal(frames.length, 0);
  await Promise.resolve();

  assert.equal(frames.length, 1);
  assert.equal(frames[0].type, "create");
  assert.equal(frames[0].props.value, "new");
});

test("one frame creates children before parents, then applies mutations in order", async () => {
  const { sdk, frames } = setup();
  const list = sdk.container();
  const input = sdk.input();
  await Promise.resolve();
  frames.length = 0;

  input.update().value("").flush();
  const row = sdk.container();
  const label = sdk.text().text("old");
  label.update().text("Apple").flush();
  row.children(label);
  list.children(row);
  await Promise.resolve();

  assert.equal(frames.length, 1);
  assert.equal(frames[0].type, "batch");
  const messages = frames[0].messages;
  assert.deepEqual(messages.map((m) => [m.type, m.id]), [
    ["create", label.id],
    ["create", row.id],
    ["update", input.id],
    ["children", list.id],
  ]);
  assert.equal(messages[0].props.text, "Apple");
  assert.deepEqual(messages[1].children, [label.id]);
  assert.equal(messages[2].props.value, "");
  assert.deepEqual(messages[3].children, [row.id]);
});

test("a socket closed before transmission receives no frame", async () => {
  const { sdk, ws, frames } = setup();
  sdk.button();
  ws.readyState = 3;
  await Promise.resolve();
  assert.deepEqual(frames, []);
});

test("destroy cancels pending creation without sending an empty batch", async () => {
  const { sdk, frames } = setup();
  const child = sdk.button();
  child.destroy();
  child.destroy();
  await Promise.resolve();
  assert.deepEqual(frames, []);
});

test("destroy suppresses queued and subsequent mutations and runs only once", async () => {
  const { sdk, frames } = setup();
  const parent = sdk.container();
  await Promise.resolve();
  parent.update().style({ color: "red" }).flush();
  parent.children();
  parent.destroy();
  parent.destroy();
  await Promise.resolve();
  parent.update().style({ color: "blue" }).flush();
  parent.children();
  parent.destroy();
  await Promise.resolve();

  assert.deepEqual(frames.slice(1), [{ type: "destroy", id: parent.id }]);
});

test("create and children messages exclude removed child IDs", async () => {
  const { sdk, frames } = setup();
  const list = sdk.container();
  const old = sdk.text();
  await Promise.resolve();

  const transient = sdk.button();
  const row = sdk.container().children(old, transient);
  list.children(old, row, transient);
  transient.destroy();
  old.destroy();
  await Promise.resolve();

  const [create, children, destroy] = frames[1].messages;
  assert.equal(create.id, row.id);
  assert.deepEqual(create.children, []);
  assert.deepEqual(children, { type: "children", id: list.id, children: [row.id] });
  assert.deepEqual(destroy, { type: "destroy", id: old.id });
  assert.equal(frames[1].messages.length, 3);
});

function change(ws, input, payload, revision) {
  ws.emit("message", JSON.stringify({
    type: "event", id: input.id, event: "change", payload, revision,
  }));
}

test("value writes capture the triggering revision before flush", async () => {
  const { sdk, ws, frames } = setup();
  const received = [];
  const input = sdk.input().on("change", (value) => {
    received.push(value);
    if (value === "Apple") input.update().value("");
  });
  await Promise.resolve();

  change(ws, input, "Apple", 1);
  change(ws, input, "Banana", 2);
  input.flush();
  await Promise.resolve();

  assert.deepEqual(received, ["Apple", "Banana"]);
  assert.deepEqual(frames[1].props, { value: "", ackRevision: 1 });
  input.update().value("").flush();
  await Promise.resolve();
  assert.deepEqual(frames[2].props, { value: "", ackRevision: 2 });
});

test("revisions are per input and only explicit value updates acknowledge edits", async () => {
  const { sdk, ws, frames } = setup();
  const first = sdk.input();
  const second = sdk.input().value("initial");
  await Promise.resolve();

  change(ws, first, "draft", 3);
  for (const revision of [2, 4.5, "5", Number.MAX_SAFE_INTEGER + 1]) {
    change(ws, first, "invalid revision", revision);
  }
  first.update().value("").flush();
  second.update().value("").flush();
  change(ws, second, "edit", 1);
  second.update().value("saved").flush();
  first.update().placeholder("New").flush();
  await Promise.resolve();

  assert.deepEqual(frames[1].messages.map((m) => m.props), [
    { value: "", ackRevision: 3 },
    { value: "", ackRevision: 0 },
    { value: "saved", ackRevision: 1 },
    { placeholder: "New" },
  ]);
});

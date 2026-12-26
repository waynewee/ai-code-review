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

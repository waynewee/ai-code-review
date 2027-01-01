const { WebSocketServer } = require("ws");
const { SDK } = require("./sdk");

const wss = new WebSocketServer({ port: 3001 });

wss.on("connection", (ws) => {
  console.log("Client connected");

  const sdk = new SDK(ws);
  const todos = []; // { text, container, label, editBtn, deleteBtn, editInput?, saveBtn? }
  let currentInputValue = "";

  const DUPLICATE_EXIST_MESSAGE =
    "The task has existed, please check the todo list";

  // --- Layout ---
  const title = sdk.text().text("Todo List").className("todo-title");

  const input = sdk
    .input()
    .placeholder("What needs to be done?")
    .className("todo-input")
    .on("change", (value) => {
      currentInputValue = value;
    });

  const addButton = sdk
    .button()
    .text("Add")
    .className("todo-add-button")
    .on("click", handleAdd);

  const inputRow = sdk.container().className("todo-input-row");
  const todoList = sdk.container().className("todo-list");
  const app = sdk.container().className("todo-app");

  inputRow.children(input, addButton);
  app.children(title, inputRow, todoList);

  // --- Handlers ---
  function handleAdd() {
    const text = currentInputValue.trim();
    if (!text) return;

    if (todos.some((todo) => todo.text === text)) {
      sdk.notify(DUPLICATE_EXIST_MESSAGE);
      return;
    }

    currentInputValue = "";
    input.update().value("").flush();

    const todo = { text };
    const label = sdk.text().text(text).className("todo-label");
    const editBtn = sdk
      .button()
      .text("Edit")
      .className("todo-edit-button")
      .on("click", () => handleEdit(todo));
    const deleteBtn = sdk
      .button()
      .text("Delete")
      .className("todo-delete-button")
      .on("click", () => handleDelete(todo));
    const container = sdk.container().className("todo-item");

    container.children(label, editBtn, deleteBtn);
    Object.assign(todo, { label, editBtn, deleteBtn, container });
    todos.push(todo);
    todoList.children(...todos.map((t) => t.container));
  }

  function handleEdit(todo) {
    const editState = { value: todo.text };

    const editInput = sdk
      .input()
      .value(todo.text)
      .autoFocus(true)
      .className("todo-edit-input")
      .on("change", (v) => {
        editState.value = v;
      });

    const saveBtn = sdk
      .button()
      .text("Save")
      .className("todo-save-button")
      .on("click", () =>
        handleSave(todo, editInput, saveBtn, cancelBtn, editState),
      );

    const cancelBtn = sdk
      .button()
      .text("Cancel")
      .className("todo-edit-button")
      .on("click", () => handleCancel(todo, editInput, saveBtn, cancelBtn));

    // Destroy the outgoing nodes so they don't become orphaned roots on the client.
    todo.label.destroy();
    todo.editBtn.destroy();

    todo.container.children(editInput, saveBtn, cancelBtn, todo.deleteBtn);
    todo.editInput = editInput;
    todo.saveBtn = saveBtn;
    todo.cancelBtn = cancelBtn;
  }

  function handleSave(todo, editInput, saveBtn, cancelBtn, editState) {
    const newText = editState.value.trim() || todo.text;

    if (
      newText !== todo.text &&
      todos.some((item) => item !== todo && item.text === newText)
    ) {
      sdk.notify(DUPLICATE_EXIST_MESSAGE);
      return;
    }

    todo.text = newText;

    // Recreate label and editBtn since they were destroyed on entering edit mode.
    const label = sdk.text().text(newText).className("todo-label");
    const editBtn = sdk
      .button()
      .text("Edit")
      .className("todo-edit-button")
      .on("click", () => handleEdit(todo));

    editInput.destroy();
    saveBtn.destroy();
    cancelBtn.destroy();
    delete todo.editInput;
    delete todo.saveBtn;
    delete todo.cancelBtn;

    todo.label = label;
    todo.editBtn = editBtn;
    todo.container.children(label, editBtn, todo.deleteBtn);
  }

  function handleCancel(todo, editInput, saveBtn, cancelBtn) {
    editInput.destroy();
    saveBtn.destroy();
    cancelBtn.destroy();
    delete todo.editInput;
    delete todo.saveBtn;
    delete todo.cancelBtn;

    const label = sdk.text().text(todo.text).className("todo-label");
    const editBtn = sdk
      .button()
      .text("Edit")
      .className("todo-edit-button")
      .on("click", () => handleEdit(todo));

    todo.label = label;
    todo.editBtn = editBtn;
    todo.container.children(label, editBtn, todo.deleteBtn);
  }

  function handleDelete(todo) {
    const idx = todos.indexOf(todo);
    if (idx !== -1) todos.splice(idx, 1);
    todoList.children(...todos.map((t) => t.container));
    todo.editInput?.destroy();
    todo.saveBtn?.destroy();
    todo.cancelBtn?.destroy();
    todo.label.destroy();
    todo.editBtn.destroy();
    todo.deleteBtn.destroy();
    todo.container.destroy();
  }

  ws.on("close", () => console.log("Client disconnected"));
});

console.log("WebSocket server running on ws://localhost:3001");

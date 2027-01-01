const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const { WebSocketServer } = require("ws");
const { SDK } = require("./sdk");

const DUPLICATE_EXIST_MESSAGE =
  "The task has existed, please check the todo list";
const EMPTY_ADD_MESSAGE = "Please enter a task";
const EMPTY_SAVE_MESSAGE = "Task text cannot be empty";
const EDIT_IN_USE_MESSAGE = "Another client is editing this task";

function loadTodos(dataFile) {
  try {
    const parsed = JSON.parse(fs.readFileSync(dataFile, "utf8"));
    if (Array.isArray(parsed)) {
      return parsed
        .filter((todo) => todo && typeof todo.id === "string" && typeof todo.text === "string")
        .map((todo) => ({ id: todo.id, text: todo.text }));
    }
  } catch (err) {
    if (err.code !== "ENOENT") console.error("Failed to load todos:", err.message);
  }
  return [];
}

function persistTodos(todos, dataFile) {
  const tmp = `${dataFile}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(todos, null, 2));
    fs.renameSync(tmp, dataFile);
  } catch (err) {
    console.error("Failed to save todos:", err.message);
  }
}

function createTodoServer({
  port = Number(process.env.PORT) || 3001,
  host = process.env.WS_HOST || "localhost",
  dataFile = path.join(__dirname, "todos.json"),
} = {}) {
  const todos = loadTodos(dataFile);
  const clients = new Set();

  const wss = new WebSocketServer({ port, host });
  wss.on("error", (err) => console.error("WebSocket server error:", err.message));
  wss.on("listening", () => {
    const addr = wss.address();
    console.log(`WebSocket server running on ws://${addr.address}:${addr.port}`);
  });

  function createTodoView(client, todo) {
    const { sdk } = client;
    const label = sdk.text().text(todo.text).className("todo-label");
    const editBtn = sdk
      .button()
      .text("Edit")
      .className("todo-edit-button")
      .on("click", () => handleEdit(client, todo));
    const deleteBtn = sdk
      .button()
      .text("Delete")
      .className("todo-delete-button")
      .on("click", () => handleDelete(client, todo));
    const container = sdk.container().className("todo-item");

    container.children(label, editBtn, deleteBtn);
    client.views.set(todo.id, {
      id: todo.id,
      text: todo.text,
      container,
      label,
      editBtn,
      deleteBtn,
    });
  }

  function syncTodoList(client) {
    client.todoList.children(...todos.map((todo) => client.views.get(todo.id).container));
  }

  function hasOtherEditor(client, todoId) {
    for (const c of clients) {
      if (c !== client && c.views.get(todoId)?.editInput) return true;
    }
    return false;
  }

  function handleAdd(client) {
    const text = client.currentInputValue.trim();
    if (!text) {
      client.sdk.notify(EMPTY_ADD_MESSAGE);
      return;
    }

    if (todos.some((todo) => todo.text === text)) {
      client.sdk.notify(DUPLICATE_EXIST_MESSAGE);
      return;
    }

    const todo = { id: randomUUID(), text };
    todos.push(todo);
    persistTodos(todos, dataFile);

    for (const c of clients) {
      createTodoView(c, todo);
      syncTodoList(c);
    }

    client.currentInputValue = "";
    client.input.update().value("").flush();
  }

  function handleEdit(client, todo) {
    const view = client.views.get(todo.id);
    if (!view || view.editInput) return;

    if (hasOtherEditor(client, todo.id)) {
      client.sdk.notify(EDIT_IN_USE_MESSAGE);
      return;
    }

    const editState = { value: todo.text };

    const editInput = client.sdk
      .input()
      .value(todo.text)
      .autoFocus(true)
      .label("Edit task")
      .className("todo-edit-input");
    const saveBtn = client.sdk
      .button()
      .text("Save")
      .className("todo-save-button");
    const cancelBtn = client.sdk
      .button()
      .text("Cancel")
      .className("todo-edit-button");

    editInput.submitId(saveBtn.id);
    editInput.on("change", (value) => {
      if (typeof value === "string") editState.value = value;
    });
    saveBtn.on("click", () =>
      handleSave(client, todo, editInput, saveBtn, cancelBtn, editState),
    );
    cancelBtn.on("click", () =>
      handleCancel(client, todo, editInput, saveBtn, cancelBtn),
    );

    // Replacing the children destroys the old label/edit button automatically.
    view.container.children(editInput, saveBtn, cancelBtn, view.deleteBtn);
    view.editInput = editInput;
    view.saveBtn = saveBtn;
    view.cancelBtn = cancelBtn;
    view.editState = editState;
  }

  function handleSave(client, todo, editInput, saveBtn, cancelBtn, editState) {
    const view = client.views.get(todo.id);
    if (!view || view.editInput !== editInput) return;

    const newText = editState.value.trim();
    if (!newText) {
      client.sdk.notify(EMPTY_SAVE_MESSAGE);
      return;
    }

    if (
      newText !== todo.text &&
      todos.some((item) => item.id !== todo.id && item.text === newText)
    ) {
      client.sdk.notify(DUPLICATE_EXIST_MESSAGE);
      return;
    }

    if (hasOtherEditor(client, todo.id)) {
      client.sdk.notify(EDIT_IN_USE_MESSAGE);
      return;
    }

    todo.text = newText;
    view.text = newText;
    persistTodos(todos, dataFile);

    const label = client.sdk.text().text(newText).className("todo-label");
    const editBtn = client.sdk
      .button()
      .text("Edit")
      .className("todo-edit-button")
      .autoFocus(true)
      .on("click", () => handleEdit(client, todo));

    // Replacing the children destroys the edit nodes automatically.
    view.container.children(label, editBtn, view.deleteBtn);
    view.label = label;
    view.editBtn = editBtn;
    delete view.editInput;
    delete view.saveBtn;
    delete view.cancelBtn;
    delete view.editState;

    for (const c of clients) {
      if (c === client) continue;
      const other = c.views.get(todo.id);
      if (!other) continue;
      if (other.editInput) {
        c.sdk.notify(EDIT_IN_USE_MESSAGE);
        continue;
      }
      other.text = newText;
      other.label.update().text(newText).flush();
    }
  }

  function handleCancel(client, todo, editInput, saveBtn, cancelBtn) {
    const view = client.views.get(todo.id);
    if (!view || view.editInput !== editInput) return;

    const label = client.sdk.text().text(todo.text).className("todo-label");
    const editBtn = client.sdk
      .button()
      .text("Edit")
      .className("todo-edit-button")
      .autoFocus(true)
      .on("click", () => handleEdit(client, todo));

    view.container.children(label, editBtn, view.deleteBtn);
    view.label = label;
    view.editBtn = editBtn;
    delete view.editInput;
    delete view.saveBtn;
    delete view.cancelBtn;
    delete view.editState;
  }

  function handleDelete(client, todo) {
    const idx = todos.indexOf(todo);
    if (idx === -1) return;
    todos.splice(idx, 1);
    persistTodos(todos, dataFile);

    for (const c of clients) {
      syncTodoList(c);
      c.views.delete(todo.id);
    }
  }

  function createClient(ws) {
    const sdk = new SDK(ws);

    const title = sdk.text().text("Todo List").className("todo-title");
    const input = sdk
      .input()
      .placeholder("What needs to be done?")
      .label("New task")
      .className("todo-input");
    const addButton = sdk
      .button()
      .text("Add")
      .className("todo-add-button");
    const inputRow = sdk.container().className("todo-input-row");
    const todoList = sdk.container().className("todo-list");
    const app = sdk.container().className("todo-app");

    const client = {
      ws,
      sdk,
      views: new Map(),
      currentInputValue: "",
      input,
      todoList,
    };

    input.submitId(addButton.id);
    input.on("change", (value) => {
      if (typeof value === "string") client.currentInputValue = value;
    });
    addButton.on("click", () => handleAdd(client));

    inputRow.children(input, addButton);
    app.children(title, inputRow, todoList);

    for (const todo of todos) createTodoView(client, todo);
    syncTodoList(client);

    clients.add(client);
    ws.on("close", () => {
      clients.delete(client);
      console.log("Client disconnected");
    });
  }

  wss.on("connection", (ws) => {
    console.log("Client connected");
    createClient(ws);
  });

  return {
    wss,
    todos,
    clients,
    close: (cb) => {
      for (const client of clients) client.ws.close();
      wss.close(cb);
    },
  };
}

if (require.main === module) {
  const server = createTodoServer();
  const shutdown = () => {
    server.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

module.exports = { createTodoServer };
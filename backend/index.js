const { WebSocketServer } = require("ws");
const { SDK } = require("./sdk");

const wss = new WebSocketServer({ port: 3001 });

const secondaryButton = {
  flexShrink: 0, height: "32px", padding: "0 10px", fontSize: "14px",
  borderRadius: "4px", cursor: "pointer", background: "#fff",
  border: "1px solid #d1d5db", color: "#4b5563",
};
const primaryButton = { ...secondaryButton, background: "#4f46e5", borderColor: "#4f46e5", color: "#fff" };
const dangerButton = { ...secondaryButton, borderColor: "#fecaca", color: "#dc2626" };

wss.on("connection", (ws) => {
  console.log("Client connected");

  const sdk = new SDK(ws);
  const todos = [];
  let currentInputValue = "";

  function button(text, style, onClick) {
    return sdk.button().text(text).style(style).on("click", onClick);
  }

  // --- Layout ---
  const title = sdk.text().text("Todo List").style({ fontSize: "24px", fontWeight: "bold", marginBottom: "16px", display: "block" });

  const input = sdk
    .input()
    .placeholder("What needs to be done?")
    .style({ flex: "1", minWidth: 0, padding: "8px", fontSize: "14px", border: "1px solid #ccc", borderRadius: "4px" })
    .on("change", (value) => { currentInputValue = value; });

  const addButton = button("Add", { ...primaryButton, height: "auto", padding: "0 16px" }, handleAdd);

  const inputRow = sdk.container().style({ display: "flex", gap: "8px", marginBottom: "16px" });
  const todoList = sdk.container().style({ display: "flex", flexDirection: "column", gap: "8px" });
  const app = sdk
    .container()
    .style({ padding: "32px clamp(12px, 4vw, 32px)", fontFamily: "sans-serif", maxWidth: "420px", margin: "40px auto" });

  inputRow.children(input, addButton);
  app.children(title, inputRow, todoList);

  // --- Handlers ---
  function handleAdd() {
    const text = currentInputValue.trim();
    if (!text) return;

    currentInputValue = "";
    input.update().value("").flush();

    const container = sdk
      .container()
      .style({ display: "flex", alignItems: "center", gap: "8px", padding: "10px", border: "1px solid #e5e7eb", borderRadius: "4px", background: "#fafafa" });

    const todo = { text, container, controls: [] };
    showTodo(todo);
    todos.push(todo);
    todoList.children(...todos.map((t) => t.container));
  }

  // Each row owns its controls. Detached nodes would otherwise render as roots.
  function replaceControls(todo, ...controls) {
    for (const control of todo.controls) control.destroy();
    todo.controls = controls;
    todo.container.children(...controls);
  }

  function showTodo(todo) {
    const label = sdk.text().text(todo.text).style({ flex: "1", minWidth: 0, overflowWrap: "anywhere" });
    replaceControls(
      todo,
      label,
      button("Edit", secondaryButton, () => handleEdit(todo)),
      button("Delete", dangerButton, () => handleDelete(todo))
    );
  }

  function handleEdit(todo) {
    let draft = todo.text;
    const editor = sdk
      .input()
      .value(draft)
      .style({ flex: "1", minWidth: 0, padding: "6px", fontSize: "14px", border: "1px solid #4f46e5", borderRadius: "4px" })
      .on("change", (value) => { draft = value; });

    replaceControls(
      todo,
      editor,
      button("Save", primaryButton, () => {
        todo.text = draft.trim() || todo.text;
        showTodo(todo);
      }),
      button("Cancel", secondaryButton, () => showTodo(todo))
    );
  }

  function handleDelete(todo) {
    const idx = todos.indexOf(todo);
    if (idx !== -1) todos.splice(idx, 1);
    todoList.children(...todos.map((t) => t.container));
    for (const control of todo.controls) control.destroy();
    todo.container.destroy();
  }

  ws.on("close", () => console.log("Client disconnected"));
});

console.log("WebSocket server running on ws://localhost:3001");

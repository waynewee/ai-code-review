# Important Code Qualities

## 1. Change Summary: Styles Moved from the Backend to a Less Stylesheet

The todo app previously defined all styling as inline style objects in the backend. Those objects were sent to the frontend through the SDK and applied as React `style` props. This change extracts the values into a Less stylesheet, replaces the inline styles with class names, and updates the SDK and frontend to use `className`.

Files changed:

- `backend/index.js` — replaced every `.style({...})` with `.className("todo-...")`, covering the initial layout and the dynamic add/edit/save paths.
- `backend/sdk.js` — replaced the `style()` method with `className()`, which sets the `className` prop sent to the client.
- `frontend/src/App.tsx` — the input, button, span, and container renderers now apply `className` instead of `style`.
- `frontend/src/index.less` — new stylesheet containing the extracted declarations and class definitions.
- `frontend/src/main.tsx` — imports `./index.less` so the styles are loaded.
- `frontend/package.json` — added `less` as a dev dependency so Vite can compile `.less` files.

Classes used: `todo-title`, `todo-input`, `todo-add-button`, `todo-input-row`, `todo-list`, `todo-app`, `todo-label`, `todo-edit-button`, `todo-delete-button`, `todo-item`, `todo-edit-input`, and `todo-save-button`. The edit and delete button classes intentionally share the same rules.

### Why the Original Organization Was Problematic

1. **Presentation was mixed with structure and behavior.** The backend described what the UI should contain and do, but also encoded visual details such as colors, font sizes, spacing, and layout. That couples the server/protocol to how the app looks.
2. **Style data was scattered and duplicated.** Values were spread across the initial layout, adding a todo, editing, and saving, and each one was serialized into the protocol. Updating a single visual decision could require editing multiple spots and risk missing one.
3. **Inline styles limit what you can express.** They cannot target `:hover`, `:focus`, `:disabled`, media queries, or other CSS selectors, and they offer no way to share rules between elements. The extracted values also could not use Less variables, mixins, or nesting.
4. **The protocol became coupled to presentation.** Every create message carried a full style object even though the styles were static. That increases payload size and makes the wire format depend on visual design details that may change independently of behavior.
5. **There was no single source of truth for the visual design.** Styles lived in JS objects rather than a reviewable stylesheet, so design changes required editing backend logic and the SDK surface.

### Why the New Approach Is Better

1. **Separation of concerns.** The backend and SDK now describe structure, content, events, and class names; presentation lives in `index.less`. Each layer has one responsibility.
2. **Single source of truth.** All rules for a class are in one stylesheet. Changing a color, spacing, or typography is a one-stop edit that applies consistently to every element using that class.
3. **Full CSS/Less capabilities.** The stylesheet can use pseudo-classes and media queries, and Less adds variables, mixins, and nesting. Inline styles cannot express these.
4. **Smaller, more stable protocol messages.** The backend sends a short class name instead of a style object. The wire format is less coupled to presentation and easier to evolve independently.
5. **Reusability and consistency.** Semantic class names such as `todo-add-button` and `todo-item` communicate intent and can be shared. Identical rules can be consolidated, as done for the edit and delete buttons.
6. **Better readability and maintainability.** `backend/index.js` reads as structure and behavior rather than long CSS property lists. Design changes no longer require touching backend logic or the SDK.
7. **Explicit build support.** Adding `less` to `frontend/package.json` makes the preprocessor requirement explicit, and Vite compiles the stylesheet during `yarn build`.

### Code Quality Takeaways

- Keep static presentation out of the server/protocol layer when it can live in a stylesheet.
- Prefer semantic class names over inline style objects for reusable, consistent UI.
- Centralize shared visual rules so changes have one place to happen.
- Declare build-tool requirements (such as `less`) in the project manifest.

### Trade-off

Class names are global in this small application. In a larger codebase, consider CSS Modules or another scoping strategy to avoid name collisions.

## 2. Change Summary: Todo Deduplication and Clearable Input

Added server-side duplicate validation for adding and editing todos, plus a clear button for inputs that contain text.

Files changed:

- `backend/index.js` — `handleAdd` checks the existing todo texts and sends a notification instead of adding a duplicate; `handleSave` rejects a new text that matches a different todo and leaves the todo unchanged. Deleting or editing the existing item so the text is free allows the operation to succeed.
- `backend/sdk.js` — added `notify(content)` to send a `notification` message to the client.
- `frontend/src/App.tsx` — handles `notification` messages with antd `messageApi.open({ type: "error", content })`; renders a `CloseCircleOutlined` clear icon when an input has a value. Clicking it clears the local value and sends a change event with an empty string so the backend input state is cleared too.
- `frontend/src/index.less` — styles for the input wrapper and positioned clear icon.
- `frontend/package.json` — `antd` and `@ant-design/icons` are declared and installed for the new UI.

Behavior:

- Adding a task that already exists shows an error message and does not add it.
- Deleting or renaming the existing task so the text is no longer present allows adding it again.
- Editing a task to match a different existing task fails and saves nothing; editing it to its own text or to unique text succeeds.
- The clear icon appears only when the input has a value and clears it immediately, syncing the change event to the backend.

### Why the Previous Approach Was Problematic

1. **No server-side uniqueness enforcement.** The backend accepted any text, so duplicates could be created and the client had no reliable way to know the full list at the moment of addition.
2. **No feedback for rejected actions.** The user could click Add and see no change, with no explanation of why.
3. **Manual input clearing was tedious.** There was no quick way to clear the field; users had to select all and delete or backspace repeatedly.
4. **Input state was only implicitly synchronized.** The frontend kept local text, but there was no explicit clear path that also updated the server-side input state used by Add.

### Why the New Approach Is Better

1. **Validation where the data lives.** The backend owns the todo list, so duplicate checks run against the authoritative state for both add and edit.
2. **Consistent rules.** The same uniqueness rule applies to adds and edits; edits exclude the task itself, so saving unchanged text is allowed.
3. **Immediate user feedback.** The backend sends a notification, and the frontend shows an antd error message, so the user understands why the action was rejected.
4. **Better input UX.** The clear icon appears only when needed, and clicking it clears the field and sends a change event to the backend, keeping client and server state aligned.
5. **Minimal protocol surface.** A generic `notification` message keeps the SDK/frontend reusable instead of adding a special add-only error channel.
6. **Safe failure semantics.** A rejected edit leaves the todo text and edit state untouched, so the user can correct the value without losing the current edit session.

### Code Quality Takeaways

- Enforce invariants on the server/owner of the data, not only in the UI.
- Give users clear feedback when an action is rejected.
- Keep input state synchronized between the frontend and the backend when the backend depends on it.
- Use a generic notification channel for one-off feedback rather than bloating the component protocol.

### Trade-off

The notification uses a new protocol message type, which requires both sides to understand it. For a larger app, a dedicated notification channel or a shared error contract may be cleaner than ad-hoc message types.
## 3. Change Summary: Add Input Clearing, Edit Cancel, and Enter Submission

Fixed Add so the input is cleared after a successful add, preventing subsequent Add clicks from doing nothing. Added a Cancel button during edit that restores the todo to its previous state. Added Enter-key submission for every input: the main input triggers Add and an edit input triggers Save.

Files changed:
- `backend/index.js` — `handleAdd` clears `currentInputValue` and updates the input value to empty; `handleEdit` creates a Cancel button; `handleSave` and `handleCancel` destroy it; `handleCancel` restores label/edit button without changing text.
- `frontend/src/App.tsx` — `InputNode` is now a `forwardRef` component exposing `handleClear` through `useImperativeHandle`; the Add button calls that ref instead of manipulating the DOM directly. `InputNode` also handles Enter by calling an `onEnter` callback. `ServerNode` passes the owning parent so it can find the sibling `Add` or `Save` button and trigger that button's click.
- `frontend/src/index.less` — styles for `todo-cancel-button` (shares edit/delete button rules).

Behavior:
- After adding a todo, the input field is cleared and server state reset.
- Editing shows Save and Cancel; Cancel restores original label and Edit button.
- Delete cleans up cancel button too.
- Pressing Enter in the main input clicks Add; pressing Enter in an edit input clicks Save.

### Why the Previous Approach Was Problematic
1. Input not cleared caused state mismatch and unresponsive Add.
2. Edit had no way to abort, forcing save or delete.
3. There was no keyboard submission, so users had to click the button after typing.

### Why the New Approach Is Better
1. Clearing keeps client/server input state aligned.
2. Cancel restores previous UI and data without side effects.
3. Enter reuses the existing button handlers, so submission logic stays in one place on the server.
4. Exposing `handleClear` through a ref keeps the input controlled and avoids direct DOM mutation that could desynchronize React state.

### Code Quality Takeaways
- Reset transient input state after successful actions.
- Provide reversible edit flows.
- Map keyboard shortcuts to existing server-driven actions instead of duplicating behavior.
- Use imperative handles only where a child must expose an action to a parent, and keep data flow otherwise controlled.

### Trade-off
- Cancel recreates nodes, increasing churn.
- Enter submission relies on the input's parent containing an Add or Save button; more complex layouts would need explicit submission wiring.
- Ref-based imperative APIs add indirection compared with declarative props.

## 4. Change Summary: Input Focus After Add and Edit Inputs Auto-Focus

Added focus management so the main input regains focus after clicking Add whether the add succeeds or fails, and the edit input receives focus automatically when it appears.

Files changed:

- `backend/index.js` — `handleEdit` marks the new edit input with `autoFocus(true)` so the SDK sends the prop to the client.
- `backend/sdk.js` — added `autoFocus(val)` to `Input` so the attribute can be set through the SDK.
- `frontend/src/App.tsx` — `InputHandle` now exposes `focus`; `InputNode` attaches a ref to the underlying `<input>` and passes the `autoFocus` prop through; the Add button handler calls `inputRef.current?.focus()` after submitting the click, before the conditional clear.

Behavior:

- After clicking Add, focus returns to the main input whether the todo was added, rejected as a duplicate, or the input was empty.
- When Edit is clicked, the edit input is created with `autoFocus` and receives focus as soon as it mounts; Save and Cancel leave the edit input as the focused control.

### Why the Previous Approach Was Problematic

1. Clicking Add moved focus to the button, so the user had to click or tab back into the input to type the next todo; a failed add left focus on the button with no clear next step.
2. Editing required a second click or tab to reach the edit input, slowing the edit flow and making keyboard editing less direct.

### Why the New Approach Is Better

1. Returning focus keeps the add loop continuous: the user can type the next todo immediately after Add, whether the add succeeded or failed.
2. `autoFocus` on the edit input makes editing reachable by keyboard and removes an extra click.
3. Focus is wired through the existing imperative handle and SDK props, keeping it close to the server-driven data flow instead of adding a parallel focus channel.

### Code Quality Takeaways

- Preserve focus after actions that clear or validate input, since focus loss is a common source of friction.
- Use declarative mount-time focus (`autoFocus`) when the focused element is newly created, and imperative focus when focus must be restored after an action.
- Keep focus management separate from validation and business logic.

### Trade-off

- The main input is focused immediately on click rather than after the server responds; if a future change remounts the input, focus would need re-application.
- `autoFocus` only fires when the edit input mounts; the current edit flow destroys and recreates the input each time, so this is sufficient, but reusing a persistent input would need an explicit focus effect.

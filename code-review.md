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

## 5. Full Project Review: Findings, Fixes, and Remaining Recommendations

Scope: `backend/index.js`, `backend/sdk.js`, `frontend/src/App.tsx`, `frontend/src/index.less`, `frontend/index.html`, `frontend/tsconfig.json`, both `package.json` files, and the build/test setup. `yarn build` passes and the todo flow works; `tsc --noEmit --skipLibCheck` passes; there is no test or lint script. The working tree is clean with four substantial commits.

### 5.1 High-priority defects

**P0-1. Todo state is ephemeral and isolated per WebSocket connection** (`backend/index.js:10`, `frontend/src/App.tsx:48-93`)

- Finding: `todos` is declared inside `wss.on("connection")`, so every connection gets an empty list. Verified with two clients: adding `shared test` on one leaves the other with zero todos. Refreshing, reconnecting, or restarting the server loses all todos, and multiple tabs do not sync.
- Impact: the app is not a persistent or shared todo list; data loss is user-visible, and per-connection state makes cross-client rules and reconnection/resync difficult.
- Plan: move state to a central store (in-memory session/room store or a database) keyed by an explicit session/room id; broadcast updates to subscribers (or send per-client deltas) and send a full snapshot on connect. If the assignment intends a single-session PoC, document it as a limitation and add an explicit session id plus persistence instead of silent per-connection state. Add frontend reconnect with backoff and a snapshot/resync protocol.

**P0-2. Client/server duplicate and clear logic are duplicated and can desync; empty adds/edits give unclear feedback** (`frontend/src/App.tsx:156-165, 208-210, 233-239`; `backend/index.js:43-51, 110`)

- Finding: the client independently detects duplicates and clears the input on Add/Enter, while the server also clears on success (`backend/index.js:50-51`). The client can therefore clear based on a stale tree or a rule that differs from the server. Verified: saving a whitespace-only edit leaves the label unchanged (`editState.value.trim() || todo.text`, `backend/index.js:110`), so the edit input's clear icon appears to do nothing on Save. Empty Add returns silently (`backend/index.js:43`).
- Impact: confusing UX, hidden validation rules, and possible client/server state mismatch.
- Plan: make the server the single source of truth. Remove the client duplicate check/clear and let the server's value update clear the input, or return an explicit ack/result and clear only on success. Add notifications for empty Add ("Please enter a task") and whitespace-only save ("Task text cannot be empty"); either disallow empty saves and stay in edit mode or define a different explicit action (for example, delete). Centralize submit logic so Enter and button clicks share one path.

**P0-3. Accessibility and focus gaps** (`frontend/src/App.tsx:125-150`; `frontend/src/index.less`)

- Finding: the clear icon is an icon element with `onClick`/`aria-label` but no `role`, `tabIndex`, or keyboard handler, so keyboard and screen-reader users cannot activate it. Inputs have only placeholders, not labels. Focus is lost after Save/Cancel because the edit nodes are destroyed and nothing receives focus. CSS has no `:focus-visible`, hover, or disabled styles, and the clear icon has a small hit area.
- Impact: WCAG keyboard/screen-reader issues and lost focus after editing.
- Plan: render the clear action as a real `<button type="button">` containing the icon, with an aria-label and adequate padding/target size; add labels (visually hidden or `aria-label`) for the main and edit inputs; after Save/Cancel, refocus the new Edit button or the main input via an explicit focus request; add `:focus-visible`, hover, and disabled styles; verify that validation messages are announced (antd `message` is usually live, but confirm).

**P1-1. Typecheck/build gate is unreliable; there are no tests or lint** (`frontend/package.json`, `frontend/tsconfig.json`)

- Finding: `tsc --noEmit` fails on dependency type errors: antd 6.7.5 types reference React 19 APIs (`ActionDispatch`, `FragmentInstance`) while the project uses React 18.3.1 and `@types/react` 18.3.33. antd's peer range allows React 18, so this is a types/runtime compatibility gap. There are no `typecheck`, lint, or test scripts; `vite build` uses esbuild and does not typecheck. `tsc --noEmit --skipLibCheck` passes.
- Impact: CI/typecheck can produce false failures or be skipped; app type errors can hide behind dependency noise; there is no regression safety net.
- Plan: add a `typecheck` script and set `skipLibCheck: true` (or align antd/React types/versions after verifying runtime support); add ESLint/Prettier; add tests for SDK batching/ordering, backend handlers (duplicate/edit/cancel/delete/empty/long input), and frontend tree/update logic; optionally add a Playwright smoke test for add/edit/delete/focus. Remove the unused default `React` import in `App.tsx:1` if enabling no-unused-vars.

**P1-2. SDK lifecycle/flush robustness and protocol fragility** (`backend/sdk.js:39-51, 86-93, 165-210`; `backend/index.js:73-160`)

- Finding: `destroy()` removes the component from the registry but not from `_pendingCreates`, so a not-yet-created component can be sent as a create then a destroy. `children()` replacement does not destroy removed children, so stale nodes/handlers can remain registered unless callers manually destroy them (the todo code does this manually, which is error-prone). `_flush` has no try/finally, so a throwing callback can leave `_batchBuffer` non-null and `_flushScheduled` false, potentially wedging or dropping messages; the final batch send does not check `readyState`. The protocol has no schema/version, and `kind` uses the class name, so renaming a class breaks the client. Event names/payloads are not validated.
- Impact: edge-case leaks/wasted messages, possible protocol wedge, and a brittle refactor surface.
- Plan: track destroyed state and filter pending creates; add a `replaceChildren` helper that diffs and destroys removed children (or require explicit destruction and document it); wrap `_flush` in try/finally with safe error handling and `readyState` checks; add a protocol version/schema and an explicit `type` instead of `constructor.name`; validate message shapes and event names; add unit tests for batching, ordering, destroy, and replace.

**P1-3. Frontend transport and input handling are fragile** (`frontend/src/App.tsx:39-57, 99-154, 198-214`)

- Finding: `JSON.parse(e.data)` has no try/catch, so malformed messages throw in the socket handler. Unknown message types and updates for unknown ids are silently ignored. `sendEvent` does not check `readyState`, so sending after close can throw or drop. There is no connected/error state or reconnect; the UI shows "Waiting for server..." only when the tree is empty and can show stale data after a server restart. `InputNode` syncs local state from `node.props.value` in an effect, which can clobber in-progress typing if the server pushes a value. Enter handling scans the immediate parent's children for a button labeled "Add"/"Save" (`App.tsx:198-214`) and duplicates the Add button's focus/clear logic, so layout/text changes break it and behavior can drift.
- Impact: unhandled malformed messages, silent failures, stale UI, possible lost keystrokes in edge cases, and brittle submit wiring.
- Plan: wrap parsing in try/catch with schema validation and logging; track connection status and auto-reconnect with backoff plus snapshot resync; guard `sendEvent` by `readyState` (queue or no-op with a status); separate remote value sync from local typing (track the last remote value or use an uncontrolled input with explicit sync) and reduce reliance on the backend `currentInputValue` side-channel; replace the parent scan with an explicit submit target (for example, the input declares its submit button id or a form `onSubmit`) and one shared submit handler.

**P2-1. Security and operational limits** (`backend/index.js:4, 23-25, 41-51, 132-142`)

- Finding: the WebSocket server binds all interfaces (`port: 3001` with no host), has no origin allowlist or authentication, no max payload/connection/rate limits, and no text length limit. It trusts client event ids/names and payloads; a non-string change payload can make `currentInputValue` non-string and `.trim()` throw (`backend/index.js:23-25, 42`). There is no heartbeat or graceful shutdown. The frontend hardcodes `ws://localhost:3001`, which would be mixed content/blocked under HTTPS.
- Impact: if exposed beyond localhost, unauthorized clients can invoke handlers and modify state; resource exhaustion is possible; malformed payloads can crash handlers; deployment is friction-prone.
- Plan: bind to `127.0.0.1` by default (configurable), add an origin allowlist and authentication if multi-user, validate string payloads and max lengths, set `maxPayload`/connection limits/rate limits, add heartbeat and SIGTERM handling, use `wss://`/HTTPS with an env-based WS URL in production, and serve the built frontend from the backend or a reverse proxy on one origin. Document the trust boundary for the local PoC.

**P2-2. Scale/performance and UX polish** (`frontend/src/App.tsx:156-165, 167-296`; `frontend/src/index.less`; `frontend/index.html`)

- Finding: every tree update re-renders the whole tree; `ServerNode` is not memoized; root computation and duplicate scans are O(n) per render/action; there is no virtualization. This is fine for a PoC but not for large lists. Long todo text can overflow without wrapping; `index.html` has no viewport meta; there is no responsive spacing; there are no hover/focus/disabled styles; the clear icon hit area is small.
- Impact: jank/memory growth at scale, layout overflow on narrow screens, and weaker usability/accessibility.
- Plan: memoize/segment rendering or move to a store with selective updates, virtualize the list for large n, maintain a Set/Map of todo texts for duplicate checks (or rely on the server), add `overflow-wrap: anywhere`/ellipsis, a viewport meta, responsive spacing, and consistent focus/hover/disabled styles. Measure before optimizing.

**P2-3. Observability and tests** (all)

- Finding: there are no tests; malformed frontend messages and unknown ids are silent; backend parse errors are logged but handler errors lack context; only `console.log` is used for connect/disconnect.
- Impact: harder debugging and regression testing; silent failures.
- Plan: add unit/integration tests (SDK batching, backend handlers, frontend reducer), structured logging with context, and surface/log unexpected messages; consider a health endpoint and connection metrics.

### 5.2 What is already good

- Clear separation of presentation (Less), structure/behavior (backend), and rendering (React), with semantic classes instead of inline styles.
- Server-side duplicate validation for add/save; atomic batching of creates/updates/destroys so the client does not render intermediate trees; focus handling for Add/Edit; clean git history with four substantial commits; build passes.

### 5.3 Recommended order

1. P0-1 state/session plus reconnect/resync (biggest functional gap; decide PoC versus persistent/shared).
2. P0-2 single source of truth for input value/duplicate/clear plus explicit empty-add/empty-edit feedback.
3. P0-3 accessibility (clear button, labels, focus return) and P1-1 typecheck/test scripts.
4. P1-2 SDK lifecycle/flush/protocol schema and P1-3 transport/input robustness.
5. P2 performance/UX/security/config hardening as the app grows.

Each item is independently testable. P0-1 and P0-2 change the data/behavior model, so they deserve their own commits and notes here. If the goal is only the assignment PoC, P0-1 can be documented as a known limitation instead of refactored.

# Code Review

## Qualities that matter most here
1. **Protocol ordering and atomicity**—the client trusts the message stream; children must exist before parents reference them, and one event cycle goes out as one batch.
2. **Lifecycle correctness**—components move through create → update → destroy; API calls made outside the assumed stage were where the bugs were.
3. **Accessibility**—the server names the controls, and the client maps props to ARIA attributes and focus.

## Issues and fixes

### 1. `update()` discarded earlier buffered props
A second `update()` before `flush()` reset the buffer, losing props set in between. Fix: `Component.update()` only opens a buffer when none is open, so repeated calls accumulate into one diff.

### 2. Handlers registered after create never fired on the client
The client only emits events listed in the `create` message, so a late `on()` was never announced. Fix: `Component.on()` sends an `events` message with the full list through `_scheduleCallback()`; `useServerUI()` replaces the node's `events` array.

### 3. Accessibility and focus in edit mode
Buttons had no row context, inputs relied on placeholder only, and the edit input was not focused. Fix: `Component.ariaLabel()` and `Input.label()` are forwarded as `aria-label` in `ServerNode()` and `InputNode()`; `Input.autoFocus()` focuses the input on mount; `handleAdd()`, `handleEdit()` and `handleSave()` set and keep labels in sync.

Trade-offs:
- Labels use `aria-label` only; there is no visible `<label>` element.
- `autoFocus` is mount-time only; refocusing an existing input would need a dedicated message.

## Follow-ups (not implemented)
1. **`destroy()` keeps handlers and references.** It removes the component from `_registry` but leaves `_eventHandlers`, `_children`, `_props` and `sdk` intact, leaking closures while app code holds the object.
2. **`_batchBuffer` is uninitialised before the first flush.** `SDK._send()` checks `_batchBuffer !== null`; before `SDK._flush()` runs it is `undefined`, so such a send throws on `.push`.
3. **No automated tests.** The fixes were verified with throwaway fake-WebSocket and real-backend scripts; these should become proper tests.

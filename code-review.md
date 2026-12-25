# Code Review Report — Server-Driven UI SDK

---

## 1. Overview

SDUI SDK + Todo PoC: `backend/sdk.js` (SDK core), `backend/index.js` (Todo app),
`frontend/App.tsx` (client renderer). This review focuses on **SDK design quality**
(wire contract, lifecycle, robustness, maintainability), not on Todo business logic.
Found 4 P0, 6 P1, 6 P2 directions. Three commits fix P0/P1; P2 is documented as directions.

---

## 2. Issue Summary

### 2.1 Issues addressed by the three commits

| Priority | Issue | Status | Commit |
|---|---|---|---|
| P0-1 | `destroy()` doesn't cascade, doesn't detach from parent, isn't idempotent; post-destroy ops silently diverge | ✅ Fixed | Commit 1 |
| P0-2 | `kind` relies on `constructor.name`; client uses if-chain; unknown kind silently `return null` | ✅ Fixed | Commit 2 |
| P0-3 | Events fire-and-forget: no `readyState` check, handler errors swallowed, no error channel | ✅ Fixed | Commit 3 |
| P0-4 | `useEffect` cleanup doesn't clear `nodes` or unbind `onmessage`; HMR/reconnect renders duplicate UI trees | ✅ Fixed | Commit 3 |
| P1-1 | Nested `update()` silently drops buffered props | ✅ Fixed | Commit 1 |
| P1-2 | `_batchBuffer` not explicitly initialized in constructor | ✅ Fixed | Commit 1 |
| P1-3 | No component registry; adding a component requires editing SDK internals | ✅ Fixed | Commit 2 |
| P1-4 | Hardcoded port / WS URL / token | ✅ Fixed | Commit 3 |
| P1-5 | No try/catch around `JSON.parse` (both sides); no message size limit | ✅ Fixed | Commit 3 |
| P1-6 | `InputNode` casts with `as string`; no server-side input validation | ✅ Fixed | Commit 2 (client) + Commit 3 (server) |

### 2.2 Deferred improvements (P2 — by direction)

| Direction | Problem | Suggested Approach |
|---|---|---|
| **Protocol Extension** | Full-replace list updates; no event ack/retry; no shared schema validation | Keyed-diff primitives; event `eventId` + ack/retry; shared zod/json-schema |
| **Connection & Session** | UI dead after disconnect; server state lost; no registry cleanup on close; loose size cap | Reconnect + session id + resync; `registry.clear()` on close; `WebSocketServer({ maxPayload })` |
| **Config & Extensibility** | Duplicated styles; composition boilerplate; no theme/design tokens; no README/protocol doc | `theme/styles` constants (not external config); server-side composite components; server-emitted theme tokens; README/protocol/catalog |
| **API Semantics & Call Constraints** | `flush()` not batched; forgotten `flush()` undetected; StrictMode/HMR multi-instance | Document flush constraints + `_created` guard or route into batch; `batch(fn)` or timeout warn; optional StrictMode removal |
| **Performance** | Full `Map` copy per message; O(n) `roots` per render | Incremental node-table updates; incremental `roots` (server-emitted or client parent index) |
| **Observability & Error UI** | Scattered logs, no level/switch; no unified error handling; errors not user-visible; no tests | Unified `logger`; unified `errorHandler`; `ErrorUIProvider` toast; route `console.*`; add tests |

---

## 3. Fixed Issues

### 3.1 Commit 1 — Lifecycle Hardening 

#### 3.1.1 `destroy()` lifecycle defects (P0-1)

**Symptom.** `destroy()` only deleted from `_registry` and emitted `destroy` — no cascade, no parent detach, not idempotent; post-destroy ops silently diverged.

**Fix.** Added `_destroyed` flag + `_parentOf` reverse index; `destroy()` is idempotent, cascades to children, detaches from parent's `_children` (same-batch `children` update); `_assertAlive` guard on `_setProp/on/children/update/flush` throws (`evt=sdk.destroyed_component_op`); `_dispatch` silent if destroyed.

**Verified.** Manual full flow; delete-in-edit-state; `_registry.size` baseline; duplicate destroy no-op; post-destroy `update()` throws.

#### 3.1.2 Nested `update()` silently drops buffered props (P1-1)

**Symptom.** Second `update()` reset `_updatePending` to `{}` — silently discarded buffered props.

**Fix.** `update()` throws (`evt=sdk.nested_update`) when `_updatePending !== null`.

**Verified.** Nested `update()` throws; normal `update().value(...).flush()` works.

#### 3.1.3 `_batchBuffer` implicit initialization (P1-2)

**Symptom.** `_batchBuffer` was `undefined` in the constructor; `_send`'s `!== null` check would crash on `undefined.push` in any out-of-flush path.

**Fix.** Explicitly `this._batchBuffer = null` in the constructor.

**Verified.** Full flow passes; no crash.

#### 3.1.4 Simplify redundant manual destroys in `handleDelete` (companion to P0-1)

**Symptom.** `handleDelete` manually destroyed 6 children; redundant after cascade, misleads readers, adds maintenance burden.

**Fix.** Reduced to `todoList.children(...)` + `todo.container.destroy()`. `handleEdit`/`handleSave` destroys cannot be simplified (parent-alive, replace-children scenario).

**Verified.** Delete in normal/edit state; sibling rows functional.

---

### 3.2 Commit 2 — Explicit Component Protocol 

#### 3.2.1 `kind` implicit contract → explicit static kind (P0-2 ①)

**Symptom.** `_sendCreate()` emitted `kind: this.constructor.name` — renames/minification break the wire contract.

**Fix.** `static kind` on each component class; `_sendCreate()` emits `this.constructor.kind`.

**Verified.** Rename class → wire `kind` stays `"Button"`.

#### 3.2.2 Client if-chain → data-driven RENDERERS (P0-2 ②)

**Symptom.** `ServerNode` dispatched with `if (kind === "Button") ...`; adding a component required editing control flow.

**Fix.** `RENDERERS: Record<string, Renderer>` table in `renderers.tsx`; `ServerNode` looks up `RENDERERS[kind]`.

**Verified.** Full flow; adding a component only touches the table.

#### 3.2.3 Unknown kind → graceful fallback (P0-2 ③)

**Symptom.** Unknown kind fell through to `return null` — silently disappeared.

**Fix.** `logger.warn` (`evt=sdk-client.unknown_kind`) + visible red-dashed box (`data-unknown-kind`) + renders `children`.

**Verified.** DevTools-injected unknown kind shows fallback; rest of UI intact.

#### 3.2.4 Component registry + startup validation (P1-3)

**Symptom.** No registry; adding a component required editing SDK internals; no kind validation.

**Fix.** `SDK._componentKinds` map; `registerComponent(Class)` validates exists / string / unique (fail fast); `create(Class)` validates registration; factories route through `create()`. `index.js` untouched.

**Verified.** Duplicate kind throws at startup; unregistered `create()` throws; full flow passes.

#### 3.2.5 Defensive `InputNode.value` read (P1-6, client side)

**Symptom.** `as string` cast only guarded null/undefined; non-string values passed to `<input value>`.

**Fix.** `typeof rawValue === "string" ? rawValue : ""`; `useEffect` depends on normalized `serverValue`.

**Verified.** `npx tsc --noEmit` passes.

#### 3.2.6 Structure

- Extracted `RENDERERS`, `RendererProps`/`Renderer`, `InputNode` into `frontend/renderers.tsx`; `App.tsx` keeps connection + root rendering.
- `NodeData.kind` widened to `string`.

**Verified.** Full flow after split.

---

### 3.3 Commit 3 — Runtime Robustness & Config Externalization 

#### 3.3.1 Event error boundaries (P0-3)

**Symptom.** `sendEvent` didn't check `readyState` (WS `send` throws when CLOSED); server's outer try/catch swallowed handler exceptions with a misleading "Failed to parse" log; no error channel.

**Fix.** Client `sendEvent`: `readyState === OPEN` check + try/catch. Server entry: `toString("utf8")`, `JSON.parse` try/catch (`sdk.bad_json`), 64KB cap (`sdk.msg_too_large`), unknown component (`sdk.event_unknown_component`). `_dispatch`: unhandled event warn (`sdk.unhandled_event`); handler try/catch (`sdk.event_handler_error`) + emit `{type:"error"}`. Client `onmessage`: parse try/catch (`sdk-client.bad_server_message`) + handle `{type:"error"}` (`sdk-client.server_error`).

**Verified.** Stop backend → click Add/Delete → no crash, disconnected notice, warn. Bad JSON / oversized / handler throw → structured logs, UI intact.

#### 3.3.2 Connection lifecycle cleanup (P0-4)

**Symptom.** Cleanup only `ws.close()` — didn't unbind `onmessage` or clear `nodes`. HMR/reconnect created fresh server trees; old trees stayed in `nodes`; `roots` treated every `app` as a root → duplicate Todo Lists.

**Fix.** Cleanup unbinds `onmessage/onopen/onclose`, `ws.close()`, `setNodes(new Map())`, `setConnected(false)`. `useServerUI` exposes `connected`; App renders disconnected notice. Optional `translate="no"`.

**Verified.** Save UI code (HMR) → only ONE Todo List.

#### 3.3.3 Config externalization (P1-4)

**Symptom.** Hardcoded port `3001` and `ws://localhost:3001`.

**Fix.** `process.env.PORT ?? 3001`; `import.meta.env.VITE_WS_URL ?? "ws://localhost:3001"`. (No token found.)

**Verified.** `PORT=3002` + `VITE_WS_URL=ws://localhost:3002` connects; default fallback unchanged.

#### 3.3.4 Server-side input validation (P1-6, server side)

**Symptom.** `handleAdd`/`handleEdit`/`handleSave` trusted payloads without type/length checks.

**Fix.** `typeof === "string"` check (warn on mismatch) + length cap 500 (warn); empty input is normal (no log).

**Verified.** Non-string payload rejected with warn; long input capped.

#### 3.3.5 Bug found during verification — input not cleared after Add

**Symptom.** Typing `"1"` → Add left `"1"` in the field. Root cause: `handleChange` only updated `currentInputValue`; `_props.value` stayed `undefined`. Commit 2's `InputNode` changed the `useEffect` dependency from raw `node.props.value` to normalized `serverValue` — on Add, `rawValue` went `undefined → ""` but `serverValue` stayed `"" → ""`, so the dependency didn't change and `setLocalValue("")` never ran.

**Fix.** `handleChange` calls `input.update().value(value).flush()`; on Add, `serverValue` transitions `"1" → ""` and the effect fires.

**Verified.** Type `"1"` → Add → input clears, new todo appears.

---

## 4. Verification

**Commit 1**
- [ ] Manual full flow (add/edit/save/delete) passes
- [ ] Delete-in-edit-state works
- [ ] `_registry.size` returns to baseline after delete
- [ ] Duplicate destroy is idempotent
- [ ] Post-destroy `update()` throws

**Commit 2**
- [ ] Full flow passes; WS `create` carries `static kind`
- [ ] Rename class → `kind` stays `"Button"`
- [ ] Unknown kind → red fallback + warn, UI intact
- [ ] Duplicate kind throws at startup; unregistered `create()` throws
- [ ] `npx tsc --noEmit` passes

**Commit 3**
- [ ] Full flow passes; no `[sdk]`/`sdk-client` warnings
- [ ] Stop backend → click Add/Delete → no crash, disconnected notice
- [ ] Bad JSON / oversized message / handler throw → structured logs, UI intact
- [ ] Save UI code (HMR) → only ONE Todo List
- [ ] `PORT=3002` + `VITE_WS_URL=ws://localhost:3002` connects
- [ ] Type `"1"` → Add → input clears

---

## 5. Monitoring

| `evt` | Trigger | Meaning |
|---|---|---|
| `sdk.destroyed_component_op` | `_assertAlive` | Operating on a destroyed component |
| `sdk.nested_update` | `update()` | Nested `update()` buffer-loss risk |
| `sdk.bad_json` | message entry | Malformed client message |
| `sdk.msg_too_large` | message entry | Message exceeded 64KB |
| `sdk.event_handler_error` | `_dispatch` | Event handler threw |
| `sdk.unhandled_event` | `_dispatch` | Event has no registered handler |
| `sdk.event_unknown_component` | message entry | Event for unknown component id |
| `sdk-client.send_not_open` | `sendEvent` | Send attempted while WS not OPEN |
| `sdk-client.bad_server_message` | `ws.onmessage` | Malformed server message |
| `sdk-client.server_error` | `ws.onmessage` | Server reported an event error |

**Reconciliation metric**: `sdk._registry.size` vs client `nodes.size` should match in steady state.
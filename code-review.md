# Important Code Qualities

List the code qualities you find to be most important here.

# Code Review Report

---

## 1. Overview

This project is a Server-Driven UI (SDUI) SDK plus a Todo PoC:

- `backend/sdk.js` — SDK core (Component base, built-in components, SDK transport/batching)
- `backend/index.js` — Todo app (business logic consuming the SDK)
- `frontend/App.tsx` — client renderer (WS client + recursive rendering of server-driven nodes)

This review focuses on **SDK design quality** (wire contract, lifecycle, robustness,
maintainability), not on the Todo app's business logic. I found 4 P0 issues, 6 P1 issues,
and 4 P2 improvement areas.

---

## 2. Issue Summary

### 2.1 Issues addressed by the three commits

| Priority | Issue | Status | Commit |
|---|---|---|---|
| P0-1 | `destroy()` doesn't cascade, doesn't detach from parent, isn't idempotent; post-destroy ops silently diverge | ✅ Fixed | Commit 1 |
| P0-2 | `kind` relies on `constructor.name` (implicit contract); client uses if-chain; unknown kind silently `return null` | ✅ Fixed | Commit 2 |
| P0-3 | Events are fire-and-forget: no `readyState` check, handler errors swallowed, no error channel | ⏳ Pending |
| P0-4 | Frontend `useEffect` cleanup doesn't clear `nodes` or unbind `onmessage`; HMR/reconnect renders duplicate UI trees | ⏳ Pending |
| P1-1 | Nested `update()` silently drops buffered props | ✅ Fixed | Commit 1 |
| P1-2 | `_batchBuffer` not explicitly initialized in constructor (implicit invariant) | ✅ Fixed | Commit 1 |
| P1-3 | No component registry; adding a component requires editing SDK internals | ✅ Fixed | Commit 2 |
| P1-4 | Hardcoded port / WS URL / token | ⏳ Pending |
| P1-5 | No try/catch around `JSON.parse` (both sides); no message size limit | ⏳ Pending | 
| P1-6 | `InputNode` casts with `as string`; no server-side input validation |  🟡 Partially fixed | Commit 2 (client side)

### 2.2 Deferred improvements (P2, not in this round)

| Priority | Issue | Status | Note |
|---|---|---|---|
| P2-1 | Missing keyed list diff / conditional rendering primitives → manual destroy+recreate in `index.js` | 📄 Deferred | Needs protocol + render-model change |
| P2-2 | Client full `Map` copy per message + O(n) `roots` computation per render | 📄 Deferred | Needs data-model/transport change |
| P2-3 | No reconnect/state recovery, no event ack, no schema validation, no tests, no README | 📄 Deferred | Engineering-maturity gaps |
| P2-4 | Atomicity trade-off between `batch` and out-of-flush `_send` undocumented | 📄 Deferred | Needs contract documentation / design decision |

---

## 3. Fixed Issues

### Commit 1 — Lifecycle Hardening 

#### 3.1 `destroy()` lifecycle defects (P0-1)

#### 3.2 Nested `update()` silently drops buffered props (P1-1)

#### 3.3 `_batchBuffer` implicit initialization (P1-2)

#### 3.4 Simplify redundant manual destroys in `handleDelete` (companion to P0-1)



### Commit 2 — Explicit Component Protocol 

#### 2.1 `kind` implicit contract → explicit static kind (P0-2 ①)

#### 2.2 Client if-chain → data-driven RENDERERS (P0-2 ②)

#### 2.3 Unknown kind → graceful fallback (P0-2 ③)

#### 2.4 Component registry + startup validation (P1-3)

#### 2.5 Defensive `InputNode.value` read (P1-6, client side)

#### 2.6 Structure

- Extracted `RENDERERS`, `RendererProps`/`Renderer` types, and `InputNode` into `frontend/renderers.tsx`; `App.tsx` keeps connection + root rendering.
- `NodeData.kind` widened to `string`.

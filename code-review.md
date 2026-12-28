# Important Code Qualities

The SDK should let an application describe one UI change without managing WebSocket timing or losing a user's draft. I kept the public builder API and focused on message ordering, component lifetimes and input consistency.

## What changed

### 1. Send related changes together

Add used to clear the input and insert the row in separate frames. An early `flush()` could also write to an uninitialized buffer.

In `backend/sdk.js`, `flush()` commits props locally. A new component includes them in its create message. For existing components, the SDK queues changes until the next microtask. It sends creates child-first, followed by queued mutations in call order. React can apply the frame in one state update. Since serialization now happens later, `style()` copies flat CSS properties before the caller can reuse the object.

### 2. Keep destroyed components out of pending updates

Editing a row and then deleting it used to send duplicate removals for the label and Edit button. Now the first `destroy()` unregisters the component immediately. Late events and repeated calls have no effect. If creation is pending, the SDK cancels it. Otherwise it sends one removal.

At flush time the SDK drops stale mutations and filters removed IDs from outgoing child lists. The app still owns detachment and cleanup. Recursive destruction would require a clear rule for shared children.

### 3. Apply repeated resets without losing newer input

After two Adds, React saw the same empty string twice and skipped the second reset. A delayed reset could also hide a newer draft that the next Add would still submit.

Each input numbers its changes. The SDK captures the optional `editId` when writing a value. Handlers still receive strings. React tracks each explicit value patch separately, ignores replies for older edits and leaves drafts alone on style changes.

This assumes synchronous handlers and a stable input mount. Legacy messages without IDs cannot distinguish stale replies. Async handlers would need the ID of the edit that started the work.

### 4. Give edits a safe way out

The old editor offered Save and Delete. In `backend/index.js`, Save commits a trimmed draft and Cancel restores the last saved text. Delete appears only in view mode. Each row replaces its controls together to avoid detached nodes appearing as roots.

Primary actions share a style, Cancel is neutral and Delete is red. Row buttons have equal heights. The device-width viewport, wrapping labels and shrinkable inputs keep controls visible on narrow screens.

## Verification

- Run `node --test backend/sdk.test.js` from the repository root. The 11 SDK tests cover batching, style snapshots, edit IDs, event dispatch and component lifetimes.
- In `frontend`, run `npx tsc --noEmit` and `npm run build` after installing dependencies.
- Add three items in succession. Each Add should clear the field once. Leave a draft there while editing, canceling, saving and deleting another row. The draft should survive. A blank Add creates no row. A blank Save keeps the previous text.
- Delay the Add response for `Alpha`, replace the input with `Beta`, then release the response. Only `Alpha` should appear in the list. The field should retain `Beta` until the next Add.
- At 320 CSS pixels, check that a long identifier wraps and both actions stay visible in view and edit mode.

## Follow-up work

These recommendations are outside this time-boxed change.

### Keep edit IDs stable when moving inputs

The Todo app keeps its Add input in place. Other SDK consumers can move the same input between parents. In a React test with a mock socket, [remounting](https://react.dev/learn/preserving-and-resetting-state) reset `InputNode`’s counter to zero. The server still sent `editId: 1`, so a valid correction was ignored. Keep the counter with the SDK node until destruction. Test that a move accepts the latest correction and still rejects older replies.

### Migrate to TypeScript incrementally

If the SDK grows beyond this demo, target strict TypeScript across the client and server. The React client already uses strict mode, but `JSON.parse` leaves incoming messages untyped. Start with shared message definitions and runtime validation at both WebSocket boundaries. For example, a change carries `editId` at the top level while a value update carries it in `props`.

Use [discriminated unions](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#discriminated-unions) for message kinds. Then [migrate](https://www.typescriptlang.org/docs/handbook/migrating-from-javascript.html) the backend SDK, Todo handlers and tests in stages. Keep old-client fixtures and run the SDK tests at each step. Converting every file now would add build changes without validating incoming JSON.

### Keep Node.js and measure before scaling

Node.js suits this WebSocket demo while handlers stay short. The main risk is [synchronous work on the event loop](https://nodejs.org/learn/asynchronous-work/dont-block-the-event-loop). Add and Delete resend every row ID. With a mock socket and one numbered change per “Buy milk” item, the serialized Add frame grew from 1,479 bytes at row 1 to 5,342 at row 100 and 40,443 at row 1,000. This measures payload size only.

Test realistic connection counts and list sizes. Track p95 interaction latency, [event-loop delay](https://nodejs.org/api/perf_hooks.html#perf_hooksmonitoreventloopdelayoptions), memory per connection and queued bytes. Profile the client's map copies and root scans separately. If serialization dominates, send incremental list changes first. Reconsider the runtime only if CPU work still prevents meeting latency targets. Each connection owns its list and component registry, so define session recovery before adding retries or replicas.

### Before a shared deployment

- **Privacy.** Every change transmits the full draft, even if canceled. Where live processing is unnecessary, send text only on Add or Save. Keep drafts out of logs and review [data minimization](https://www.w3.org/TR/privacy-principles/#data-minimization), access, retention and deletion.
- **WebSocket controls.** Follow [OWASP guidance](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html) on WSS, trusted origins, authentication and action authorization. Limit message size, event rate and rows per session. Dispatch only registered events. Separate parsing and handler failures in sanitized logs.
- **Accessibility.** Add [input labels](https://www.w3.org/WAI/tutorials/forms/labels/) and manage focus across edit transitions. Consider Enter, Escape, blank-input feedback and undo for deletion.
- **Dependencies.** Track [npm lockfiles](https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json/) for reproducible installs and review dependency licenses before distribution.

### Evaluate React Server Components before expanding the SDK

The SDK currently tells React which controls to create, update and destroy. If the only target is a React web app, prototype one Todo row with [React Server Components](https://react.dev/reference/rsc/server-components). Render saved data on the server, keep the draft and Cancel action in a Client Component, and use [Server Actions](https://react.dev/reference/rsc/server-functions) for Add, Save and Delete. This could let us retire the component registry and custom message handlers. Keeping drafts local is also possible with the existing SDK.

RSC alone provides no persistent channel for server pushes and does not guarantee smaller updates. If non-React clients or live server control matter, keep the custom protocol in the comparison. Before migrating, measure bytes per Add and p95 latency from Save to visible confirmation at the same list sizes, then compare how much code each approach needs to maintain.

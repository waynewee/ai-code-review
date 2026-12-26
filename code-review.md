# Code Review — Server-Driven UI SDK

## Important Code Qualities

The fluent API makes the Todo layout easy to follow, and creating children before their parents gives the renderer a useful guarantee. I kept both. My priorities were predictable message ordering, clear ownership of component lifetimes, and responsive typing. An application developer should be able to express a UI change without knowing when the SDK sends a WebSocket frame.

## 1. Consistent UI Message Batching

Creation already waited for a microtask, but property updates could send immediately. Calling `input.update().value("new").flush()` before the first SDK flush tried to append to an uninitialized buffer. After an earlier flush, the same call on a new input could send an update before its create. The renderer would silently drop that update. Adding a Todo also sent the input reset separately from the new row.

Now `flush()` commits the component's buffered properties. A pending component includes them in its initial create. For an existing component, the SDK queues the update alongside child changes and destruction. One microtask builds a local batch, creates children before parents, then appends queued operations in order. An open socket receives one frame, using the existing single-message format for one operation.

The trade-off is that property updates wait until the microtask runs. In return, the renderer can apply a synchronous action such as adding a Todo in one state update.

## 2. Component Lifecycle Management

Entering edit mode destroyed the label and Edit button but left both references on the Todo. Deleting the row during editing destroyed them again. Retained references could also send updates after removal.

The registry now determines whether a component is live. Only the first successful removal of a created component queues a destroy. Removing a pending component cancels its creation. At flush time, the SDK drops operations targeting removed components except for their destroy messages, and filters removed IDs from outgoing child lists.

The Todo handlers release controls as they leave each mode. The application still owns the decision to destroy individual children. Replacing a child list does not imply that a detached component is no longer needed.

## 3. Input State Synchronization

React compared the last two server values. After the first Add, both resets were empty strings, so the second reset could leave the typed text visible. A delayed first reset could also erase a newer draft, even with perfectly ordered WebSocket delivery.

Each input updates locally while typing and sends an increasing revision alongside its change payload. Application handlers still receive a string. The SDK captures the latest known revision when it writes a value, before the batch is sent.

The renderer keeps the revision on the SDK node so moving an input between parents preserves its counter across React remounts. Destroying the node releases that counter. Unsaved draft text remains local to the mounted input and may be lost on a move.

The renderer tracks explicit value patches separately from other props. It accepts a matching acknowledgement, ignores stale ones, and still accepts legacy writes without metadata. This lets consecutive empty strings clear the input while style and placeholder changes leave drafts alone. Legacy writes cannot protect against delayed responses.

This assumes synchronous handlers on one connection. An asynchronous handler would need to retain the revision of the edit that triggered its work.

## Verification

Run `node --test backend/sdk.test.js` from the repository root. Eight tests cover ordering, socket readiness, lifecycle edge cases and input acknowledgements. The frontend production build and TypeScript checks passed.

In Chrome, I checked empty and whitespace submissions, five consecutive additions, repeated edits, saving an empty edit, deletion during editing, and adding again after clearing the list. I inspected frames for ordering and duplicate destroys. Holding the Apple response until after typing Banana preserved Banana, and submitting it cleared the input. I also checked unrelated prop patches, a legacy value write, and moving an input between parents with and without a prior acknowledgement.

## Further Improvements

- Surface connection and error states. Todos live on one WebSocket connection, so define how a session recovers its state before automatically reconnecting.
- Validate incoming messages at runtime and define shared protocol types so both ends agree on message shapes.
- Profile larger trees before optimizing. If rebuilding root IDs or rendering unchanged branches becomes costly, those are useful places to investigate.

# Important Code Qualities

## Change Summary: Styles Moved from the Backend to a Less Stylesheet

The todo app previously defined all styling as inline style objects in the backend. Those objects were sent to the frontend through the SDK and applied as React `style` props. This change extracts the values into a Less stylesheet, replaces the inline styles with class names, and updates the SDK and frontend to use `className`.

Files changed:

- `backend/index.js` — replaced every `.style({...})` with `.className("todo-...")`, covering the initial layout and the dynamic add/edit/save paths.
- `backend/sdk.js` — replaced the `style()` method with `className()`, which sets the `className` prop sent to the client.
- `frontend/src/App.tsx` — the input, button, span, and container renderers now apply `className` instead of `style`.
- `frontend/src/index.less` — new stylesheet containing the extracted declarations and class definitions.
- `frontend/src/main.tsx` — imports `./index.less` so the styles are loaded.
- `frontend/package.json` — added `less` as a dev dependency so Vite can compile `.less` files.

Classes used: `todo-title`, `todo-input`, `todo-add-button`, `todo-input-row`, `todo-list`, `todo-app`, `todo-label`, `todo-edit-button`, `todo-delete-button`, `todo-item`, `todo-edit-input`, and `todo-save-button`. The edit and delete button classes intentionally share the same rules.

## Why the Original Organization Was Problematic

1. **Presentation was mixed with structure and behavior.** The backend described what the UI should contain and do, but also encoded visual details such as colors, font sizes, spacing, and layout. That couples the server/protocol to how the app looks.
2. **Style data was scattered and duplicated.** Values were spread across the initial layout, adding a todo, editing, and saving, and each one was serialized into the protocol. Updating a single visual decision could require editing multiple spots and risk missing one.
3. **Inline styles limit what you can express.** They cannot target `:hover`, `:focus`, `:disabled`, media queries, or other CSS selectors, and they offer no way to share rules between elements. The extracted values also could not use Less variables, mixins, or nesting.
4. **The protocol became coupled to presentation.** Every create message carried a full style object even though the styles were static. That increases payload size and makes the wire format depend on visual design details that may change independently of behavior.
5. **There was no single source of truth for the visual design.** Styles lived in JS objects rather than a reviewable stylesheet, so design changes required editing backend logic and the SDK surface.

## Why the New Approach Is Better

1. **Separation of concerns.** The backend and SDK now describe structure, content, events, and class names; presentation lives in `index.less`. Each layer has one responsibility.
2. **Single source of truth.** All rules for a class are in one stylesheet. Changing a color, spacing, or typography is a one-stop edit that applies consistently to every element using that class.
3. **Full CSS/Less capabilities.** The stylesheet can use pseudo-classes and media queries, and Less adds variables, mixins, and nesting. Inline styles cannot express these.
4. **Smaller, more stable protocol messages.** The backend sends a short class name instead of a style object. The wire format is less coupled to presentation and easier to evolve independently.
5. **Reusability and consistency.** Semantic class names such as `todo-add-button` and `todo-item` communicate intent and can be shared. Identical rules can be consolidated, as done for the edit and delete buttons.
6. **Better readability and maintainability.** `backend/index.js` reads as structure and behavior rather than long CSS property lists. Design changes no longer require touching backend logic or the SDK.
7. **Explicit build support.** Adding `less` to `frontend/package.json` makes the preprocessor requirement explicit, and Vite compiles the stylesheet during `yarn build`.

## Code Quality Takeaways

- Keep static presentation out of the server/protocol layer when it can live in a stylesheet.
- Prefer semantic class names over inline style objects for reusable, consistent UI.
- Centralize shared visual rules so changes have one place to happen.
- Declare build-tool requirements (such as `less`) in the project manifest.

## Trade-off

Class names are global in this small application. In a larger codebase, consider CSS Modules or another scoping strategy to avoid name collisions.
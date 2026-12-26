# Important Code Qualities

List the code qualities you find to be most important here.

Issue 1 : Transient websocket connection error is not handled
Issue 2 : User frequent key strokes introduces unnecessary Websocket traffic
Issue 3 : Security concerns on websocket connection and message body

Fixed 1. Added WebSocket connection retry mechanism behind a local feature switch
Fixed 2. Upgraded to debounced user inputs to reduce unnecessary WebSocket messages
Fixed 3. Added allowd Origins check and client message validation


Stretch Goal 1. Use SQLite to persist data
Stretch Goal 2. Encapsulate complex logic with custom hooks, and wrap them with useCallback and useMemo
import React, { ReactElement, useCallback, useEffect, useRef, useState } from "react";
import { NodeData, RENDERERS, SendEvent } from "./renderers";

type TreeState = Map<string, NodeData>;

function useServerUI() {
  const [nodes, setNodes] = useState<TreeState>(new Map());
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const WS_URL = "ws://localhost:3001"; // TODO - should get value from .env file

  const sendEvent = useCallback<SendEvent>(
    (id, event, payload) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        console.warn(JSON.stringify({ evt: "sdk-client.send_not_open", id, event, state: ws?.readyState, ts: Date.now() }));
        return;
      }
      try {
        ws.send(
          JSON.stringify({ type: "event", id, event, payload: payload ?? null })
        );
      } catch (err) {
        console.error(JSON.stringify({ evt: "sdk-client.send_failed", id, event, err: String(err), ts: Date.now() }));
      }
    },
    []
  );

  useEffect(() => {
    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onmessage = (e) => {
      let msg;
      try { 
        msg = JSON.parse(e.data);
      } catch (err) {
        console.error(JSON.stringify({ evt: "sdk-client.bad_server_message", err: String(err), ts: Date.now() }));
        return;
      }
      if (msg.type === "error") {
        console.error(JSON.stringify({ evt: "sdk-client.server_error", ...msg, ts: Date.now() }));
        return;
      }
      setNodes((prev) => {
        const next = new Map(prev);
        const apply = (m: typeof msg) => {
          if (m.type === "create") {
            next.set(m.id, { id: m.id, kind: m.kind, props: m.props, events: m.events, children: m.children });
          } else if (m.type === "update") {
            const existing = next.get(m.id);
            if (existing) next.set(m.id, { ...existing, props: { ...existing.props, ...m.props } });
          } else if (m.type === "children") {
            const existing = next.get(m.id);
            if (existing) next.set(m.id, { ...existing, children: m.children });
          } else if (m.type === "destroy") {
            next.delete(m.id);
          }
        };
        if (msg.type === "batch") {
          for (const m of msg.messages) apply(m);
        } else {
          apply(msg);
        }
        return next;
      });
    };

    ws.onopen = ()  => setConnected(true);
    ws.onclose = () => setConnected(false);

    return () => {
      ws.onmessage = null;
      ws.onopen = null;
      ws.onclose = null;
      ws.close();
      setNodes(new Map());
      setConnected(false); 
    }
  }, []);

  return { nodes, sendEvent, connected };
}

function ServerNode({
  id,
  nodes,
  sendEvent,
}: {
  id: string;
  nodes: TreeState;
  sendEvent: (id: string, event: string, payload?: unknown) => void;
}) {
  const node = nodes.get(id);
  if (!node) return null;

  const { kind, props, events, children } = node;
  const childElements = children.map((childId) => (
    <ServerNode key={childId} id={childId} nodes={nodes} sendEvent={sendEvent} />
  ));
  const renderer = RENDERERS[kind];
  if (!renderer) {
    console.warn(JSON.stringify({ evt: "sdk-client.unknown_kind", kind, id: node.id, ts: Date.now() }));
    return (
      <div data-unknown-kind={kind} style={{ border: "1px dashed red", padding: 4, color: "red", fontSize: 12 }}>
        ⚠ Unknown component: {kind}
        {childElements}
      </div>
    );
  }
  return renderer({ node, sendEvent, children: childElements });
}

export default function App() {
  const { nodes, sendEvent, connected } = useServerUI();

  // Roots are nodes not referenced as a child of any other node.
  const childIds = new Set<string>();
  for (const node of nodes.values()) {
    for (const childId of node.children) childIds.add(childId);
  }
  const roots = [...nodes.keys()].filter((id) => !childIds.has(id));

  if (nodes.size === 0) return <p>Waiting for server...</p>;
  return (
    <>
      {!connected && <div style={{ color: "orange", padding: 4 }}>⚠ Disconnected</div>}
      {roots.map((id) => (
        <ServerNode key={id} id={id} nodes={nodes} sendEvent={sendEvent} />
      ))}
    </>
  );
}

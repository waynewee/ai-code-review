import React, { useCallback, useEffect, useRef, useState } from "react";

type NodeData = {
  id: string;
  kind: "Button" | "Text" | "Container" | "Input";
  props: Record<string, unknown>;
  // The SDK node survives React remounts when an input changes parents.
  editRevision?: React.MutableRefObject<number>;
  // Keep the last explicit value write separate from unrelated prop patches.
  valueUpdate?: { value: string; ackRevision?: number };
  events: string[];
  children: string[];
};

type SendEvent = (id: string, event: string, payload?: unknown, revision?: number) => void;

type TreeState = Map<string, NodeData>;

function useServerUI() {
  const [nodes, setNodes] = useState<TreeState>(new Map());
  const wsRef = useRef<WebSocket | null>(null);

  const sendEvent = useCallback<SendEvent>(
    (id, event, payload, revision) => {
      wsRef.current?.send(
        JSON.stringify({ type: "event", id, event, payload: payload ?? null, revision })
      );
    },
    []
  );

  useEffect(() => {
    const ws = new WebSocket("ws://localhost:3001");
    wsRef.current = ws;

    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      setNodes((prev) => {
        const next = new Map(prev);
        const apply = (m: typeof msg) => {
          if (m.type === "create") {
            const { id, kind, props, events, children } = m;
            const node: NodeData = { id, kind, props, events, children };
            if (kind === "Input") node.editRevision = { current: 0 };
            next.set(id, node);
          } else if (m.type === "update") {
            const existing = next.get(m.id);
            if (existing) {
              const updated = { ...existing, props: { ...existing.props, ...m.props } };
              if (existing.kind === "Input" && "value" in m.props) {
                updated.valueUpdate = m.props;
              }
              next.set(m.id, updated);
            }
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

    return () => ws.close();
  }, []);

  return { nodes, sendEvent };
}

// Input needs local state so typing is instant, but syncs when server pushes a value update.
function InputNode({
  node,
  sendEvent,
}: {
  node: NodeData;
  sendEvent: SendEvent;
}) {
  const [localValue, setLocalValue] = useState((node.props.value as string) ?? "");

  const { valueUpdate, editRevision } = node;

  useEffect(() => {
    if (!valueUpdate) return;
    const { value, ackRevision } = valueUpdate;
    if (ackRevision === undefined || ackRevision === editRevision?.current) {
      setLocalValue(value ?? "");
    }
  }, [valueUpdate, editRevision]);

  return (
    <input
      style={node.props.style as React.CSSProperties}
      placeholder={node.props.placeholder as string}
      value={localValue}
      onChange={(e) => {
        setLocalValue(e.target.value);
        if (editRevision && node.events.includes("change")) {
          editRevision.current += 1;
          sendEvent(node.id, "change", e.target.value, editRevision.current);
        }
      }}
    />
  );
}

function ServerNode({
  id,
  nodes,
  sendEvent,
}: {
  id: string;
  nodes: TreeState;
  sendEvent: SendEvent;
}) {
  const node = nodes.get(id);
  if (!node) return null;

  const { kind, props, events, children } = node;

  const childElements = children.map((childId) => (
    <ServerNode key={childId} id={childId} nodes={nodes} sendEvent={sendEvent} />
  ));

  if (kind === "Input") {
    return <InputNode node={node} sendEvent={sendEvent} />;
  }

  if (kind === "Button") {
    return (
      <button
        style={props.style as React.CSSProperties}
        onClick={
          events.includes("click") ? () => sendEvent(id, "click") : undefined
        }
      >
        {props.text as string}
        {childElements}
      </button>
    );
  }

  if (kind === "Text") {
    return (
      <span style={props.style as React.CSSProperties}>
        {props.text as string}
        {childElements}
      </span>
    );
  }

  if (kind === "Container") {
    return <div style={props.style as React.CSSProperties}>{childElements}</div>;
  }

  return null;
}

export default function App() {
  const { nodes, sendEvent } = useServerUI();

  // Roots are nodes not referenced as a child of any other node.
  const childIds = new Set<string>();
  for (const node of nodes.values()) {
    for (const childId of node.children) childIds.add(childId);
  }
  const roots = [...nodes.keys()].filter((id) => !childIds.has(id));

  if (nodes.size === 0) return <p>Waiting for server...</p>;

  return (
    <>
      {roots.map((id) => (
        <ServerNode key={id} id={id} nodes={nodes} sendEvent={sendEvent} />
      ))}
    </>
  );
}

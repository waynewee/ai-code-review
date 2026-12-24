import { ReactElement, useEffect, useState } from "react";

export type NodeData = {
  id: string;
  kind: string; // enable to extend more types
  props: Record<string, unknown>;
  events: string[];
  children: string[];
};

export type SendEvent = (id: string, event: string, payload?: unknown) => void;

export type RendererProps = {
  node: NodeData,
  sendEvent: (id: string, event: string, payload?: unknown) => void;
  children: React.ReactNode;
};

export type Renderer = (p: RendererProps) => ReactElement;

// Input needs local state so typing is instant, but syncs when server pushes a value update.
function InputNode({
  node,
  sendEvent,
}: {
  node: NodeData;
  sendEvent: (id: string, event: string, payload?: unknown) => void;
}) {
  const rawValue = node.props.value;
  const servervalue = typeof rawValue === 'string' ? rawValue : '';
  const [localValue, setLocalValue] = useState(servervalue);

  useEffect(() => {
    setLocalValue(servervalue);
  }, [servervalue]);

  return (
    <input
      style={node.props.style as React.CSSProperties}
      placeholder={node.props.placeholder as string}
      value={localValue}
      onChange={(e) => {
        setLocalValue(e.target.value);
        if (node.events.includes("change")) {
          sendEvent(node.id, "change", e.target.value);
        }
      }}
    />
  );
}

export const RENDERERS: Record<string, Renderer> = {
    Button: ({node, sendEvent, children}) => (
        <button
            style={node.props.style as React.CSSProperties}
            onClick={node.events.includes("click") ? () => sendEvent(node.id, "click") : undefined}
        >
            {node.props.text as string}
            {children}
        </button>
    ),
    Text: ({ node, children }) => (
        <span style={node.props.style as React.CSSProperties}>
            {node.props.text as string}
            {children}
        </span>
    ),
    Container: ({ node, children }) => (
        <div style={node.props.style as React.CSSProperties}>{children}</div>
    ),
    Input: ({ node, sendEvent }) => <InputNode node={node} sendEvent={sendEvent} />,
};
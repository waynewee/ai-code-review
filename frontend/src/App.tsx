import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { message } from "antd";
import { CloseCircleOutlined } from "@ant-design/icons";

type NodeData = {
  id: string;
  kind: "Button" | "Text" | "Container" | "Input";
  props: Record<string, unknown>;
  events: string[];
  children: string[];
};

type TreeState = Map<string, NodeData>;

type InputHandle = {
  handleClear: () => void;
  getValue: () => string;
  focus: () => void;
};

type InputNodeProps = {
  node: NodeData;
  sendEvent: (id: string, event: string, payload?: unknown) => void;
  onEnter?: () => void;
};

function useServerUI() {
  const [nodes, setNodes] = useState<TreeState>(new Map());
  const wsRef = useRef<WebSocket | null>(null);
  const [messageApi, contextHolder] = message.useMessage();

  const sendEvent = useCallback(
    (id: string, event: string, payload?: unknown) => {
      wsRef.current?.send(
        JSON.stringify({ type: "event", id, event, payload: payload ?? null }),
      );
    },
    [],
  );

  useEffect(() => {
    const ws = new WebSocket("ws://localhost:3001");
    wsRef.current = ws;

    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "notification") {
        messageApi.open({ type: "error", content: msg.content });
        return;
      }
      setNodes((prev) => {
        const next = new Map(prev);
        const apply = (m: typeof msg) => {
          if (m.type === "create") {
            next.set(m.id, {
              id: m.id,
              kind: m.kind,
              props: m.props,
              events: m.events,
              children: m.children,
            });
          } else if (m.type === "update") {
            const existing = next.get(m.id);
            if (existing)
              next.set(m.id, {
                ...existing,
                props: { ...existing.props, ...m.props },
              });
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

  return { nodes, sendEvent, contextHolder };
}

// Input needs local state so typing is instant, but syncs when server pushes a value update.
const InputNode = forwardRef<InputHandle | null, InputNodeProps>(
  ({ node, sendEvent, onEnter }, ref) => {
    const [localValue, setLocalValue] = useState(
      (node.props.value as string) ?? "",
    );
    const inputElementRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
      setLocalValue((node.props.value as string) ?? "");
    }, [node.props.value]);

    const handleClear = () => {
      setLocalValue("");
      if (node.events.includes("change")) {
        sendEvent(node.id, "change", "");
      }
    };

    useImperativeHandle(ref, () => ({
      handleClear,
      getValue: () => localValue,
      focus: () => inputElementRef.current?.focus(),
    }));

    return (
      <div className="input-with-clear">
        <input
          ref={inputElementRef}
          className={node.props.className as string}
          placeholder={node.props.placeholder as string}
          value={localValue}
          autoFocus={node.props.autoFocus === true}
          onChange={(e) => {
            setLocalValue(e.target.value);
            if (node.events.includes("change")) {
              sendEvent(node.id, "change", e.target.value);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onEnter?.();
            }
          }}
        />
        {localValue && (
          <CloseCircleOutlined
            className="input-clear-icon"
            onClick={handleClear}
            aria-label="Clear input"
          />
        )}
      </div>
    );
  },
);

function hasDuplicateTodo(nodes: TreeState, value: string): boolean {
  return (
    value !== "" &&
    [...nodes.values()].some(
      (node) =>
        node.props.className === "todo-label" &&
        String(node.props.text ?? "") === value,
    )
  );
}

function ServerNode({
  id,
  nodes,
  sendEvent,
  inputRef,
  parentId,
}: {
  id: string;
  nodes: TreeState;
  sendEvent: (id: string, event: string, payload?: unknown) => void;
  inputRef: React.RefObject<InputHandle | null>;
  parentId?: string;
}) {
  const node = nodes.get(id);
  if (!node) return null;

  const { kind, props, events, children } = node;

  const childElements = children.map((childId) => (
    <ServerNode
      key={childId}
      id={childId}
      nodes={nodes}
      sendEvent={sendEvent}
      inputRef={inputRef}
      parentId={id}
    />
  ));

  if (kind === "Input") {
    const ref = props.className === "todo-input" ? inputRef : undefined;
    const onEnter = () => {
      const parent = parentId ? nodes.get(parentId) : undefined;
      if (!parent) return;
      for (const childId of parent.children) {
        const child = nodes.get(childId);
        if (
          child?.kind === "Button" &&
          (child.props.text === "Add" || child.props.text === "Save")
        ) {
          sendEvent(childId, "click");
          if (ref && !hasDuplicateTodo(nodes, ref.current?.getValue().trim() ?? "")) {
            ref.current?.handleClear();
          }
          return;
        }
      }
    };
    return (
      <InputNode
        ref={ref}
        node={node}
        sendEvent={sendEvent}
        onEnter={onEnter}
      />
    );
  }

  if (kind === "Button") {
    return (
      <button
        className={props.className as string}
        onClick={
          events.includes("click")
            ? () => {
                sendEvent(id, "click");
                if (props.text === "Add") {
                  inputRef.current?.focus();
                  // clear input value after added, but not when the text duplicates an existing todo
                  const value = inputRef.current?.getValue().trim() ?? "";
                  if (!hasDuplicateTodo(nodes, value)) {
                    inputRef.current?.handleClear();
                  }
                }
              }
            : undefined
        }
      >
        {props.text as string}
        {childElements}
      </button>
    );
  }

  if (kind === "Text") {
    return (
      <span className={props.className as string}>
        {props.text as string}
        {childElements}
      </span>
    );
  }

  if (kind === "Container") {
    return <div className={props.className as string}>{childElements}</div>;
  }

  return null;
}

export default function App() {
  const { nodes, sendEvent, contextHolder } = useServerUI();
  const inputRef = useRef<InputHandle | null>(null);

  // Roots are nodes not referenced as a child of any other node.
  const childIds = new Set<string>();
  for (const node of nodes.values()) {
    for (const childId of node.children) childIds.add(childId);
  }
  const roots = [...nodes.keys()].filter((id) => !childIds.has(id));

  return (
    <>
      {contextHolder}
      {nodes.size === 0 ? (
        <p>Waiting for server...</p>
      ) : (
        roots.map((id) => (
          <ServerNode
            key={id}
            id={id}
            nodes={nodes}
            sendEvent={sendEvent}
            inputRef={inputRef}
          />
        ))
      )}
    </>
  );
}

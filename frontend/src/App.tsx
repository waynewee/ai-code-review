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

const PROTOCOL_VERSION = 1;
const WS_URL = import.meta.env.VITE_WS_URL ?? "ws://localhost:3001";

type NodeData = {
  id: string;
  kind: "Button" | "Text" | "Container" | "Input";
  props: Record<string, unknown>;
  events: string[];
  children: string[];
};

type TreeState = Map<string, NodeData>;

type ServerMessage = {
  type: string;
  version?: number;
  id?: string;
  kind?: string;
  nodeType?: string;
  props?: Record<string, unknown>;
  events?: string[];
  children?: string[];
  messages?: ServerMessage[];
  content?: unknown;
};

type ConnectionStatus = "connecting" | "connected" | "disconnected" | "failed";

type InputHandle = {
  id: string;
  focus: () => void;
  handleClear: () => void;
  getValue: () => string;
};

type InputNodeProps = {
  node: NodeData;
  sendEvent: (id: string, event: string, payload?: unknown) => void;
  onEnter?: () => void;
};

type ButtonActionsRef = React.MutableRefObject<Map<string, () => void>>;

function applyMessage(prev: TreeState, msg: ServerMessage): TreeState {
  const next = new Map(prev);

  const apply = (m: ServerMessage) => {
    if (m.type === "create") {
      if (typeof m.id !== "string" || !m.props || !Array.isArray(m.children))
        return;
      next.set(m.id, {
        id: m.id,
        kind: (m.nodeType ?? m.kind) as NodeData["kind"],
        props: m.props,
        events: m.events ?? [],
        children: m.children,
      });
    } else if (m.type === "update") {
      if (typeof m.id !== "string") return;
      const existing = next.get(m.id);
      if (existing && m.props) {
        next.set(m.id, {
          ...existing,
          props: { ...existing.props, ...m.props },
        });
      }
    } else if (m.type === "children") {
      if (typeof m.id !== "string") return;
      const existing = next.get(m.id);
      if (existing && Array.isArray(m.children)) {
        next.set(m.id, { ...existing, children: m.children });
      }
    } else if (m.type === "destroy") {
      if (typeof m.id === "string") {
        // Destroy descendants too so a removed subtree cannot leave orphan nodes
        // behind in the map.
        const stack = [m.id];
        while (stack.length > 0) {
          const current = stack.pop() as string;
          const target = next.get(current);
          if (target) {
            stack.push(...target.children);
            next.delete(current);
          }
        }
      }
    }
  };

  if (msg.type === "batch") {
    if (!Array.isArray(msg.messages)) return prev;
    for (const m of msg.messages) apply(m);
  } else {
    apply(msg);
  }

  return next;
}

function useServerUI() {
  const [nodes, setNodes] = useState<TreeState>(new Map());
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [messageApi, contextHolder] = message.useMessage();
  const wsRef = useRef<WebSocket | null>(null);
  const buttonActions = useRef<Map<string, () => void>>(new Map());
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const disposedRef = useRef(false);
  const failedRef = useRef(false);
  const messageApiRef = useRef(messageApi);
  useEffect(() => {
    messageApiRef.current = messageApi;
  }, [messageApi]);

  const sendEvent = useCallback(
    (id: string, event: string, payload?: unknown) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(
        JSON.stringify({
          type: "event",
          id,
          event,
          payload: payload ?? null,
          version: PROTOCOL_VERSION,
        }),
      );
    },
    [],
  );

  useEffect(() => {
    disposedRef.current = false;
    let ws: WebSocket | null = null;

    const handleMessage = (raw: string) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(raw) as ServerMessage;
      } catch {
        console.error("Invalid server message");
        return;
      }

      if (msg.version !== undefined && msg.version !== PROTOCOL_VERSION) {
        // A protocol mismatch cannot be fixed by reconnecting, so stop for good
        // instead of hammering the server every few seconds.
        failedRef.current = true;
        messageApiRef.current.open({
          type: "error",
          content: "Protocol version mismatch. Please reload the page.",
        });
        setStatus("failed");
        wsRef.current?.close();
        return;
      }

      if (msg.type === "notification") {
        messageApiRef.current.open({
          type: "error",
          content: String(msg.content ?? ""),
        });
        return;
      }

      setNodes((prev) => applyMessage(prev, msg));
    };

    const connect = () => {
      if (disposedRef.current) return;
      setStatus("connecting");
      ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttemptRef.current = 0;
        setNodes(new Map());
        setStatus("connected");
      };

      ws.onmessage = (e) => handleMessage(e.data as string);

      ws.onclose = () => {
        wsRef.current = null;
        if (failedRef.current || disposedRef.current) {
          setStatus("failed");
          return;
        }
        setStatus("disconnected");
        const attempt = reconnectAttemptRef.current;
        reconnectAttemptRef.current += 1;
        const delay = Math.min(30000, 500 * 2 ** attempt) + Math.random() * 250;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      disposedRef.current = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      ws?.close();
    };
  }, []);

  return { nodes, sendEvent, contextHolder, status, buttonActions };
}

// Input needs local state so typing is instant, but syncs when the server pushes a value.
const InputNode = forwardRef<InputHandle | null, InputNodeProps>(
  ({ node, sendEvent, onEnter }, ref) => {
    const initialValue = (node.props.value as string) ?? "";
    const [localValue, setLocalValue] = useState(initialValue);
    const inputElementRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
      setLocalValue((node.props.value as string) ?? "");
    }, [node.props.value]);

    const handleClear = () => {
      setLocalValue("");
      if (node.events.includes("change")) {
        sendEvent(node.id, "change", "");
      }
      inputElementRef.current?.focus();
    };

    useImperativeHandle(
      ref,
      () => ({
        id: node.id,
        handleClear,
        getValue: () => inputElementRef.current?.value ?? "",
        focus: () => inputElementRef.current?.focus(),
      }),
      [node.id],
    );

    return (
      <div className="input-with-clear">
        <input
          ref={inputElementRef}
          className={node.props.className as string}
          placeholder={node.props.placeholder as string}
          aria-label={node.props.label as string | undefined}
          value={localValue}
          autoFocus={node.props.autoFocus === true}
          maxLength={node.props.maxLength as number | undefined}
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
          <button
            type="button"
            className="input-clear-icon"
            aria-label="Clear input"
            onClick={handleClear}
          >
            <CloseCircleOutlined aria-hidden="true" />
          </button>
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
  buttonActions,
}: {
  id: string;
  nodes: TreeState;
  sendEvent: (id: string, event: string, payload?: unknown) => void;
  inputRef: React.RefObject<InputHandle | null>;
  buttonActions: ButtonActionsRef;
  parentId?: string;
}) {
  const node = nodes.get(id);
  if (!node) return null;

  const { kind, props, events, children } = node;

  const activate = useCallback(() => {
    if (kind !== "Button") return;
    sendEvent(id, "click");
    if (props.text === "Add")
    if (props.text === "Add") {
      inputRef.current?.focus();
      // clear input value after added, but not when the text duplicates an existing todo
      const value = inputRef.current?.getValue().trim() ?? "";
      if (!hasDuplicateTodo(nodes, value)) {
        inputRef.current?.handleClear();
      }
    }
  }, [kind, id, nodes, sendEvent, inputRef]);

  const setButtonRef = useCallback(
    (el: HTMLButtonElement | null) => {
      if (kind !== "Button") return;
      if (el) buttonActions.current.set(id, activate);
      else if (buttonActions.current.get(id) === activate) {
        buttonActions.current.delete(id);
      }
    },
    [kind, id, activate, buttonActions],
  );

  const childElements = children.map((childId) => (
    <ServerNode
      key={childId}
      id={childId}
      nodes={nodes}
      sendEvent={sendEvent}
      inputRef={inputRef}
      buttonActions={buttonActions}
      parentId={id}
    />
  ));

  if (kind === "Input") {
    const ref = props.role === "main-input" ? inputRef : undefined;
    const submitId = props.submitId as string | undefined;
    const onEnter = () => {
      const action = submitId ? buttonActions.current.get(submitId) : undefined;
      if (action) action();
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
        ref={setButtonRef}
        className={props.className as string}
        autoFocus={props.autoFocus === true}
        onClick={activate}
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
  const { nodes, sendEvent, contextHolder, status, buttonActions } =
    useServerUI();
  const inputRef = useRef<InputHandle | null>(null);

  const childIds = new Set<string>();
  for (const node of nodes.values()) {
    for (const childId of node.children) childIds.add(childId);
  }
  const roots = [...nodes.keys()].filter((id) => !childIds.has(id));

  return (
    <>
      {contextHolder}
      {status !== "connected" && (
        <div className={`connection-status connection-status--${status}`}>
          {status === "connecting"
            ? "Connecting..."
            : status === "failed"
              ? "Connection failed. Please reload the page."
              : "Reconnecting..."}
        </div>
      )}
      {status === "connected" && nodes.size === 0 ? (
        <p>Waiting for server...</p>
      ) : (
        roots.map((id) => (
          <ServerNode
            key={id}
            id={id}
            nodes={nodes}
            sendEvent={sendEvent}
            inputRef={inputRef}
            buttonActions={buttonActions}
          />
        ))
      )}
    </>
  );
}
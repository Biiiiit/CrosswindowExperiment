import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { useExampleChannel } from "./useExampleChannel";

type Mode = "checking" | "editing" | "readonly" | "released";
const START =
  "Meeting notes\n\n- Agree the release date\n- Assign the open tasks\n";
const LABEL: Record<Mode, string> = {
  checking: "Checking…",
  editing: "Editing",
  readonly: "Read-only",
  released: "Read-only",
};

export default function EditorExample() {
  const [mode, setModeState] = useState<Mode>("checking");
  const [text, setText] = useState(START);
  const modeRef = useRef<Mode>("checking");
  const textRef = useRef(START);
  const holder = useRef("");

  const setMode = (m: Mode) => {
    modeRef.current = m;
    setModeState(m);
  };
  const setBody = (t: string) => {
    textRef.current = t;
    setText(t);
  };

  const { tabId, send, log } = useExampleChannel(
    "example-editor",
    (msg, reply) => {
      switch (msg.kind) {
        case "claim-query": // a new window asks whether someone is already editing
          if (modeRef.current === "editing")
            reply("claim-held", textRef.current);
          break;
        case "claim-held":
          if (modeRef.current === "checking" && typeof msg.data === "string") {
            holder.current = msg.from;
            setBody(msg.data);
            setMode("readonly");
          }
          break;
        case "text":
          if (modeRef.current === "readonly" && typeof msg.data === "string")
            setBody(msg.data);
          break;
        case "takeover":
          if (modeRef.current === "editing") {
            holder.current = msg.from;
            setMode("readonly");
          }
          break;
        case "released":
          if (modeRef.current === "readonly" && msg.from === holder.current)
            setMode("released");
          break;
      }
    },
  );

  useEffect(() => {
    send("claim-query");
    // No answer within 400 ms means nobody else is editing.
    const timer = setTimeout(() => {
      if (modeRef.current === "checking") setMode("editing");
    }, 400);
    const bye = () => {
      if (modeRef.current === "editing") send("released");
    };
    window.addEventListener("pagehide", bye);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", bye);
    };
  }, [send]);

  function takeOver() {
    send("takeover");
    setMode("editing");
  }

  return (
    <ExampleFrame
      title="Avoiding conflicting edits"
      intro="The first window can edit the document. Other windows open it read-only, so two windows cannot overwrite each other."
      tabId={tabId}
      log={log}
    >
      <p>
        Mode:{" "}
        <span className="ex-badge" data-testid="editor-mode">
          {LABEL[mode]}
        </span>
      </p>
      {mode === "readonly" && (
        <div className="ex-banner">
          <span>This document is being edited in another window.</span>
          <button onClick={takeOver} data-testid="takeover">
            Take over editing
          </button>
        </div>
      )}
      {mode === "released" && (
        <div className="ex-banner">
          <span>The window that was editing has closed.</span>
          <button onClick={takeOver} data-testid="takeover">
            Start editing
          </button>
        </div>
      )}
      <textarea
        value={text}
        data-testid="editor-text"
        aria-label="Document"
        readOnly={mode !== "editing"}
        onChange={(e) => {
          setBody(e.target.value);
          send("text", e.target.value);
        }}
      />
    </ExampleFrame>
  );
}

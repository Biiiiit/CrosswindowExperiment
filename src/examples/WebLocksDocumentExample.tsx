import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { useExampleChannel } from "./useExampleChannel";

const LOCK = "example-web-locks-document";
const RETRY_MS = 1000;
const START_TEXT =
  "Quarterly report\n\nRevenue grew 4% compared to the previous quarter.";

type Mode = "checking" | "editing" | "readonly";

export default function WebLocksDocumentExample() {
  const [mode, setMode] = useState<Mode>("checking");
  const [text, setText] = useState(START_TEXT);
  const modeRef = useRef<Mode>("checking");
  const textRef = useRef(text);
  textRef.current = text;
  const releaseRef = useRef<(() => void) | null>(null);
  const tryEditRef = useRef<(steal: boolean) => void>(() => {});
  const supported = typeof navigator !== "undefined" && "locks" in navigator;

  const changeMode = (next: Mode) => {
    modeRef.current = next;
    setMode(next);
  };

  const { tabId, send, log } = useExampleChannel(
    "example-web-locks-document",
    (msg, reply) => {
      if (msg.kind === "content" && typeof msg.data === "string") {
        // Only the editor writes. Everyone else follows.
        if (modeRef.current !== "editing") setText(msg.data);
      } else if (msg.kind === "hello" && modeRef.current === "editing") {
        reply("content", textRef.current); // a new window asks for the current text
      } else if (msg.kind === "done") {
        tryEditRef.current(false); // the editor left, so see if the lock is free now
      }
    },
  );

  useEffect(() => {
    if (!supported) return;
    let alive = true;

    function tryEdit(steal: boolean) {
      if (modeRef.current === "editing") return;
      navigator.locks
        .request(
          LOCK,
          // ifAvailable never waits: null means that somebody else is editing.
          steal ? { steal: true } : { ifAvailable: true },
          (lock) => {
            if (!alive) return; // an old run of this effect (React Strict Mode)
            if (lock === null) {
              changeMode("readonly");
              return;
            }
            changeMode("editing");
            // Editing lasts until this window closes or lets go.
            return new Promise<void>((resolve) => {
              releaseRef.current = resolve;
            });
          },
        )
        .catch((error: unknown) => {
          // Another window took the lock by force.
          if (
            alive &&
            error instanceof DOMException &&
            error.name === "AbortError"
          ) {
            releaseRef.current = null;
            changeMode("readonly");
          }
        });
    }
    tryEditRef.current = tryEdit;

    tryEdit(false);
    send("hello");
    // A window that crashed sends no goodbye, so read-only windows keep trying.
    const retry = setInterval(() => {
      if (modeRef.current === "readonly") tryEdit(false);
    }, RETRY_MS);
    const bye = () => send("done");
    window.addEventListener("pagehide", bye);

    return () => {
      alive = false;
      clearInterval(retry);
      window.removeEventListener("pagehide", bye);
      releaseRef.current?.();
      releaseRef.current = null;
      modeRef.current = "checking";
    };
  }, [supported]);

  function edit(value: string) {
    setText(value);
    send("content", value);
  }

  function stopEditing() {
    releaseRef.current?.();
    releaseRef.current = null;
    changeMode("readonly");
    send("done");
  }

  return (
    <ExampleFrame
      title="Editing a document in one window at a time"
      intro="Open this example in two windows. Only one of them can edit."
      tabId={tabId}
      log={log}
    >
      {!supported && (
        <p className="ex-rejected">This browser has no Web Locks.</p>
      )}
      <div className="ex-card">
        <p>
          This window is{" "}
          <span className="ex-badge" data-testid="doc-mode">
            {mode === "editing"
              ? "editing"
              : mode === "readonly"
                ? "read-only"
                : "checking"}
          </span>
        </p>
        {mode === "readonly" && (
          <p className="ex-muted">
            This document is being edited in another window. You see what that
            window types.
          </p>
        )}
        <textarea
          rows={7}
          style={{ width: "100%", font: "inherit" }}
          value={text}
          readOnly={mode !== "editing"}
          data-testid="doc-text"
          onChange={(e) => edit(e.target.value)}
        />
        <p>
          {mode === "editing" ? (
            <button onClick={stopEditing} data-testid="doc-stop">
              Stop editing
            </button>
          ) : (
            <button
              onClick={() => tryEditRef.current(true)}
              disabled={mode !== "readonly"}
              data-testid="doc-take-over"
            >
              Take over editing
            </button>
          )}
        </p>
      </div>
      <p className="ex-muted">
        Each window asks for the lock with <code>ifAvailable</code>, so it gets
        an answer at once: the lock, or <code>null</code> when somebody else has
        it. The text travels over a BroadcastChannel, because a lock cannot
        carry data. When the editor closes, the lock is released and a read-only
        window takes it on its next try. Taking over by force makes the old
        editor lose its lock with an <code>AbortError</code>.
      </p>
    </ExampleFrame>
  );
}

import { useEffect, useRef, useState } from "react";
import { newRun, payloadSize, record, summarize, type Run } from "./burst";
import { ExampleFrame } from "./ExampleFrame";
import { usePmLog } from "./pmLog";

const now = () => performance.timeOrigin + performance.now();

function parentOrigin(): string {
  const raw = new URLSearchParams(window.location.search).get("parent");
  try {
    return raw ? new URL(raw).origin : window.location.origin;
  } catch {
    return window.location.origin;
  }
}

export default function ChannelPopup() {
  const [origin] = useState(parentOrigin);
  const popupId = new URLSearchParams(window.location.search).get("id");
  const { log, add } = usePmLog();
  const [connected, setConnected] = useState(false);
  const [text, setText] = useState("");
  const portRef = useRef<MessagePort | null>(null);
  const runs = useRef(new Map<string, Run>());
  const hasOpener = window.opener !== null;

  useEffect(() => {
    function onPort(m: MessageEvent) {
      // No origin and no source here: whoever holds the other end of the port is trusted.
      const d = m.data as Record<string, unknown> | null;
      if (!d || typeof d.type !== "string") return;
      if (d.type === "text" && typeof d.text === "string") {
        add("received", `over the port: ${d.text}`);
        portRef.current?.postMessage({ type: "ack", text: d.text });
      } else if (
        d.type === "burst" &&
        typeof d.runId === "string" &&
        typeof d.seq === "number" &&
        typeof d.total === "number" &&
        typeof d.sentAt === "number" &&
        typeof d.bytes === "number"
      ) {
        let run = runs.current.get(d.runId);
        if (!run) {
          run = newRun(d.total);
          runs.current.set(d.runId, run);
        }
        record(run, d.seq, now() - d.sentAt, payloadSize(d.payload), d.bytes);
      } else if (
        d.type === "end" &&
        typeof d.runId === "string" &&
        typeof d.total === "number"
      ) {
        const { runId, total } = d;
        setTimeout(() => {
          const stats = summarize(runs.current.get(runId), total);
          runs.current.delete(runId);
          add(
            "received",
            `burst of ${total} messages: ${stats.received} arrived`,
          );
          portRef.current?.postMessage({ type: "report", runId, stats });
        }, 500);
      }
    }

    const onWindow = (e: MessageEvent) => {
      if (e.source === window) return;
      // The handshake: the only window message this page accepts. Trust is decided here, once.
      if (e.source !== window.opener || e.origin !== origin) {
        add(
          "rejected",
          `window message from origin "${e.origin}" (accepted: only the opener at ${origin})`,
        );
        return;
      }
      const d = e.data as Record<string, unknown> | null;
      if (d?.type === "connect" && e.ports.length === 1 && !portRef.current) {
        portRef.current = e.ports[0];
        portRef.current.onmessage = onPort;
        add(
          "received",
          "connect, with a port: from now on this window talks over the port",
        );
        portRef.current.postMessage({ type: "connected" });
        setConnected(true);
      }
    };
    window.addEventListener("message", onWindow);
    window.opener?.postMessage({ type: "ready" }, origin);
    return () => window.removeEventListener("message", onWindow);
  }, [origin, add]);

  function send() {
    if (!text.trim() || !portRef.current) return;
    portRef.current.postMessage({ type: "text", text });
    add("sent", `over the port: ${text}`);
    setText("");
  }

  return (
    <ExampleFrame
      title={
        popupId
          ? `MessageChannel: popup #${popupId}`
          : "MessageChannel: the popup"
      }
      intro="This window waits for a port from the window that opened it. After that it only talks over the port."
      log={log}
      logTitle="What this window received"
    >
      <div className="ex-card">
        <p>
          Port:{" "}
          <strong data-testid="port-state">
            {connected ? "connected" : "waiting for the handshake"}
          </strong>
        </p>
        <p>
          Accepted opener:{" "}
          <strong data-testid="accepted-origin">{origin}</strong>
        </p>
        {!hasOpener && (
          <p className="ex-muted">
            This window was not opened by another window, so it has nobody to
            talk to.
          </p>
        )}
        <input
          type="text"
          value={text}
          aria-label="Message to the other end"
          data-testid="popup-text"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") send();
          }}
        />
        <p>
          <button onClick={send} disabled={!connected} data-testid="popup-send">
            Send over the port
          </button>
        </p>
      </div>
    </ExampleFrame>
  );
}

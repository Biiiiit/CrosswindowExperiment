import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { usePmLog } from "./pmLog";

const now = () => performance.timeOrigin + performance.now();

/** The origin this window accepts messages from, given as ?parent=<origin>. */
function parentOrigin(): string {
  const raw = new URLSearchParams(window.location.search).get("parent");
  try {
    return raw ? new URL(raw).origin : window.location.origin;
  } catch {
    return window.location.origin;
  }
}

interface Run {
  total: number;
  seen: Set<number>;
  lastSeq: number;
  outOfOrder: number;
  duplicates: number;
  latencies: number[];
}

export default function PostMessagePopup() {
  const [origin] = useState(parentOrigin);
  const popupId = new URLSearchParams(window.location.search).get("id");
  const { log, add } = usePmLog();
  const [text, setText] = useState("");
  const runs = useRef(new Map<string, Run>());
  const hasOpener = window.opener !== null;

  useEffect(() => {
    const reply = (msg: unknown) => window.opener?.postMessage(msg, origin);

    function finalize(runId: string, total: number) {
      const run = runs.current.get(runId);
      runs.current.delete(runId);
      const lat = [...(run?.latencies ?? [])].sort((a, b) => a - b);
      const received = run?.seen.size ?? 0;
      const sum = lat.reduce((a, b) => a + b, 0);
      const stats = {
        total,
        received,
        missing: Math.max(0, total - received),
        outOfOrder: run?.outOfOrder ?? 0,
        duplicates: run?.duplicates ?? 0,
        minMs: lat.length ? lat[0] : null,
        avgMs: lat.length ? sum / lat.length : null,
        p95Ms: lat.length
          ? lat[Math.min(lat.length - 1, Math.ceil(lat.length * 0.95) - 1)]
          : null,
        maxMs: lat.length ? lat[lat.length - 1] : null,
        visibility: document.visibilityState,
      };
      add("received", `burst of ${total} messages: ${received} arrived`);
      reply({ type: "report", runId, stats });
    }

    const onMessage = (e: MessageEvent) => {
      if (e.source === window) return; // not a message from another window
      if (e.source !== window.opener || e.origin !== origin) {
        add(
          "rejected",
          `message from origin "${e.origin}" (accepted: only the opener at ${origin})`,
        );
        return;
      }
      const d = e.data as Record<string, unknown> | null;
      if (!d || typeof d !== "object" || typeof d.type !== "string") return;
      if (d.type === "text" && typeof d.text === "string") {
        add("received", `text: ${d.text}`);
        reply({ type: "ack", text: d.text });
      } else if (
        d.type === "burst" &&
        typeof d.runId === "string" &&
        typeof d.seq === "number" &&
        typeof d.total === "number" &&
        typeof d.sentAt === "number"
      ) {
        let run = runs.current.get(d.runId);
        if (!run) {
          run = {
            total: d.total,
            seen: new Set(),
            lastSeq: -1,
            outOfOrder: 0,
            duplicates: 0,
            latencies: [],
          };
          runs.current.set(d.runId, run);
        }
        if (run.seen.has(d.seq)) run.duplicates++;
        else run.seen.add(d.seq);
        if (d.seq < run.lastSeq) run.outOfOrder++;
        run.lastSeq = d.seq;
        run.latencies.push(now() - d.sentAt);
      } else if (
        d.type === "end" &&
        typeof d.runId === "string" &&
        typeof d.total === "number"
      ) {
        const { runId, total } = d;
        setTimeout(() => finalize(runId, total), 500);
      }
    };

    window.addEventListener("message", onMessage);
    reply({ type: "ready" }); // tells the opener that this window is listening
    return () => window.removeEventListener("message", onMessage);
  }, [origin, add]);

  function sendToOpener() {
    if (!text.trim()) return;
    window.opener?.postMessage({ type: "text", text }, origin);
    add("sent", `text: ${text}`);
    setText("");
  }

  return (
    <ExampleFrame
      title={
        popupId ? `postMessage: popup #${popupId}` : "postMessage: the popup"
      }
      intro="This window was opened by another window. It only accepts messages from that window."
      log={log}
      logTitle="What this window received"
    >
      <div className="ex-card">
        <p>
          Accepted sender:{" "}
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
          aria-label="Message to the opener"
          data-testid="popup-text"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") sendToOpener();
          }}
        />
        <p>
          <button
            onClick={sendToOpener}
            disabled={!hasOpener}
            data-testid="popup-send"
          >
            Send to the opener
          </button>
        </p>
      </div>
    </ExampleFrame>
  );
}

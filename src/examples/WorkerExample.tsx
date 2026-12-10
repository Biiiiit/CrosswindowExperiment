import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { usePmLog } from "./pmLog";

// The worker gets one end of a channel. It counts primes in 20 slices and pauses 120 ms
// after each slice, so that progress is visible and a cancel message can get through.
const WORKER_SOURCE = `
onmessage = function (e) {
  var port = e.ports[0];
  var cancelled = false;
  port.onmessage = function (m) { if (m.data && m.data.type === "cancel") cancelled = true; };
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  (async function () {
    var limit = e.data.limit, sieve = new Uint8Array(limit), count = 0, slices = 20, size = Math.ceil(limit / slices);
    for (var i = 2; i * i < limit; i++) if (!sieve[i]) for (var j = i * i; j < limit; j += i) sieve[j] = 1;
    for (var s = 0; s < slices; s++) {
      if (cancelled) { port.postMessage({ type: "cancelled", percent: s * 5 }); return; }
      for (var n = Math.max(2, s * size); n < Math.min(limit, (s + 1) * size); n++) if (!sieve[n]) count++;
      port.postMessage({ type: "progress", percent: (s + 1) * 5 });
      await sleep(120);
    }
    port.postMessage({ type: "done", count: count });
  })();
};`;

type Status = "idle" | "running" | "done" | "cancelled";

export default function WorkerExample() {
  const { log, add } = usePmLog();
  const [status, setStatus] = useState<Status>("idle");
  const [percent, setPercent] = useState(0);
  const [result, setResult] = useState<number | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const portRef = useRef<MessagePort | null>(null);

  useEffect(
    () => () => {
      workerRef.current?.terminate();
      portRef.current?.close();
    },
    [],
  );

  function start() {
    workerRef.current?.terminate();
    portRef.current?.close();
    const url = URL.createObjectURL(
      new Blob([WORKER_SOURCE], { type: "text/javascript" }),
    );
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    const channel = new MessageChannel();
    channel.port1.onmessage = (e) => {
      const d = e.data as Record<string, unknown> | null;
      if (d?.type === "progress" && typeof d.percent === "number") {
        setPercent(d.percent);
      } else if (d?.type === "done" && typeof d.count === "number") {
        setResult(d.count);
        setStatus("done");
        add("received", `done: ${d.count} primes found`);
      } else if (d?.type === "cancelled") {
        setStatus("cancelled");
        add("received", "cancelled: the worker stopped");
      }
    };
    workerRef.current = worker;
    portRef.current = channel.port1;
    worker.postMessage({ limit: 1_000_000 }, [channel.port2]); // port2 now belongs to the worker
    setPercent(0);
    setResult(null);
    setStatus("running");
    add("sent", "the job, with one end of a new channel, to the worker");
  }

  function cancel() {
    portRef.current?.postMessage({ type: "cancel" });
    add("sent", "cancel, over the channel");
  }

  return (
    <ExampleFrame
      title="A private line to a background worker"
      intro="The page hands one end of a channel to a web worker. Progress comes back over the channel, and so can a cancel."
      log={log}
      logTitle="What the page sent and received"
    >
      <div className="ex-card">
        <p>Job: count the primes below 1,000,000.</p>
        <progress
          value={percent}
          max={100}
          data-testid="progress"
          aria-label="Progress"
          style={{ width: "100%" }}
        />
        <p>
          Status:{" "}
          <span className="ex-badge" data-testid="worker-status">
            {
              {
                idle: "Idle",
                running: "Running",
                done: "Done",
                cancelled: "Cancelled",
              }[status]
            }
          </span>{" "}
          <span data-testid="worker-percent">{percent}%</span>
        </p>
        <p>
          Primes found:{" "}
          <strong data-testid="worker-result">{result ?? "-"}</strong>
        </p>
        <button
          onClick={start}
          disabled={status === "running"}
          data-testid="worker-start"
        >
          Start
        </button>{" "}
        <button
          onClick={cancel}
          disabled={status !== "running"}
          data-testid="worker-cancel"
        >
          Cancel
        </button>
      </div>
      <p className="ex-muted">
        The worker pauses briefly after each of 20 slices, so you can watch the
        progress and cancel in time.
      </p>
    </ExampleFrame>
  );
}

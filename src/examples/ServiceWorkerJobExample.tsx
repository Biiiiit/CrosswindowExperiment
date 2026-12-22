import { useCallback, useEffect, useRef, useState } from "react";
import { useServiceWorker, type Job } from "../hooks/useServiceWorker";
import { ExampleFrame } from "./ExampleFrame";
import type { LogEntry } from "./useExampleChannel";

const upsert = (jobs: Job[], job: Job): Job[] =>
  jobs.some((j) => j.id === job.id)
    ? jobs.map((j) => (j.id === job.id ? job : j))
    : [job, ...jobs];

export default function ServiceWorkerJobExample() {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [label, setLabel] = useState("holiday-photos.zip");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const logCounter = useRef(0);
  const seenState = useRef(new Map<string, string>());

  const add = useCallback((dir: LogEntry["dir"], text: string) => {
    setLog((prev) =>
      [{ id: logCounter.current++, dir, text }, ...prev].slice(0, 8),
    );
  }, []);

  const { status, controlled, post } = useServiceWorker((msg) => {
    if (msg.type === "info") {
      setJobs(msg.jobs.slice().reverse());
      for (const j of msg.jobs) seenState.current.set(j.id, j.state);
    } else if (msg.type === "job") {
      const job: Job = {
        id: msg.id,
        label: msg.label,
        progress: msg.progress,
        state: msg.state,
      };
      setJobs((prev) => upsert(prev, job));
      // Log the start and the end of a job, not every step.
      if (seenState.current.get(job.id) !== job.state) {
        seenState.current.set(job.id, job.state);
        add(
          "received",
          job.state === "running"
            ? `${job.label} started`
            : `${job.label} is done`,
        );
      }
    }
  });

  // Windows that open while a job is running pick up where it is.
  useEffect(() => {
    if (status === "ready") post({ type: "info" });
  }, [status, post]);

  function start() {
    const name = label.trim() || "upload";
    const id = Math.random().toString(36).slice(2, 10);
    if (post({ type: "job-start", id, label: name }))
      add("sent", `start ${name}`);
  }

  return (
    <ExampleFrame
      title="A job that outlives the window"
      intro="Open this example in two windows. Start an upload in one, then close that window."
      tabId={tabId}
      logTitle="What this window did and heard"
      log={log}
    >
      {status === "error" && (
        <p className="ex-rejected">
          The service worker could not be registered.
        </p>
      )}
      <div className="ex-card">
        <div className="ex-row">
          <label htmlFor="job-label">File</label>
          <input
            id="job-label"
            value={label}
            maxLength={60}
            data-testid="job-label"
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        <p>
          <button
            onClick={start}
            disabled={status !== "ready"}
            data-testid="start-job"
          >
            Start upload
          </button>{" "}
          <span className="ex-muted">
            Worker: <span data-testid="sw-status">{status}</span>, controlled:{" "}
            <span data-testid="sw-controlled">{controlled ? "yes" : "no"}</span>
          </span>
        </p>
      </div>
      <div className="ex-card" data-testid="jobs">
        <h2>Uploads</h2>
        {jobs.length === 0 && <p className="ex-muted">No uploads yet.</p>}
        {jobs.map((j) => (
          <div
            key={j.id}
            data-testid="job-row"
            data-id={j.id}
            data-label={j.label}
            data-progress={j.progress}
            data-state={j.state}
          >
            <p>
              {j.label}: {j.state === "done" ? "done" : `${j.progress}%`}
            </p>
            <progress value={j.progress} max={100} style={{ width: "100%" }} />
          </div>
        ))}
      </div>
      <p className="ex-muted">
        The window only sends a start message. The worker runs the job and tells
        every open window how far it is, and it keeps itself alive with{" "}
        <code>event.waitUntil()</code> until the job is done. Close the window
        that started it and the job goes on. A window that opens in between asks
        the worker for the running jobs. The worker keeps the list in memory, so
        a worker that is stopped forgets finished jobs.
      </p>
    </ExampleFrame>
  );
}

import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { openPopup } from "./openPopup";
import type { LogEntry } from "./useExampleChannel";
import "./examples.css";

const LABEL = {
  sent: "Sent",
  received: "Received",
  rejected: "Rejected",
} as const;

export function LogList({
  log,
  testId = "ex-log",
  empty = "Nothing yet.",
}: {
  log: LogEntry[];
  testId?: string;
  empty?: string;
}) {
  return (
    <ul data-testid={testId} className="ex-loglist">
      {log.length === 0 && <li className="ex-muted">{empty}</li>}
      {log.map((e) => (
        <li
          key={e.id}
          data-testid="ex-log-entry"
          className={e.dir === "rejected" ? "ex-rejected" : undefined}
        >
          <strong>{LABEL[e.dir]}:</strong> {e.text}
        </li>
      ))}
    </ul>
  );
}

export function ExampleFrame(props: {
  title: string;
  intro: string;
  /** Only for examples that are tabs of one BroadcastChannel; adds the "open another window" link. */
  tabId?: string;
  logTitle?: string;
  log: LogEntry[];
  children: ReactNode;
}) {
  const { pathname } = useLocation(); // relative to the router basename
  return (
    <div className="ex">
      <header className="ex-head">
        <h1>{props.title}</h1>
        <p>{props.intro}</p>
        {props.tabId && (
          <p>
            This window is tab{" "}
            <strong data-testid="ex-tab-id">{props.tabId}</strong>.{" "}
            <button className="ex-link" onClick={() => openPopup(pathname, 1)}>
              Open another window of this example
            </button>
          </p>
        )}
      </header>
      <main>{props.children}</main>
      <section className="ex-log" aria-label="Messages between windows">
        <h2>{props.logTitle ?? "What the tabs said to each other"}</h2>
        <LogList log={props.log} />
      </section>
    </div>
  );
}

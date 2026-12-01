import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { openPopup } from "./openPopup";
import type { LogEntry } from "./useExampleChannel";
import "./Examples.css";

export function ExampleFrame(props: {
  title: string;
  intro: string;
  tabId: string;
  log: LogEntry[];
  children: ReactNode;
}) {
  const { pathname } = useLocation(); // relative to the router basename
  return (
    <div className="ex">
      <header className="ex-head">
        <h1>{props.title}</h1>
        <p>{props.intro}</p>
        <p>
          This window is tab{" "}
          <strong data-testid="ex-tab-id">{props.tabId}</strong>.{" "}
          <button className="ex-link" onClick={() => openPopup(pathname, 1)}>
            Open another window of this example
          </button>
        </p>
      </header>
      <main>{props.children}</main>
      <section className="ex-log" aria-label="Messages between tabs">
        <h2>What the tabs said to each other</h2>
        <ul data-testid="ex-log">
          {props.log.length === 0 && <li className="ex-muted">Nothing yet.</li>}
          {props.log.map((e) => (
            <li key={e.id} data-testid="ex-log-entry">
              <strong>{e.dir === "sent" ? "Sent" : "Received"}:</strong>{" "}
              {e.text}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

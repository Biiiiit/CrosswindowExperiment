import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { useExampleChannel } from "./useExampleChannel";

const LOCK = "example-live-data-leader";
interface Tick {
  value: number;
  n: number;
}
const isTick = (d: unknown): d is Tick =>
  typeof d === "object" &&
  d !== null &&
  typeof (d as Tick).value === "number" &&
  typeof (d as Tick).n === "number";

export default function LiveDataExample() {
  const [role, setRole] = useState<"leader" | "follower">("follower");
  const [latest, setLatest] = useState<Tick | null>(null);
  const [connections, setConnections] = useState(0);
  const [supported, setSupported] = useState(true);
  const valueRef = useRef(100);
  const nRef = useRef(0);

  const { tabId, send, log } = useExampleChannel("example-live-data", (msg) => {
    if (msg.kind === "tick" && isTick(msg.data)) {
      setLatest(msg.data);
      // Keep the numbers going if this tab becomes the leader later.
      valueRef.current = msg.data.value;
      nRef.current = msg.data.n;
    }
  });

  useEffect(() => {
    if (!("locks" in navigator)) {
      setSupported(false);
      return;
    }
    const abort = new AbortController();
    let release = () => {};
    let timer: number | undefined;

    // The lock is held until this tab closes, so exactly one tab is the leader.
    // The others wait in line and take over when the leader goes away.
    navigator.locks
      .request(
        LOCK,
        { signal: abort.signal },
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
            setRole("leader");
            setConnections((c) => c + 1);
            timer = window.setInterval(() => {
              // Stands in for a message arriving over the one real server connection.
              valueRef.current =
                Math.round(
                  (valueRef.current + (Math.random() - 0.5) * 2) * 100,
                ) / 100;
              nRef.current += 1;
              const tick = { value: valueRef.current, n: nRef.current };
              setLatest(tick);
              send("tick", tick);
            }, 1000);
          }),
      )
      .catch(() => {});

    return () => {
      abort.abort();
      release();
      window.clearInterval(timer);
      setRole("follower");
    };
  }, [send]);

  return (
    <ExampleFrame
      title="Sharing one connection between tabs"
      intro="Only one window, the leader, keeps the (simulated) server connection. The others receive its data through the channel."
      tabId={tabId}
      log={log}
    >
      {!supported && (
        <p className="ex-banner">
          This browser does not support the Web Locks API.
        </p>
      )}
      <div className="ex-card">
        <p>
          Role:{" "}
          <span className="ex-badge" data-testid="role">
            {role === "leader" ? "Leader" : "Follower"}
          </span>
        </p>
        <p className="ex-muted">Latest price</p>
        <p className="ex-big" data-testid="latest-value">
          {latest ? latest.value.toFixed(2) : "-"}
        </p>
        <p className="ex-muted">
          Connections opened by this window:{" "}
          <strong data-testid="connections">{connections}</strong>
        </p>
      </div>
      <p className="ex-muted">
        Open a second window and then close the leader. The other window takes
        over within a moment and keeps the prices coming.
      </p>
    </ExampleFrame>
  );
}

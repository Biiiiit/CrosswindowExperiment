import { useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { useExampleChannel } from "./useExampleChannel";

const KEY = "example-deployed-version"; // stands in for the server
const readDeployed = () => {
  try {
    return localStorage.getItem(KEY) ?? "1.0";
  } catch {
    return "1.0";
  }
};
const nextVersion = (v: string) => {
  const [major, minor] = v.split(".").map(Number);
  return `${major}.${(minor || 0) + 1}`;
};

export default function NewVersionExample() {
  const [running, setRunning] = useState(readDeployed);
  const [latest, setLatest] = useState(running);
  const { tabId, send, log } = useExampleChannel(
    "example-new-version",
    (msg) => {
      if (msg.kind === "new-version" && typeof msg.data === "string")
        setLatest(msg.data);
    },
  );

  function deploy() {
    const next = nextVersion(readDeployed());
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* storage unavailable */
    }
    setLatest(next);
    send("new-version", next);
  }

  return (
    <ExampleFrame
      title="Announcing a new version"
      intro="Deploying a new version in one window tells every other window to offer a refresh."
      tabId={tabId}
      log={log}
    >
      {latest !== running && (
        <div className="ex-banner" data-testid="update-banner">
          <span>Version {latest} is available.</span>
          <button
            onClick={() => {
              setRunning(readDeployed());
              setLatest(readDeployed());
            }}
            data-testid="update-now"
          >
            Update now
          </button>
        </div>
      )}
      <div className="ex-card">
        <p>
          This window runs version{" "}
          <strong data-testid="running-version">{running}</strong>
        </p>
        <button onClick={deploy} data-testid="deploy">
          Deploy a new version
        </button>
      </div>
      <p className="ex-muted">
        "Update now" stands in for reloading the page. In a real app the notice
        appears when one tab notices a new build on the server.
      </p>
    </ExampleFrame>
  );
}

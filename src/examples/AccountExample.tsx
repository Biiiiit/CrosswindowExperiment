import { useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { useExampleChannel } from "./useExampleChannel";

const KEY = "example-session";
const readSession = () => {
  try {
    return localStorage.getItem(KEY) !== "out";
  } catch {
    return true;
  }
};
const writeSession = (loggedIn: boolean) => {
  try {
    localStorage.setItem(KEY, loggedIn ? "in" : "out");
  } catch {
    /* storage unavailable */
  }
};

export default function AccountExample() {
  const [loggedIn, setLoggedIn] = useState(readSession);
  const { tabId, send, log } = useExampleChannel("example-account", (msg) => {
    if (msg.kind === "logout") setLoggedIn(false);
    if (msg.kind === "login") setLoggedIn(true);
  });

  function change(next: boolean) {
    writeSession(next);
    setLoggedIn(next);
    send(next ? "login" : "logout");
  }

  return (
    <ExampleFrame
      title="Logging out of every tab at once"
      intro="Open this example in two windows. Log out in one and watch the other."
      tabId={tabId}
      log={log}
    >
      <div className="ex-card">
        <p>
          Status:{" "}
          <span className="ex-badge" data-testid="account-state">
            {loggedIn ? "Logged in" : "Logged out"}
          </span>
        </p>
        {loggedIn ? (
          <>
            <h2>Welcome back, Sam</h2>
            <p className="ex-muted">
              sam@example.com. You have 3 unread messages and 1 open order.
            </p>
            <button onClick={() => change(false)} data-testid="logout">
              Log out
            </button>
          </>
        ) : (
          <>
            <h2>You are logged out</h2>
            <p className="ex-muted">
              Your account details are no longer shown in this window.
            </p>
            <button onClick={() => change(true)} data-testid="login">
              Log in as Sam
            </button>
          </>
        )}
      </div>
      <p className="ex-muted">
        The login state is saved in the browser, so a window opened later starts
        in the same state. The channel only tells the windows that are already
        open.
      </p>
    </ExampleFrame>
  );
}

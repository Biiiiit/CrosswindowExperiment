import { ExampleFrame } from "./ExampleFrame";
import { useExampleStorage } from "./useExampleStorage";

const KEY = "example-storage-session";
const isState = (raw: string) => raw === "in" || raw === "out";

export default function StorageAccountExample() {
  const { tabId, value, write, log } = useExampleStorage(KEY, "in", isState);
  const loggedIn = value === "in";

  return (
    <ExampleFrame
      title="Logging out of every tab, with the state in storage"
      intro="Open this example in two windows. Log out in one and watch the other."
      tabId={tabId}
      logTitle="What the windows saved and heard"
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
            <button onClick={() => write("out")} data-testid="logout">
              Log out
            </button>
          </>
        ) : (
          <>
            <h2>You are logged out</h2>
            <p className="ex-muted">
              Your account details are no longer shown in this window.
            </p>
            <button onClick={() => write("in")} data-testid="login">
              Log in as Sam
            </button>
          </>
        )}
      </div>
      <p className="ex-muted">
        The login state is the key <code>{KEY}</code> in localStorage. There is
        no separate channel: the change of the key is the message. A window that
        opens later reads the key and starts in the same state. The window that
        logs out hears no event about its own change, so it updates itself.
      </p>
    </ExampleFrame>
  );
}

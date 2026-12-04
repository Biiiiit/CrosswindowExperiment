import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { openPopup } from "./openPopup";
import { usePmLog } from "./pmLog";

// In a real app the identity provider has its own origin. Here it is served from
// the same origin, so that is the one origin this page trusts.
const PROVIDER_ORIGIN = window.location.origin;

export default function LoginExample() {
  const { log, add } = usePmLog();
  const [user, setUser] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const d = e.data as Record<string, unknown> | null;
      if (
        !d ||
        typeof d !== "object" ||
        typeof d.type !== "string" ||
        !d.type.startsWith("login-")
      )
        return;
      // Check who sent it (the window) and where it came from (the origin).
      if (e.source !== popupRef.current) {
        add(
          "rejected",
          `${d.type} from ${e.source === window ? "this page itself" : "an unknown window"}, not from the sign-in popup`,
        );
        return;
      }
      if (e.origin !== PROVIDER_ORIGIN) {
        add("rejected", `${d.type} from unexpected origin "${e.origin}"`);
        return;
      }
      if (d.type === "login-result" && typeof d.user === "string") {
        setUser(d.user);
        add("received", `login-result for ${d.user} from ${e.origin}`);
      } else if (d.type === "login-error") {
        add("received", "login-error: the user denied access");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [add]);

  function signIn() {
    const q = encodeURIComponent(window.location.origin);
    popupRef.current = openPopup(`/examples/login-provider?opener=${q}`, 1);
    add("sent", "opened the sign-in popup");
  }

  return (
    <ExampleFrame
      title="Signing in with a popup"
      intro="The app opens a sign-in window and waits for its answer. The answer arrives as a postMessage."
      log={log}
      logTitle="What this page received"
    >
      <div className="ex-card">
        <p>
          Status:{" "}
          <span className="ex-badge" data-testid="login-state">
            {user ? `Signed in as ${user}` : "Signed out"}
          </span>
        </p>
        {user ? (
          <button
            onClick={() => {
              setUser(null);
              add("sent", "signed out");
            }}
            data-testid="signout"
          >
            Sign out
          </button>
        ) : (
          <button onClick={signIn} data-testid="signin">
            Sign in with Example ID
          </button>
        )}
      </div>
      <div className="ex-card">
        <h2>Try to fool the page</h2>
        <p className="ex-muted">
          This button posts a forged "login-result" from the page itself. The
          page checks which window sent a message, so it ignores the forgery.
        </p>
        <button
          onClick={() =>
            window.postMessage(
              { type: "login-result", user: "Mallory" },
              window.location.origin,
            )
          }
          data-testid="forge"
        >
          Send a forged login
        </button>
      </div>
    </ExampleFrame>
  );
}

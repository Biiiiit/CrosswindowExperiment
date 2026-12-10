import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { openPopup, openPopupAt } from "./openPopup";
import { OriginSwitch, usePartner } from "./Partner";
import { usePmLog } from "./pmLog";

export default function LoginExample() {
  const { log, add } = usePmLog();
  const [user, setUser] = useState<string | null>(null);
  const partner = usePartner();
  const [useReal, setUseReal] = useState(true);
  const real = useReal && partner.partner !== null;
  const popupRef = useRef<Window | null>(null);
  const providerOrigin = useRef(window.location.origin);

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
      if (e.origin !== providerOrigin.current) {
        add(
          "rejected",
          `${d.type} from unexpected origin "${e.origin}" (expected ${providerOrigin.current})`,
        );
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
    const q = `?opener=${encodeURIComponent(window.location.origin)}`;
    if (real && partner.partner) {
      providerOrigin.current = partner.partner.origin;
      popupRef.current = openPopupAt(
        partner.partner.pageUrl("/examples/login-provider") + q,
        1,
      );
    } else {
      providerOrigin.current = window.location.origin;
      popupRef.current = openPopup(`/examples/login-provider${q}`, 1);
    }
    add("sent", `opened the sign-in popup at ${providerOrigin.current}`);
  }

  return (
    <ExampleFrame
      title="Signing in with a popup"
      intro="The app opens a sign-in window from another website and waits for its answer. The answer arrives as a postMessage."
      log={log}
      logTitle="What this page received"
    >
      <OriginSwitch
        state={partner}
        checked={useReal}
        onChange={setUseReal}
        what="sign-in popup"
      />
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

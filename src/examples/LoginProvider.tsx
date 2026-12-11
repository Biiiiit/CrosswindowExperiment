import { ExampleFrame } from "./ExampleFrame";
import { usePmLog } from "./pmLog";

function openerOrigin(): string {
  const raw = new URLSearchParams(window.location.search).get("opener");
  try {
    return raw ? new URL(raw).origin : window.location.origin;
  } catch {
    return window.location.origin;
  }
}

export default function LoginProvider() {
  const { log, add } = usePmLog();
  const target = openerOrigin();
  const hasOpener = window.opener !== null;

  function answer(allow: boolean) {
    const msg = allow
      ? {
          type: "login-result",
          user: "Sam",
          token: "demo-" + Math.random().toString(36).slice(2, 10),
        }
      : { type: "login-error" };
    window.opener?.postMessage(msg, target); // targetOrigin: only that origin may receive it
    add("sent", `${msg.type} to ${target}`);
    window.setTimeout(() => window.close(), 100);
  }

  return (
    <ExampleFrame
      title="Example ID"
      intro="My app wants to know who you are. It will receive your name, but not your password."
      log={log}
      logTitle="What this window sent"
    >
      <div className="ex-card">
        {!hasOpener && (
          <p className="ex-muted">
            This window was not opened by an app, so there is nobody to answer.
          </p>
        )}
        <button
          onClick={() => answer(true)}
          disabled={!hasOpener}
          data-testid="allow"
        >
          Allow
        </button>{" "}
        <button
          onClick={() => answer(false)}
          disabled={!hasOpener}
          data-testid="deny"
        >
          Deny
        </button>
      </div>
      <p className="ex-muted">
        A real provider only answers to origins that the app registered in
        advance. It does not take the target from the address bar, as this demo
        does.
      </p>
    </ExampleFrame>
  );
}

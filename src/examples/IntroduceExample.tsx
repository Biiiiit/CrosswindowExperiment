import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { OriginSwitch, frameInfo, usePartner } from "./Partner";
import { usePmLog } from "./pmLog";

export default function IntroduceExample() {
  const { log, add } = usePmLog();
  const partner = usePartner();
  const [useReal, setUseReal] = useState(true);
  const real = useReal && partner.partner !== null;
  const a = frameInfo("channel.html", partner.partner, real, { role: "a" });
  const b = frameInfo("channel.html", partner.partner, real, { role: "b" });
  const [saw, setSaw] = useState(0);

  const aRef = useRef<HTMLIFrameElement>(null);
  const bRef = useRef<HTMLIFrameElement>(null);
  const ready = useRef({ a: false, b: false });
  const info = useRef(a);
  info.current = a;

  useEffect(() => {
    ready.current = { a: false, b: false };
  }, [a.src]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === window) return;
      const isA = e.source === aRef.current?.contentWindow;
      const isB = e.source === bRef.current?.contentWindow;
      if (!isA && !isB) return;
      if (e.origin !== info.current.expectedOrigin) {
        add(
          "rejected",
          `message from origin "${e.origin}" (expected ${info.current.expectedOrigin})`,
        );
        return;
      }
      const d = e.data as Record<string, unknown> | null;
      if (d?.type !== "ready") {
        setSaw((n) => n + 1); // anything else that reaches this page after the handshake
        return;
      }
      add("received", `ready from widget ${isA ? "A" : "B"}`);
      ready.current[isA ? "a" : "b"] = true;
      if (ready.current.a && ready.current.b) {
        // Introduce them: one end of one channel to each, then step out of the way.
        const channel = new MessageChannel();
        aRef.current?.contentWindow?.postMessage(
          { type: "connect" },
          info.current.targetOrigin,
          [channel.port1],
        );
        bRef.current?.contentWindow?.postMessage(
          { type: "connect" },
          info.current.targetOrigin,
          [channel.port2],
        );
        add(
          "sent",
          "one end of a new channel to widget A and the other end to widget B. The page keeps no end",
        );
        ready.current = { a: false, b: false };
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [add]);

  return (
    <ExampleFrame
      title="Introducing two widgets"
      intro="The page gives each widget one end of a channel and steps out of the way. The widgets then talk directly."
      log={log}
      logTitle="What the page saw"
    >
      <OriginSwitch
        state={partner}
        checked={useReal}
        onChange={setUseReal}
        what="widgets"
      />
      <p className="ex-muted">Widget A: a cart from one website.</p>
      <iframe
        key={`a-${a.src}`}
        ref={aRef}
        src={a.src}
        sandbox={a.sandbox}
        title="Cart widget"
        className="ex-frame"
        style={{ height: "10.5rem" }}
        data-testid="frame-a"
      />
      <p className="ex-muted">
        Widget B: a recommendations box from another website.
      </p>
      <iframe
        key={`b-${b.src}`}
        ref={bRef}
        src={b.src}
        sandbox={b.sandbox}
        title="Recommendations widget"
        className="ex-frame"
        style={{ height: "9rem" }}
        data-testid="frame-b"
      />
      <div className="ex-card">
        <p>
          Messages from the widgets that reached this page after the
          introduction: <strong data-testid="page-saw">{saw}</strong>
        </p>
        <p className="ex-muted">
          Add an item in the cart. Widget B reacts, but this page never sees the
          message. It gave both ends away, so it cannot listen in.
        </p>
      </div>
    </ExampleFrame>
  );
}

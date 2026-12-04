import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { PAYMENT_FRAME } from "./frameDocs";
import { usePmLog } from "./pmLog";

export default function PaymentExample() {
  const { log, add } = usePmLog();
  const [paid, setPaid] = useState<{ token: string; last4: string } | null>(
    null,
  );
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === window) return;
      // The frame has an opaque origin ("null"), so the check is on the window that sent it.
      if (e.source !== frameRef.current?.contentWindow) {
        add(
          "rejected",
          `message from origin "${e.origin}", not from the payment frame`,
        );
        return;
      }
      const d = e.data as Record<string, unknown> | null;
      if (
        d &&
        d.type === "payment-token" &&
        typeof d.token === "string" &&
        /^tok_[a-z0-9]+$/.test(d.token) &&
        typeof d.last4 === "string" &&
        /^\d{4}$/.test(d.last4)
      ) {
        setPaid({ token: d.token, last4: d.last4 });
        add("received", `payment-token ${d.token} (card ending in ${d.last4})`);
      } else {
        add("rejected", "payment-frame message with an unexpected shape");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [add]);

  return (
    <ExampleFrame
      title="An embedded payment form"
      intro="The card form lives in an iframe. The shop only receives a token, never the card number."
      log={log}
      logTitle="What the shop received"
    >
      <div className="ex-card">
        <h2>Your order: €24.00</h2>
        <iframe
          ref={frameRef}
          sandbox="allow-scripts"
          srcDoc={PAYMENT_FRAME}
          title="Payment form"
          className="ex-frame"
          style={{ height: "11rem" }}
          data-testid="payment-frame"
        />
        <p data-testid="payment-state">
          {paid
            ? `Paid with the card ending in ${paid.last4} (token ${paid.token}).`
            : "Not paid yet."}
        </p>
      </div>
      <p className="ex-muted">
        In a real shop the form comes from the payment provider's own origin,
        and the shop checks that origin as well. Here the frame has no real
        origin, so the shop checks which window sent the message.
      </p>
    </ExampleFrame>
  );
}

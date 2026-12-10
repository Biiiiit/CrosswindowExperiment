import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { OriginSwitch, frameInfo, usePartner } from "./Partner";
import { usePmLog } from "./pmLog";

export default function PaymentExample() {
  const { log, add } = usePmLog();
  const partner = usePartner();
  const [useReal, setUseReal] = useState(true);
  const frame = frameInfo(
    "payment.html",
    partner.partner,
    useReal && partner.partner !== null,
  );
  const [giftWrap, setGiftWrap] = useState(false);
  const [paid, setPaid] = useState<{ token: string; last4: string } | null>(
    null,
  );
  const [lastSent, setLastSent] = useState("Nothing sent yet");

  const total = giftWrap ? 29 : 24;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const frameInfoRef = useRef(frame);
  frameInfoRef.current = frame;
  const totalRef = useRef(total);
  totalRef.current = total;

  function sendAmount(value: number) {
    frameRef.current?.contentWindow?.postMessage(
      { type: "amount", currency: "EUR", value },
      frameInfoRef.current.targetOrigin,
    );
    add("sent", `amount €${value.toFixed(2)} to the payment frame`);
    setLastSent(`amount = ${value.toFixed(2)}`);
  }

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === window) return;
      if (e.source !== frameRef.current?.contentWindow) return;
      if (e.origin !== frameInfoRef.current.expectedOrigin) {
        add(
          "rejected",
          `message from origin "${e.origin}" (expected ${frameInfoRef.current.expectedOrigin})`,
        );
        return;
      }
      const d = e.data as Record<string, unknown> | null;
      if (d?.type === "ready") {
        add("received", "ready from the payment frame");
        sendAmount(totalRef.current); // the frame cannot show a price until the shop tells it
      } else if (
        d?.type === "payment-token" &&
        typeof d.token === "string" &&
        /^tok_[a-z0-9]+$/.test(d.token) &&
        typeof d.last4 === "string" &&
        /^\d{4}$/.test(d.last4)
      ) {
        setPaid({ token: d.token, last4: d.last4 });
        add("received", `payment-token ${d.token} (card ending in ${d.last4})`);
      } else {
        add("rejected", "a message with an unexpected shape");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [add]);

  return (
    <ExampleFrame
      title="An embedded payment form"
      intro="The card form is a page from the payment provider, shown inside the shop. The shop tells it the amount. The form tells the shop a token, never the card number."
      log={log}
      logTitle="What the shop sent and received"
    >
      <OriginSwitch state={partner} checked={useReal} onChange={setUseReal} />
      <div className="ex-card">
        <h2>Shop: your order</h2>
        <p>
          Order total: €
          <strong data-testid="order-total">{total.toFixed(2)}</strong>
        </p>
        <button
          onClick={() => {
            const next = !giftWrap;
            setGiftWrap(next);
            sendAmount(next ? 29 : 24);
          }}
          data-testid="gift-wrap"
        >
          {giftWrap ? "Remove gift wrap (−€5)" : "Add gift wrap (+€5)"}
        </button>
        <p className="ex-muted">
          Last message to the payment frame:{" "}
          <span data-testid="last-sent">{lastSent}</span>
        </p>
      </div>
      <p className="ex-muted">
        Below: the payment provider's page, in an iframe.
      </p>
      <iframe
        key={frame.src}
        ref={frameRef}
        src={frame.src}
        sandbox={frame.sandbox}
        title="Payment form"
        className="ex-frame"
        style={{ height: "13rem" }}
        data-testid="payment-frame"
      />
      <p data-testid="payment-state">
        {paid
          ? `Paid with the card ending in ${paid.last4} (token ${paid.token}).`
          : "Not paid yet."}
      </p>
    </ExampleFrame>
  );
}

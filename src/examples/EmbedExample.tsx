import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { OriginSwitch, frameInfo, usePartner } from "./Partner";
import { usePmLog } from "./pmLog";

export default function EmbedExample() {
  const { log, add } = usePmLog();
  const partner = usePartner();
  const [useReal, setUseReal] = useState(true);
  const frame = frameInfo(
    "embed.html",
    partner.partner,
    useReal && partner.partner !== null,
  );
  const [height, setHeight] = useState(160);
  const [dark, setDark] = useState(false);
  const [name, setName] = useState("Sam");
  const [questions, setQuestions] = useState<string[]>([]);

  const frameRef = useRef<HTMLIFrameElement>(null);
  const frameInfoRef = useRef(frame);
  frameInfoRef.current = frame;
  const stateRef = useRef({ dark, name });
  stateRef.current = { dark, name };

  function toFrame(msg: unknown, label: string) {
    frameRef.current?.contentWindow?.postMessage(
      msg,
      frameInfoRef.current.targetOrigin,
    );
    add("sent", label);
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
        add("received", "ready from the widget");
        const s = stateRef.current;
        toFrame({ type: "visitor", name: s.name }, `visitor = ${s.name}`);
        toFrame(
          { type: "theme", value: s.dark ? "dark" : "light" },
          `theme = ${s.dark ? "dark" : "light"}`,
        );
      } else if (
        d?.type === "resize" &&
        typeof d.height === "number" &&
        Number.isFinite(d.height)
      ) {
        // The widget is not trusted: keep the value within sensible limits.
        const next = Math.min(800, Math.max(60, Math.round(d.height)));
        setHeight(next);
        add("received", `resize to ${next} px`);
      } else if (d?.type === "question" && typeof d.text === "string") {
        setQuestions((q) => [d.text as string, ...q].slice(0, 5));
        add("received", `question: ${d.text}`);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [add]);

  return (
    <ExampleFrame
      title="An embedded widget on a page"
      intro="The widget is a page from another website, shown inside this one. The two talk by message: the page sets the visitor name and theme, the widget reports its height and its questions."
      log={log}
      logTitle="What the page and the widget said"
    >
      <OriginSwitch
        state={partner}
        checked={useReal}
        onChange={setUseReal}
        what="widget"
      />
      <div className="ex-card">
        <h2>Page controls</h2>
        <label>
          Visitor name
          <input
            type="text"
            value={name}
            maxLength={40}
            data-testid="visitor-name"
            onChange={(e) => {
              setName(e.target.value);
              if (e.target.value.trim())
                toFrame(
                  { type: "visitor", name: e.target.value },
                  `visitor = ${e.target.value}`,
                );
            }}
          />
        </label>
        <p>
          <button
            onClick={() => {
              const next = !dark;
              setDark(next);
              toFrame(
                { type: "theme", value: next ? "dark" : "light" },
                `theme = ${next ? "dark" : "light"}`,
              );
            }}
            data-testid="theme"
          >
            Switch the widget to {dark ? "light" : "dark"}
          </button>
        </p>
        <p>
          Widget frame height:{" "}
          <strong data-testid="frame-height">{height}</strong> px
        </p>
        <p>
          Questions asked in the widget:{" "}
          <span data-testid="questions">
            {questions.length ? questions.join(" | ") : "none yet"}
          </span>
        </p>
      </div>
      <p className="ex-muted">
        Below: the widget's page, in an iframe. Text of this page continues
        under it.
      </p>
      <iframe
        key={frame.src}
        ref={frameRef}
        src={frame.src}
        sandbox={frame.sandbox}
        title="FAQ widget"
        className="ex-frame"
        style={{ height }}
        data-testid="embed-frame"
      />
      <p>Text of the page, below the widget.</p>
    </ExampleFrame>
  );
}

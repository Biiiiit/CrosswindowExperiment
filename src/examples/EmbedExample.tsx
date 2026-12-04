import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { EMBED_FRAME } from "./frameDocs";
import { usePmLog } from "./pmLog";

export default function EmbedExample() {
  const { log, add } = usePmLog();
  const [height, setHeight] = useState(120);
  const [dark, setDark] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === window) return;
      if (e.source !== frameRef.current?.contentWindow) {
        add(
          "rejected",
          `message from origin "${e.origin}", not from the embedded frame`,
        );
        return;
      }
      const d = e.data as Record<string, unknown> | null;
      if (
        d &&
        d.type === "resize" &&
        typeof d.height === "number" &&
        Number.isFinite(d.height)
      ) {
        // The frame is not trusted: keep the value within sensible limits.
        const next = Math.min(800, Math.max(60, Math.round(d.height)));
        setHeight(next);
        add("received", `resize to ${next} px`);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [add]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    frameRef.current?.contentWindow?.postMessage(
      { type: "theme", value: next ? "dark" : "light" },
      "*",
    );
    add("sent", `theme ${next ? "dark" : "light"}`);
  }

  return (
    <ExampleFrame
      title="An embedded widget that resizes itself"
      intro="The widget tells the page how tall it is, so the page can fit the frame around it."
      log={log}
      logTitle="What the page and the widget said"
    >
      <p>Text of the page, above the widget.</p>
      <iframe
        ref={frameRef}
        sandbox="allow-scripts"
        srcDoc={EMBED_FRAME}
        title="FAQ widget"
        className="ex-frame"
        style={{ height }}
        data-testid="embed-frame"
      />
      <p>Text of the page, below the widget.</p>
      <p>
        Frame height: <strong data-testid="frame-height">{height}</strong> px
      </p>
      <button onClick={toggleTheme} data-testid="theme">
        Switch the widget to {dark ? "light" : "dark"}
      </button>
    </ExampleFrame>
  );
}

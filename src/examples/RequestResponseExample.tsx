import { useEffect, useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { OriginSwitch, frameInfo, usePartner } from "./Partner";
import { usePmLog } from "./pmLog";

interface Question {
  a: number;
  op: "+" | "×";
  b: number;
  delay: number;
}
type Row = {
  q: Question;
  status: "waiting" | "answered" | "failed";
  answer?: number;
  ms?: number;
};

const QUESTIONS: Question[] = [
  { a: 17, op: "×", b: 23, delay: 1200 },
  { a: 9, op: "×", b: 9, delay: 600 },
  { a: 123, op: "+", b: 877, delay: 100 },
];

export default function RequestResponseExample() {
  const { log, add } = usePmLog();
  const partner = usePartner();
  const [useReal, setUseReal] = useState(true);
  const frame = frameInfo(
    "channel.html",
    partner.partner,
    useReal && partner.partner !== null,
    { role: "rpc" },
  );
  const [ready, setReady] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const info = useRef(frame);
  info.current = frame;

  useEffect(() => {
    setReady(false);
  }, [frame.src]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === window || e.source !== frameRef.current?.contentWindow)
        return;
      if (e.origin !== info.current.expectedOrigin) return;
      if ((e.data as { type?: unknown } | null)?.type === "ready") {
        setReady(true);
        add("received", "ready from the calculator widget");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [add]);

  function ask(index: number, q: Question) {
    // A new channel for every question: its second port travels with the question,
    // and the answer comes back on the first port. No ids are needed to match them.
    const channel = new MessageChannel();
    const t0 = performance.now();
    const timer = setTimeout(() => {
      channel.port1.close();
      setRows((r) =>
        r.map((row, i) => (i === index ? { ...row, status: "failed" } : row)),
      );
    }, 5000);
    channel.port1.onmessage = (ev) => {
      clearTimeout(timer);
      channel.port1.close();
      const d = ev.data as { answer?: unknown } | null;
      if (typeof d?.answer !== "number") return;
      const ms = Math.round(performance.now() - t0);
      setRows((r) =>
        r.map((row, i) =>
          i === index
            ? { ...row, status: "answered", answer: d.answer as number, ms }
            : row,
        ),
      );
      add(
        "received",
        `answer ${d.answer} to "${q.a} ${q.op} ${q.b}" after ${ms} ms`,
      );
    };
    frameRef.current?.contentWindow?.postMessage(
      { type: "ask", question: q },
      info.current.targetOrigin,
      [channel.port2],
    );
    add("sent", `question ${q.a} ${q.op} ${q.b}, with its own reply port`);
  }

  function askAll() {
    setRows(QUESTIONS.map((q) => ({ q, status: "waiting" })));
    QUESTIONS.forEach((q, i) => ask(i, q));
  }

  return (
    <ExampleFrame
      title="Asking a question and waiting for the answer"
      intro="Every question travels with its own reply channel, so each answer finds its way back to the question that asked for it."
      log={log}
      logTitle="What the page sent and received"
    >
      <OriginSwitch
        state={partner}
        checked={useReal}
        onChange={setUseReal}
        what="calculator widget"
      />
      <iframe
        key={frame.src}
        ref={frameRef}
        src={frame.src}
        sandbox={frame.sandbox}
        title="Calculator widget"
        className="ex-frame"
        style={{ height: "9.5rem" }}
        data-testid="rpc-frame"
      />
      <div className="ex-card">
        <button onClick={askAll} disabled={!ready} data-testid="ask-all">
          Ask three questions at once
        </button>
        {rows.length > 0 && (
          <table className="index" data-testid="answers">
            <thead>
              <tr>
                <th>Question</th>
                <th>Status</th>
                <th>Answer</th>
                <th>Took</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} data-testid="answer-row">
                  <td>
                    {r.q.a} {r.q.op} {r.q.b}
                  </td>
                  <td>{r.status}</td>
                  <td>{r.answer ?? "-"}</td>
                  <td>{r.ms !== undefined ? `${r.ms} ms` : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="ex-muted">
          The widget answers the last question first. The table still shows each
          answer next to its own question.
        </p>
      </div>
    </ExampleFrame>
  );
}

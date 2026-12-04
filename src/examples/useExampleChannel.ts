import { useCallback, useRef, useState } from "react";
import { useBroadcastChannel } from "../hooks/useBroadcastChannel";

export interface Msg {
  from: string;
  kind: string;
  data?: unknown;
}
export interface LogEntry {
  id: number;
  dir: "sent" | "received" | "rejected";
  text: string;
}
export type Send = (kind: string, data?: unknown) => void;

function isMsg(d: unknown): d is Msg {
  if (typeof d !== "object" || d === null) return false;
  const m = d as Record<string, unknown>;
  return typeof m.from === "string" && typeof m.kind === "string";
}

/** One channel per example, plus a short log of what this tab sent and received. */
export function useExampleChannel(
  name: string,
  onMessage: (msg: Msg, send: Send) => void,
) {
  const [tabId] = useState(() => Math.random().toString(36).slice(2, 6));
  const [log, setLog] = useState<LogEntry[]>([]);
  const counter = useRef(0);
  const sendRef = useRef<Send>(() => {});

  const add = useCallback((dir: LogEntry["dir"], text: string) => {
    setLog((prev) =>
      [{ id: counter.current++, dir, text }, ...prev].slice(0, 8),
    );
  }, []);

  const post = useBroadcastChannel<Msg>(name, (data) => {
    if (!isMsg(data)) return; // validate: types are erased at runtime
    onMessage(data, sendRef.current);
    add("received", `${data.kind} (from tab ${data.from})`);
  });

  const send = useCallback<Send>(
    (kind, data) => {
      post({ from: tabId, kind, data });
      add("sent", kind);
    },
    [post, tabId, add],
  );
  sendRef.current = send;

  return { tabId, send, log };
}

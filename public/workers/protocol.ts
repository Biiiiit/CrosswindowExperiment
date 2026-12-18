/** Messages that the hub worker sends to a tab. Shared by the worker and the hook. */
export type HubMessage =
  | {
      type: "welcome";
      workerId: string;
      startedAt: number;
      counter: number;
      tickets: number;
      feed: { n: number; price: number; opened: number };
      ids: string[];
      byBye: number;
      byTimeout: number;
      rejected: number;
      connectionsEver: number;
    }
  | { type: "peers"; ids: string[]; byBye: number; byTimeout: number }
  | { type: "chat"; from: string; text: string }
  | { type: "counter"; value: number; by: string }
  | { type: "ticket"; n: number }
  | { type: "tickets"; last: number }
  | { type: "tick"; n: number; price: number; opened: number }
  | { type: "pong"; t: number }
  | { type: "rejected"; reason: string; total: number }
  | {
      type: "burst";
      from: string;
      runId: string;
      seq: number;
      total: number;
      bytes: number;
      sentAt: number;
      payload: string;
    }
  | { type: "end"; from: string; runId: string; total: number }
  | { type: "report"; from: string; runId: string; stats: unknown };

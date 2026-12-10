import { useEffect, useState } from "react";
import "./examples.css";

/**
 * A second origin that serves this same app. postMessage only gets interesting when the
 * two windows really are different origins. A partner comes from one of two places:
 *  - VITE_PARTNER_URL: a second deployment of this site (any host), or
 *  - on localhost: the same dev server reached as 127.0.0.1, which is another origin.
 */
export interface Partner {
  origin: string;
  kind: "configured" | "loopback";
  pageUrl: (path: string) => string; // an app route, for example "/examples/login-provider"
  assetUrl: (rel: string) => string; // a file from /public, for example "frames/ping.html"
}

export interface PartnerState {
  status: "checking" | "ready" | "none";
  partner: Partner | null;
}

function build(
  origin: string,
  basePath: string,
  kind: Partner["kind"],
): Partner {
  const base = basePath.replace(/\/$/, "");
  return {
    origin,
    kind,
    pageUrl: (p) => `${origin}${base}${p}`,
    assetUrl: (r) => `${origin}${base}/${r}`,
  };
}

export function usePartner(): PartnerState {
  const [state, setState] = useState<PartnerState>({
    status: "checking",
    partner: null,
  });

  useEffect(() => {
    const raw = import.meta.env.VITE_PARTNER_URL as string | undefined;
    if (raw) {
      try {
        const u = new URL(raw);
        if (u.origin !== window.location.origin) {
          setState({
            status: "ready",
            partner: build(u.origin, u.pathname, "configured"),
          });
          return;
        }
      } catch {
        /* not a valid URL: fall through */
      }
    }
    if (window.location.hostname !== "localhost") {
      setState({ status: "none", partner: null });
      return;
    }
    if (typeof fetch !== "function") {
      setState({ status: "none", partner: null });
      return;
    }
    const origin = window.location.origin.replace("localhost", "127.0.0.1");
    const base = import.meta.env.BASE_URL;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 1500);
    // no-cors: we only want to know whether something answers at 127.0.0.1.
    fetch(`${origin}${base}frames/ping.html`, {
      mode: "no-cors",
      signal: abort.signal,
    })
      .then(() =>
        setState({ status: "ready", partner: build(origin, base, "loopback") }),
      )
      .catch(() => {
        if (!abort.signal.aborted) setState({ status: "none", partner: null });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, []);

  return state;
}

export interface FrameInfo {
  src: string;
  /** The origin that messages from the frame must have. */
  expectedOrigin: string;
  /** The targetOrigin to use when sending to the frame. */
  targetOrigin: string;
  sandbox: string | undefined;
}

/** A real second origin if asked for and available, otherwise a sandboxed frame (origin "null"). */
export function frameInfo(
  file: string,
  partner: Partner | null,
  real: boolean,
  extra: Record<string, string> = {},
): FrameInfo {
  const query = new URLSearchParams({
    ...extra,
    parent: window.location.origin,
  }).toString();
  if (real && partner) {
    return {
      src: `${partner.assetUrl(`frames/${file}`)}?${query}`,
      expectedOrigin: partner.origin,
      targetOrigin: partner.origin,
      sandbox: undefined,
    };
  }
  // A sandboxed frame has an opaque origin, so the only valid targetOrigin for it is "*".
  return {
    src: `${import.meta.env.BASE_URL}frames/${file}?${query}`,
    expectedOrigin: "null",
    targetOrigin: "*",
    sandbox: "allow-scripts",
  };
}

export function OriginSwitch(props: {
  state: PartnerState;
  checked: boolean;
  onChange: (v: boolean) => void;
  what?: string;
}) {
  const what = props.what ?? "frame";
  if (props.state.status === "checking")
    return <p className="ex-muted">Looking for a second origin...</p>;
  if (!props.state.partner) {
    return (
      <p className="ex-muted" data-testid="no-partner">
        No second origin is available, so the {what} is sandboxed instead: the
        browser gives it the origin "null".
      </p>
    );
  }
  return (
    <label className="ex-muted">
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
        data-testid="real-origin"
      />{" "}
      Load the {what} from a second origin ({props.state.partner.origin})
    </label>
  );
}

# Research: Cross-Window Communication in the Browser

Ruben, Fontys ICT (Software Engineering)

## 1. Introduction

Web applications often run in more than one browsing context at the same time: the same app open in several tabs, a payment or login popup, an embedded widget in an iframe, or a detached panel. The browser offers several ways to pass data between these contexts. They differ in who can talk to whom, how reliable delivery is, and what security risks they carry. This document answers the research questions of the research plan through a literature study. Section 8 lists which findings still have to be verified in the proof-of-concept test bench, because documentation does not always match real browser behaviour.

## 2. Overview of the mechanisms (sub-question 1)

| Mechanism                           | Type                           | Reach                                                                                     | Direction             |
| ----------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------- | --------------------- |
| `window.postMessage`                | Message passing                | Windows with a reference to each other (opener, popup, iframe, parent), also cross-origin | One-to-one            |
| `MessageChannel` / `MessagePort`    | Message passing                | Any two contexts that can exchange a port, including workers                              | One-to-one, private   |
| `BroadcastChannel`                  | Message passing                | Same-origin contexts, by channel name                                                     | One-to-many           |
| `storage` event (`localStorage`)    | Side effect of storage         | Same-origin documents                                                                     | One-to-many           |
| `SharedWorker`                      | Shared thread with ports       | Same-origin contexts that load the same worker                                            | Many-to-one hub       |
| Service Worker messaging            | Message passing via the worker | Same-origin pages controlled by the worker                                                | Hub and broadcast     |
| Web Locks API                       | Coordination                   | Same-origin contexts                                                                      | Not a message channel |
| Server relay (WebSocket or similar) | Via backend                    | Any device or browser                                                                     | Any                   |

Older techniques also exist, such as polling `IndexedDB` or cookies, or using `window.name` and URL fragments. They are mostly superseded by the mechanisms above and are only noted for completeness.

## 3. Mechanisms in detail (sub-questions 2 and 3)

### 3.1 `window.postMessage`

**What it does.** A window sends a message to another window it holds a reference to: the return value of `window.open`, `window.opener`, `window.parent`, or an iframe's `contentWindow`. It is the only mechanism in this list that works across origins by design.

**Capabilities.** Data is copied with the structured clone algorithm, so objects, arrays, dates, maps and binary data work, but functions and DOM nodes do not. Ownership of some objects (for example `ArrayBuffer`, `MessagePort`) can be transferred instead of copied. The sender chooses a `targetOrigin`, and the receiver can read `event.origin` and `event.source`.

**Limitations.** It needs a reference to the other window, so two unrelated tabs cannot use it. Delivery is fire-and-forget: there is no acknowledgement and nothing is queued for a window that is closed.

**Security.** This is the mechanism with the most documented pitfalls. A receiver must check `event.origin` against an explicit allow-list and validate the structure of `event.data`, because any window that holds a reference can send a message. In a study of the 10,000 most popular websites, Son and Shmatikov (2013) found 2,245 hosts that use postMessage and exploitable flaws in 84 popular sites, because many receivers checked the origin incorrectly or not at all. A sender should never use `"*"` as `targetOrigin` for sensitive data (MDN Web Docs, n.d.-a). Related is the Cross-Origin-Opener-Policy header, which can sever the opener relationship and therefore the channel (relevant for popup flows such as OAuth).

**Effort.** Low for a basic setup, but correct origin and schema validation adds code.

_Test bench:_ [postMessage proof of concept](/poc/post-message)

### 3.2 `MessageChannel` and `MessagePort`

**What it does.** It creates a pair of connected ports. One port is kept, the other is transferred to another context (an iframe, a worker, or another window) through `postMessage`. After that, the two contexts talk directly over a private channel.

**Capabilities.** The channel is private to its two ends, which is safer than broadcasting on the window object, and it can be set up across origins once the port has been handed over. It is also the basis for communication with workers, including `SharedWorker`.

**Limitations.** It still needs an initial `postMessage` handshake and so a window reference. A port is one-to-one, so many clients mean many channels. If a port is used through `addEventListener`, `port.start()` must be called.

**Security.** After the handshake there is no origin attached to each message, so the trust decision happens once, at the handshake. That handshake must therefore validate the origin.

_Test bench:_ [MessageChannel proof of concept](/poc/message-channel)

### 3.3 `BroadcastChannel`

**What it does.** Any same-origin context can join a channel by name and post to all other joined contexts: tabs, windows, iframes and workers.

**Capabilities.** It is the simplest way to reach all open tabs of an app without any reference between them. Messages are structured clones.

**Limitations.** Only contexts that are open at the moment of sending receive the message. There is no persistence, no acknowledgement and no delivery guarantee for a tab that is frozen or discarded. A channel instance does not receive its own messages, so a tab must update its own state separately. It is limited to the same origin, and, as described in section 4, to the same top-level site in partitioned contexts (MDN Web Docs, n.d.-b).

**Security.** Any same-origin script can join a channel by name and read or send messages. Because a message always comes from the same origin, the origin check of postMessage is not needed here. This holds only while all same-origin code is trusted: an injected script (for example through XSS) can post to the channel as well, so messages should still be validated.

**Effort.** Very low. It is the least code of the message-passing options.

_Test bench:_ [BroadcastChannel proof of concept](/poc/broadcast-channel)

### 3.4 The `storage` event

**What it does.** When one document changes `localStorage`, other same-origin documents receive a `storage` event with the key, old value and new value. This was the classic cross-tab trick before `BroadcastChannel`.

**Capabilities.** The data is persistent, so a tab that opens later can read the current state. It has broad support, including old browsers.

**Limitations.** Values are strings only, so objects need serialization. The event is not fired in the window that made the change, and normally not when the value is unchanged (MDN Web Docs, n.d.-c). `localStorage` is synchronous and can block the main thread for large values, and the quota is small (a few megabytes). Using storage as a message bus leaves junk behind that has to be cleaned up. `sessionStorage` is not shared between tabs, and its storage event only reaches other contexts in the same tab, such as iframes (MDN Web Docs, n.d.-c).

**Security.** Anything in `localStorage` is readable by every same-origin script, so it should not hold secrets.

_Test bench:_ [storage event proof of concept](/poc/storage-event)

### 3.5 `SharedWorker`

**What it does.** One worker instance is shared by all same-origin contexts that start it with the same script URL (and name). Each context connects through its own `MessagePort`, and the worker keeps shared state or shared resources.

**Capabilities.** It gives one source of truth outside any tab. Typical uses are one shared WebSocket connection for all tabs, shared caching, or a central coordinator that decides which tab does what.

**Limitations.** Debugging is harder than for the other mechanisms. The worker has no direct way of learning that a connected tab has closed, so port bookkeeping needs a workaround such as heartbeats. Support has been uneven: Safari dropped it for a period and re-added it in version 16, and Chrome on Android was long the exception (see section 5). Pages that use a shared worker were also kept out of the back/forward cache; a Chrome engineer announced plans to enable it for such pages in Chrome 146 (Sato, 2026).

**Security.** Same-origin only. The worker is an additional shared surface, so it should validate messages from all its clients.

_Test bench:_ [SharedWorker proof of concept](/poc/shared-worker)

### 3.6 Service Worker messaging

**What it does.** A service worker can list its client pages and post messages to them, and pages can message the worker. It can therefore act as a hub between tabs.

**Limitations.** A service worker can be stopped by the browser when idle, so it must not hold state in memory. It is meant for network interception and offline support, and using it only as a message hub adds a lifecycle that is hard to reason about.

_Test bench:_ [Service Worker proof of concept](/poc/service-worker)

### 3.7 Web Locks API

**What it does.** It is not a messaging mechanism. It lets contexts of the same origin request named locks, which are released automatically when the holding context goes away.

**Use.** It is well suited to leader election (MDN Web Docs, n.d.-d): exactly one tab holds a lock and does the shared work (for example keep a WebSocket open), while the others receive the results through `BroadcastChannel`. This is a common replacement for `SharedWorker` where that is not available. The API only works in secure contexts, so HTTPS or localhost (MDN Web Docs, n.d.-d).

_Test bench:_ [Web Locks proof of concept](/poc/web-locks)

### 3.8 Server relay

**What it does.** Every window talks to a backend, for example over WebSocket, and the server relays messages.

**Use.** It is the only option that also works between different devices and browsers, and it can offer persistence and ordering. The cost is latency, infrastructure, and the app depending on a network connection even for tabs on the same machine. It is included as a reference point for the browser-only options.

_Test bench:_ [WebSocket relay proof of concept](/poc/websocket-relay)

## 4. Security and privacy (sub-question 2)

Three themes recur across the mechanisms.

**Validate every message.** For `postMessage`, check the origin and the shape of the data. For the same-origin mechanisms, check the shape of the data as well, since an injected script can post to the same channel.

**Minimise what is exposed.** Do not put secrets in `localStorage` or in broadcast messages. Use the narrowest mechanism that works, for example a private `MessageChannel` instead of a broadcast.

**Storage partitioning changes the reach of same-origin mechanisms.** Browsers have been partitioning third-party state to prevent cross-site tracking. An explainer on opener storage partitioning states that this separates first-party and third-party storage buckets for an origin, and that it also covers some communication APIs: `BroadcastChannel`, `SharedWorker` and Web Locks (Explainers by Googlers, n.d.). In practice, a widget that is embedded in several sites as a third-party iframe can no longer assume that all its instances share a channel across those sites. The same explainer discusses how an `opener` reference could be used to bridge two partitions and how proposals aim to close that route. MDN gives a concrete example: an iframe from b.com embedded in a page on a.com cannot reach a page open on b.com, although both are technically same-origin (MDN Web Docs, n.d.-b). For a first-party application with its own tabs this has little effect, but it matters for embedded widgets.

## 5. Browser support and API stability (sub-question 4)

postMessage has been available across browsers since 2015 (MDN Web Docs, n.d.-a). BroadcastChannel has been supported in all major engines since Safari 15.4 in March 2022, after Chrome 54 and Firefox 38 (Web Platform DX, n.d.-b). The Web Locks API arrived in Chrome 69, Firefox 96 and Safari 15.4 (MDN Web Docs, n.d.-d), and the storage event is the oldest of the group, supported since Chrome 1 and Safari 4 (MDN Web Docs, n.d.-c). `SharedWorker` needs more care. According to Can I use (n.d.), it is supported in Chrome (desktop), Edge, Firefox (including Android) and Safari from version 16, including iOS. Chrome for Android is the known exception: the web-features page for shared workers lists it as a blocker for the baseline status (Web Platform DX, n.d.-a). The more recent caniuse data does list Chrome for Android as supported in a recent version, which contradicts the web-features page. This has to be checked on a real device before it is relied on. The `SharedWorker` options `type` and `name` also have uneven support: Safari does not support the `name` option in the data consulted.

## 6. Fit with a React and TypeScript frontend (sub-question 4)

None of the mechanisms is tied to a framework, but they fit React in a consistent way.

- **Wrap the mechanism in a custom hook or a small service.** A hook such as `useBroadcastChannel(name)` opens the channel in an effect and closes it in the cleanup function. Without the cleanup, channels and listeners leak, and React Strict Mode in development (which mounts effects twice) exposes this quickly.
- **Keep the transport separate from state.** Messages should update a store (for example a reducer or an external store read with `useSyncExternalStore`) and not component state directly. This keeps the channel logic testable without rendering components.
- **Type the messages.** A TypeScript discriminated union (`{ type: 'cart/updated', payload: ... }`) gives compile-time safety, but types are erased at runtime. Incoming data from `postMessage` still needs runtime validation, for example with a schema validator, before it is trusted.
- **Avoid echo loops.** When a received message updates state and state changes trigger a new broadcast, tabs can ping each other endlessly. A source id or version number on each message prevents this.

## 7. Comparison on quality criteria (ISO/IEC 25010)

The table summarises what the literature says. Latency and reliability are expectations to be tested, not measured results.

| Mechanism          | Performance efficiency             | Reliability                            | Security                                              | Compatibility          | Maintainability                     |
| ------------------ | ---------------------------------- | -------------------------------------- | ----------------------------------------------------- | ---------------------- | ----------------------------------- |
| `postMessage`      | Fast, copy cost grows with payload | No ack, no queue, needs live reference | Needs origin and schema checks, cross-origin possible | Universal              | Moderate: validation code           |
| `MessageChannel`   | Fast, direct                       | No ack, port lifetime tied to context  | Trust decision at handshake                           | Universal              | Moderate                            |
| `BroadcastChannel` | Fast, structured clone             | Only open tabs receive, no ack         | Same-origin only, no sender identity                  | Modern browsers        | High: very little code              |
| `storage` event    | Synchronous storage, small quota   | Persistent, but no ack and string-only | Visible to all same-origin scripts                    | Very broad             | Moderate: serialization and cleanup |
| `SharedWorker`     | Good for shared resources          | Central state, but no close detection  | Same-origin only                                      | Uneven (see section 5) | Lower: debugging and bookkeeping    |
| Service Worker     | Wake-up cost possible              | Worker may be stopped                  | Same-origin only                                      | Broad                  | Lower: lifecycle                    |
| Web Locks          | Not a data channel                 | Lock released when holder goes away    | Same-origin only                                      | Modern browsers        | Moderate: pairs with a channel      |
| Server relay       | Network latency                    | Can persist and order                  | Standard server security                              | Universal              | Highest infrastructure cost         |

## 8. Selection for the proof of concept and open questions (sub-question 5)

The literature gives guidance on what to build, and also leaves questions that only a test bench can answer.

**Proposed core set:** `postMessage` (opener and iframe, including a cross-origin case), `MessageChannel`, `BroadcastChannel`, the `storage` event and `SharedWorker`. **Extended, if time allows:** Web Locks combined with `BroadcastChannel` as leader election, Service Worker messaging, and a WebSocket relay as reference.

**Questions to verify in practice:**

1. Is a message delivered, and in order, when a burst of messages is sent (for example 1,000)?
2. What happens to messages when the receiving tab is reloaded, closed, in the background, or frozen?
3. What is the largest payload that still works for each mechanism, and what does it cost in latency?
4. Can a different origin or an unrelated window send or read messages, and what happens when origin checks are left out?
5. Does an open channel or worker connection affect back/forward cache eligibility in each browser?
6. Do `SharedWorker` and `BroadcastChannel` behave the same in Chromium, Firefox and WebKit, and on a real Android Chrome device?
7. How are channels affected in a third-party iframe under storage partitioning?

## 9. Conclusions

1. The browser offers about seven distinct mechanisms. They fall into three groups: direct messaging between windows with a reference (`postMessage`, `MessageChannel`), same-origin broadcast and shared state (`BroadcastChannel`, `storage` event, `SharedWorker`, Service Worker, with Web Locks for coordination), and the server relay.
2. Only `postMessage` and a `MessageChannel` set up through it cross origins. Everything else is bound to one origin, and partitioning can narrow this further for embedded third-party content.
3. For syncing state between tabs of one app, `BroadcastChannel` is the simplest and the most maintainable option, and the `storage` event remains useful where persistence or very old browsers matter.
4. `SharedWorker` is the right tool when a shared resource such as one connection or one cache is needed, at the price of more complexity and uneven support. Web Locks plus `BroadcastChannel` is the lighter alternative.
5. Security is not automatic for any mechanism. Every message needs validation, and for `postMessage` the origin check is essential.

## References

Sources are cited in APA 7th edition style. Entries show n.d. where the page gives no date.

- Can I use. (n.d.). _SharedWorker API_ [Browser compatibility data]. https://caniuse.com/mdn-api_sharedworker
- Explainers by Googlers. (n.d.). _Opener storage partitioning_ [Explainer]. https://explainers-by-googlers.github.io/opener-storage-partitioning
- MDN Web Docs. (n.d.-a). _Window: postMessage() method_. Mozilla. https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage
- MDN Web Docs. (n.d.-b). _Broadcast Channel API_. Mozilla. https://developer.mozilla.org/docs/Web/API/Broadcast_Channel_API
- MDN Web Docs. (n.d.-c). _Window: storage event_. Mozilla. https://developer.mozilla.org/en-US/docs/Web/Events/storage
- MDN Web Docs. (n.d.-d). _Web Locks API_. Mozilla. https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API
- Sato, A. (2026, February 1). _PSA: Enabling BFCache for pages using Shared Workers_ [Online forum post]. blink-dev. https://groups.google.com/a/chromium.org/g/blink-dev/c/l7bzGz4dDxY
- Son, S., & Shmatikov, V. (2013). The postman always rings twice: Attacking and defending postMessage in HTML5 websites. In _Proceedings of the 20th Annual Network and Distributed System Security Symposium (NDSS 2013)_. Internet Society. https://www.ndss-symposium.org/ndss2013/postman-always-rings-twice-attacking-and-defending-postmessage-html5-websites
- Web Platform DX. (n.d.-a). _Shared worker_ [Web features explorer]. https://web-platform-dx.github.io/web-features-explorer/features/shared-workers/
- Web Platform DX. (n.d.-b). _BroadcastChannel_ [Web features explorer]. https://web-platform-dx.github.io/web-features-explorer/features/broadcast-channel

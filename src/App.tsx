import { NavLink, Navigate, Outlet, Route, Routes } from "react-router-dom";
import PostMessagePopup from "./examples/PostMessagePopup";
import LoginExample from "./examples/LoginExample";
import LoginProvider from "./examples/LoginProvider";
import PaymentExample from "./examples/PaymentExample";
import EmbedExample from "./examples/EmbedExample";
import AccountExample from "./examples/AccountExample";
import EditorExample from "./examples/EditorExample";
import LiveDataExample from "./examples/LiveDataExample";
import NewVersionExample from "./examples/NewVersionExample";
import WebshopExample from "./examples/WebshopExample";
import BroadcastChannelPoc from "./pages/BroadcastChannelPoc";
import PostMessagePoc from "./pages/PostMessagePoc";
import MessageChannelPoc from "./pages/MessageChannelPoc";
import StorageEventPoc from "./pages/StorageEventPoc";
import StorageAccountExample from "./examples/StorageAccountExample";
import StorageSettingsExample from "./examples/StorageSettingsExample";
import StorageRefreshExample from "./examples/StorageRefreshExample";
import SharedWorkerPoc from "./pages/SharedWorkerPoc";
import WebLocksPoc from "./pages/WebLocksPoc";
import WebLocksDocumentExample from "./examples/WebLocksDocumentExample";
import WebLocksCounterExample from "./examples/WebLocksCounterExample";
import SharedWorkerFeedExample from "./examples/SharedWorkerFeedExample";
import SharedWorkerTicketsExample from "./examples/SharedWorkerTicketsExample";
import ChannelPopup from "./examples/ChannelPopup";
import IntroduceExample from "./examples/IntroduceExample";
import RequestResponseExample from "./examples/RequestResponseExample";
import ServiceWorkerPoc from "./pages/ServiceWorkerPoc";
import ServiceWorkerJobExamples from "./examples/ServiceWorkerJobExample";
import ServiceWorkerReloadExample from "./examples/ServiceWorkerReloadExample";
import WorkerExample from "./examples/WorkerExample";
import Home from "./pages/Home";
import PocPlaceholder from "./pages/PocPlaceholder";
import Research from "./pages/Research";
import { pocs, type Group } from "./pocs";

const groupLabel: Record<Group, string> = {
  core: "Core set",
  extended: "Extended",
};

function Nav() {
  return (
    <nav className="nav" aria-label="Proof of concepts">
      <NavLink to="/" end className="nav-home">
        Test bench
      </NavLink>
      <ul>
        <li>
          <NavLink to="/research">Research</NavLink>
        </li>
      </ul>
      <NavLink to="/research" className="nav-home">
        Research
      </NavLink>
      {(["core", "extended"] as Group[]).map((group) => (
        <div key={group}>
          <p className="nav-group">{groupLabel[group]}</p>
          <ul>
            {pocs
              .filter((p) => p.group === group)
              .map((p) => (
                <li key={p.slug}>
                  <NavLink to={`/poc/${p.slug}`}>{p.title}</NavLink>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Shell() {
  return (
    <div className="shell">
      <Nav />
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="/" element={<Home />} />
        <Route path="/research" element={<Research />} />
        <Route path="/poc/post-message" element={<PostMessagePoc />} />
        <Route path="/poc/message-channel" element={<MessageChannelPoc />} />
        <Route
          path="/poc/broadcast-channel"
          element={<BroadcastChannelPoc />}
        />
        <Route path="/poc/storage-event" element={<StorageEventPoc />} />
        <Route path="/poc/shared-worker" element={<SharedWorkerPoc />} />
        <Route path="/poc/web-locks" element={<WebLocksPoc />} />
        <Route path="/poc/:slug" element={<ServiceWorkerPoc />} />
        <Route path="/poc/:slug" element={<PocPlaceholder />} />
      </Route>
      {/* Examples open in popup windows, so they get no navigation shell. */}
      <Route path="/examples/account" element={<AccountExample />} />
      <Route path="/examples/webshop" element={<WebshopExample />} />
      <Route path="/examples/editor" element={<EditorExample />} />
      <Route path="/examples/live-data" element={<LiveDataExample />} />
      <Route path="/examples/new-version" element={<NewVersionExample />} />
      <Route
        path="/examples/postmessage-popup"
        element={<PostMessagePopup />}
      />
      <Route path="/examples/login" element={<LoginExample />} />
      <Route path="/examples/login-provider" element={<LoginProvider />} />
      <Route path="/examples/payment" element={<PaymentExample />} />
      <Route path="/examples/embed" element={<EmbedExample />} />
      <Route path="/examples/channel-popup" element={<ChannelPopup />} />
      <Route path="/examples/introduce" element={<IntroduceExample />} />
      <Route
        path="/examples/request-response"
        element={<RequestResponseExample />}
      />
      <Route path="/examples/worker" element={<WorkerExample />} />
      <Route
        path="/examples/storage-account"
        element={<StorageAccountExample />}
      />
      <Route
        path="/examples/storage-settings"
        element={<StorageSettingsExample />}
      />
      <Route
        path="/examples/storage-refresh"
        element={<StorageRefreshExample />}
      />
      <Route
        path="/examples/shared-worker-feed"
        element={<SharedWorkerFeedExample />}
      />
      <Route
        path="/examples/shared-worker-tickets"
        element={<SharedWorkerTicketsExample />}
      />
      <Route
        path="/examples/web-locks-document"
        element={<WebLocksDocumentExample />}
      />
      <Route
        path="/examples/web-locks-counter"
        element={<WebLocksCounterExample />}
      />
      <Route
        path="/examples/service-worker-reload"
        element={<ServiceWorkerReloadExample />}
      />
      <Route
        path="/examples/service-worker-job"
        element={<ServiceWorkerJobExamples />}
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

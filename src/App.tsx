import { NavLink, Navigate, Outlet, Route, Routes } from "react-router-dom";
import AccountExample from "./examples/AccountExample";
import EditorExample from "./examples/EditorExample";
import LiveDataExample from "./examples/LiveDataExample";
import NewVersionExample from "./examples/NewVersionExample";
import WebshopExample from "./examples/WebshopExample";
import BroadcastChannelPoc from "./pages/BroadcastChannelPoc";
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
        <Route
          path="/poc/broadcast-channel"
          element={<BroadcastChannelPoc />}
        />
        <Route path="/poc/:slug" element={<PocPlaceholder />} />
      </Route>
      {/* Examples open in popup windows, so they get no navigation shell. */}
      <Route path="/examples/account" element={<AccountExample />} />
      <Route path="/examples/webshop" element={<WebshopExample />} />
      <Route path="/examples/editor" element={<EditorExample />} />
      <Route path="/examples/live-data" element={<LiveDataExample />} />
      <Route path="/examples/new-version" element={<NewVersionExample />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

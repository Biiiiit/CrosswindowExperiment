import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import Home from "./pages/Home";
import PocPlaceholder from "./pages/PocPlaceholder";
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

export default function App() {
  return (
    <div className="shell">
      <Nav />
      <main className="content">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/poc/:slug" element={<PocPlaceholder />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

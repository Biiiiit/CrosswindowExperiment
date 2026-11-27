import { Link } from "react-router-dom";
import { implemented } from "../implemented";
import { pocs } from "../pocs";

export default function Home() {
  return (
    <>
      <h1>Cross-window communication test bench</h1>
      <p className="lead">
        One page per mechanism from the research document. Each page will hold a
        proof of concept that tests the open questions from section 8.
      </p>
      <table className="index">
        <thead>
          <tr>
            <th>Mechanism</th>
            <th>Set</th>
            <th>Research section</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {pocs.map((p) => (
            <tr key={p.slug}>
              <td>
                <Link to={`/poc/${p.slug}`}>{p.title}</Link>
              </td>
              <td>{p.group === "core" ? "Core" : "Extended"}</td>
              <td>{p.section}</td>
              <td>{implemented.has(p.slug) ? "Built" : "Placeholder"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

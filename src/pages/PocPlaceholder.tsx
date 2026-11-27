import { Link, Navigate, useParams } from "react-router-dom";
import { findPoc } from "../pocs";

export default function PocPlaceholder() {
  const { slug } = useParams();
  const poc = findPoc(slug);
  if (!poc) return <Navigate to="/" replace />;

  return (
    <>
      <p className="crumb">
        <Link to="/">Test bench</Link> / {poc.group === "core" ? "Core set" : "Extended"}
      </p>
      <h1>{poc.title}</h1>
      <p className="lead">{poc.summary}</p>
      <p className="status">
        Placeholder. The proof of concept is not built yet. See section {poc.section} of
        the research document.
      </p>
      <h2>Planned checks</h2>
      <ul className="checks">
        {poc.checks.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </>
  );
}

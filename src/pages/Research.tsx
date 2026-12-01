import { isValidElement, useEffect, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import research from "../../research/research.md?raw";
import "./research.css";

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node))
    return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

// Split the title block from the numbered sections so the contents list can sit between them.
const split = research.indexOf("\n## ");
const head = research.slice(0, split);
const body = research.slice(split + 1);

const toc = body
  .split("\n")
  .filter((l) => /^#{2,3} /.test(l))
  .map((l) => {
    const title = l.replace(/^#{2,3} /, "").replace(/[`*]/g, "");
    return { level: l.startsWith("### ") ? 3 : 2, title, id: slugify(title) };
  });

const components: Components = {
  h2: ({ children }) => <h2 id={slugify(textOf(children))}>{children}</h2>,
  h3: ({ children }) => <h3 id={slugify(textOf(children))}>{children}</h3>,
  a: ({ href, children }) =>
    href?.startsWith("/") ? (
      <Link to={href}>{children}</Link>
    ) : (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ),
  table: ({ children }) => (
    <div className="rs-scroll">
      <table className="index">{children}</table>
    </div>
  ),
};

export default function Research() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash)
      document
        .getElementById(decodeURIComponent(hash.slice(1)))
        ?.scrollIntoView();
  }, [hash]);

  return (
    <article className="rs">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{head}</ReactMarkdown>
      <details className="rs-toc" open>
        <summary>Contents</summary>
        <ul>
          {toc.map((t) => (
            <li key={t.id} className={t.level === 3 ? "rs-sub" : undefined}>
              <a href={`#${t.id}`}>{t.title}</a>
            </li>
          ))}
        </ul>
      </details>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {body}
      </ReactMarkdown>
    </article>
  );
}

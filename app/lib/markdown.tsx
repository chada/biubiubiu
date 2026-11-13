import type { ReactNode } from "react";
import { safeHref } from "@/lib/utils";

const INLINE_PATTERNS: Array<{
  regex: RegExp;
  render: (match: RegExpExecArray, key: string) => ReactNode;
}> = [
  {
    regex: /`([^`]+)`/,
    render: (m, key) => (
      <code key={key} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">
        {m[1]}
      </code>
    ),
  },
  {
    regex: /\*\*([^*]+)\*\*/,
    render: (m, key) => <strong key={key}>{renderInline(m[1], key)}</strong>,
  },
  {
    regex: /~~([^~]+)~~/,
    render: (m, key) => <del key={key}>{renderInline(m[1], key)}</del>,
  },
  {
    regex: /\*([^*]+)\*/,
    render: (m, key) => <em key={key}>{renderInline(m[1], key)}</em>,
  },
  {
    regex: /\[([^\]]+)\]\(([^)\s]+)\)/,
    render: (m, key) => {
      const href = safeHref(m[2]);
      // A disallowed scheme (javascript:, data:, ...) stays visible as text, never a link.
      if (!href) return <span key={key}>{m[1]} ({m[2]})</span>;
      return (
        <a key={key} href={href} target="_blank" rel="noreferrer" className="text-primary underline">
          {m[1]}
        </a>
      );
    },
  },
];

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let rest = text;
  let index = 0;
  while (rest.length > 0) {
    let earliest: { match: RegExpExecArray; pattern: (typeof INLINE_PATTERNS)[number] } | null = null;
    for (const pattern of INLINE_PATTERNS) {
      const match = pattern.regex.exec(rest);
      if (match && (!earliest || match.index < earliest.match.index)) {
        earliest = { match, pattern };
      }
    }
    if (!earliest) {
      nodes.push(rest);
      break;
    }
    const { match, pattern } = earliest;
    if (match.index > 0) nodes.push(rest.slice(0, match.index));
    nodes.push(pattern.render(match, `${keyPrefix}-${index++}`));
    rest = rest.slice(match.index + match[0].length);
  }
  return nodes;
}

/** Minimal, dependency-free Markdown renderer (headings, lists, quotes, code, emphasis, links). */
export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === "") {
      i++;
      continue;
    }

    if (line.trimStart().startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        code.push(lines[i]);
        i++;
      }
      i++; // closing fence
      blocks.push(
        <pre key={key++} className="overflow-x-auto rounded-md bg-muted p-3 text-xs">
          <code>{code.join("\n")}</code>
        </pre>
      );
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const sizes = ["text-xl", "text-lg", "text-base", "text-sm", "text-sm", "text-sm"];
      blocks.push(
        <p key={key++} className={`font-semibold ${sizes[level - 1]}`}>
          {renderInline(heading[2], `h${key}`)}
        </p>
      );
      i++;
      continue;
    }

    if (/^\s*([-*+])\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*+])\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*+])\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={key++} className="list-disc space-y-0.5 pl-5">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, `ul${key}-${idx}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={key++} className="list-decimal space-y-0.5 pl-5">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, `ol${key}-${idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote key={key++} className="border-l-2 border-muted-foreground/40 pl-3 text-muted-foreground">
          {renderInline(quote.join("\n"), `q${key}`)}
        </blockquote>
      );
      continue;
    }

    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      blocks.push(<hr key={key++} className="border-border" />);
      i++;
      continue;
    }

    const paragraph: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trimStart().startsWith("```") &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*([-*+])\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^(-{3,}|\*{3,})\s*$/.test(lines[i])
    ) {
      paragraph.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={key++} className="whitespace-pre-wrap">
        {renderInline(paragraph.join("\n"), `p${key}`)}
      </p>
    );
  }

  return <div className="space-y-2 text-sm">{blocks}</div>;
}

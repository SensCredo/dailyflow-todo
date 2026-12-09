import React from "react";

interface MarkdownViewProps {
  content: string;
}

function renderInline(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="px-1.5 py-0.5 rounded bg-slate-100 text-indigo-700 text-[0.85em] font-mono"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export const MarkdownView: React.FC<MarkdownViewProps> = ({ content }) => {
  const lines = content.split(/\r?\n/);
  const elements: React.ReactNode[] = [];
  let listItems: { ordered: boolean; items: React.ReactNode[] } | null = null;
  let key = 0;

  const flushList = () => {
    if (!listItems) return;
    if (listItems.ordered) {
      elements.push(
        <ol
          key={key++}
          className="list-decimal list-outside pl-5 space-y-1.5 my-2.5 text-slate-700 leading-relaxed"
        >
          {listItems.items.map((it, idx) => (
            <li key={idx}>{it}</li>
          ))}
        </ol>
      );
    } else {
      elements.push(
        <ul
          key={key++}
          className="list-disc list-outside pl-5 space-y-1.5 my-2.5 text-slate-700 leading-relaxed"
        >
          {listItems.items.map((it, idx) => (
            <li key={idx}>{it}</li>
          ))}
        </ul>
      );
    }
    listItems = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }

    if (line.startsWith("#### ")) {
      flushList();
      elements.push(
        <h4
          key={key++}
          className="text-sm font-semibold text-slate-800 mt-4 mb-1.5"
        >
          {renderInline(line.slice(5))}
        </h4>
      );
    } else if (line.startsWith("### ")) {
      flushList();
      elements.push(
        <h3
          key={key++}
          className="text-base font-bold text-slate-900 mt-5 mb-2 flex items-center gap-2 border-b border-slate-100 pb-1.5"
        >
          <span className="w-1.5 h-4 rounded-full bg-indigo-500 inline-block" />
          {renderInline(line.slice(4))}
        </h3>
      );
    } else if (line.startsWith("## ")) {
      flushList();
      elements.push(
        <h2
          key={key++}
          className="text-lg font-bold text-slate-900 mt-5 mb-2"
        >
          {renderInline(line.slice(3))}
        </h2>
      );
    } else if (line.startsWith("# ")) {
      flushList();
      elements.push(
        <h1
          key={key++}
          className="text-xl font-bold text-slate-900 mt-4 mb-2"
        >
          {renderInline(line.slice(2))}
        </h1>
      );
    } else if (line.startsWith("> ")) {
      flushList();
      elements.push(
        <blockquote
          key={key++}
          className="border-l-3 border-indigo-400 bg-indigo-50/50 pl-3 py-1.5 my-2 text-slate-700 rounded-r text-sm"
        >
          {renderInline(line.slice(2))}
        </blockquote>
      );
    } else if (/^[-*•]\s+/.test(line)) {
      const itemText = line.replace(/^[-*•]\s+/, "");
      if (!listItems || listItems.ordered) {
        flushList();
        listItems = { ordered: false, items: [] };
      }
      listItems.items.push(renderInline(itemText));
    } else if (/^\d+\.\s+/.test(line)) {
      const itemText = line.replace(/^\d+\.\s+/, "");
      if (!listItems || !listItems.ordered) {
        flushList();
        listItems = { ordered: true, items: [] };
      }
      listItems.items.push(renderInline(itemText));
    } else if (line === "---" || line === "***") {
      flushList();
      elements.push(<hr key={key++} className="my-4 border-slate-200" />);
    } else {
      flushList();
      elements.push(
        <p key={key++} className="text-sm text-slate-700 leading-relaxed my-2">
          {renderInline(line)}
        </p>
      );
    }
  }
  flushList();

  return <div className="text-sm">{elements}</div>;
};

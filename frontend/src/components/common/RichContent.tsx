import React, { useMemo } from "react";
import katex from "katex";

export const KatexFormula: React.FC<{
  latex: string;
  displayMode?: boolean;
  className?: string;
}> = ({ latex, displayMode = false, className = "" }) => {
  const html = useMemo(() => {
    const clean = (latex || "").trim();
    if (!clean) return "";
    try {
      return katex.renderToString(clean, {
        displayMode,
        throwOnError: false,
        strict: "ignore",
      });
    } catch {
      return "";
    }
  }, [latex, displayMode]);

  if (!html) {
    return <code className="font-mono text-xs">{latex}</code>;
  }

  return (
    <span
      className={className}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

function renderInlineMarkdownAndMath(text: string): React.ReactNode[] {
  // Zerlegt Inline-LaTeX ($...$ oder \(...\)), Inline-Code (`...`) und Fettdruck (**...**)
  const regex = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+\$|\\\([\s\S]+?\\\)|`[^`]+`|\*\*[^*]+\*\*)/g;
  const parts = text.split(regex);

  return parts.map((part, idx) => {
    if (!part) return null;

    if (
      (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) ||
      (part.startsWith("\\[") && part.endsWith("\\]") && part.length > 4)
    ) {
      const expr = part.slice(2, -2);
      return (
        <div key={idx} className="my-2 overflow-x-auto py-1">
          <KatexFormula latex={expr} displayMode />
        </div>
      );
    }

    if (
      (part.startsWith("$") && part.endsWith("$") && part.length > 2) ||
      (part.startsWith("\\(") && part.endsWith("\\)") && part.length > 4)
    ) {
      const expr = part.startsWith("$") ? part.slice(1, -1) : part.slice(2, -2);
      return <KatexFormula key={idx} latex={expr} displayMode={false} />;
    }

    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[0.86em] text-indigo-700 dark:bg-zinc-800 dark:text-indigo-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-zinc-100">
          {part.slice(2, -2)}
        </strong>
      );
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

/**
 * Universeller Markdown- & KaTeX-Renderer für Vorlesungs-Zusammenfassungen,
 * Lernpläne, 90-Minuten-Probeklausuren, S-Pen-Korrekturen, Quiz & Tages-Briefing.
 */
export const RichContent: React.FC<{ content: string; className?: string }> = ({
  content,
  className = "",
}) => {
  const blocks = useMemo(() => {
    const out: Array<{ type: "code" | "math" | "prose"; lang?: string; value: string }> = [];
    const blockRegex = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```|\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]/g;
    let last = 0;
    let m: RegExpExecArray | null;

    while ((m = blockRegex.exec(content || "")) !== null) {
      if (m.index > last) {
        out.push({ type: "prose", value: content.slice(last, m.index) });
      }
      if (m[0].startsWith("```")) {
        out.push({
          type: "code",
          lang: m[1] || "code",
          value: (m[2] || "").replace(/\n$/, ""),
        });
      } else {
        out.push({
          type: "math",
          value: (m[3] ?? m[4] ?? "").trim(),
        });
      }
      last = m.index + m[0].length;
    }
    if (last < (content || "").length) {
      out.push({ type: "prose", value: content.slice(last) });
    }
    return out;
  }, [content]);

  return (
    <div className={`space-y-2.5 text-sm leading-relaxed ${className}`}>
      {blocks.map((b, bIdx) => {
        if (b.type === "code") {
          return (
            <div
              key={bIdx}
              className="overflow-hidden rounded-xl border border-slate-200 bg-slate-900 text-slate-100 dark:border-zinc-700 dark:bg-zinc-950"
            >
              <div className="border-b border-slate-800 bg-slate-950/60 px-3 py-1 font-mono text-[11px] text-slate-400">
                {b.lang}
              </div>
              <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
                <code>{b.value}</code>
              </pre>
            </div>
          );
        }

        if (b.type === "math") {
          return (
            <div
              key={bIdx}
              className="overflow-x-auto rounded-xl bg-slate-100/80 px-4 py-2.5 text-center dark:bg-zinc-800/60"
            >
              <KatexFormula latex={b.value} displayMode />
            </div>
          );
        }

        const lines = b.value.split("\n");
        return (
          <div key={bIdx} className="space-y-1.5">
            {lines.map((rawLine, lIdx) => {
              const trimmed = rawLine.trim();
              if (!trimmed) return <div key={lIdx} className="h-1" />;

              if (trimmed === "---" || trimmed === "***") {
                return (
                  <hr
                    key={lIdx}
                    className="my-3 border-slate-200 dark:border-zinc-800"
                  />
                );
              }
              if (trimmed.startsWith("### ")) {
                return (
                  <h4
                    key={lIdx}
                    className="pt-2 text-sm font-bold text-slate-900 dark:text-zinc-100"
                  >
                    {renderInlineMarkdownAndMath(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith("## ")) {
                return (
                  <h3
                    key={lIdx}
                    className="pt-2.5 text-base font-bold text-slate-900 dark:text-zinc-100"
                  >
                    {renderInlineMarkdownAndMath(trimmed.slice(3))}
                  </h3>
                );
              }
              if (trimmed.startsWith("# ")) {
                return (
                  <h2
                    key={lIdx}
                    className="pt-2.5 text-lg font-bold text-slate-900 dark:text-zinc-100"
                  >
                    {renderInlineMarkdownAndMath(trimmed.slice(2))}
                  </h2>
                );
              }
              if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pl-1">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                    <div className="min-w-0 flex-1">
                      {renderInlineMarkdownAndMath(trimmed.slice(2))}
                    </div>
                  </div>
                );
              }
              const numMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
              if (numMatch) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pl-1">
                    <span className="shrink-0 font-semibold text-indigo-600 dark:text-indigo-400">
                      {numMatch[1]}.
                    </span>
                    <div className="min-w-0 flex-1">
                      {renderInlineMarkdownAndMath(numMatch[2])}
                    </div>
                  </div>
                );
              }

              return (
                <p key={lIdx} className="break-words">
                  {renderInlineMarkdownAndMath(rawLine)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
};

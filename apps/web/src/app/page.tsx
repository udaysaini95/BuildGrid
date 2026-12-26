import { ArrowRight } from "lucide-react";
import Link from "next/link";

const SPECS = [
  {
    index: "01",
    label: "Real repositories",
    detail: "Multi-file Node.js, Express, Mongoose, and React apps with locked test suites.",
  },
  {
    index: "02",
    label: "Isolated execution",
    detail: "Ephemeral non-root Docker sandboxes with local mongod and 40-minute auto-submit.",
  },
  {
    index: "03",
    label: "Scoped AI tutor",
    detail: "Call-graph and AST context on your latest unsaved code without giving away answers.",
  },
  {
    index: "04",
    label: "Virtual browser preview",
    detail: "On-demand live preview container with automatic idle sleep and sample DB reset.",
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-16 sm:px-6 sm:py-24">
      <div className="max-w-2xl">
        <p className="font-mono text-xs text-emerald-400">BuildGrid</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-zinc-100 sm:text-4xl">
          Repository-based engineering assessments.
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-zinc-400">
          Debug real backend and full-stack codebases inside an in-browser workspace. Run isolated
          public test suites, verify changes in a live preview container, and submit cleanly within
          a timed attempt.
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Link
            href="/assessments"
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
          >
            Browse Assessments
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            href="/ide-preview"
            className="inline-flex items-center rounded-md border border-[#202328] bg-[#101114] px-4 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-700"
          >
            Open IDE Sandbox
          </Link>
        </div>
      </div>

      <div className="mt-14 divide-y divide-[#202328] border-y border-[#202328]">
        {SPECS.map((item) => (
          <div
            key={item.index}
            className="grid gap-2 py-4 sm:grid-cols-[56px_190px_1fr] sm:items-baseline"
          >
            <span className="font-mono text-xs text-zinc-500">{item.index}</span>
            <span className="text-sm font-medium text-zinc-200">{item.label}</span>
            <span className="text-xs leading-relaxed text-zinc-400">{item.detail}</span>
          </div>
        ))}
      </div>
    </main>
  );
}

import { ArrowRight, Bot, CheckCircle2, Lock, ShieldCheck, Terminal } from "lucide-react";
import Link from "next/link";

const PILLARS = [
  {
    icon: Terminal,
    title: "Real Express + MongoDB Codebases",
    body: "Debug controllers, Mongoose queries, validation, and multi-file flows inside an Obsidian Monaco IDE & terminal.",
  },
  {
    icon: ShieldCheck,
    title: "Disposable Docker + MongoDB Sandboxes",
    body: "Every test run executes inside a non-root isolated container with its own seeded mongod and strict resource caps.",
  },
  {
    icon: Bot,
    title: "Guarded AI Codebase Navigator",
    body: "Ask which function calls what, attach any file, or clarify test expectations—guarded against handing out solutions.",
  },
  {
    icon: Lock,
    title: "Tamper-Proof Evaluation & Auto-Submit",
    body: "Locked test suites, 40-minute server-side BullMQ auto-submit, and transparent N/total scoring across up to 3 attempts.",
  },
];

export default function HomePage() {
  return (
    <main className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.14),transparent_65%)]" />

      <section className="relative mx-auto max-w-6xl px-4 pb-20 pt-16 sm:px-6 lg:pt-24">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-medium text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Repository-Based Engineering Assessments
          </div>

          <h1 className="text-4xl font-bold tracking-tight text-zinc-50 sm:text-6xl">
            Prove you can ship inside{" "}
            <span className="bg-gradient-to-r from-emerald-400 to-teal-300 bg-clip-text text-transparent">
              real codebases
            </span>
            .
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
            Move beyond isolated algorithm puzzles. Inspect unfamiliar multi-file Node.js,
            Express, and MongoDB repositories, fix real bugs, run isolated tests, and use an AI
            tutor that teaches without solving for you.
          </p>

          <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
            <Link
              href="/assessments"
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 shadow-[0_0_24px_rgba(16,185,129,0.28)] transition hover:bg-emerald-400"
            >
              Browse Assessments
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/ide-preview"
              className="inline-flex items-center gap-2 rounded-lg border border-[#18221D] bg-[#0D1114] px-5 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-emerald-500/50 hover:text-emerald-300"
            >
              <Terminal className="h-4 w-4 text-emerald-400" />
              Preview 5-Pane IDE
            </Link>
          </div>
        </div>

        {/* Mini IDE status strip preview */}
        <div className="mx-auto mt-14 max-w-4xl rounded-xl border border-[#18221D] bg-[#0D1114] p-4 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#18221D] pb-3">
            <div className="flex items-center gap-2 font-mono text-xs text-zinc-300">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
              <span>MovieDB Search · Node.js / Express / MongoDB</span>
            </div>
            <div className="flex items-center gap-2 font-mono text-xs">
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-300">
                40:00 timer
              </span>
              <span className="rounded-full border border-[#18221D] bg-[#12181D] px-2.5 py-0.5 text-zinc-300">
                20s cooldown
              </span>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-[#18221D] bg-[#07090B] p-3">
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                Explorer
              </div>
              <div className="mt-2 space-y-1 font-mono text-xs text-zinc-300">
                <div className="text-emerald-400">backend/controllers/movieController.js</div>
                <div className="text-zinc-500">test/search.test.js (locked)</div>
                <div className="text-zinc-500">package.json (locked)</div>
              </div>
            </div>

            <div className="rounded-lg border border-[#18221D] bg-[#07090B] p-3">
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                AI Assistant
              </div>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                &ldquo;Where is <code className="text-emerald-300">searchMovies</code> called?&rdquo;
                {" "}&rarr; Cited at <code className="text-emerald-400">movieRoutes.js:L14</code>.
              </p>
            </div>

            <div className="rounded-lg border border-[#18221D] bg-[#07090B] p-3">
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                Public Test Cases
              </div>
              <div className="mt-2 space-y-1 text-xs">
                <div className="flex items-center gap-1.5 text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Search by title
                </div>
                <div className="flex items-center gap-1.5 text-rose-400">
                  <span className="inline-block w-3.5 text-center font-mono">✕</span> Search by
                  celebrity
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {PILLARS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-xl border border-[#18221D] bg-[#0D1114] p-5 transition hover:border-emerald-500/40"
              >
                <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/25 bg-emerald-500/10 text-emerald-400">
                  <Icon className="h-4 w-4" />
                </div>
                <h2 className="text-sm font-semibold text-zinc-100">{item.title}</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{item.body}</p>
              </div>
            );
          })}
        </div>
      </section>
    </main>
  );
}

import {
  ArrowRight,
  Bot,
  Box,
  Clock,
  Code2,
  Database,
  GitBranch,
  Globe,
  Layers,
  Lock,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import Link from "next/link";
import { BuildGridLogo } from "@/components/BuildGridLogo";
import { HeroMacShowcase } from "@/components/HeroMacShowcase";

const CAPABILITIES = [
  {
    icon: Terminal,
    tag: "MONACO + XTERM",
    title: "Real Express & MongoDB Codebases",
    body: "Navigate multi-file controllers, routes, and Mongoose schemas with locked test suites and 1.2s JSONB sparse auto-save.",
  },
  {
    icon: ShieldCheck,
    tag: "DOCKER SANDBOX",
    title: "Isolated Test Execution",
    body: "Every run boots inside a non-root container with a fresh seeded MongoDB instance, 20s rate limit, and live SSE output.",
  },
  {
    icon: Bot,
    tag: "AST + PGVECTOR",
    title: "Zero-Spoiler AI Navigator",
    body: "Trace call graphs and ask about test assertions with file citations—guarded against leaking direct code solutions.",
  },
  {
    icon: Lock,
    tag: "40M AUTO-SUBMIT",
    title: "Tamper-Proof Grading",
    body: "Protected test paths, server-side BullMQ 40-minute expiration, up to 3 attempts, and a live preview virtual browser.",
  },
];

const MARQUEE_ITEMS = [
  { icon: Code2, label: "Monaco Multi-File IDE" },
  { icon: Terminal, label: "Web PTY Terminal" },
  { icon: Box, label: "Isolated Docker Sandboxes" },
  { icon: Database, label: "Seeded MongoDB per Run" },
  { icon: GitBranch, label: "AST Call-Graph Indexing" },
  { icon: ShieldCheck, label: "Zero-Spoiler AI Guardrails" },
  { icon: Globe, label: "Live App Preview Browser" },
  { icon: Clock, label: "BullMQ 40m Auto-Submit" },
  { icon: Layers, label: "JSONB Sparse Diff Sync" },
];

const BACK_RIBBON_TAGS = [
  "Node.js",
  "Express",
  "MongoDB",
  "TypeScript",
  "PostgreSQL",
  "pgvector",
  "BullMQ",
  "Vitest",
  "Next.js",
  "Fastify",
];

function FourPointStar() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
      <path d="M12 1L14.8 9.2L23 12L14.8 14.8L12 23L9.2 14.8L1 12L9.2 9.2L12 1Z" />
    </svg>
  );
}

export default function HomePage() {
  return (
    <main className="relative overflow-hidden bg-[#09090b]">
      {/* Editorial Header + Horizontal Mac Showcase (fills initial fold; strips appear cleanly on scroll) */}
      <section className="mx-auto flex min-h-[calc(100svh-3.5rem)] max-w-6xl flex-col justify-center px-4 py-8 sm:px-6 lg:py-10">
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <h1 className="text-3xl font-semibold tracking-[-0.03em] text-zinc-100 sm:text-[42px] sm:leading-[1.1]">
              Inspect unfamiliar code.
              <br />
              <span className="text-zinc-500">Fix bugs in real containers.</span>
            </h1>
          </div>

          <div className="lg:col-span-5 lg:pb-0.5">
            <p className="text-sm leading-relaxed text-zinc-400">
              Debug multi-file Express and MongoDB repos, run isolated Vitest suites in Docker,
              and preview live changes side-by-side.
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <Link
                href="/assessments"
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-4 py-2 text-[13px] font-semibold text-zinc-950 transition hover:bg-emerald-400"
              >
                Browse Assessments
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/ide-preview"
                className="inline-flex items-center gap-1.5 rounded-md border border-[#242830] bg-[#111317] px-3.5 py-2 text-[13px] font-medium text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-100"
              >
                <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                UI Demo
              </Link>
            </div>
          </div>
        </div>

        <div className="mt-7">
          <HeroMacShowcase />
        </div>
      </section>

      {/* Crossed Diagonal Green Kinetic Ribbon (visible on scroll) */}
      <section
        aria-label="Platform capabilities"
        className="marquee-wrapper relative overflow-hidden py-10 sm:py-12"
      >
        {/* Back muted angled ribbon */}
        <div
          aria-hidden="true"
          className="relative -mx-10 w-[calc(100%+5rem)] rotate-[2deg] bg-zinc-200 py-2.5 text-zinc-900"
        >
          <div className="animate-marquee-reverse flex w-max">
            {[0, 1].map((dup) => (
              <div key={dup} className="flex shrink-0 items-center gap-6 pr-6">
                {BACK_RIBBON_TAGS.map((tag) => (
                  <div
                    key={`${dup}-${tag}`}
                    className="flex shrink-0 items-center gap-6 font-mono text-xs font-semibold uppercase tracking-[0.16em]"
                  >
                    <span>{tag}</span>
                    <FourPointStar />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* Front bold emerald green angled ribbon */}
        <div className="relative z-10 -mx-10 -mt-9 w-[calc(100%+5rem)] -rotate-[2deg] bg-emerald-500 py-3.5 text-[#04110b]">
          <div className="animate-marquee flex w-max">
            {[0, 1].map((dup) => (
              <div
                key={dup}
                aria-hidden={dup === 1}
                className="flex shrink-0 items-center gap-7 pr-7"
              >
                {MARQUEE_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={`${dup}-${item.label}`}
                      className="flex shrink-0 items-center gap-7 text-sm font-bold tracking-tight sm:text-[15px]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Icon className="h-4 w-4 stroke-[2.25]" />
                        <span>{item.label}</span>
                      </span>
                      <FourPointStar />
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Startup Bento Feature Grid */}
      <section className="relative mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
        <div className="mb-10 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
              Engineered like a real team workflow
            </h2>
            <p className="mt-2 max-w-xl text-sm text-zinc-400">
              Every detail mirrors production software delivery—from file locking and call-graph
              inspection to isolated container test runs.
            </p>
          </div>
          <Link
            href="/assessments"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 transition hover:text-emerald-300"
          >
            Explore all challenges
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CAPABILITIES.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="group relative flex flex-col justify-between rounded-xl border border-[#1d2027] bg-[#0e1014] p-5 transition duration-200 hover:border-emerald-500/40 hover:bg-[#11141a]"
              >
                <div>
                  <div className="mb-4 flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/25 bg-emerald-500/10 text-emerald-400 transition group-hover:border-emerald-400/45">
                      <Icon className="h-4 w-4" />
                    </div>
                    <span className="font-mono text-[10px] tracking-wider text-zinc-600">
                      {item.tag}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-100">{item.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">{item.body}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Clean Minimal Footer */}
      <footer className="border-t border-[#1b1e25] bg-[#09090b]">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-6 text-xs text-zinc-500 sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-center gap-2.5 text-zinc-400">
            <BuildGridLogo size="sm" />
            <span>·</span>
            <span>Live coding sandbox & evaluation engine</span>
          </div>
          <div className="flex items-center gap-5">
            <Link href="/assessments" className="transition hover:text-zinc-200">
              Assessments
            </Link>
            <Link href="/ide-preview" className="transition hover:text-zinc-200">
              UI Demo
            </Link>
            <Link href="/register" className="transition hover:text-zinc-200">
              Create account
            </Link>
          </div>
        </div>
      </footer>
    </main>
  );
}

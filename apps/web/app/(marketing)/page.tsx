import Link from "next/link";
import { redirect } from "next/navigation";
import { getRegistry } from "@ominiflow/nodes";
import { NodeIconStatic as NodeIcon } from "@/components/node-icon-static";
import { getSessionUser } from "@/lib/server/auth";
import { LiveCanvas } from "./_components/live-canvas";

export const dynamic = "force-dynamic";

const GROUPS: { key: string; label: string; note: string }[] = [
  { key: "trigger", label: "Start a workflow", note: "Forms, webhooks, schedules, new emails, new rows and files" },
  { key: "ai", label: "AI", note: "OpenAI, Claude and Gemini: chat, agents, extraction, images" },
  { key: "apps", label: "Google apps", note: "One Google sign-in for Sheets, Drive, Gmail and Calendar" },
  { key: "logic", label: "Flow and logic", note: "Branch, loop, merge, wait for approval" },
  { key: "data", label: "Data", note: "Reshape items, parse CSV, XML and JSON, dates" },
  { key: "files", label: "Files and conversion", note: "Download files, base64, bytes, text" },
  { key: "api", label: "APIs", note: "Any REST or GraphQL API, plus webhook replies" },
  { key: "database", label: "Databases", note: "PostgreSQL, MySQL and Oracle" },
];

const STEPS = [
  {
    title: "Describe it, or drag it",
    text: "Tell the AI assistant what should happen and it drafts the workflow on the canvas, already checked for mistakes. Or build it yourself from the node library.",
    sample: "“Every morning, make a poster for today's offer and post it to our WhatsApp group.”",
  },
  {
    title: "Test with real data",
    text: "Run the steps before a node and its fields appear beside the settings. Drag a field into place and the preview shows the real value straight away.",
    sample: "{{ $json.image.url }}",
  },
  {
    title: "Publish and let it run",
    text: "Turn it on and webhooks, forms and schedules start runs in the background. Failed steps retry, and every run is kept with each node's input and output.",
    sample: "Execution #1042: succeeded in 3.4s",
  },
];

export default async function Home() {
  if (await getSessionUser()) redirect("/dashboard");
  const catalog = getRegistry().catalog();
  const groups = GROUPS.map((g) => ({ ...g, nodes: catalog.filter((n) => n.category === g.key) })).filter((g) => g.nodes.length);
  const total = catalog.length;

  return (
    <>
      {/* Hero: the product, running */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(700px_320px_at_70%_0%,rgba(79,139,255,0.16),transparent_70%)]" aria-hidden />
        <div className="relative mx-auto max-w-6xl px-5 pb-10 pt-14 sm:px-8 sm:pt-20">
          <h1 className="display max-w-3xl text-[clamp(2.6rem,6.2vw,4.6rem)] font-semibold leading-[1.02] text-white">Build the workflow. Watch it run.</h1>
          <p className="mt-6 max-w-[60ch] text-lg leading-relaxed text-[#c4cbe0]">
            OminiFlow AI connects your forms, Gmail, Google Sheets, AI models and any API on one visual canvas. Describe what you need and the AI drafts it. Test it with real data, then let it run on its own.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href="/register" className="rounded-lg bg-[var(--mk-blue)] px-5 py-3 font-medium text-white hover:bg-[#6a9dff]">Create free account</Link>
            <Link href="/contact" className="rounded-lg border border-[var(--mk-wire)] px-5 py-3 font-medium text-white hover:bg-[var(--mk-panel)]">Talk to us</Link>
            <span className="text-sm text-[var(--mk-dim)]">Free plan, plus 14 days of Pro when you sign up.</span>
          </div>
        </div>
        <div className="relative mx-auto max-w-6xl px-5 pb-24 sm:px-8">
          <LiveCanvas />
        </div>
      </section>

      {/* How it works: a real sequence */}
      <section id="how" className="scroll-mt-20 border-t border-[var(--mk-line)]">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <h2 className="display max-w-2xl text-[clamp(1.9rem,3.6vw,2.75rem)] font-semibold leading-tight text-white">From an idea to a running workflow</h2>
          <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative">
                <span className="display block text-5xl font-semibold text-[var(--mk-wire)]" aria-hidden>{i + 1}</span>
                <h3 className="mt-3 text-lg font-semibold text-white">{s.title}</h3>
                <p className="mt-2 leading-relaxed text-[#b7c0da]">{s.text}</p>
                <p className={`mt-4 rounded-lg border border-[var(--mk-line)] bg-[var(--mk-panel)] px-3 py-2 text-[13px] text-[#a9b7da] ${s.sample.startsWith("{{") ? "mono text-[#c9b6ff]" : ""}`}>{s.sample}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* The real node library */}
      <section id="nodes" className="scroll-mt-20 border-t border-[var(--mk-line)] bg-[#080e22]">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 className="display max-w-xl text-[clamp(1.9rem,3.6vw,2.75rem)] font-semibold leading-tight text-white">{total} nodes, ready when you sign up</h2>
            <p className="max-w-sm text-[#b7c0da]">This list comes straight from the product, so it is always current. Need something else? The HTTP Request node reaches almost any API.</p>
          </div>
          <div className="mt-12 grid gap-x-10 gap-y-10 md:grid-cols-2">
            {groups.map((g) => (
              <div key={g.key}>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-[var(--mk-line)] pb-2">
                  <h3 className="whitespace-nowrap font-semibold text-white">{g.label}</h3>
                  <span className="text-sm text-[var(--mk-dim)]">{g.note}</span>
                </div>
                <ul className="mt-4 flex flex-wrap gap-2">
                  {g.nodes.map((n) => (
                    <li key={n.type} className="flex items-center gap-2 rounded-lg border border-[var(--mk-line)] bg-[var(--mk-panel)] py-1 pl-1 pr-3 text-[13px] text-[#d5dbee]" title={n.description}>
                      <NodeIcon name={n.icon} color={n.color} size="sm" className="h-6 w-6" />
                      {n.name}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Trust: concrete, not adjectives */}
      <section className="border-t border-[var(--mk-line)]">
        <div className="mx-auto grid max-w-6xl gap-12 px-5 py-20 sm:px-8 md:grid-cols-2">
          <div>
            <h2 className="display text-[clamp(1.6rem,3vw,2.2rem)] font-semibold leading-tight text-white">Your keys stay locked</h2>
            <ul className="mt-6 space-y-4 text-[#b7c0da]">
              <li><strong className="font-semibold text-white">Encrypted credentials.</strong> API keys and Google tokens are encrypted with AES-256-GCM and never shown again after you save them.</li>
              <li><strong className="font-semibold text-white">Safe outgoing requests.</strong> Workflows can&apos;t be used to reach your private network or the server&apos;s internal addresses.</li>
              <li><strong className="font-semibold text-white">Separate workspaces.</strong> Every team&apos;s workflows, runs and files are isolated, with owner, admin, editor and viewer roles.</li>
            </ul>
          </div>
          <div>
            <h2 className="display text-[clamp(1.6rem,3vw,2.2rem)] font-semibold leading-tight text-white">Or run it on your own server</h2>
            <p className="mt-6 leading-relaxed text-[#b7c0da]">OminiFlow AI runs anywhere Docker does, so your data can stay on a machine you control. One command starts the app, the background worker, PostgreSQL and Redis.</p>
            <pre className="mono mt-5 overflow-x-auto rounded-lg border border-[var(--mk-line)] bg-[var(--mk-panel)] px-4 py-3 text-[13px] text-[#c9d4f2]">docker compose up --build</pre>
          </div>
        </div>
      </section>

      {/* Closing call to action */}
      <section className="border-t border-[var(--mk-line)]">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 px-5 py-20 sm:px-8 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="display text-[clamp(1.9rem,3.6vw,2.75rem)] font-semibold leading-tight text-white">Automate the first thing this week</h2>
            <p className="mt-3 max-w-[56ch] text-[#b7c0da]">Start with a template or describe your workflow to the AI assistant. Your first workflow can be running in minutes.</p>
          </div>
          <div className="flex shrink-0 gap-3">
            <Link href="/register" className="rounded-lg bg-[var(--mk-blue)] px-5 py-3 font-medium text-white hover:bg-[#6a9dff]">Create free account</Link>
            <Link href="/contact" className="rounded-lg border border-[var(--mk-wire)] px-5 py-3 font-medium text-white hover:bg-[var(--mk-panel)]">Talk to us</Link>
          </div>
        </div>
      </section>
    </>
  );
}

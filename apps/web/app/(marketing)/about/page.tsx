import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "About", description: "Why OminiFlow AI exists, who it is for, and how we build it." };

const PRINCIPLES = [
  { title: "You can see every step", text: "Each run keeps every node's input and output, so when something goes wrong you can see where and why instead of guessing." },
  { title: "AI drafts, you decide", text: "The assistant writes the first version of a workflow and checks it before it reaches your canvas. Nothing runs until you turn it on." },
  { title: "Secure by default", text: "Credentials are encrypted, outgoing requests can't reach private networks, and every workspace is kept separate." },
  { title: "Yours to host", text: "Use the hosted service or run the whole platform on your own server with Docker. The workflows are the same either way." },
];

export default function About() {
  return (
    <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-24">
      <h1 className="display max-w-3xl text-[clamp(2.3rem,5vw,3.6rem)] font-semibold leading-[1.05] text-white">Automation for teams without a developer on call</h1>
      <div className="mt-10 grid gap-12 md:grid-cols-[1.3fr_1fr]">
        <div className="prose-mk max-w-[68ch] text-[17px]">
          <p>Most small teams already know which work should be automatic: replying to new leads, filing invoices, posting the daily offer, reminding customers about payments. What stops them is that every change needs someone who can write code.</p>
          <p>OminiFlow AI puts that work on a visual canvas. You connect the apps you already use (forms, Gmail, Google Sheets and Drive, AI models, any API) and decide what happens at each step. When you are not sure where to start, describe the job in a sentence and the AI assistant drafts the workflow for you to review.</p>
          <p>Before a workflow goes live, you test it with real data. Fields from earlier steps appear beside the settings, so mapping a customer&apos;s name or an image link into the next step is a drag, not a guess.</p>
        </div>
        <aside className="h-fit rounded-xl border border-[var(--mk-line)] bg-[var(--mk-panel)] p-6">
          <h2 className="font-semibold text-white">Who it is for</h2>
          <ul className="mt-4 space-y-3 text-[15px] leading-relaxed text-[#b7c0da]">
            <li><strong className="font-semibold text-white">Small businesses</strong> such as shops, clinics, tuition classes and travel agencies that want routine work to happen on its own.</li>
            <li><strong className="font-semibold text-white">Automation consultants and agencies</strong> who build and look after workflows for their clients.</li>
            <li><strong className="font-semibold text-white">Developers</strong> who want an n8n-style tool they can extend and host themselves.</li>
          </ul>
        </aside>
      </div>

      <h2 className="display mt-20 text-[clamp(1.7rem,3vw,2.3rem)] font-semibold text-white">How we build it</h2>
      <dl className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2">
        {PRINCIPLES.map((p) => (
          <div key={p.title} className="border-t border-[var(--mk-line)] pt-5">
            <dt className="font-semibold text-white">{p.title}</dt>
            <dd className="mt-2 leading-relaxed text-[#b7c0da]">{p.text}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-20 flex flex-wrap items-center gap-3 border-t border-[var(--mk-line)] pt-10">
        <Link href="/register" className="rounded-lg bg-[var(--mk-blue)] px-5 py-3 font-medium text-white hover:bg-[#6a9dff]">Create free account</Link>
        <Link href="/contact" className="rounded-lg border border-[var(--mk-wire)] px-5 py-3 font-medium text-white hover:bg-[var(--mk-panel)]">Talk to us</Link>
      </div>
    </div>
  );
}

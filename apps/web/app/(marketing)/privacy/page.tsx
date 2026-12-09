import type { Metadata } from "next";
import Link from "next/link";
import { siteInfo } from "@/lib/site";

export const metadata: Metadata = { title: "Privacy policy", description: "What OminiFlow AI collects, why, how it is protected, and your choices." };

const UPDATED = "9 December 2026";

export default function Privacy() {
  const s = siteInfo();
  const contact = s.email ? <a href={`mailto:${s.email}`}>{s.email}</a> : <Link href="/contact">our contact page</Link>;
  return (
    <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-24">
      <h1 className="display text-[clamp(2.3rem,5vw,3.6rem)] font-semibold leading-[1.05] text-white">Privacy policy</h1>
      <p className="mt-3 text-[var(--mk-dim)]">Last updated {UPDATED}</p>
      <div className="mt-10 grid gap-12 lg:grid-cols-[220px_1fr]">
        <nav aria-label="On this page" className="hidden lg:block">
          <ul className="sticky top-24 space-y-2 text-sm text-[var(--mk-dim)]">
            {[["who", "Who we are"], ["collect", "What we collect"], ["use", "How we use it"], ["services", "Services you connect"], ["google", "Google user data"], ["security", "How we protect it"], ["retention", "How long we keep it"], ["cookies", "Cookies"], ["rights", "Your choices and rights"], ["changes", "Changes"]].map(([id, l]) => (
              <li key={id}><a href={`#${id}`} className="hover:text-white">{l}</a></li>
            ))}
          </ul>
        </nav>
        <article className="prose-mk max-w-[70ch] text-[16px]">
          <p>This policy explains what information {s.name} (“we”) handles when you use the website and the workflow automation service, why we need it, and the choices you have. In short: we use your data to run the workflows you build, we don&apos;t sell it, and we don&apos;t show ads.</p>

          <h2 id="who" className="scroll-mt-24">Who we are</h2>
          <p>{s.name} provides the hosted OminiFlow AI service.{s.address ? ` Our address is ${s.address}.` : ""} For any privacy question or request, contact us at {contact}.</p>
          <p>If your organisation runs OminiFlow AI on its own server, that organisation controls the data on it, and its own privacy policy applies.</p>

          <h2 id="collect" className="scroll-mt-24">What we collect</h2>
          <ul>
            <li><strong>Account details:</strong> your name, email address and password. Passwords are stored only as a bcrypt hash, never in readable form.</li>
            <li><strong>Workspace content:</strong> the workflows you build, the credentials you save for other services, and the data your workflows process, including each run&apos;s inputs and outputs and any files a workflow creates (for example, generated images).</li>
            <li><strong>Usage and billing:</strong> how many workflows and runs you have, AI usage counts, and your plan.</li>
            <li><strong>Technical data:</strong> IP address and basic request information, used for security, rate limiting and troubleshooting.</li>
            <li><strong>Messages to us:</strong> what you send through the contact form or by email.</li>
          </ul>

          <h2 id="use" className="scroll-mt-24">How we use it</h2>
          <ul>
            <li>To provide the service: run your workflows, show their history and keep your workspace working.</li>
            <li>To keep it secure: detect abuse, prevent unauthorised access and enforce usage limits.</li>
            <li>To contact you about your account, such as email verification, password resets, workspace invitations and important service notices.</li>
            <li>To answer your support and contact requests.</li>
          </ul>
          <p>We don&apos;t sell your personal information, use it for advertising, or use your workflow data to train AI models.</p>

          <h2 id="services" className="scroll-mt-24">Services you connect</h2>
          <p>Workflows send data to the services you choose, such as OpenAI, Anthropic or Google Gemini for AI steps, Google Sheets, Drive, Gmail and Calendar, databases, or any API you call. This happens only when your workflow runs, and only the data that step needs. Those services handle the data under their own terms and privacy policies, so review them before connecting.</p>

          <h2 id="google" className="scroll-mt-24">Google user data</h2>
          <p>When you connect a Google account, you choose which services to allow (Sheets, Drive, Gmail, Calendar). We use that access only to perform the actions in workflows that you or your workspace build, for example reading new rows, uploading a file or sending an email you configured.</p>
          <p>{s.name}&apos;s use and transfer of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements. We don&apos;t use Google user data for advertising, don&apos;t sell it, and don&apos;t use it to train AI models. People on our team don&apos;t read it unless you ask us to for support, it is needed for security, or the law requires it.</p>
          <p>You can remove access at any time by deleting the Google credential in your workspace or at <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">myaccount.google.com/permissions</a>.</p>

          <h2 id="security" className="scroll-mt-24">How we protect it</h2>
          <ul>
            <li>Saved credentials (API keys, tokens, passwords for other services) are encrypted with AES-256-GCM and are never shown in full again after you save them.</li>
            <li>Connections to the service use HTTPS.</li>
            <li>Each workspace&apos;s workflows, runs and files are kept separate, and access is controlled by roles (owner, admin, editor, viewer).</li>
            <li>Outgoing requests from workflows are checked so they can&apos;t reach private or internal network addresses.</li>
            <li>Secrets are hidden from stored run history where we can detect them.</li>
          </ul>
          <p>No system is perfectly secure, but we work to protect your data and will tell affected users about a breach as the law requires.</p>

          <h2 id="retention" className="scroll-mt-24">How long we keep it</h2>
          <ul>
            <li>Run history, including each node&apos;s data and files created by workflows, is deleted automatically after {s.retentionDays} days.</li>
            <li>Workflows, credentials and settings stay until you delete them. When a workspace owner deletes a workspace, its workflows, credentials, runs and files are deleted.</li>
            <li>Account details are kept while your account exists. To delete your account, contact us at {contact}.</li>
            <li>Contact messages are kept as long as needed to answer them and follow up.</li>
          </ul>

          <h2 id="cookies" className="scroll-mt-24">Cookies</h2>
          <p>We use one essential cookie that keeps you signed in. Your light or dark theme choice is stored in your browser. We don&apos;t use advertising or analytics cookies, so there is nothing to opt out of.</p>

          <h2 id="rights" className="scroll-mt-24">Your choices and rights</h2>
          <p>Depending on where you live, you may have the right to access, correct, export or delete your personal information, or to object to how we use it. Much of this you can do yourself: edit your profile, export workflows as JSON, and delete credentials, workflows or a workspace. For anything else, contact us at {contact} and we&apos;ll respond within the time the law requires.</p>
          <p>The service is not intended for children under 16.</p>

          <h2 id="changes" className="scroll-mt-24">Changes to this policy</h2>
          <p>If we change this policy, we&apos;ll update the date at the top. For significant changes, we&apos;ll also let account holders know by email or in the app.</p>
        </article>
      </div>
    </div>
  );
}

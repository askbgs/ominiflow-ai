import Link from "next/link";
import { Menu } from "lucide-react";
import { Logo } from "@/components/logo";
import { siteInfo } from "@/lib/site";

const NAV = [
  { href: "/#how", label: "How it works" },
  { href: "/#nodes", label: "Nodes" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
];

export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--mk-line)] bg-[color:rgba(7,12,28,0.82)] backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-8 px-5 sm:px-8">
        <Link href="/" aria-label="OminiFlow AI home"><Logo light /></Link>
        <nav aria-label="Main" className="hidden items-center gap-6 text-sm text-[var(--mk-dim)] md:flex">
          {NAV.map((n) => <Link key={n.href} href={n.href} className="transition-colors hover:text-white">{n.label}</Link>)}
        </nav>
        <div className="ml-auto hidden items-center gap-2 text-sm md:flex">
          {signedIn ? (
            <Link href="/dashboard" className="rounded-lg bg-[var(--mk-blue)] px-4 py-2 font-medium text-white hover:bg-[#6a9dff]">Open dashboard</Link>
          ) : (
            <>
              <Link href="/login" className="rounded-lg px-3 py-2 text-[var(--mk-dim)] hover:text-white">Sign in</Link>
              <Link href="/register" className="rounded-lg bg-[var(--mk-blue)] px-4 py-2 font-medium text-white hover:bg-[#6a9dff]">Create free account</Link>
            </>
          )}
        </div>
        <details className="relative ml-auto md:hidden">
          <summary className="flex cursor-pointer list-none items-center rounded-md p-2 text-[var(--mk-dim)] hover:text-white [&::-webkit-details-marker]:hidden" aria-label="Menu"><Menu className="h-5 w-5" /></summary>
          <div className="absolute right-0 top-11 w-56 rounded-xl border border-[var(--mk-line)] bg-[var(--mk-panel)] p-2 shadow-2xl">
            {NAV.map((n) => <Link key={n.href} href={n.href} className="block rounded-md px-3 py-2 text-sm hover:bg-[var(--mk-panel-2)]">{n.label}</Link>)}
            <div className="my-2 border-t border-[var(--mk-line)]" />
            {signedIn ? <Link href="/dashboard" className="block rounded-md px-3 py-2 text-sm font-medium text-[#8db4ff]">Open dashboard</Link> : (
              <>
                <Link href="/login" className="block rounded-md px-3 py-2 text-sm hover:bg-[var(--mk-panel-2)]">Sign in</Link>
                <Link href="/register" className="block rounded-md px-3 py-2 text-sm font-medium text-[#8db4ff] hover:bg-[var(--mk-panel-2)]">Create free account</Link>
              </>
            )}
          </div>
        </details>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const s = siteInfo();
  return (
    <footer className="border-t border-[var(--mk-line)]">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-12 sm:px-8 md:grid-cols-[1.5fr_1fr_1fr]">
        <div>
          <Logo light />
          <p className="mt-3 max-w-xs text-sm leading-relaxed text-[var(--mk-dim)]">Visual workflow automation with AI built in. Connect your forms, inbox, sheets and AI models, and let them work together.</p>
        </div>
        <nav aria-label="Product" className="text-sm">
          <h2 className="font-medium text-white">Product</h2>
          <ul className="mt-3 space-y-2 text-[var(--mk-dim)]">
            <li><Link className="hover:text-white" href="/#how">How it works</Link></li>
            <li><Link className="hover:text-white" href="/#nodes">Nodes</Link></li>
            <li><Link className="hover:text-white" href="/register">Create free account</Link></li>
            <li><Link className="hover:text-white" href="/login">Sign in</Link></li>
          </ul>
        </nav>
        <nav aria-label="Company" className="text-sm">
          <h2 className="font-medium text-white">Company</h2>
          <ul className="mt-3 space-y-2 text-[var(--mk-dim)]">
            <li><Link className="hover:text-white" href="/about">About</Link></li>
            <li><Link className="hover:text-white" href="/contact">Contact</Link></li>
            <li><Link className="hover:text-white" href="/privacy">Privacy policy</Link></li>
            {s.email && <li><a className="hover:text-white" href={`mailto:${s.email}`}>{s.email}</a></li>}
          </ul>
        </nav>
      </div>
      <div className="border-t border-[var(--mk-line)]">
        <p className="mx-auto max-w-6xl px-5 py-5 text-xs text-[var(--mk-dim)] sm:px-8">© {new Date().getFullYear()} {s.name}. All rights reserved.</p>
      </div>
    </footer>
  );
}

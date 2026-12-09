import { Logo } from "@/components/logo";
import { ThemeIconButton } from "@/components/theme-toggle";
import { Workflow, ShieldCheck, Sparkles } from "lucide-react";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.1fr]">
      <div className="relative flex flex-col justify-center px-6 py-12 sm:px-12">
        <ThemeIconButton className="absolute right-4 top-4" />
        <Logo className="mb-10" />
        <div className="mx-auto w-full max-w-sm">{children}</div>
      </div>
      <div className="gradient-navy relative hidden flex-col justify-between overflow-hidden p-12 text-white lg:flex">
        <div className="text-sm font-medium text-blue-200/80">Design. Automate. Orchestrate.</div>
        <div className="space-y-8">
          <h2 className="max-w-md text-4xl font-semibold leading-tight tracking-tight">Automation that thinks with you.</h2>
          <ul className="space-y-4 text-sm text-blue-100/80">
            <li className="flex gap-3"><Workflow className="h-5 w-5 text-blue-300" /> Visual builder with 50+ nodes, branching, loops and persistent waits</li>
            <li className="flex gap-3"><Sparkles className="h-5 w-5 text-blue-300" /> Describe a workflow in plain language — the AI builds it for you</li>
            <li className="flex gap-3"><ShieldCheck className="h-5 w-5 text-blue-300" /> Encrypted credential vault, SSRF protection and tenant isolation</li>
          </ul>
        </div>
        <div className="text-xs text-blue-200/50">© {new Date().getFullYear()} OminiFlow AI</div>
      </div>
    </div>
  );
}

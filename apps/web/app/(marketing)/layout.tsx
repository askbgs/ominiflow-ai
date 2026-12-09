import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./marketing.css";
import { SiteFooter, SiteHeader } from "./_components/chrome";
import { getSessionUser } from "@/lib/server/auth";

export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  const signedIn = Boolean(await getSessionUser().catch(() => null));
  return (
    <div className="mk flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-black">Skip to content</a>
      <SiteHeader signedIn={signedIn} />
      <main id="main" className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}

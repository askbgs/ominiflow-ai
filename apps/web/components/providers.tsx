"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { useState } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { ThemeProvider, useTheme } from "@/lib/client/theme";

function ThemedToaster() {
  const { resolved } = useTheme();
  return <Toaster richColors position="bottom-right" closeButton theme={resolved} />;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }));
  return (
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <Tooltip.Provider delayDuration={300}>{children}</Tooltip.Provider>
        <ThemedToaster />
      </QueryClientProvider>
    </ThemeProvider>
  );
}

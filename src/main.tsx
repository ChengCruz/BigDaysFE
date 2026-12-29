import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css"; // your Tailwind + @theme CSS
import { Toaster } from "react-hot-toast";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErrorBoundary } from "./components/atoms/ErrorBoundary.tsx";
import { initErrorReporting } from "./utils/errorReporting";
import { installRageClickTracking } from "./utils/rageClicks";
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error: unknown) => {
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status && status >= 400 && status < 500) return false;
        return failureCount < 3;
      },
    },
  },
});

// Before the first render, so a crash while mounting is reported too. A no-op
// unless VITE_ERROR_DSN is set.
initErrorReporting();

// One passive document listener for `rage_click`. A no-op unless an analytics
// sink (GA4 or Umami) is configured.
installRageClickTracking();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <App />
        {/* --toast-top lets a page with its own top bar (the RSVP designer) push toasts below it. */}
        <Toaster position="top-right" containerStyle={{ top: "var(--toast-top, 16px)" }} />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>
);

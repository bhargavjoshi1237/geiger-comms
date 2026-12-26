"use client";

import { useEffect } from "react";
import { Button } from "@geiger/ui/button";
import "./globals.css";

// Replaces the whole document when the root layout itself fails, so it brings its own html, body and styles.
export default function GlobalError({ error, retry }) {
  useEffect(() => {
    console.error("[app.global-error]", error);
    // The theme provider is gone with the layout; follow the system theme instead.
    document.documentElement.classList.toggle("dark", window.matchMedia("(prefers-color-scheme: dark)").matches);
  }, [error]);

  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased">
        <title>Something went wrong - Comms</title>
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center">
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-foreground">Comms couldn&apos;t load</h1>
            <p className="mx-auto max-w-md text-sm text-text-secondary">
              Something went wrong on our side. Try again, and reload the page if it keeps happening.
            </p>
            {error?.digest ? <p className="text-xs text-text-secondary">Error reference: {error.digest}</p> : null}
          </div>
          <Button className="bg-primary text-primary-foreground hover:bg-primary/90" onClick={() => retry()}>
            Try again
          </Button>
        </main>
      </body>
    </html>
  );
}

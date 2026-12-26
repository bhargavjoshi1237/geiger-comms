"use client";

import { useEffect } from "react";
import { RotateCw } from "lucide-react";
import { Button } from "@geiger/ui/button";

// Shown inside the app layout when a page fails to render. Help website readers and Messenger visitors can meet it too.
export default function ErrorPage({ error, retry }) {
  useEffect(() => {
    console.error("[app.error]", error);
  }, [error]);

  return (
    <main className="flex min-h-screen flex-1 flex-col items-center justify-center gap-4 bg-background px-6 text-center">
      <div className="space-y-1.5">
        <h1 className="text-lg font-semibold text-foreground">This page couldn&apos;t load</h1>
        <p className="mx-auto max-w-md text-sm text-text-secondary">
          Something went wrong on our side. Try again, and reload the page if it keeps happening.
        </p>
        {error?.digest ? <p className="text-xs text-text-secondary">Error reference: {error.digest}</p> : null}
      </div>
      <Button className="bg-primary text-primary-foreground hover:bg-primary/90" onClick={() => retry()}>
        <RotateCw className="h-4 w-4" /> Try again
      </Button>
    </main>
  );
}

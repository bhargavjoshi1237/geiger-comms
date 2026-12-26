import { UNAVAILABLE } from "@/lib/help_center/metadata";

export const metadata = UNAVAILABLE;

export default function HelpCenterNotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-2 bg-background px-6 text-center text-foreground">
      <h1 className="text-lg font-semibold">This page isn&apos;t available</h1>
      <p className="max-w-sm text-sm text-muted-foreground">The article may have been moved or taken down. Check the address, or ask the company that sent you here.</p>
    </main>
  );
}

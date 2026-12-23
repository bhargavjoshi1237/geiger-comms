// Lets node --test import this app's route handlers as they are: resolves "@/", extensionless files and Next's CommonJS entry,
// blanks "server-only", and swaps next/server's after() (it needs a live request) for a queue the test drains with settle().

import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = new URL("../../../", import.meta.url);
const NEXT_SERVER = `
import next from ${JSON.stringify(new URL("node_modules/next/server.js", ROOT).href)};
export const NextResponse = next.NextResponse;
export const after = (task) => { (globalThis.__afterTasks ??= []).push(task); };
`;
const asModule = (source) => `data:text/javascript,${encodeURIComponent(source)}`;

function withExtension(url) {
  const path = fileURLToPath(url);
  if (/\.(m?js|cjs|json)$/.test(path)) return url;
  const file = [`${path}.js`, `${path}/index.js`].find((p) => existsSync(p));
  return file ? pathToFileURL(file).href : url;
}

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: asModule(""), shortCircuit: true };
    if (specifier === "next/server") return { url: asModule(NEXT_SERVER), shortCircuit: true };
    if (specifier.startsWith("@/")) return next(withExtension(new URL(specifier.slice(2), ROOT).href), context);
    const local = specifier.startsWith(".") && context.parentURL?.startsWith("file:") && !context.parentURL.includes("node_modules");
    return next(local ? withExtension(new URL(specifier, context.parentURL).href) : specifier, context);
  },
});

// Runs everything the handlers deferred with after().
export async function settle() {
  const tasks = globalThis.__afterTasks ?? [];
  globalThis.__afterTasks = [];
  for (const task of tasks) await task();
}

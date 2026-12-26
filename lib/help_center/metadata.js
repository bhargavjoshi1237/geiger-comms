import "server-only";
import { basePath, publicOrigin } from "@/lib/widget/env";
import { siteTitle } from "./theme";

// Title, description, sharing image and search-engine rules of one help center page. `path(lang)` is the page's own address in a language;
// `everyLanguage` says it exists in all of them, which only the home page can promise.
export function pageMetadata(site, { title, description, path, index = true, everyLanguage = false }) {
  const origin = publicOrigin();
  const absolute = (lang) => `${origin}${basePath()}${path(lang)}`;
  const name = siteTitle(site);
  const image = site.theme.socialImageUrl;
  return {
    title: title ? `${title} | ${name}` : name,
    description: description || undefined,
    robots: site.indexing && index ? { index: true, follow: true } : { index: false, follow: false },
    // The same pages also answer on the app's own host, so only the configured public address is ever named as the original.
    ...(origin
      ? {
          alternates: {
            canonical: absolute(site.lang),
            ...(everyLanguage && site.locales.length > 1 ? { languages: Object.fromEntries(site.locales.map((l, i) => [l, absolute(i === 0 ? "" : l)])) } : {}),
          },
        }
      : {}),
    openGraph: { title: title || name, description: description || undefined, siteName: name, type: "website", ...(image ? { images: [image] } : {}) },
  };
}

export const UNAVAILABLE = { title: "Page not found", robots: { index: false, follow: false } };

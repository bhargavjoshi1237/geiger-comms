import { notFound } from "next/navigation";
import { HomePage, SearchPage, SiteShell } from "@/components/help_center/site";
import { UNAVAILABLE, pageMetadata } from "@/lib/help_center/metadata";
import { centerPath } from "@/lib/help_center/path";
import { loadHelpCenter, searchHelpCenter } from "@/lib/help_center/public";

// A repeated query key arrives as an array; only a single value counts.
const one = (value) => (typeof value === "string" ? value.trim() : "");

export async function generateMetadata({ params, searchParams }) {
  const [{ center }, query] = await Promise.all([params, searchParams]);
  const site = await loadHelpCenter(center, one(query.lang));
  if (!site) return UNAVAILABLE;
  return pageMetadata(site, {
    description: site.theme.hero.welcome[site.locale],
    path: (lang) => centerPath(site.center, lang),
    index: !one(query.q),
    everyLanguage: true,
  });
}

export default async function HelpCenterHome({ params, searchParams }) {
  const [{ center }, query] = await Promise.all([params, searchParams]);
  const site = await loadHelpCenter(center, one(query.lang));
  if (!site) notFound();
  const q = one(query.q).slice(0, 200);
  return (
    <SiteShell site={site}>
      {q ? <SearchPage site={site} query={q} results={await searchHelpCenter(site, q)} /> : <HomePage site={site} />}
    </SiteShell>
  );
}

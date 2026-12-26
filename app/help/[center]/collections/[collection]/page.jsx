import { notFound } from "next/navigation";
import { CollectionPage, SiteShell } from "@/components/help_center/site";
import { UNAVAILABLE, pageMetadata } from "@/lib/help_center/metadata";
import { collectionPath } from "@/lib/help_center/path";
import { findCollection, loadHelpCenter } from "@/lib/help_center/public";

async function load(params, searchParams) {
  const [{ center, collection }, { lang }] = await Promise.all([params, searchParams]);
  const site = await loadHelpCenter(center, typeof lang === "string" ? lang : "");
  return { site, collection: site ? findCollection(site, collection) : null };
}

export async function generateMetadata({ params, searchParams }) {
  const { site, collection } = await load(params, searchParams);
  if (!collection) return UNAVAILABLE;
  return pageMetadata(site, {
    title: collection.name,
    description: collection.description,
    path: (lang) => collectionPath(site.center, collection, lang),
  });
}

export default async function HelpCenterCollection({ params, searchParams }) {
  const { site, collection } = await load(params, searchParams);
  if (!collection) notFound();
  return (
    <SiteShell site={site}>
      <CollectionPage site={site} collection={collection} />
    </SiteShell>
  );
}

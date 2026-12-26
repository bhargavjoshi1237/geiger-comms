import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { after, userAgent } from "next/server";
import { ArticlePage, SiteShell } from "@/components/help_center/site";
import { UNAVAILABLE, pageMetadata } from "@/lib/help_center/metadata";
import { articlePath } from "@/lib/help_center/path";
import { findArticle, loadArticleBody, loadHelpCenter } from "@/lib/help_center/public";
import { recordArticleView } from "@/lib/server/kb_events";

async function load(params, searchParams) {
  const [{ center, article }, { lang }] = await Promise.all([params, searchParams]);
  const site = await loadHelpCenter(center, typeof lang === "string" ? lang : "");
  return { site, article: site ? findArticle(site, article) : null };
}

export async function generateMetadata({ params, searchParams }) {
  const { site, article } = await load(params, searchParams);
  if (!article) return UNAVAILABLE;
  return pageMetadata(site, {
    title: article.title,
    description: article.summary,
    path: (lang) => articlePath(site.center, article, lang),
  });
}

export default async function HelpCenterArticle({ params, searchParams }) {
  const { site, article } = await load(params, searchParams);
  if (!article) notFound();
  const body = await loadArticleBody(article.rowId);
  // Search engines read these pages too; they are not readers.
  const { isBot } = userAgent({ headers: await headers() });
  if (!isBot) {
    after(() => recordArticleView({ articleId: article.id, projectId: site.center.projectId, source: "help_center" }));
  }
  return (
    <SiteShell site={site}>
      <ArticlePage site={site} article={article} body={body} />
    </SiteShell>
  );
}

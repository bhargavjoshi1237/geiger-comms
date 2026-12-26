// The public help center: home, collection, article and search pages, server-rendered from lib/help_center/public.js.
// Colours, font and layout are the customer's saved settings (already checked by publicTheme), so these pages don't use the app's tokens.

import Link from "next/link";
import { ArrowUpRight, ChevronRight, Search } from "lucide-react";
import { LucideIcon } from "@geiger/ui";
import { MarkdownView } from "@/components/widget/markdown_view";
import { isRtlLocale, localeLabel, plural } from "@/components/internal/screens/knowledge_base/constants";
import { articlePath, centerPath, collectionPath } from "@/lib/help_center/path";
import { HELP_CENTER_PROSE, SEARCH_WIDTH, heroBackground, readableOn, siteTitle } from "@/lib/help_center/theme";
import { headingsOf } from "@/lib/markdown/parse";
import { basePath } from "@/lib/widget/env";

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-(--hc-action) focus-visible:ring-offset-2";
const WRAP = "mx-auto w-full max-w-5xl px-5 sm:px-8";

const cardStyle = (theme) => ({
  borderRadius: `${theme.radius}px`,
  border: "1px solid color-mix(in srgb, currentColor 14%, transparent)",
  boxShadow: theme.floating ? "0 8px 24px rgb(0 0 0 / 0.08)" : "none",
});

// A language tag the platform doesn't know must not take the page down.
function updatedOn(value, locale) {
  const options = { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" };
  try {
    return new Date(value).toLocaleDateString(locale, options);
  } catch {
    return new Date(value).toLocaleDateString("en-US", options);
  }
}

// Pages are never prefetched: a prefetch would load an article nobody opened.
function SiteLink({ className = "", ...props }) {
  return <Link prefetch={false} className={`${FOCUS} ${className}`} {...props} />;
}

export function SiteShell({ site, children }) {
  const { theme, center, lang, locales, locale } = site;
  return (
    <div
      lang={locale}
      dir={isRtlLocale(locale) ? "rtl" : "ltr"}
      className="flex min-h-screen flex-col text-base"
      style={{
        "--hc-action": theme.colors.action,
        background: theme.colors.bodyBg,
        color: readableOn(theme.colors.bodyBg),
        fontFamily: theme.fontFamily,
      }}
    >
      <header style={{ background: theme.colors.headerBg, color: theme.colors.headerText }}>
        <div className={`${WRAP} flex flex-wrap items-center justify-between gap-3 py-4`}>
          <SiteLink href={centerPath(center, lang)} className="flex items-center gap-3 rounded">
            {theme.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={theme.logoUrl} alt="" className="h-7 w-auto" referrerPolicy="no-referrer" />
            ) : null}
            <span className="font-semibold">{siteTitle(site)}</span>
          </SiteLink>
          {locales.length > 1 ? (
            <nav aria-label="Language" className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
              {locales.map((l, i) => (
                <SiteLink
                  key={l}
                  href={centerPath(center, i === 0 ? "" : l)}
                  hrefLang={l}
                  aria-current={l === locale ? "true" : undefined}
                  className={`rounded ${l === locale ? "font-semibold" : "opacity-75 hover:opacity-100"}`}
                >
                  {localeLabel(l)}
                </SiteLink>
              ))}
            </nav>
          ) : null}
        </div>
      </header>
      <main className="flex-1">{children}</main>
      {theme.footerLinks.length ? (
        <footer className="border-t" style={{ borderColor: "color-mix(in srgb, currentColor 14%, transparent)" }}>
          <nav aria-label="Footer" className={`${WRAP} flex flex-wrap gap-x-6 gap-y-2 py-6 text-sm`}>
            {theme.footerLinks.map((link) => (
              <a key={`${link.label}-${link.url}`} href={link.url} rel="noopener noreferrer nofollow" className={`${FOCUS} rounded opacity-75 hover:opacity-100`}>
                {link.label}
              </a>
            ))}
          </nav>
        </footer>
      ) : null}
    </div>
  );
}

// A plain GET form, so search works without JavaScript; the results page is the home page with ?q=.
function SearchForm({ site, query = "", className = "" }) {
  return (
    <form action={`${basePath()}${centerPath(site.center)}`} method="get" role="search" className={`w-full ${className}`}>
      {site.lang ? <input type="hidden" name="lang" value={site.lang} /> : null}
      <label
        className="flex items-center gap-2 border border-black/10 bg-white px-4 py-2.5 text-sm text-gray-900 focus-within:ring-2 focus-within:ring-(--hc-action)"
        style={{ borderRadius: `${site.theme.radius}px` }}
      >
        <Search className="h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
        <span className="sr-only">Search for articles</span>
        <input
          type="search"
          name="q"
          defaultValue={query}
          maxLength={200}
          placeholder="Search for articles…"
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-gray-500"
        />
      </label>
    </form>
  );
}

function ArticleList({ site, articles, headingId }) {
  return (
    <ul aria-labelledby={headingId} className="grid gap-2">
      {articles.map((a) => (
        <li key={a.id}>
          <SiteLink href={articlePath(site.center, a, site.lang)} className="block px-4 py-3 hover:underline" style={cardStyle(site.theme)}>
            <span className="font-medium">{a.title}</span>
            {a.summary ? <span className="mt-0.5 line-clamp-2 text-sm opacity-70">{a.summary}</span> : null}
          </SiteLink>
        </li>
      ))}
    </ul>
  );
}

function countIn(site, collection) {
  const ids = new Set([collection.id]);
  // Two passes reach the third level whatever the order.
  for (let pass = 0; pass < 2; pass += 1) {
    for (const c of site.collections) if (c.parentId && ids.has(c.parentId)) ids.add(c.id);
  }
  return site.articles.filter((a) => ids.has(a.collectionId)).length;
}

const COLUMNS = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3" };

// Collections with something to read in them; an empty one would be a dead end.
function CollectionGrid({ site, parentId = null }) {
  const { theme } = site;
  const shown = site.collections
    .filter((c) => (c.parentId ?? null) === parentId)
    .map((c) => ({ ...c, count: countIn(site, c) }))
    .filter((c) => c.count);
  if (!shown.length) return null;
  const compact = theme.cardStyle === "compact";
  return (
    <ul className={`grid gap-4 ${COLUMNS[theme.columns] ?? ""}`}>
      {shown.map((c) => (
        <li key={c.id}>
          <SiteLink href={collectionPath(site.center, c, site.lang)} className="group block h-full p-5" style={cardStyle(theme)}>
            {compact ? null : (
              <LucideIcon
                name={c.icon || "Folder"}
                className={theme.cardStyle === "visual" ? "mb-3 h-8 w-8" : "mb-2 h-5 w-5"}
                style={{ color: theme.colors.action }}
              />
            )}
            <span className="block font-semibold group-hover:underline">{c.name}</span>
            {!compact && c.description ? <span className="mt-1 block text-sm opacity-70">{c.description}</span> : null}
            <span className="mt-2 block text-xs opacity-70">{plural(c.count, "article")}</span>
          </SiteLink>
        </li>
      ))}
    </ul>
  );
}

function Hero({ site, query }) {
  const { theme } = site;
  const left = theme.hero.align === "left";
  return (
    <div style={{ background: heroBackground(theme), color: theme.colors.headerText }}>
      <div
        className={`${WRAP} flex flex-col justify-center py-10 ${left ? "items-start text-start" : "items-center text-center"}`}
        style={{ minHeight: `min(${theme.hero.height}px, 45vh)` }}
      >
        <h1 className="text-2xl font-semibold sm:text-3xl">{theme.hero.welcome[site.locale]?.trim() || "How can we help?"}</h1>
        <SearchForm site={site} query={query} className={`mt-5 ${SEARCH_WIDTH[theme.hero.searchSize]}`} />
      </div>
    </div>
  );
}

function Section({ id, title, children }) {
  return (
    <section className={`${WRAP} py-6`} aria-labelledby={id}>
      <h2 id={id} className="mb-3 text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function ContentBlock({ theme }) {
  const { title, description, ctaLabel, ctaUrl } = theme.content;
  if (!title && !description) return null;
  return (
    <div className={`${WRAP} py-6`}>
      <div className="p-6" style={cardStyle(theme)}>
        {title ? <h2 className="font-semibold">{title}</h2> : null}
        {description ? <p className="mt-1 whitespace-pre-line text-sm opacity-70">{description}</p> : null}
        {ctaLabel && ctaUrl ? (
          <a
            href={ctaUrl}
            rel="noopener noreferrer nofollow"
            className={`${FOCUS} mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium`}
            style={{ background: theme.colors.action, color: readableOn(theme.colors.action), borderRadius: `${theme.radius}px` }}
          >
            {ctaLabel}
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </div>
  );
}

export function HomePage({ site }) {
  const { theme, articles } = site;
  const featured = theme.featuredArticleIds.map((id) => articles.find((a) => a.id === id)).filter(Boolean);
  const sections = {
    hero: <Hero key="hero" site={site} />,
    collections: (
      <div key="collections" className={`${WRAP} py-6 empty:hidden`}>
        <CollectionGrid site={site} />
      </div>
    ),
    featured: featured.length ? (
      <Section key="featured" id="hc-featured" title="Featured articles">
        <ArticleList site={site} articles={featured} headingId="hc-featured" />
      </Section>
    ) : null,
    content: <ContentBlock key="content" theme={theme} />,
  };
  // An article inside a collection is reached through its card, unless the page doesn't show the cards.
  const named = new Set(site.collections.map((c) => c.id));
  const listed = theme.sections.includes("collections") ? articles.filter((a) => !named.has(a.collectionId)) : articles;
  return (
    <>
      {theme.sections.includes("hero") ? null : <h1 className="sr-only">{siteTitle(site)}</h1>}
      {theme.sections.map((key) => sections[key] ?? null)}
      {articles.length === 0 ? (
        <p className={`${WRAP} py-10 text-center text-sm opacity-70`}>There are no articles here yet.</p>
      ) : listed.length ? (
        <Section id="hc-articles" title={listed.length === articles.length ? "Articles" : "More articles"}>
          <ArticleList site={site} articles={listed} headingId="hc-articles" />
        </Section>
      ) : null}
    </>
  );
}

export function SearchPage({ site, query, results }) {
  return (
    <div className={`${WRAP} py-8`}>
      <SearchForm site={site} query={query} className="max-w-xl" />
      <h1 id="hc-results" className="mt-8 mb-3 text-lg font-semibold">
        {results.length ? `${plural(results.length, "result")} for “${query}”` : `Nothing found for “${query}”`}
      </h1>
      {results.length ? (
        <ArticleList site={site} articles={results} headingId="hc-results" />
      ) : (
        <p className="text-sm opacity-70">
          Try other words, or{" "}
          <SiteLink href={centerPath(site.center, site.lang)} className="rounded underline">
            see all articles
          </SiteLink>
          .
        </p>
      )}
    </div>
  );
}

function Breadcrumbs({ site, collection }) {
  const trail = [];
  // At most three levels deep; the cap also ends a loop in bad data.
  for (let c = collection; c && trail.length < 3; c = site.collections.find((x) => x.id === c.parentId)) trail.unshift(c);
  return (
    <nav aria-label="Breadcrumb" className="mb-6 text-sm opacity-75">
      <ol className="flex flex-wrap items-center gap-1.5">
        <li>
          <SiteLink href={centerPath(site.center, site.lang)} className="rounded hover:underline">
            All articles
          </SiteLink>
        </li>
        {trail.map((c) => (
          <li key={c.id} className="flex items-center gap-1.5">
            <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
            <SiteLink href={collectionPath(site.center, c, site.lang)} className="rounded hover:underline">
              {c.name}
            </SiteLink>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function CollectionPage({ site, collection }) {
  const articles = site.articles.filter((a) => a.collectionId === collection.id);
  const parent = site.collections.find((c) => c.id === collection.parentId) ?? null;
  return (
    <div className={`${WRAP} py-8`}>
      <Breadcrumbs site={site} collection={parent} />
      <h1 id="hc-collection" className="text-2xl font-semibold">
        {collection.name}
      </h1>
      {collection.description ? <p className="mt-2 opacity-70">{collection.description}</p> : null}
      <div className="mt-6 grid gap-6">
        <CollectionGrid site={site} parentId={collection.id} />
        {articles.length ? <ArticleList site={site} articles={articles} headingId="hc-collection" /> : null}
        {countIn(site, collection) === 0 ? <p className="text-sm opacity-70">There are no articles here yet.</p> : null}
      </div>
    </div>
  );
}

const MAX_RELATED = 5;

export function ArticlePage({ site, article, body }) {
  const { theme } = site;
  const collection = site.collections.find((c) => c.id === article.collectionId) ?? null;
  const headings = theme.showToc ? headingsOf(body) : [];
  const related = theme.showRelated && collection
    ? site.articles.filter((a) => a.id !== article.id && a.collectionId === collection.id).slice(0, MAX_RELATED)
    : [];
  const toc = headings.length > 1;
  return (
    <div className={`${WRAP} py-8 ${toc ? "lg:grid lg:grid-cols-[minmax(0,1fr)_14rem] lg:gap-10" : ""}`}>
      <div className="min-w-0 max-w-3xl">
        <Breadcrumbs site={site} collection={collection} />
        <article>
          <h1 className="text-2xl font-semibold sm:text-3xl">{article.title}</h1>
          <p className="mt-2 text-sm opacity-70">
            {theme.showAuthors && article.authorName ? `Written by ${article.authorName} · ` : ""}
            Updated{" "}
            <time dateTime={article.updatedAt}>{updatedOn(article.updatedAt, site.locale)}</time>
          </p>
          {article.summary ? <p className="mt-4 opacity-80">{article.summary}</p> : null}
          <div className="mt-6">
            <MarkdownView text={body} variant="article" anchors className={HELP_CENTER_PROSE} />
          </div>
        </article>
        {related.length ? (
          <section aria-labelledby="hc-related" className="mt-10">
            <h2 id="hc-related" className="mb-3 text-lg font-semibold">
              Related articles
            </h2>
            <ArticleList site={site} articles={related} headingId="hc-related" />
          </section>
        ) : null}
      </div>
      {toc ? (
        <nav aria-label="On this page" className="hidden text-sm lg:block">
          <div className="sticky top-8">
            <p className="mb-2 font-semibold">On this page</p>
            <ul className="grid gap-1.5">
              {headings.map((h) => (
                <li key={h.id} className={h.level === 3 ? "ps-3" : ""}>
                  <a href={`#${h.id}`} className={`${FOCUS} rounded opacity-75 hover:underline hover:opacity-100`}>
                    {h.text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </nav>
      ) : null}
    </div>
  );
}

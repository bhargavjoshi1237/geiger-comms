import "server-only";
import { cache } from "react";
import { adminClient } from "@/lib/server/admin";
import { idRange, partMatches } from "./path";
import { publicTheme } from "./theme";

// What an anonymous reader may see of a help center. The service role bypasses RLS, so every rule is spelled out here:
// the center's website is switched on, it is live and public; an article is placed in it, published, not deleted and for everyone.
// A translation follows its source article. Unpublished edits (articles.draft) are never selected.

const ARTICLE_COLUMNS = "id, group_id, title, summary, locale, state, audience, author_name, content_updated_at, updated_at, deleted_at";
const MAX_ROWS = 1000; // the API's own page limit

function must({ data, error }, what) {
  if (error) throw new Error(`[help_center.${what}] ${error.message}`);
  return data ?? [];
}

const isPublic = (a) => Boolean(a) && a.state === "published" && a.audience === "everyone" && !a.deleted_at;

function client() {
  const db = adminClient();
  if (!db) throw new Error("[help_center] Supabase isn't configured on this deployment");
  return db;
}

async function findCenter(db, segment) {
  const range = idRange(segment);
  if (!range) return null;
  const rows = must(
    await db
      .from("help_centers")
      .select("id, project_id, name, slug, theme, locales, metadata, visibility, is_live")
      .gte("id", range.from)
      .lte("id", range.to)
      .eq("visibility", "public")
      .eq("is_live", true)
      .eq("metadata->>website", "true")
      .is("deleted_at", null)
      .limit(2),
    "center",
  );
  return rows.length === 1 ? rows[0] : null;
}

// Published translations into `locale`, by source id.
async function translationsOf(db, projectId, locale) {
  const rows = must(
    await db
      .from("articles")
      .select(ARTICLE_COLUMNS)
      .eq("project_id", projectId)
      .eq("locale", locale)
      .eq("state", "published")
      .is("deleted_at", null)
      .limit(MAX_ROWS),
    "translations",
  );
  return new Map(rows.filter((r) => r.group_id && r.group_id !== r.id).map((r) => [r.group_id, r]));
}

// null when there is nothing to serve at this address; throws only when the database can't be read. One load per request.
export const loadHelpCenter = cache(async (segment, lang = "") => {
  const db = client();
  const row = await findCenter(db, segment);
  if (!row) return null;

  const locales = Array.isArray(row.locales) && row.locales.length ? row.locales : ["en-US"];
  const locale = locales.includes(lang) ? lang : locales[0];
  const isDefaultLocale = locale === locales[0];
  const [placements, collectionRows, translations] = await Promise.all([
    db
      .from("help_center_articles")
      .select(`collection_id, position, articles!inner(${ARTICLE_COLUMNS})`)
      .eq("center_id", row.id)
      .is("deleted_at", null)
      .eq("articles.project_id", row.project_id)
      .eq("articles.state", "published")
      .eq("articles.audience", "everyone")
      .is("articles.deleted_at", null)
      .order("position", { ascending: true })
      .limit(MAX_ROWS)
      .then((r) => must(r, "articles")),
    db
      .from("article_collections")
      .select("id, parent_id, name, description, icon, position, metadata")
      .eq("help_center_id", row.id)
      .is("deleted_at", null)
      .order("position", { ascending: true })
      .limit(MAX_ROWS)
      .then((r) => must(r, "collections")),
    isDefaultLocale ? new Map() : translationsOf(db, row.project_id, locale),
  ]);

  // A collection without a name in this language is hidden there, like in the Preview, and so is everything beneath it.
  let collections = collectionRows
    .map((c) => {
      const local = isDefaultLocale ? c : c.metadata?.translations?.[locale];
      return { id: c.id, parentId: c.parent_id, icon: c.icon, name: String(local?.name ?? "").trim(), description: String(local?.description ?? "").trim() };
    })
    .filter((c) => c.name);
  // Two passes reach the third level whatever the order.
  for (let pass = 0; pass < 2; pass += 1) {
    const ids = new Set(collections.map((c) => c.id));
    collections = collections.filter((c) => !c.parentId || ids.has(c.parentId));
  }

  const articles = placements.flatMap(({ collection_id: collectionId, articles: source }) => {
    if (!isPublic(source)) return [];
    const shown = isDefaultLocale ? source : translations.get(source.id);
    if (!shown) return [];
    return [{
      id: source.id,
      rowId: shown.id,
      collectionId,
      title: shown.title?.trim() || "Untitled article",
      summary: shown.summary?.trim() ?? "",
      authorName: (shown.author_name || source.author_name || "").trim(),
      updatedAt: shown.content_updated_at ?? shown.updated_at,
    }];
  });

  return {
    center: { id: row.id, projectId: row.project_id, name: row.name, slug: row.slug },
    theme: publicTheme(row.theme),
    indexing: row.metadata?.indexing !== false,
    locales,
    locale,
    // The ?lang= value links carry; the default language needs none.
    lang: isDefaultLocale ? "" : locale,
    collections,
    articles,
  };
});

export const findArticle = (site, segment) => site.articles.find((a) => partMatches(segment, a.id)) ?? null;
export const findCollection = (site, segment) => site.collections.find((c) => partMatches(segment, c.id)) ?? null;

// The body of an article this site lists; anything else can't be asked for, because `article` comes from loadHelpCenter.
export const loadArticleBody = cache(async (rowId) => {
  const rows = must(
    await client().from("articles").select("body").eq("id", rowId).eq("state", "published").is("deleted_at", null).limit(1),
    "body",
  );
  return rows[0]?.body ?? "";
});

// Title matches first, then the database's full-text matches in its own order, kept to what this site lists in this language.
export async function searchHelpCenter(site, query) {
  const q = String(query ?? "").trim().slice(0, 200);
  if (!q) return [];
  const needle = q.toLowerCase();
  const byTitle = site.articles.filter((a) => a.title.toLowerCase().includes(needle));
  const ranked = must(
    await client().rpc("search_articles", { p_project: site.center.projectId, p_query: q, p_scope: "published", p_limit: 50 }),
    "search",
  );
  const byRow = new Map(site.articles.map((a) => [a.rowId, a]));
  return [...new Set([...byTitle, ...ranked.map((r) => byRow.get(r.article_id)).filter(Boolean)])];
}

import { after as afterAll, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import "../widget/testing/app_modules.js";
import { fakeSupabase } from "../widget/testing/fake_supabase.js";

const { articlePath, centerPath, idRange, partMatches, websiteOffReason } = await import("./path.js");
const { heroBackground, publicTheme } = await import("./theme.js");

const PROJECT = "00000000-0000-4000-8000-000000000011";
const CENTER = "3f2a9c1b-7d4e-4000-8000-000000000001";
const SEGMENT = "acme-help-3f2a9c1b7d4e";
const id = (n) => `0000000${n}-aaaa-4000-8000-000000000000`;
const article = (n, extra = {}) => ({
  id: id(n), group_id: id(n), title: `Article ${n}`, summary: "", locale: "en-US", state: "published", audience: "everyone",
  author_name: "Sam", content_updated_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-02T00:00:00Z", deleted_at: null, ...extra,
});
const placed = (row, collection = null) => ({ collection_id: collection, position: 0, articles: row });
const CENTER_ROW = {
  id: CENTER, project_id: PROJECT, name: "Acme Help", slug: "acme-help", theme: {}, locales: ["en-US", "fr"], visibility: "public", is_live: true,
  metadata: { website: true, loginUrl: "https://internal.example" },
};
const collection = (n, extra = {}) => ({ id: id(n), parent_id: null, name: `Topic ${n}`, description: "", icon: null, position: n, metadata: {}, ...extra });

let db;
let site;
const answers = (extra = {}) => ({
  help_centers: [CENTER_ROW],
  help_center_articles: [placed(article(1), id(8)), placed(article(2))],
  article_collections: [collection(8, { metadata: { translations: { fr: { name: "Sujet" } } } })],
  articles: [article(5, { group_id: id(1), locale: "fr", title: "Article un" })],
  "rpc/search_articles": [{ article_id: id(2) }, { article_id: id(9) }],
  ...extra,
});

before(async () => {
  db = await fakeSupabase();
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-for-tests";
  site = await import("./public.js");
});
beforeEach(() => db.reset(answers()));
afterAll(() => db.close());

test("addresses carry the id, so a renamed article keeps its old link", () => {
  const center = { id: CENTER, slug: "acme-help" };
  assert.equal(centerPath(center), `/help/${SEGMENT}`);
  assert.equal(articlePath(center, { id: id(1), title: "How do I pay?" }, "fr"), `/help/${SEGMENT}/articles/how-do-i-pay-00000001aaaa?lang=fr`);
  assert.ok(partMatches("an-older-title-00000001aaaa", id(1)));
  assert.ok(!partMatches("how-do-i-pay-00000002aaaa", id(1)));
  assert.deepEqual(idRange(SEGMENT), { from: "3f2a9c1b-7d4e-0000-0000-000000000000", to: "3f2a9c1b-7d4e-ffff-ffff-ffffffffffff" });
  for (const bad of ["", "help", "acme-help", "x3f2a9c1b7d4e", null, "3f2a9c1b7d4e&select=*"]) assert.equal(idRange(bad), null, String(bad));
});

test("a website is served only when it is on, live and public", () => {
  assert.equal(websiteOffReason({ website: true, isLive: true, visibility: "public" }), null);
  for (const off of [{ website: false }, { website: undefined }, { isLive: false }, { visibility: "private" }]) {
    assert.ok(websiteOffReason({ website: true, isLive: true, visibility: "public", ...off }), JSON.stringify(off));
  }
});

test("the center is looked up by those same rules", async () => {
  await site.loadHelpCenter(SEGMENT);
  const { query } = db.named("help_centers")[0];
  assert.deepEqual(
    [query.visibility, query.is_live, query["metadata->>website"], query.deleted_at],
    ["eq.public", "eq.true", "eq.true", "is.null"],
  );
  db.reset(answers({ help_centers: [] }));
  assert.equal(await site.loadHelpCenter(SEGMENT), null);
  assert.equal(await site.loadHelpCenter("no-key-here"), null);
  assert.equal(db.named("help_center_articles").length, 0);
});

test("only published articles for everyone are listed, and drafts are never read", async () => {
  db.reset(answers({
    help_center_articles: [
      placed(article(1)), placed(article(2, { state: "draft" })), placed(article(3, { audience: "users" })), placed(article(4, { deleted_at: "2026-12-01T00:00:00Z" })),
    ],
  }));
  const loaded = await site.loadHelpCenter(SEGMENT);
  assert.deepEqual(loaded.articles.map((a) => a.title), ["Article 1"]);
  const { query } = db.named("help_center_articles")[0];
  assert.deepEqual(
    [query["articles.state"], query["articles.audience"], query["articles.deleted_at"], query["articles.project_id"], query.center_id],
    ["eq.published", "eq.everyone", "is.null", `eq.${PROJECT}`, `eq.${CENTER}`],
  );
  assert.ok(db.calls.every((c) => !/\bdraft\b|\bbody\b/.test(c.query.select ?? "")));
  assert.ok(!JSON.stringify(loaded).includes("internal.example"));
  assert.equal(site.findArticle(loaded, "article-2-00000002aaaa"), null);
});

test("another language shows its published translations and named collections only", async () => {
  const fr = await site.loadHelpCenter(SEGMENT, "fr");
  assert.deepEqual(fr.articles.map((a) => [a.id, a.rowId, a.title]), [[id(1), id(5), "Article un"]]);
  assert.deepEqual(fr.collections.map((c) => c.name), ["Sujet"]);
  assert.equal(db.named("articles")[0].query.state, "eq.published");
  assert.equal((await site.loadHelpCenter(SEGMENT, "xx")).locale, "en-US");
});

test("a collection under a missing one is left out, so its articles are listed without it", async () => {
  db.reset(answers({ article_collections: [collection(7, { parent_id: id(6) }), collection(8), collection(9, { parent_id: id(7) })] }));
  assert.deepEqual((await site.loadHelpCenter(SEGMENT)).collections.map((c) => c.id), [id(8)]);
});

test("search never returns an article the site doesn't list", async () => {
  const loaded = await site.loadHelpCenter(SEGMENT);
  assert.deepEqual((await site.searchHelpCenter(loaded, "article 1")).map((a) => a.id), [id(1), id(2)]);
  assert.deepEqual(await site.searchHelpCenter(loaded, "  "), []);
});

test("a database failure is an error, not an empty site", async () => {
  db.reset(answers({ help_centers: { status: 500, body: { message: "down" } } }));
  await assert.rejects(site.loadHelpCenter(SEGMENT));
});

test("stored settings that aren't a colour, a size or a safe address fall back", () => {
  const theme = publicTheme({
    colors: { action: "red;position:fixed", headerBg: "#112233" },
    radius: 900,
    hero: { height: "tall", background: "image", imageUrl: "javascript:alert(1)" },
    header: { logoUrl: "http://insecure.example/a.png" },
    footer: { links: [{ label: "Bad", url: "javascript:alert(1)" }, { label: "Good", url: "https://acme.example" }, null] },
    layout: { collectionColumns: 12, content: { ctaLabel: "Go", ctaUrl: "data:text/html,x" } },
  });
  assert.equal(theme.colors.action, "#2563eb");
  assert.deepEqual([theme.radius, theme.hero.height, theme.columns], [30, 320, 3]);
  assert.deepEqual([theme.logoUrl, theme.hero.imageUrl, theme.content.ctaUrl], [null, null, null]);
  assert.equal(heroBackground(theme), "#112233");
  assert.deepEqual(theme.footerLinks, [{ label: "Good", url: "https://acme.example" }]);
  assert.ok(publicTheme("nonsense").sections.includes("hero"));
});

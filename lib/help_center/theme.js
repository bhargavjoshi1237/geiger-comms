// The help center's look, shared by the in-app Preview and the website. Everything here comes from stored customer settings, so each
// value is checked before it reaches a style: a colour that isn't #rrggbb or a size out of range falls back to the default.

import { DEFAULT_THEME, HEX_COLOR_RE, mergeTheme } from "@/components/internal/screens/knowledge_base/constants";
import { IMAGE_SCHEMES, safeUrl } from "@/lib/markdown/parse";

export const FONT_STACKS = {
  Inter: "Inter, ui-sans-serif, system-ui, sans-serif",
  System: "ui-sans-serif, system-ui, -apple-system, sans-serif",
  Roboto: "Roboto, ui-sans-serif, system-ui, sans-serif",
  Lato: "Lato, ui-sans-serif, system-ui, sans-serif",
  Merriweather: "Merriweather, ui-serif, Georgia, serif",
};

// Article prose takes the customer's colours, never the dashboard's tokens.
export const HELP_CENTER_PROSE = [
  "text-sm leading-6",
  "[&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:font-semibold",
  "[&_p]:mb-3 [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5",
  "[&_a]:text-(--hc-action) [&_a]:underline [&_code]:rounded [&_code]:bg-black/5 [&_code]:px-1",
  "[&_pre]:mb-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-black/5 [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:px-0",
  "[&_blockquote]:mb-3 [&_blockquote]:border-l-2 [&_blockquote]:border-(--hc-action) [&_blockquote]:px-3",
  "[&_hr]:my-5 [&_hr]:opacity-20 [&_img]:my-3 [&_img]:max-w-full [&_img]:rounded-lg",
].join(" ");

export const SEARCH_WIDTH = { short: "max-w-xs", medium: "max-w-md", long: "max-w-xl" };

// Dark text on light backgrounds and the reverse, from the customer's hex.
export function readableOn(hex) {
  const n = Number.parseInt(String(hex).slice(1), 16);
  if (!Number.isFinite(n)) return "#111827";
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? "#111827" : "#f9fafb";
}

const hex = (value, fallback) => (HEX_COLOR_RE.test(value ?? "") ? value : fallback);
const clamp = (value, min, max, fallback) => (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);
const text = (value) => (typeof value === "string" ? value : "");
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const texts = (value) => Object.fromEntries(Object.entries(isObject(value) ? value : {}).filter(([, v]) => typeof v === "string"));

// Stored theme → one with every key present and safe to render.
export function publicTheme(stored) {
  const theme = mergeTheme(DEFAULT_THEME, isObject(stored) ? stored : {});
  const { colors, hero, layout } = DEFAULT_THEME;
  const links = (Array.isArray(theme.footer?.links) ? theme.footer.links : [])
    .map((l) => ({ label: text(l?.label).trim(), url: safeUrl(l?.url, ["https:"]) }))
    .filter((l) => l.label && l.url);
  const sections = Array.isArray(theme.layout?.sections) ? theme.layout.sections.filter((s) => typeof s?.key === "string") : layout.sections;
  return {
    colors: Object.fromEntries(Object.entries(colors).map(([key, fallback]) => [key, hex(theme.colors?.[key], fallback)])),
    logoUrl: safeUrl(theme.header?.logoUrl, IMAGE_SCHEMES),
    title: texts(theme.header?.title),
    hero: {
      welcome: texts(theme.hero?.welcome),
      background: theme.hero?.background,
      gradientTo: hex(theme.hero?.gradientTo, ""),
      imageUrl: safeUrl(theme.hero?.imageUrl, IMAGE_SCHEMES),
      height: clamp(theme.hero?.height, 120, 480, hero.height),
      searchSize: theme.hero?.searchSize in SEARCH_WIDTH ? theme.hero.searchSize : hero.searchSize,
      align: theme.hero?.align === "left" ? "left" : "center",
    },
    fontFamily: FONT_STACKS[theme.font] ?? FONT_STACKS.System,
    radius: clamp(theme.radius, 0, 30, DEFAULT_THEME.radius),
    floating: theme.style === "floating",
    showAuthors: theme.showAuthors !== false,
    sections: sections.filter((s) => s.visible).map((s) => s.key),
    columns: clamp(theme.layout?.collectionColumns, 1, 3, layout.collectionColumns),
    cardStyle: ["classic", "visual", "compact"].includes(theme.layout?.cardStyle) ? theme.layout.cardStyle : layout.cardStyle,
    featuredArticleIds: Array.isArray(theme.layout?.featuredArticleIds) ? theme.layout.featuredArticleIds : [],
    content: {
      title: text(theme.layout?.content?.title),
      description: text(theme.layout?.content?.description),
      ctaLabel: text(theme.layout?.content?.ctaLabel),
      ctaUrl: safeUrl(theme.layout?.content?.ctaUrl, ["https:"]),
    },
    showToc: theme.layout?.article?.showToc !== false,
    showRelated: theme.layout?.article?.showRelated !== false,
    footerLinks: links,
    socialImageUrl: safeUrl(theme.socialImageUrl, ["https:"]),
  };
}

export const siteTitle = (site) => site.theme.title[site.locale]?.trim() || site.center.name || "Help Center";

export function heroBackground({ hero, colors }) {
  if (hero.background === "image" && hero.imageUrl) return `center / cover no-repeat url("${hero.imageUrl}")`;
  if (hero.background === "gradient" && hero.gradientTo) return `linear-gradient(135deg, ${colors.headerBg}, ${hero.gradientTo})`;
  return colors.headerBg;
}

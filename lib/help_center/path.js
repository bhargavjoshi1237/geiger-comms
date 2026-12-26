// Addresses of the public help center: /help/<center>/articles/<article>, where each part is "<slug>-<first 12 hex digits of the id>".
// Only the id digits find the row, so a renamed article keeps its old links; slugs are per project, so they could not find it alone.

import { slugify } from "@/lib/kb/slug";

const KEY_RE = /(?:^|-)([0-9a-f]{8})([0-9a-f]{4})$/;
const ID_RE = /^([0-9a-f]{8})-([0-9a-f]{4})-/;

function part(slug, id) {
  const match = ID_RE.exec(String(id ?? "").toLowerCase());
  if (!match) return "";
  const words = slugify(slug);
  return encodeURIComponent(words ? `${words}-${match[1]}${match[2]}` : `${match[1]}${match[2]}`);
}

// The ids a path part can stand for, as a range Postgres can look up on its primary key; null when the part holds no key.
export function idRange(value) {
  const match = KEY_RE.exec(String(value ?? ""));
  if (!match) return null;
  const head = `${match[1]}-${match[2]}`;
  return { from: `${head}-0000-0000-000000000000`, to: `${head}-ffff-ffff-ffffffffffff` };
}

export function partMatches(value, id) {
  const range = idRange(value);
  return Boolean(range) && String(id ?? "").toLowerCase().startsWith(range.from.slice(0, 13));
}

const withLang = (path, lang) => (lang ? `${path}?lang=${encodeURIComponent(lang)}` : path);

export function centerPath(center, lang) {
  return withLang(`/help/${part(center.slug || center.name, center.id)}`, lang);
}

export function collectionPath(center, collection, lang) {
  return withLang(`${centerPath(center)}/collections/${part(collection.name, collection.id)}`, lang);
}

export function articlePath(center, article, lang) {
  return withLang(`${centerPath(center)}/articles/${part(article.title, article.id)}`, lang);
}

// Why a help center has no website right now, or null when it is being served. lib/help_center/public.js holds the same three rules.
export function websiteOffReason(center) {
  if (center.website !== true) return "The website is off.";
  if (!center.isLive) return "This help center isn't live.";
  if (center.visibility !== "public") return "This help center is private.";
  return null;
}

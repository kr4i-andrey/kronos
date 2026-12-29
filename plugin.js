// src/plugin.ts
var API = "https://kronostv.4rever.cc/api/v1";
var cachedChannels = null;
var cachedConfig = null;
async function getJson(url) {
  const res = await kino.fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw kino.error("unavailable", "KRONOS respondi\xF3 " + res.status);
  return await res.json();
}
async function channels() {
  if (!cachedChannels) cachedChannels = await getJson(API + "/channels");
  return cachedChannels;
}
async function config() {
  if (!cachedConfig) cachedConfig = await getJson(API + "/cloud4k/config");
  return cachedConfig;
}
async function cinemetaJson(path) {
  const cfg = await config();
  return getJson(cfg.cinemeta_base_url.replace(/\/+$/, "") + "/" + path);
}
async function catalogMetas(type, id, extra) {
  const res = await cinemetaJson("catalog/" + type + "/" + id + (extra ? "/" + extra : "") + ".json");
  const metas = res.metas;
  return Array.isArray(metas) ? metas : [];
}
function toItem(m, type) {
  const item = {
    id: String(m.id),
    title: String(m.name || ""),
    kind: type === "series" ? "series" : "movie",
    ref: (type === "series" ? "sr:" : "mv:") + m.id
  };
  if (m.poster) item.poster = String(m.poster);
  return item;
}
function channelItem(c) {
  const item = { id: c.id, title: c.name, ref: "ch:" + c.id };
  if (c.category) item.categoryId = c.category;
  if (c.logo && /^https?:\/\//.test(c.logo)) item.poster = c.logo;
  return item;
}
function slug(s) {
  return String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "x";
}
async function home() {
  const rows = [];
  const catalogs = [
    ["movie", "top", "Pel\xEDculas populares"],
    ["series", "top", "Series populares"],
    ["movie", "year", "Pel\xEDculas nuevas"],
    ["series", "year", "Series nuevas"]
  ];
  for (const [type, id, title] of catalogs) {
    rows.push({ id: type + "-" + slug(id), title, items: (await catalogMetas(type, id)).map((m) => toItem(m, type)) });
  }
  return rows;
}
async function search(input) {
  const q = typeof input === "string" ? input : String(input?.q ?? "");
  if (!q) return [];
  const wanted = typeof input === "object" && input ? input.type : void 0;
  const types = wanted === "movie" || wanted === "series" ? [wanted] : ["movie", "series"];
  const out = [];
  for (const type of types) {
    const metas = await catalogMetas(type, "top", "search=" + encodeURIComponent(q));
    for (const m of metas) out.push(toItem(m, type));
  }
  return out;
}
async function browse(ref, cursor) {
  const parts = String(ref).split("-");
  const type = parts[0] || "movie";
  const id = parts.slice(1).join("-") || "top";
  const skip = cursor ? Number(cursor) || 0 : 0;
  const metas = await catalogMetas(type, id, "skip=" + skip);
  return {
    items: metas.map((m) => toItem(m, type)),
    hasMore: metas.length > 0,
    next: metas.length > 0 ? String(skip + metas.length) : void 0
  };
}
async function episodes(ref) {
  const id = String(ref).replace(/^sr:/, "");
  const res = await cinemetaJson("meta/series/" + id + ".json");
  const meta = res.meta || {};
  const videos = Array.isArray(meta.videos) ? meta.videos : [];
  return {
    series: { title: String(meta.name || "") },
    episodes: videos.map((v, index) => ({
      season: Number(v.season) || 1,
      number: Number(v.episode) || index + 1,
      ref: "ep:" + id + ":" + (Number(v.season) || 1) + ":" + (Number(v.episode) || index + 1),
      title: String(v.name || "Episodio " + (index + 1))
    }))
  };
}
async function liveCategories() {
  const data = await channels();
  const seen = {};
  const cats = [];
  for (const c of data.channels) {
    if (c.category && !seen[c.category]) {
      seen[c.category] = true;
      const id = slug(c.category);
      if (!cats.some((x) => x.id === id)) cats.push({ id, title: c.category });
    }
  }
  cats.sort((a, b) => a.title.localeCompare(b.title));
  return cats;
}
var LIVE_PAGE = 100;
async function liveChannels(input) {
  const data = await channels();
  let list = data.channels;
  if (input?.categoryId) {
    const categoryId = String(input.categoryId);
    list = list.filter((c) => slug(c.category) === categoryId || c.category === categoryId);
  }
  const page = input?.cursor ? Number(input.cursor) || 0 : 0;
  const slice = list.slice(page * LIVE_PAGE, (page + 1) * LIVE_PAGE);
  const next = (page + 1) * LIVE_PAGE < list.length ? String(page + 1) : void 0;
  return { items: slice.map(channelItem), next };
}
function streamMime(url) {
  return /\.m3u8(\?|$)/.test(url) ? "application/vnd.apple.mpegurl" : void 0;
}
function labelFor(s) {
  const title = String(s.title || "");
  const langLine = (title.split("\n").find((l) => l.indexOf("\u{1F310}") >= 0) || "").replace("\u{1F310}", "").trim();
  let name = String(s.name || "").replace(/[[\]]/g, " ").replace(/⚡/g, "").replace(/\s+/g, " ").trim();
  if (langLine && name.toLowerCase().indexOf(langLine.toLowerCase()) >= 0) {
    name = name.replace(new RegExp(langLine, "i"), "").replace(/\s+/g, " ").trim();
  }
  const label = [langLine, name].filter(Boolean).join(" \xB7 ") || "Fuente";
  return label.slice(0, 48);
}
function toAlternative(s) {
  const alt = { url: s.url, label: labelFor(s) };
  const mime = s.url ? streamMime(s.url) : void 0;
  if (mime) alt.mime = mime;
  const h = s.behaviorHints?.proxyHeaders?.request;
  if (h && Object.keys(h).length) alt.headers = h;
  return alt;
}
async function resolve(ref) {
  const text = String(ref);
  const parts = text.split(":");
  const kind = parts[0];
  if (kind === "ch") {
    const id2 = parts.slice(1).join(":");
    const data = await channels();
    const ch = data.channels.find((c) => c.id === id2);
    if (!ch || !ch.streams.length) throw kino.error("not_found", "Canal KRONOS sin fuente");
    const answer2 = { url: ch.streams[0] };
    if (ch.streams.length > 1) answer2.alternatives = ch.streams.slice(1, 9).map((u) => ({ url: u }));
    return answer2;
  }
  let type = "movie";
  let id = "";
  if (kind === "mv") {
    id = parts.slice(1).join(":");
  } else if (kind === "ep") {
    type = "series";
    id = parts[1] + ":" + parts[2] + ":" + parts[3];
  } else {
    id = text;
  }
  if (!id) throw kino.error("not_found", "Ref KRONOS inv\xE1lida: " + text);
  const cfg = await config();
  const res = await getJson(cfg.primary_engine_url + "/stream/" + type + "/" + id + ".json");
  const playable = (res.streams || []).filter((x) => x && x.url);
  const s = playable[0];
  if (!s || !s.url) throw kino.error("not_found", "Sin fuentes para " + id);
  const headers = s.behaviorHints?.proxyHeaders?.request || {};
  const answer = { url: s.url, headers, label: labelFor(s) };
  const mime = streamMime(s.url);
  if (mime) answer.mime = mime;
  if (playable.length > 1) answer.alternatives = playable.slice(1, 9).map(toAlternative);
  return answer;
}
export {
  browse,
  episodes,
  home,
  liveCategories,
  liveChannels,
  resolve,
  search
};

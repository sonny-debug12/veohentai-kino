const BASE = "https://veohentai.com";
const PLAYER = "https://hentaiplayer.com";
const TIMEOUT = 12000;
const MAX_ITEMS = 70;
const MAX_EPISODES = 3000;

function log(...args) {
  try { kino.log(...args); } catch {}
}

function es() {
  return String(kino.lang || "es-CO").toLowerCase().indexOf("en") !== 0;
}

function msg(esText, enText) {
  return es() ? esText : enText;
}

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); }
  catch { return ""; }
}

async function getText(url, referer) {
  const headers = {};
  if (referer) headers.Referer = referer;

  const r = await kino.fetch(url, {
    headers,
    timeoutMs: TIMEOUT
  });

  if (!r.ok) throw new Error(url + " respondiÃ³ con HTTP " + r.status);
  return r.text();
}

const HENTAI_MAMA_SITE = "https://hentaimama.io";

function mamaQuality(src) {
  const m = /(\d{3,4})p/i.exec(String(src.label || "") + " " + String(src.url || ""));
  return m ? Number(m[1]) : 0;
}

function mamaSources(html) {
  const out = [];
  const match = /sources:\s*(\[[\s\S]*?\])\s*,\s*(?:tracks|advertising|\w+\s*:)/.exec(html) || /sources:\s*(\[[\s\S]*?\])/.exec(html);
  if (!match) return out;
  for (const item of match[1].matchAll(/\{[^{}]*\}/g)) {
    const file = /["']?file["']?\s*:\s*["']([^"']+)["']/.exec(item[0]);
    if (!file) continue;
    const url = file[1].replace(/\\\//g, "/");
    if (!/^https:\/\//i.test(url) || !/\.mp4(?:\?|$)/i.test(url)) continue;
    const label = /["']?label["']?\s*:\s*["']([^"']+)["']/.exec(item[0]);
    out.push({ url, label: label ? label[1] : "" });
  }
  return out;
}

function mamaDecode64(value) {
  try {
    const s = decodeURIComponent(value).replace(/-/g, "+").replace(/_/g, "/");
    return atob(s + "=".repeat((4 - s.length % 4) % 4));
  } catch { return ""; }
}

function mamaMirror(src) {
  const encoded = /[?&]p=([^&]+)/.exec(src);
  const path = encoded ? mamaDecode64(encoded[1]) : "";
  const safePath = /^[\w\-./+ ()%]+$/.test(path) ? path.replace(/^\/+/, "") : "";
  const kind = /[?&]dt_embed=([a-z0-9-]+)/i.exec(src);
  if (kind) return { kind: kind[1].toLowerCase(), src, path: safePath };
  if (/\/newjav\.php(?:\?|$)/i.test(src)) return { kind: "newjav", src, path: safePath };
  return null;
}

async function resolveHentaiMama(seriesTitle, episodeNum) {
  const title = String(seriesTitle || "").trim();
  const num = Number(episodeNum) || 1;
  if (!title) throw new Error("Falta el título para buscar en HentaiMama");

  const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const wanted = norm(title);
  const score = name => {
    const candidateWords = norm(name).split(/\s+/).filter(Boolean);
    const wantedWords = wanted.split(/\s+/).filter(Boolean);
    const a = new Set(candidateWords);
    const b = new Set(wantedWords);
    let hit = 0;
    for (const word of b) if (a.has(word)) hit++;
    const originalScore = hit / Math.max(1, b.size);
    const isPrefix = candidateWords.length > 0 &&
      candidateWords.length <= wantedWords.length &&
      candidateWords.every((word, index) => word === wantedWords[index]);
    const isUsefulShortName =
      (candidateWords.length === 1 && candidateWords[0].length >= 6) ||
      (candidateWords.length >= 2 &&
       candidateWords[0].length >= 2 &&
       candidateWords.slice(1).every(word => word.length >= 3));
    return Math.max(originalScore, isPrefix && isUsefulShortName ? 0.9 : 0);
  };

  const rawWords = title.split(/\s+/).filter(Boolean).filter(word => !/^(episode|episodio|capitulo|capítulo|ep\.?)$/i.test(word) && !/^\d+$/.test(word));
  const words = rawWords.filter(word => !/^part$/i.test(word));
  const originalQuery = words.slice(0, 3).join(" ");
  const queries = [];
  const addQuery = query => {
    const q = String(query || "").trim();
    if (q && !queries.includes(q)) queries.push(q);
  };
  addQuery(originalQuery);
  addQuery(words[0]);

  // Respaldo: conservar "Part" cuando forma parte del nombre y probar ventanas cortas.
  if (rawWords.length >= 2 && /^part$/i.test(rawWords[1])) addQuery(rawWords.slice(0, 2).join(" "));
  addQuery(words.slice(0, 2).join(" "));
  for (let i = 1; i + 1 < words.length; i++) addQuery(words.slice(i, i + 2).join(" "));
  addQuery(words.slice(-3).join(" "));
  addQuery(words.slice(-2).join(" "));

  const cards = [];
  const addCards = html => {
    for (const card of html.matchAll(/<article\b[^>]*class="[^"]*\bseries-card\b[^"]*"[^>]*>([\s\S]*?)<\/article>/gi)) {
      const block = card[1];
      const link = /<h3\b[^>]*class="[^"]*\bsc-title\b[^"]*"[^>]*>[\s\S]*?<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
      if (!link) continue;
      const alt = /<div\b[^>]*class="[^"]*\bsc-alt\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block);
      const url = new URL(link[1], HENTAI_MAMA_SITE).href;
      const fallbackName = new URL(url).pathname.split("/").filter(Boolean).at(-1).replace(/[-_]+/g, " ");
      const name = clean(link[2] || alt?.[1] || "", 200) || fallbackName;
      if (!cards.some(x => x.url === url)) cards.push({ name, url });
    }
  };

  for (const query of queries) {
    const searchUrl = HENTAI_MAMA_SITE + "/?s=" + encodeURIComponent(query);
    const searchHtml = await getText(searchUrl);
    addCards(searchHtml);
    if (cards.some(card => score(card.name) >= 0.45)) break;
  }
  if (!cards.length) throw new Error("No se encontraron tarjetas de series en HentaiMama");
  cards.sort((a, b) => score(b.name) - score(a.name));
  if (score(cards[0].name) < 0.45) throw new Error("No hubo coincidencia fiable para la serie");
  const seriesHtml = await getText(cards[0].url);
  let episodeUrl = "";
  for (const anchor of seriesHtml.matchAll(/<a\b[^>]*href=["']([^"']*\/episodes\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = anchor[1];
    const content = anchor[2];
    const numberMatch = /(?:EP\s*|episode\s*)(\d+)/i.exec(content) || /(?:episode|episodio)[-\s_]*(\d+)/i.exec(href);
    if (numberMatch && Number(numberMatch[1]) === num) {
      episodeUrl = new URL(href, HENTAI_MAMA_SITE).href;
      break;
    }
  }
  if (!episodeUrl) throw new Error("HentaiMama no tiene el episodio " + num);

  const episodeHtml = await getText(episodeUrl);
  const id = /\ba:\s*["']?(\d+)/.exec(episodeHtml);
  if (!/get_player_contents/.test(episodeHtml) || !id) throw new Error("No se encontró el reproductor de HentaiMama");

  const candidates = [];
  for (const tabId of [5, 3, 1]) {
    try {
      const body = new URLSearchParams({ action: "get_player_contents", a: id[1], i: String(tabId) });
      const response = await kino.fetch(HENTAI_MAMA_SITE + "/wp-admin/admin-ajax.php", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: episodeUrl,
          "X-Requested-With": "XMLHttpRequest"
        },
        body: body.toString(),
        timeoutMs: TIMEOUT
      });
      if (!response.ok) continue;
      const frames = JSON.parse(await response.text());
      const mirrors = (Array.isArray(frames) ? frames : [])
        .map(frame => /src=["']([^"']+)["']/i.exec(String(frame)))
        .filter(Boolean)
        .map(match => {
          try { return decodeURIComponent(match[1].replace(/&amp;|&#038;/gi, "&")); }
          catch { return match[1]; }
        })
        .filter(url => /^https:\/\/hentaimama\.io\//i.test(url))
        .map(mamaMirror)
        .filter(Boolean);

      for (const mirror of mirrors) {
        if (["r2-mp4", "hls-mp4"].includes(mirror.kind)) {
          try {
            const html = await getText(mirror.src, episodeUrl);
            candidates.push(...mamaSources(html).map(source => ({
              ...source, hostRank: 0, referer: mirror.src
            })));
          } catch (error) { log("HentaiMama MP4:", error.message); }
        } else if (mirror.kind === "newjav") {
          try {
            const html = await getText(mirror.src, episodeUrl);
            candidates.push(...mamaSources(html).map(source => ({
              ...source, hostRank: 2, referer: mirror.src
            })));
          } catch (error) { log("HentaiMama JavProvider:", error.message); }
        title.split(' ').filter(Boolean).filter(word => !/^(part|episode|episodio|capitulo|capítulo|ep\.?)$/i.test(word) && !/^\d+/.test(word)).slice(0, 3).join(' ')
          candidates.push({
            url: "https://gdvid.info/" + mirror.path.replace(/^\/+/, ""),
            label: "",
            hostRank: 1
          });
        }
      }
    } catch (error) { log("HentaiMama pestaña " + tabId + ":", error.message); }
  }
  const unique = [...new Map(candidates.map(item => [item.url, item])).values()];
  unique.sort((a, b) => mamaQuality(b) - mamaQuality(a) || a.hostRank - b.hostRank);
  for (const candidate of unique) {
    try {
      log("HentaiMama probando:", candidate.url);
      const probe = await kino.fetch(candidate.url, {
        headers: { Range: "bytes=0-1", Referer: candidate.referer || episodeUrl },
        timeoutMs: TIMEOUT
      });
      if (probe.status === 200 || probe.status === 206) {
        return { url: candidate.url, mime: "video/mp4", label: "HentaiMama" };
      }
    } catch (error) { log("HentaiMama mirror falló:", error.message); }
  }
  throw new Error("No hay MP4 disponible en los mirrors de HentaiMama");
}
function abs(path) {
  return new URL(path, BASE).href;
}

function clean(text, max) {
  return String(text || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max || 200);
}

function extractVeoEpisodeDescription(html) {
  const scripts = String(html || "").matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );

  for (const match of scripts) {
    try {
      const parsed = JSON.parse(match[1]);
      const queue = Array.isArray(parsed) ? [...parsed] : [parsed];

      while (queue.length) {
        const item = queue.shift();
        if (!item || typeof item !== "object") continue;
        if (Array.isArray(item["@graph"])) queue.push(...item["@graph"]);

        const types = Array.isArray(item["@type"])
          ? item["@type"] : [item["@type"]];

        if (types.includes("VideoObject") && item.description) {
          return clean(item.description, 3000);
        }
      }
    } catch (_) {}
  }
  return "";
}

function extractHentailaSynopsis(raw) {
  try {
    const parsed = JSON.parse(raw);
    for (const node of parsed.nodes || []) {
      const data = node && node.data;
      if (!Array.isArray(data) || !data[0]) continue;

      const media = data[data[0].media];
      if (!media || typeof media !== "object") continue;

      const synopsis = data[media.synopsis];
      if (typeof synopsis === "string" && synopsis.trim()) {
        return clean(synopsis, 3000);
      }
    }
  } catch (_) {}
  return "";
}

async function getHentailaSynopsis(slug) {
  const url = HENTAILA_COM + "/media/" + slug + "/__data.json";
  return extractHentailaSynopsis(
    await getText(url, HENTAILA_COM + "/")
  );
}

function imageUrl(value, pageUrl) {
  if (!value || typeof value !== "string") return undefined;

  let v = value.trim().replace(/&amp;/gi, "&");

  if (!v || /^data:/i.test(v)) return undefined;
  if (v.startsWith("//")) v = "https:" + v;

  try { return new URL(v, pageUrl || BASE + "/").href; }
  catch { return undefined; }
}

function validPoster(value, pageUrl) {
  const url = imageUrl(value, pageUrl);
  if (!url) return undefined;

  const filename = url.split("/").pop().split("?")[0].toLowerCase();

  if (
    filename.endsWith(".svg") ||
    /^(logo|favicon|icon|avatar|placeholder)([-_.]|$)/i.test(filename)
  ) {
    return undefined;
  }

  return url;
}

function b64(value) {
  let s = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return atob(s);
}

function encodeRef(url) {
  try { return btoa(encodeURIComponent(url)); }
  catch { return btoa(url); }
}

function decodeRef(value) {
  let raw;

  try { raw = atob(value); }
  catch { throw kino.error("not_found", "ese servidor ya no sirve"); }

  try { return decodeURIComponent(raw); }
  catch { return raw; }
}

function attr(tag, name) {
  const m = new RegExp(
    "\\b" + name + "\\s*=\\s*([\"'])([\\s\\S]*?)\\1",
    "i"
  ).exec(tag);

  return m ? m[2] : "";
}

function parseGenres(html) {
  const genres = [];
  const seen = new Set();
  const re = /<a\b[^>]*href\s*=\s*(["'])([^"']*\/genero\/([^/"'?#]+)\/?)[^"']*\1[^>]*>([\s\S]*?)<\/a>/gi;
  let m;

  while ((m = re.exec(html))) {
    const slug = m[3];
    if (!slug || seen.has(slug)) continue;

    const block = m[4];
    const titleMatch = /<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(block);
    if (!titleMatch) continue;

    const title = clean(titleMatch[1], 100);
    const imageMatch = /<img\b[^>]*>/i.exec(block);
    const poster = imageMatch
      ? imageUrl(
          attr(imageMatch[0], "src") || attr(imageMatch[0], "data-src"),
          BASE + "/generos/"
        )
      : undefined;

    if (!title) continue;

    seen.add(slug);
    genres.push({ slug, title, poster });
  }

  return genres;
}


function parseStudios(html) {
  const studios = [];
  const seen = new Set();
  const re = /<a\b[^>]*href\s*=\s*(["'])([^"']*\/brand\/([^/"'?#]+)\/?)[^"']*\1[^>]*>([\s\S]*?)<\/a>/gi;
  let m;

  while ((m = re.exec(html))) {
    const slug = m[3];
    if (!slug || seen.has(slug)) continue;

    const block = m[4];
    const titleMatch = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(block);
    if (!titleMatch) continue;

    const title = clean(titleMatch[1], 100);
    const countMatch = /<span\b[^>]*class=["'][^"']*\bnum\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(block);
    const count = countMatch
      ? Number(clean(countMatch[1], 20).replace(/[^0-9]/g, "")) || 0
      : 0;

    const imageMatch = /<img\b[^>]*>/i.exec(block);
    const poster = imageMatch
      ? imageUrl(
          attr(imageMatch[0], "src") || attr(imageMatch[0], "data-src"),
          BASE + "/estudios/"
        )
      : undefined;

    if (!title) continue;

    seen.add(slug);
    studios.push({ slug, title, count, poster });
  }

  return studios;
}

function srcsetUrl(value) {
  if (!value) return "";

  const candidates = value
    .split(",")
    .map(part => part.trim().split(/\s+/)[0])
    .filter(Boolean);

  return candidates.length ? candidates[candidates.length - 1] : "";
}

// Extrae imÃ¡genes evitando logos, iconos y placeholders.
function extractImage(block, pageUrl) {
  if (!block) return undefined;

  const tags = [];
  const tagRe = /<(?:img|source)\b[^>]*>/gi;
  let m;

  while ((m = tagRe.exec(block))) tags.push(m[0]);

  const attributes = [
    "data-poster",
    "data-src",
    "data-lazy-src",
    "data-original",
    "data-original-src",
    "data-image",
    "data-thumb",
    "src"
  ];

  for (const tag of tags) {
    for (const name of attributes) {
      const url = validPoster(attr(tag, name), pageUrl);
      if (url) return url;
    }

    const set = validPoster(srcsetUrl(attr(tag, "srcset")), pageUrl);
    if (set) return set;

    const lazy = validPoster(srcsetUrl(attr(tag, "data-srcset")), pageUrl);
    if (lazy) return lazy;
  }

  const metaRe = /<meta\b[^>]*>/gi;

  while ((m = metaRe.exec(block))) {
    const tag = m[0];
    const property = (
      attr(tag, "property") || attr(tag, "name")
    ).toLowerCase();

    if (property === "og:image" || property === "twitter:image") {
      const url = validPoster(attr(tag, "content"), pageUrl);
      if (url) return url;
    }
  }

  return undefined;
}

function parseCards(html, pageUrl) {
  const re =
    /<a\b[^>]*href\s*=\s*(["'])(?:https?:\/\/(?:www\.)?veohentai\.com)?\/ver\/([^"'\/\s?#]+)/gi;

  const marks = [];
  let m;

  while ((m = re.exec(html))) {
    marks.push({
      slug: m[2],
      at: m.index,
      end: re.lastIndex
    });
  }

  const out = [];
  const seen = new Set();

  for (let i = 0; i < marks.length; i++) {
    const slug = marks[i].slug;

    if (seen.has(slug)) continue;
    seen.add(slug);

    const from = marks[i].at;
    const next = i + 1 < marks.length ? marks[i + 1].at : from + 3000;
    const chunk = html.slice(from, next);

    const previousEnd = i > 0
      ? marks[i - 1].end
      : Math.max(0, from - 1200);

    const before = html.slice(
      Math.max(previousEnd, from - 1200),
      from
    );

    const poster =
      extractImage(chunk, pageUrl) ||
      extractImage(before, pageUrl);

    const titleM =
      /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(chunk) ||
      /<img\b[^>]*\balt\s*=\s*(["'])([\s\S]*?)\1/i.exec(chunk) ||
      /title\s*=\s*(["'])([\s\S]*?)\1/i.exec(chunk);

    const title = clean(
      titleM ? titleM[2] || titleM[1] : slug.replace(/-/g, " "),
      200
    );

    out.push({
      slug,
      title: title || slug.replace(/-/g, " "),
      poster
    });
  }

  return out;
}

function splitEpisode(slug) {
  const m = /^(.*)-episodio-(\d+)$/i.exec(slug);

  return m
    ? { slug: m[1], num: Number(m[2]) } : null;
}

function seriesTitle(title, slug) {
  const cleaned = clean(title, 200)
    .replace(/\s*[-Ã¢â‚¬â€œÃ¢â‚¬â€|:]?\s*episodio\s*\d+\s*$/i, "")
    .trim();

  return cleaned || slug.replace(/-/g, " ");
}

function seriesItem(c) {
  return {
    id: "s~" + c.slug,
    ref: "s~" + c.slug,
    title: c.title,
    kind: "series",
    poster: c.poster,
    genres: ["anime"]
  };
}

function episodeItem(c) {
  return {
    id: "v~" + c.slug,
    ref: "v~" + c.slug + "~1",
    title: c.title,
    kind: "movie",
    poster: c.poster,
    genres: ["anime"]
  };
}

// Agrupa capÃ­tulos de una misma serie.
function catalogItems(cards) {
  const result = [];
  const seriesMap = new Map();

  for (const c of cards) {
    if (c.source === "hentaila") {
      result.push({
        id: "h~" + c.slug,
        ref: "h~" + c.slug,
        title: c.title,
        kind: "series",
        poster: c.poster,
        genres: ["anime"]
      });
      continue;
    }

    const ep = splitEpisode(c.slug);

    if (!ep) {
      result.push(episodeItem(c));
      continue;
    }

    if (seriesMap.has(ep.slug)) continue;

    const grouped = {
      slug: ep.slug,
      title: seriesTitle(c.title, ep.slug),
      poster: c.poster
    };

    const item = seriesItem(grouped);
    seriesMap.set(ep.slug, item);
    result.push(item);
  }

  return result;
}

// ---- búsqueda --------------------------------------------------------------

export async function search(query) {
  await null;

  const terms = [];
  const seenTerm = new Set();

  for (const raw of [
    query && query.q,
    query && query.originalTitle
  ]) {
    if (typeof raw !== "string" || !raw.trim()) continue;

    const text = kino.rank.shortQuery(raw).trim();
    const key = text.toLowerCase();

    if (!text || seenTerm.has(key)) continue;

    seenTerm.add(key);
    terms.push(text);

    if (terms.length === 2) break;
  }

  if (!terms.length) return [];

  const answers = await Promise.all(
    terms.map(async term => {
      try {
        return await getText(
          abs("/buscar?q=" + encodeURIComponent(term)),
          BASE + "/"
        );
      } catch (e) {
        log("búsqueda fallida", term, e.message);
        return null;
      }
    })
  );

  const found = [];
  const seen = new Set();

  for (const html of answers) {
    if (!html) continue;

    for (const c of parseCards(html, BASE + "/")) {
      if (seen.has(c.slug)) continue;
      seen.add(c.slug);
      found.push(c);
    }
  }

  // Catálogo combinado: VeoHentai + Hentaila.com
  let hentailaResponded = false;
  const hentailaSeen = new Set();

  const normalizeTitle = value =>
    String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  for (const term of terms) {
    try {
      const cards = await searchHentailaCatalog(term);
      hentailaResponded = true;

      for (const c of cards) {
        const slugKey = String(c.slug || "").toLowerCase();
        if (!slugKey || hentailaSeen.has(slugKey)) continue;
        hentailaSeen.add(slugKey);

        const key = normalizeTitle(c.title);
        const duplicate = found.some(v => {
          const veoTitle = normalizeTitle(v.title);

          return veoTitle === key ||
            (key.split(" ").length >= 2 && veoTitle.startsWith(key + " "));
        });

        if (!duplicate) {
          found.push({ ...c, source: "hentaila" });
        }
      }
    } catch (e) {
      log("BÃºsqueda Hentaila.com fallÃ³", term, e.message);
    }
  }

  if (answers.every(a => a === null) && !hentailaResponded) {
    throw kino.error("unavailable", "ninguno de los catÃ¡logos respondiÃ³");
  }

  const relevant = kino.rank.filterRelevant(found, terms, c => c.title);
  const kept = relevant.length ? relevant : found;

  const sorted = kino.rank.sortBySimilarity(kept, terms, c => c.title);

  const result = catalogItems(sorted).slice(0, MAX_ITEMS);
  log("DEBUG Cherry:", JSON.stringify(result.filter(x =>
    String(x.ref || "").includes("cherry-and-gals")
  )));
  return result;
}

// ---- inicio -----------------------------------------------------------------

export async function home() {
  await null;

  const [front, top, seen, uncensored] = await Promise.all([
    getText(BASE + "/", BASE + "/").catch(e => {
      log("Inicio fallido", e.message);
      return null;
    }),

    getText(abs("/explorar/?orden=vistas-semana"), BASE + "/").catch(() => null),

    getText(abs("/explorar/?orden=vistas"), BASE + "/").catch(() => null),

    getText(abs("/genero/hentai-sin-censura/"), BASE + "/").catch(() => null)
  ]);

  const rows = [];

  const push = (id, title, items) => {
    if (items.length) {
      rows.push({
        id,
        title,
        genre: "anime",
        items: items.slice(0, MAX_ITEMS)
      });
    }
  };

  if (front) {
    push(
      "recientes",
            msg("Recien agregados", "Recently added"),
      catalogItems(parseCards(front, BASE + "/"))
    );
  }

  if (top) {
    push(
      "tendencias",
      msg("Tendencias de la semana", "Trending this week"),
      catalogItems(parseCards(top, BASE + "/"))
    );
  }

  if (seen) {
    push(
      "vistos",
            msg("Los mas vistos", "Most watched"),
      catalogItems(parseCards(seen, BASE + "/"))
    );
  }

  if (uncensored) {
    push(
      "sin-censura",
      msg("Sin censura", "Uncensored"),
      catalogItems(parseCards(uncensored, BASE + "/"))
    );
  }

  if (!rows.length) {
    throw kino.error("unavailable", "el sitio no devolviÃ³ nada");
  }

  return rows;
}

export async function getGenres() {
  const html = await getText(abs("/generos/"), BASE + "/");
  return parseGenres(html);
}


export async function getStudios() {
  const html = await getText(abs("/estudios/"), BASE + "/");
  return parseStudios(html);
}

async function getExplorePage(page = 1) {
  const url = abs("/explorar/" + (page > 1 ? "?pagina=" + page : ""));
  const html = await getText(url, BASE + "/");
  const items = catalogItems(parseCards(html, url));
  return { items, totalPages: items.length > 0 ? page + 1 : page };
}
async function getGenrePage(slug, page = 1) {
  const value = String(slug || "").trim();
  if (!/^[a-z0-9-]+$/i.test(value)) throw new Error("Genero no valido");
  const basePath = "/genero/" + value + "/";
  const url = abs(page > 1 ? basePath + "page/" + page + "/" : basePath);
  const html = await getText(url, BASE + "/");
  const items = catalogItems(parseCards(html, url));
  const re = new RegExp("page/([0-9]+)/", "g");
  const links = [...html.matchAll(re)];
  const totalPages = Math.max(page, 1, ...links.map(x => Number(x[1])));
  return { items, totalPages };
}

export async function getGenreCatalog(slug, page = 1) {
  return (await getGenrePage(slug, page)).items;
}

async function getStudioPage(slug, page = 1) {
  const value = String(slug || "").trim();
  if (!/^[a-z0-9-]+$/i.test(value)) throw new Error("Estudio no valido");
  const basePath = "/brand/" + value + "/";
  const url = abs(page > 1 ? basePath + "page/" + page + "/" : basePath);
  const html = await getText(url, BASE + "/");
  const items = catalogItems(parseCards(html, url));
  const re = new RegExp("page/([0-9]+)/", "g");
  const links = [...html.matchAll(re)];
  const totalPages = Math.max(page, 1, ...links.map(x => Number(x[1])));
  return { items, totalPages };
}

export async function getStudioCatalog(slug, page = 1) {
  return (await getStudioPage(slug, page)).items;
}

// ---- episodios --------------------------------------------------------------

export async function episodes(ref) {
  await null;

  const parts = String(ref || "").split("~");
  const slug = parts[1] || "";

  // Ficha y episodios de Hentaila.com
  if (parts[0] === "h" && slug) {
    const url = HENTAILA_COM + "/media/" + slug;
    const html = await getText(url, HENTAILA_COM + "/");
    const titleM = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    const seriesName = clean(titleM ? titleM[1] : slug.replace(/-/g, " "), 200);
    const poster = extractImage(html, url);
    const list = parseHentailaEpisodes(html, slug, seriesName);

    if (!list.length) {
      throw kino.error("not_found", "esa serie no tiene episodios");
    }

    let overview = "";
    try {
      const raw = await getText(
        HENTAILA_COM + "/media/" + slug + "/__data.json",
        url
      );
      const parsed = JSON.parse(raw);

      for (const node of parsed.nodes || []) {
        const data = node && node.data;
        if (!Array.isArray(data) || !data[0] || typeof data[0] !== "object") continue;

        const mediaIndex = data[0].media;
        if (!Number.isInteger(mediaIndex) || mediaIndex < 0 || mediaIndex >= data.length) continue;

        const media = data[mediaIndex];
        if (!media || typeof media !== "object") continue;

        const mediaIdIndex = media.id;
        if (Number.isInteger(mediaIdIndex) && mediaIdIndex >= 0 && mediaIdIndex < data.length) {
          const mediaId = Number(data[mediaIdIndex]);

          if (Number.isInteger(mediaId) && mediaId > 0) {
            for (const episode of list) {
              if (!Number.isInteger(episode.number) || episode.number < 1) continue;

              episode.still =
                "https://cdn.hentaila.com/screenshots/" +
                mediaId + "/" + episode.number + ".jpg";
            }
          }
        }

        const synopsisIndex = media.synopsis;
        if (Number.isInteger(synopsisIndex) && synopsisIndex >= 0 && synopsisIndex < data.length) {
          const synopsis = data[synopsisIndex];
          if (typeof synopsis === "string" && synopsis.trim()) {
            overview = clean(synopsis, 3000);
          }
        }
        break;
      }
    } catch (e) {
      log("Hentaila episode thumbnails:", e.message);
    }

    return {
      series: {
        title: seriesName,
        poster,
        genres: ["anime"],
        overview
      },
      episodes: list
    };
  }


  if (parts[0] !== "s" || !slug) {
    throw kino.error("not_found", "esa serie ya no existe");
  }

  if (seriesEpisodesCache.has(slug)) return seriesEpisodesCache.get(slug);

  const storedSeries = kino.storage.get("series:thumbs5:" + slug);
  if (storedSeries) {
    try {
      const cachedSeries = JSON.parse(storedSeries);
      if (cachedSeries && cachedSeries.series && Array.isArray(cachedSeries.episodes)) {
        seriesEpisodesCache.set(slug, cachedSeries);
        return cachedSeries;
      }
    } catch (e) {
      log("series storage read:", e.message);
    }
  }

  const seriesUrl = abs("/serie/" + slug + "/");
  let sourceUrl = seriesUrl;
  let html = "";
  let fromSearch = false;

  const normalizedSlug = slug.replace(/[-_]/g, "").toLowerCase();

  const findMatchingCards = (page, pageUrl) =>
    parseCards(page, pageUrl).filter(c => {
      const ep = splitEpisode(c.slug);
      if (!ep) return false;

      const candidate = ep.slug.replace(/[-_]/g, "").toLowerCase();

      return candidate === normalizedSlug ||
        (candidate.startsWith(normalizedSlug) &&
         /^\\d+$/.test(candidate.slice(normalizedSlug.length)));
    });

  let matchingCards = [];

  try {
    html = await getText(seriesUrl, BASE + "/");
    matchingCards = findMatchingCards(html, seriesUrl);
  } catch (e) {
    log("VeoHentai serie:", e.message);
  }

  // Si la p?gina responde vac?a o no contiene episodios, buscar por t?tulo.
  if (!matchingCards.length) {
    const searchTerm = slug.replace(/_/g, "-")
      .split("-").slice(0, 2).join("-");

    sourceUrl = abs("/buscar?q=" + encodeURIComponent(searchTerm));

    try {
      html = await getText(sourceUrl, BASE + "/");
      fromSearch = true;
      matchingCards = findMatchingCards(html, sourceUrl);
      log("episodios: b?squeda alternativa", slug, matchingCards.length);
    } catch (e) {
      log("VeoHentai b?squeda alternativa:", e.message);
    }
  }

  const titleM = fromSearch
    ? null
    : /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);

  const seriesName = fromSearch
    ? seriesTitle(matchingCards[0]?.title || "", slug)
    : clean(titleM ? titleM[1] : slug.replace(/-/g, " "), 200);

  const seriesPoster = fromSearch
    ? (matchingCards.find(c => c.poster)?.poster || "")
    : extractImage(html, seriesUrl);

  const list = [];
  const seen = new Set();

  for (const c of matchingCards) {
    const ep = splitEpisode(c.slug);

    if (!ep || seen.has(c.slug)) continue;
    seen.add(c.slug);

    list.push({
      season: 1,
      number: ep.num,
      ref: "v~" + ep.slug + "~" + ep.num + "~" +
        encodeURIComponent(seriesName).replace(/~/g, "%7E"),
      title: c.title || msg(
        "Episodio " + ep.num,
        "Episode " + ep.num
      )
    });

    if (list.length >= MAX_EPISODES) break;
  }

  if (!list.length) {
    throw kino.error("not_found", "esa serie no tiene episodios");
  }

  list.sort((a, b) => a.number - b.number);

  let overview = "";
  try {
    const episodeOneUrl = abs("/ver/" + slug + "-episodio-1/");
    const episodeOneHtml = await getText(episodeOneUrl, BASE + "/");

    const episodeCards = parseCards(episodeOneHtml, episodeOneUrl);
    const stillByNumber = new Map();

    for (const card of episodeCards) {
      const cardEpisode = splitEpisode(card.slug);
      if (!cardEpisode || !card.poster) continue;

      const candidate = cardEpisode.slug.replace(/[-_]/g, "").toLowerCase();
      if (candidate !== normalizedSlug &&
          !(candidate.startsWith(normalizedSlug) &&
            /^\d+$/.test(candidate.slice(normalizedSlug.length)))) continue;

      if (!stillByNumber.has(cardEpisode.num)) {
        stillByNumber.set(cardEpisode.num, card.poster);
      }
    }

    for (const episode of list) {
      const still = stillByNumber.get(episode.number);
      if (still) episode.still = still;
    }

    const missingStills = list.filter(episode => !episode.still);
    for (let i = 0; i < missingStills.length; i += 4) {
      const batch = missingStills.slice(i, i + 4);
      await Promise.all(batch.map(async episode => {
        try {
          const episodeSlug =
            episode.ref.split("~")[1] + "-episodio-" + episode.number;
          const episodeUrl = abs("/ver/" + episodeSlug + "/");
          const episodeHtml = await getText(episodeUrl, BASE + "/");
          const ownCard = parseCards(episodeHtml, episodeUrl)
            .find(card => card.slug === episodeSlug);

          if (ownCard && ownCard.poster) {
            episode.still = ownCard.poster;
          }
        } catch (e) {
          log("VeoHentai still episodio " + episode.number + ":", e.message);
        }
      }));
    }

    if (list.length === 1 && !list[0].still) {
      try {
        const seriesUrl = abs("/serie/" + slug + "/");
        const seriesHtml = await getText(seriesUrl, BASE + "/");
        const imageTags = seriesHtml.match(/<img\b[^>]*>/gi) || [];
        const backgroundTag = imageTags.find(tag => {
          const classes = attr(tag, "class") || "";
          return /\bobject-cover\b/.test(classes) &&
            /\bopacity-45\b/.test(classes);
        });
        if (backgroundTag) {
          const backgroundStill = validPoster(
            attr(backgroundTag, "src"), seriesUrl
          );
          if (backgroundStill) list[0].still = backgroundStill;
        }
      } catch (e) {
        log("VeoHentai still fondo serie:", e.message);
      }
    }

    overview = extractVeoEpisodeDescription(episodeOneHtml);
  } catch (e) {
    log("VeoHentai synopsis:", e.message);
  }

  if (!overview) {
    try {
      const hentailaSlug = await findHentailaSlug(seriesName);
      overview = await getHentailaSynopsis(hentailaSlug);
    } catch (e) {
      log("Hentaila fallback synopsis:", e.message);
    }
  }

  const result = {
    series: {
      title: seriesName,
      poster: seriesPoster,
      genres: ["anime"],
      overview
    },
    episodes: list
  };
  seriesEpisodesCache.set(slug, result);
  try {
    kino.storage.set("series:thumbs5:" + slug, JSON.stringify(result));
  } catch (e) {
    log("series storage write:", e.message);
  }
  return result;
}

// ---- reproductores multi: Hentaila.com + Hentaila.tv + VOE -----------------

const HENTAILA_COM = "https://hentaila.com";
const HENTAILA_TV = "https://hentaila.tv";
const HENTAILA_TV_API =
  "https://hentaila.tv/wp-content/plugins/player-logic/api.php";

function rot13(text) {
  return String(text).replace(/[a-zA-Z]/g, ch => {
    const c = ch.charCodeAt(0);
    const base = c <= 90 ? 65 : 97;
    return String.fromCharCode(((c - base + 13) % 26) + base);
  });
}

function mimeOf(url) {
  return /\.m3u8(\?|$)/i.test(url)
    ? "application/x-mpegURL"
    : "video/mp4";
}

function episodePath(slug, num) {
  const n = Number(num) || 1;
  const episodeSlug = /-episodio-\d+$/i.test(slug)
    ? slug
    : slug + "-episodio-" + n;

  return "/ver/" + episodeSlug + "/";
}

async function sourceEpisodeHtml(base, slug, num) {
  const path = episodePath(slug, num);

  try {
    return await getText(base + path, base + "/");
  } catch (e) {
    if ((Number(num) || 1) === 1) {
      return await getText(base + "/ver/" + slug + "/", base + "/");
    }
    throw e;
  }
}

// Busca el reproductor incrustado en la pÃ¡gina del episodio.
function parsePlayerEmbed(html, pageUrl) {
  const re = /<(?:iframe|embed)\b[^>]*>/gi;
  let m;

  while ((m = re.exec(html))) {
    const tag = m[0];
    const src = imageUrl(
      attr(tag, "src") || attr(tag, "data-src"),
      pageUrl
    );

    if (!src) continue;

    const host = hostOf(src);

    if (
      host.includes("hentaiplayer.com") ||
      host.includes("hentaila.com") ||
      host.includes("hentaila.tv") ||
      host.includes("voe.sx") ||
      /player\.php/i.test(src)
    ) {
      return src;
    }
  }

  const patterns = [
    /https?:\/\/(?:www\.)?hentaiplayer\.com\/v\/[A-Za-z0-9_-]+\/?/i,
    /https?:\/\/(?:www\.)?voe\.sx\/e\/[A-Za-z0-9]+/i,
    /https?:\/\/(?:www\.)?hentaila\.tv\/[^"'\\\s]*player\.php[^"'\\\s]*/i
  ];

  for (const pattern of patterns) {
    const found = pattern.exec(html);
    if (found) return found[0].replace(/&amp;/g, "&");
  }

  return "";
}

// Convierte el data-id del reproductor en un servidor.
function parseServerDataId(dataId) {
  const value = String(dataId || "").replace(/&amp;/gi, "&");
  const vidM = /[?&]vid=([^&"'\s]+)/.exec(value);

  if (!vidM) throw new Error("data-id sin video");

  let decoded;

  try {
    decoded = b64(decodeURIComponent(vidM[1]));
  } catch {
    throw new Error("data-id invÃ¡lido");
  }

  const parts = decoded.split("|");
  const file = parts[0];

  if (!/^https?:\/\//i.test(file)) {
    throw new Error("URL de video invÃ¡lida");
  }

  let subtitle;
  const subM = /[?&]s=([^&"'\s]+)/.exec(value);

  if (subM) {
    try {
      subtitle = b64(decodeURIComponent(subM[1]));
    } catch {}
  }

  if (subtitle && !/^https?:\/\//i.test(subtitle)) {
    subtitle = undefined;
  }

  return {
    file,
    subtitle,
    dataId: value
  };
}

function parseServers(page) {
  const servers = [];
  const re = /<li\b[^>]*\bdata-id\s*=\s*(["'])([\s\S]*?)\1/gi;
  let m;

  while ((m = re.exec(page))) {
    try {
      servers.push(parseServerDataId(m[2]));
    } catch (e) {
      log("Servidor ignorado", e.message);
    }
  }

  return servers;
}

// ---- VOE --------------------------------------------------------------------

async function fromVoe(url) {
  const idM = /\/e\/([a-z0-9]+)/i.exec(url);

  if (!idM) throw new Error("ID de VOE invÃ¡lido");

  let pageUrl = url;
  let blobM = null;
  const visited = new Set();

  for (let i = 0; i < 10; i++) {
    if (visited.has(pageUrl)) throw new Error("VOE: ciclo de redirecciones");
    visited.add(pageUrl);

    const html = await getText(pageUrl, new URL(pageUrl).origin + "/");

    blobM =
      /<script type="application\/json">\s*(\[[\s\S]*?\])\s*<\/script>/i.exec(html);

    if (blobM) break;

    const redirectM =
      /(?:window\.)?location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/i.exec(html);

    if (!redirectM) throw new Error("VOE no entregÃ³ datos ni redirecciÃ³n");

    const nextUrl = new URL(redirectM[1], pageUrl);

    if (nextUrl.protocol !== "https:" || !/\/e\/[a-z0-9]+/i.test(nextUrl.pathname)) {
      throw new Error("VOE: redirecciÃ³n no vÃ¡lida");
    }

    pageUrl = nextUrl.href;
  }

  if (!blobM) throw new Error("VOE: demasiadas redirecciones");
  const list = JSON.parse(blobM[1]);
  const encoded = Array.isArray(list) ? list[0] : null;

  if (typeof encoded !== "string") {
    throw new Error("Datos VOE invÃ¡lidos");
  }

  const clean1 = rot13(encoded).replace(
    /@\$|#&|!!|%\?|\^\^|~@|\*~/g,
    ""
  );

  let step1; try { step1 = atob(clean1); } catch (e) { throw new Error("VOE: falla Base64 inicial; longitud " + clean1.length); }
  let shifted = "";  for (let i = 0; i < step1.length; i++) {
    shifted += String.fromCharCode(step1.charCodeAt(i) - 3);
  }

  const reversed = shifted.split("").reverse().join("");
  let decoded; try { decoded = atob(reversed.replace(/^=+/, "")); } catch (e) { throw new Error("VOE: falla Base64 final; longitud " + reversed.length); }
  const json = JSON.parse(decoded);
  const file = json.source || json.direct_access_url;

  if (!file || !/^https?:\/\//i.test(file)) {
    throw new Error("VOE no entregÃ³ el archivo");
  }

  return {
    url: file,
    mime: mimeOf(file),
    headers: { Referer: pageUrl }
  };
}

// Conserva aquÃ­ tu funciÃ³n withSubtitle original sin modificarla.

async function playServer(entry, referer) {
  if (typeof entry === "string") {
    if (/voe\.sx\/e\//i.test(entry)) {
      return await fromVoe(entry);
    }

    return {
      url: entry,
      mime: mimeOf(entry),
      headers: { Referer: referer || HENTAILA_COM + "/" }
    };
  }

  if (!entry || !entry.file) {
    throw new Error("Servidor sin archivo");
  }

  if (/voe\.sx\/e\//i.test(entry.file)) {
    return withSubtitle(await fromVoe(entry.file), entry);
  }

  return withSubtitle({
    url: entry.file,
    mime: mimeOf(entry.file),
    headers: { Referer: referer || HENTAILA_COM + "/" }
  }, entry);
}

// ---- Hentaila.com -----------------------------------------------------------

function hentailaWords(value) {
  return clean(value, 300)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bova\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

async function findHentailaSlug(title) {
  const words = hentailaWords(title);
  if (!words.length) throw new Error("TÃ­tulo vacÃ­o para buscar");

  const queries = [
    title,
    words.slice(0, 2).join(" "),
    words.slice(0, 4).join(" ")
  ];

  let best = null;

  for (const [queryIndex, query] of [...new Set(queries)].entries()) {
    const searchUrl =
      "https://www5.hentaila.com/catalogo?search=" +
      encodeURIComponent(query);

    const html = await getText(searchUrl, HENTAILA_COM + "/");
    const re = /<a\b[^>]*href=["']\/media\/([^"'/?#]+)["'][^>]*>/gi;
    let match;

    while ((match = re.exec(html))) {
      const before = html.slice(
        Math.max(0, match.index - 1800),
        match.index
      );

      const titles = [
        ...before.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi)
      ];

      if (!titles.length) continue;

      const candidateTitle = clean(
        titles[titles.length - 1][1],
        200
      );

      const candidateWords = hentailaWords(candidateTitle);
      if (!candidateWords.length) continue;

      const queryWords = queryIndex === 2 ? words.slice(0, 4) : words;
      const matched = queryIndex === 2
        ? queryWords.filter(word => candidateWords.includes(word)).length
        : candidateWords.filter(word => words.includes(word)).length;

      const score = queryIndex === 2
        ? matched / queryWords.length
        : matched / candidateWords.length;

      if (!best || score > best.score) {
        best = {
          slug: match[1],
          title: candidateTitle,
          score
        };
      }
    }
  }

  if (!best || best.score < 0.6) {
    throw new Error("No se encontrÃ³ una serie coincidente en Hentaila.com");
  }

  log("Hentaila.com: serie encontrada", best.title, best.slug);
  return best.slug;
}


function parseHentailaCards(html) {
  const articles = html.match(/<article\b[^>]*>[\s\S]*?<\/article>/gi) || [];
  const out = [];
  const seen = new Set();
  for (const article of articles) {
    const link = /<a\b[^>]*href\s*=\s*(["'])(?:https?:\/\/(?:www\.)?hentaila\.com)?\/media\/([^"'\/\s?#]+)\1/i.exec(article);
    if (!link) continue;
    const slug = link[2];
    if (seen.has(slug)) continue;
    seen.add(slug);
    const titleMatch = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(article);
    out.push({
      slug,
      title: clean(titleMatch?.[1] || slug.replace(/-/g, " "), 200),
      poster: extractImage(article, HENTAILA_COM + "/")
    });
  }
  return out;
}

async function searchHentailaCatalog(query) {
  const url = "https://www5.hentaila.com/catalogo?search=" + encodeURIComponent(query);
  return parseHentailaCards(await getText(url, HENTAILA_COM + "/"));
}

function parseHentailaEpisodes(html, slug, title) {
  const re = /<a\b[^>]*href\s*=\s*(["'])\/media\/([^"'\/?#]+)\/(\d+)\/?\1[^>]*>([\s\S]*?)<\/a>/gi;
  const episodes = [];
  const seen = new Set();
  let m;

  while ((m = re.exec(html))) {
    if (m[2] !== slug) continue;

    const num = Number(m[3]);
    if (!num || seen.has(num)) continue;
    seen.add(num);

    const nameM = /class=["'][^"']*sr-only[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(m[4]);

    episodes.push({
      season: 1,
      number: num,
      ref: "he~" + slug + "~" + num + "~" +
        encodeURIComponent(title).replace(/~/g, "%7E"),
      title: clean(nameM?.[1] || "Episodio " + num, 200)
    });
  }

  return episodes.sort((a, b) => a.number - b.number).slice(0, MAX_EPISODES);
}

async function resolveHentailaCom(slug, num, title) {
  let cleanSlug = String(slug).replace(/^\/+|\/+$/g, "");

  if (title) cleanSlug = await findHentailaSlug(title);

  const pageUrl = HENTAILA_COM + "/media/" + cleanSlug + "/" + (Number(num) || 1);
  const html = await getText(pageUrl, HENTAILA_COM + "/");
  const servers = [];
  const re = /server\s*:\s*"([^"]+)"\s*,\s*url\s*:\s*"([^"]+)"/gi;
  let match;

  while ((match = re.exec(html))) {
    servers.push({
      server: match[1],
      url: match[2].replace(/&amp;/g, "&")
    });
  }

  if (!servers.length) throw new Error("Hentaila.com no entregÃ³ servidores");

  const vip = servers.find(x => /vip/i.test(x.server) || /dotanborito\.net\/play\//i.test(x.url));
  const voe = servers.find(x => /voe/i.test(x.server) || /voe\.sx\/e\//i.test(x.url));
  const yourupload = servers.find(x => /yourupload/i.test(x.server) || /yourupload/i.test(x.url));

  if (vip) {
    try {
      log("Hentaila.com: intentando VIP");
      const vipUrl = vip.url.replace("/play/", "/m3u8/");
      const headers = { Referer: vip.url, "sec-fetch-site": "same-origin" };
      const probe = await kino.fetch(vipUrl, { headers, maxBytes: 1, timeoutMs: TIMEOUT });
      if (!probe.ok) throw new Error("VIP HTTP " + probe.status);
      log("Hentaila.com: VIP listo");
      return {
        url: vipUrl,
        mime: "application/x-mpegURL",
        headers,
        alternatives: [
          ...(voe ? [{ label: "VOE", ref: "vo~" + encodeRef(voe.url) }] : []),
          ...(yourupload ? [{ label: "YourUpload", ref: "y~" + encodeRef(yourupload.url) }] : [])
        ]
      };
    } catch (vipError) {
      log("VIP fallÃ³; intentando VOE: " + vipError.message);
    }
  }

  if (voe) {
    try {
      log("Hentaila.com: intentando VOE");
      const stream = await fromVoe(voe.url);
      const probe = await kino.fetch(stream.url, {
        headers: { ...(stream.headers || {}), Range: "bytes=0-0" },
        maxBytes: 1,
        timeoutMs: TIMEOUT
      });
      if (!probe.ok) throw new Error("Video VOE caÃ­do: HTTP " + probe.status);
      if (yourupload) stream.alternatives = [{ label: "YourUpload", ref: "y~" + encodeRef(yourupload.url) }];
      return stream;
    } catch (voeError) {
      log("VOE fallÃ³; intentando YourUpload: " + voeError.message);
    }
  }

  if (yourupload) {
    const cap = await kino.browser.capture(yourupload.url, {
      headers: { Referer: HENTAILA_COM + "/" }
    });
    const media = cap?.media?.find(item => item.url);
    if (!media) throw new Error("VIP y VOE fallaron; YourUpload no entregÃ³ el video");
    return {
      url: media.url,
      mime: media.mime || mimeOf(media.url),
      headers: {
        Referer: new URL(yourupload.url).origin + "/",
        ...(media.headers || {})
      }
    };
  }

  throw new Error("No hay servidores VIP, VOE ni YourUpload disponibles");
}

function decodeTvConfig(html) {
  const re = /<meta\b[^>]*>/gi;
  let m;
  let token = "";

  while ((m = re.exec(html))) {
    const tag = m[0];
    const name = (
      attr(tag, "name") || attr(tag, "property")
    ).toLowerCase();

    if (name === "x-secure-token") {
      token = attr(tag, "content");
      break;
    }
  }

  if (!token) {
    throw new Error("No se encontro x-secure-token");
  }

  let decoded = token.replace(/^sha512-/i, "").trim();

  for (let i = 0; i < 3; i++) {
    decoded = atob(rot13(decoded));
  }

  const config = JSON.parse(decoded);

  if (!config.uri || !config.en || !config.iv) {
    throw new Error("Configuracion incompleta de Hentaila.tv");
  }

  return config;
}

function parseTvPlayer(html, pageUrl) {
  const re = /<iframe\b[^>]*>/gi;
  let m;

  while ((m = re.exec(html))) {
    const src = imageUrl(attr(m[0], "src"), pageUrl);
    if (src && /player\.php/i.test(src)) {
      return src;
    }
  }

  const loose =
    /https?:\/\/[^"'\\\s]+\/player\.php\?data=[^"'\\\s]+/i.exec(html);

  return loose ? loose[0].replace(/&amp;/g, "&") : "";
}


async function resolveVeoHentaiIo(seriesTitle, episodeNum) {
  const base = "https://veohentai.io";
  const title = String(seriesTitle || "").trim();
  const number = Number(episodeNum) || 1;
  if (!title) throw new Error("Falta el título para buscar en VeoHentai.io");

  const normalize = value => String(value || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&amp;/g, " and ")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  const wanted = [...new Set(normalize(title).split(" ").filter(x => x.length > 1))];
  if (!wanted.length) throw new Error("Título no válido para VeoHentai.io");

  const queries = [];
  const addQuery = value => {
    const q = String(value || "").trim();
    if (q && !queries.some(x => normalize(x) === normalize(q))) queries.push(q);
  };
  addQuery(title);
  addQuery(title.replace(/[-_]+/g, " "));
  for (const token of wanted) addQuery(token);
  for (let i = 0; i < wanted.length - 1; i++) addQuery(wanted[i] + " " + wanted[i + 1]);

  const candidates = new Map();
  for (const query of queries.slice(0, 10)) {
    try {
      const searchUrl = base + "/?s=" + encodeURIComponent(query);
      const html = await getText(searchUrl, base + "/");
      const re = /href\s*=\s*(["'])([^"']+)\1/gi;
      let m;
      while ((m = re.exec(html))) {
        try {
          const url = new URL(m[2].replace(/&amp;/g, "&"), base);
          const ep = url.pathname.match(/^\/([^/]+)-episodio-0*(\d+)\/?$/i);
          if (!ep || Number(ep[2]) !== number || url.hostname !== "veohentai.io") continue;
          const seriesSlug = ep[1].replace(/-+$/, "");
          const found = normalize(seriesSlug.replace(/-/g, " ")).split(" ").filter(x => x.length > 1);
          const foundSet = new Set(found);
          const matched = wanted.filter(x => foundSet.has(x)).length;
          if (!matched) continue;
          const recall = matched / wanted.length;
          const precision = matched / Math.max(1, found.length);
          const exact = normalize(seriesSlug.replace(/-/g, " ")) === normalize(title);
          const score = exact ? 1 : recall * 0.7 + precision * 0.3;
          if (score >= (wanted.length === 1 ? 0.45 : 0.38)) {
            candidates.set(url.href, { url: url.href, score });
          }
        } catch {}
      }
    } catch (e) {
      log("VeoHentai.io búsqueda falló:", query, e.message);
    }
  }

  const best = [...candidates.values()].sort((a, b) => b.score - a.score)[0];
  if (!best) throw new Error("VeoHentai.io no encontró el episodio " + number);

  const page = await getText(best.url, base + "/");
  const sources = [];
  const sourceRe = /<(?:source|video)\b[^>]*>/gi;
  let sm;
  while ((sm = sourceRe.exec(page))) {
    const tag = sm[0];
    let src = attr(tag, "src");
    if (!src) continue;
    src = new URL(src.replace(/&amp;/g, "&"), best.url).href;
    if (!/^https?:\/\//i.test(src) || !/\.mp4(?:[?#]|$)/i.test(src)) continue;
    const size = Number(attr(tag, "size")) || Number((src.match(/(?:_|\/)(2160|1080|720)(?:p)?\.mp4/i) || [])[1]) || 0;
    sources.push({ url: src, quality: size });
  }
  const unique = [...new Map(sources.map(x => [x.url, x])).values()]
    .sort((a, b) => (b.quality || 0) - (a.quality || 0));
  if (!unique.length) throw new Error("VeoHentai.io no entregó fuentes MP4");

  let lastError = "";
  for (const source of unique) {
    try {
      const headers = { Referer: best.url, Origin: base, Range: "bytes=0-1" };
      const probe = await kino.fetch(source.url, { headers, maxBytes: 2, timeoutMs: TIMEOUT });
      if (!probe.ok) throw new Error("HTTP " + probe.status);
      const quality = source.quality ? source.quality + "p" : "Auto";
      log("VeoHentai.io listo:", quality, best.url);
      return {
        url: source.url,
        mime: "video/mp4",
        label: "VeoHentai.io " + quality,
        headers: { Referer: best.url, Origin: base }
      };
    } catch (e) {
      lastError = e.message;
      log("VeoHentai.io fuente falló:", source.quality, e.message);
    }
  }
  throw new Error("VeoHentai.io no pudo reproducir ninguna calidad: " + lastError);
}

async function resolveHStream(seriesTitle, num) {
  const title = String(seriesTitle || "").trim();
  const episodeNumber = Number(num) || 1;
  if (!title) throw new Error("Falta el título para buscar en HStream");

  const base = "https://hstream.moe";
  const normalize = value => String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&amp;/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

  const wantedTokens = [...new Set(normalize(title).split(" ").filter(token => token.length > 1))];
  if (!wantedTokens.length) throw new Error("Título de HStream no válido");

  const queryTerms = [];
  const addQuery = value => {
    const term = String(value || "").trim();
    if (term && !queryTerms.some(item => normalize(item) === normalize(term))) queryTerms.push(term);
  };

  addQuery(title);
  addQuery(title.replace(/[-_]+/g, " "));
  addQuery(normalize(title));
  for (const token of wantedTokens) addQuery(token);
  for (let i = 0; i < wantedTokens.length - 1; i++) {
    addQuery(wantedTokens[i] + " " + wantedTokens[i + 1]);
  }

  const candidates = new Map();
  for (const term of queryTerms.slice(0, 10)) {
    try {
      const searchUrl = base + "/search?search=" + encodeURIComponent(term) + "&page=1";
      const html = await getText(searchUrl, base + "/");
      const cards = html.matchAll(/<div\s+wire:key="episode-(\d+)"[^>]*>([\s\S]*?)(?=<div\s+wire:key="episode-\d+"|$)/gi);
      for (const card of cards) {
        if (!candidates.has(card[1])) candidates.set(card[1], card[2]);
      }
    } catch (e) {
      log("HStream búsqueda falló:", term, e.message);
    }
  }

  let bestMatch = null;
  for (const block of candidates.values()) {
    const heading = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const link = block.match(/<a[^>]+href=["']([^"']+)["']/i);
    if (!heading || !link) continue;

    const cardTitle = heading[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&#0*39;/gi, "'")
      .replace(/&quot;/gi, '"')
      .trim();

    const numberMatch = cardTitle.match(/(?:[-–—]\s*|(?:episode|episodio|ep)\s*[-:#]?\s*)0*(\d+)\s*$/i);
    if (!numberMatch || Number(numberMatch[1]) !== episodeNumber) continue;

    const seriesPart = cardTitle.slice(0, numberMatch.index).trim();
    const foundTokens = [...new Set(normalize(seriesPart).split(" ").filter(token => token.length > 1))];
    if (!foundTokens.length) continue;

    const foundSet = new Set(foundTokens);
    const matched = wantedTokens.filter(token => foundSet.has(token)).length;
    if (!matched) continue;

    const recall = matched / wantedTokens.length;
    const precision = matched / foundTokens.length;
    const exact = normalize(seriesPart) === normalize(title);
    const compactExact = normalize(seriesPart).replace(/\s/g, "") === normalize(title).replace(/\s/g, "");
    const score = exact || compactExact ? 1 : (recall * 0.7) + (precision * 0.3);
    const minimumScore = wantedTokens.length === 1 ? 1 : wantedTokens.length === 2 ? 0.48 : 0.42;
    if (score < minimumScore) continue;

    if (!bestMatch || score > bestMatch.score ||
        (score === bestMatch.score && foundTokens.length < bestMatch.tokenCount)) {
      bestMatch = {
        url: new URL(link[1], base).href,
        title: seriesPart,
        score,
        tokenCount: foundTokens.length
      };
    }
  }
  const episodeUrl = bestMatch ? bestMatch.url : "";
  if (bestMatch) log("HStream búsqueda:", bestMatch.title, "similitud", bestMatch.score.toFixed(2));

  if (!episodeUrl) throw new Error("HStream no encontró el episodio " + episodeNumber);

  const page = await getText(episodeUrl, base + "/");
  const idMatch = page.match(/id="e_id"[^>]*value="(\d+)"/i);
  if (!idMatch) throw new Error("HStream no entregó el ID del episodio");

  const token = kino.cookies.get(episodeUrl, "XSRF-TOKEN");
  if (!token) throw new Error("No se obtuvo la cookie XSRF de HStream");

  const response = await kino.fetch(base + "/player/api", {
    method: "POST",
    headers: {
      Origin: base,
      Referer: episodeUrl,
      "X-Requested-With": "XMLHttpRequest",
      "X-XSRF-TOKEN": decodeURIComponent(token),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ episode_id: Number(idMatch[1]) }),
    timeoutMs: TIMEOUT
  });

  if (!response.ok) throw new Error("API HStream HTTP " + response.status);
  let data;
  try { data = JSON.parse(await response.text()); }
  catch { throw new Error("Respuesta inválida de HStream"); }

  const path = String(data.stream_url || "").replace(/^\/+|\/+$/g, "");
  const domains = Array.isArray(data.stream_domains) ? data.stream_domains : [];
  if (!path || !domains.length) throw new Error("HStream no entregó los datos del video");

  for (const domain of domains) {
    const host = String(domain).replace(/^https?:\/\//i, "").replace(/\/+$/g, "");
    for (const quality of ["2160", "1080i"]) {
      const videoUrl = "https://" + host + "/" + path + "/" + quality + "/manifest.mpd";
      try {
        const probe = await kino.fetch(videoUrl, {
          headers: { Referer: episodeUrl },
          maxBytes: 1,
          timeoutMs: TIMEOUT
        });
        if (!probe.ok) continue;
        let subtitles = [{
          url: "https://oppai-str.shoujo-h.org/" + path + "/eng.vtt",
          lang: "en",
          label: "English",
          format: "vtt"
        }];
        try {
          const tv = await resolveHentailaTv("", episodeNumber, title, true);
          if (tv.subtitles && tv.subtitles.length) {
            subtitles = [...tv.subtitles, ...subtitles];
          }
        } catch (e) {
          log("HStream: subtitulo español no disponible:", e.message);
        }
        return {
          url: videoUrl,
          mime: "application/dash+xml",
          label: quality === "2160" ? "HStream DASH 4K" : "HStream DASH 1080p48",
          headers: { Referer: episodeUrl, "User-Agent": "Mozilla/5.0" },
          subtitles
        };
      } catch (e) {
        log("HStream " + quality + " no disponible:", e.message);
      }
    }
  }
  throw new Error("HStream no pudo reproducir en 4K ni 1080p48");
}

async function resolveHentailaTv(slug, num, seriesTitle, subtitleOnly = false) {
  let resolvedSlug = String(slug || "").replace(/\/+$/, "");
  if (seriesTitle && String(seriesTitle).trim()) {
    let firstSearchFound = false;
    try {
      const searchUrl = HENTAILA_TV + "/?s=" + encodeURIComponent(String(seriesTitle).trim());
      const searchHtml = await getText(searchUrl, HENTAILA_TV + "/");
      const re = /href=["']([^"']+)["']/gi;
      let m;
      while ((m = re.exec(searchHtml))) {
        try {
          const u = new URL(m[1], HENTAILA_TV);
          const found = u.pathname.match(/^\/ver\/([^/]+)\/?$/);
          if (found) { resolvedSlug = found[1]; firstSearchFound = true; break; }
        } catch {}
      }
    } catch (e) { log("Búsqueda Hentaila.tv falló; se conserva slug original", e.message); }

    if (!firstSearchFound) {
      try {
        const words = hentailaWords(seriesTitle);
        const queries = [
          words.slice(0, 2).join(" "),
          words.slice(0, 4).join(" ")
        ].filter(Boolean);

        let best = null;
        for (const query of [...new Set(queries)]) {
          try {
            const variantUrl = HENTAILA_TV + "/?s=" + encodeURIComponent(query);
            const variantHtml = await getText(variantUrl, HENTAILA_TV + "/");
            const variantRe = /href=["']([^"']+)["']/gi;
            let match;

            while ((match = variantRe.exec(variantHtml))) {
              try {
                const u = new URL(match[1], HENTAILA_TV);
                const candidate = u.pathname.match(/^\/ver\/([^/]+)\/?$/);
                if (!candidate) continue;

                const candidateWords = hentailaWords(candidate[1].replace(/-/g, " "));
                if (!candidateWords.length || !words.length) continue;

                const matched = candidateWords.filter(word => words.includes(word)).length;
                const score = matched / words.length;

                if (!best || score > best.score) {
                  best = { slug: candidate[1], score };
                }
              } catch {}
            }
          } catch (e) {
            log("Hentaila.tv: falló variante de búsqueda", query, e.message);
          }
        }

        if (best && best.score >= 0.6) {
          resolvedSlug = best.slug;
          log("Hentaila.tv: serie encontrada con variante", resolvedSlug, best.score);
        } else {
          log("Hentaila.tv: variantes sin coincidencia suficiente; se conserva slug original");
        }
      } catch (e) {
        log("Hentaila.tv: falló búsqueda por variantes; se conserva slug original", e.message);
      }
    }
  }
  const pageUrl =    HENTAILA_TV +
    "/ver/" +
    resolvedSlug +
    "/episodio-" +
    (Number(num) || 1) +
    "/";

  const html = await getText(pageUrl, HENTAILA_TV + "/");
  const playerUrl = parseTvPlayer(html, pageUrl);

  if (!playerUrl) {
    throw new Error("Hentaila.tv no entrego player.php");
  }

  const playerHtml = await getText(playerUrl, pageUrl);
  const config = decodeTvConfig(playerHtml);

  const body = new URLSearchParams();
  body.set("action", "zarat_get_data_player_ajax");
  body.set("a", config.en);
  body.set("b", config.iv);

  let apiUrl = HENTAILA_TV_API;

  try {
    apiUrl = new URL(
      "api.php",
      String(config.uri).replace(/\/?$/, "/")
    ).href;
  } catch {}

  const response = await kino.fetch(apiUrl, {
    method: "POST",
    headers: {
      Origin: HENTAILA_TV,
      Referer: playerUrl,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: body.toString(),
    timeoutMs: TIMEOUT
  });

  if (!response.ok) {
    throw new Error(
      "API Hentaila.tv respondio con HTTP " + response.status
    );
  }

  const responseText = await response.text();
  let data;

  try {
    data = JSON.parse(responseText);
  } catch {
    throw new Error("Respuesta invalida de Hentaila.tv");
  }

  if (!data.status || !data.data || !Array.isArray(data.data.sources)) {
    throw new Error("Hentaila.tv no entrego fuentes");
  }

  console.log("HENTAILA_TV_DATA_KEYS", Object.keys(data.data));

  console.log(
    "HENTAILA_TV_SOURCES",
    JSON.stringify(
      data.data.sources.map(item => ({
        ...item,
        src: item && item.src ? item.src : undefined
      })),
      null,
      2
    )
  );

  console.log(
    "HENTAILA_TV_SUBTITLE_FIELDS",
    JSON.stringify(
      Object.fromEntries(
        Object.entries(data.data).filter(([key]) =>
          /sub|caption|track|lang/i.test(key)
        )
      ),
      null,
      2
    )
  );

  const source = data.data.sources.find(item =>
    item && item.src && /^https?:\/\//i.test(item.src)
  );

  if (!source) {
    throw new Error("Hentaila.tv no entrego el video");
  }

  if (subtitleOnly) {
    return {
      subtitles: [{
        url: new URL("s/es.vtt", source.src).href,
        lang: "es",
        label: "Español Latam",
        format: "vtt"
      }]
    };
  }

  let videoUrl = source.src;
  try {
    const manifestText = await getText(source.src, pageUrl);
    const lines = manifestText.split(/\r?\n/);
    let best = null;
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(/^#EXT-X-STREAM-INF:(.*)$/);
      if (!match) continue;
      let uri = "";
      for (let j = i + 1; j < lines.length; j++) {
        const line = lines[j].trim();
        if (!line) continue;
        if (!line.startsWith("#")) { uri = line; break; }
      }
      if (!uri) continue;
      const bw = Number((match[1].match(/BANDWIDTH=(\d+)/i) || [])[1]) || 0;
      if (!best || bw > best.bw) best = { uri, bw };
    }
    if (!best) throw new Error("No se encontraron variantes de video");
    videoUrl = new URL(best.uri, source.src).href;
    console.log("HENTAILA_TV_VIDEO_VARIANT", best.bw, videoUrl);
  } catch (e) {
    console.log("HENTAILA_TV_HLS_CHECK_ERROR", e.message);
    throw e;
  }

  return {
    url: videoUrl,
    mime: source.type || mimeOf(source.src),
    subtitles: [{
      url: new URL("s/es.vtt", source.src).href,
      lang: "es",
      label: "EspaÃ±ol Latam",
      format: "vtt"
    }],
    headers: {
      Referer: HENTAILA_TV + "/",
      Origin: HENTAILA_TV
    }
  };
}

// ---- resoluciÃ³n Kino --------------------------------------------------------

export async function resolve(ref) {
  const parts = String(ref || "").split("~");

  // Servidor alternativo HentaiMama.
  if (parts[0] === "hm" && parts[1] && parts[2]) {
    try {
      return await resolveHentaiMama(decodeURIComponent(parts.slice(2).join("~")), Number(parts[1]) || 1);
    } catch (e) {
      log("HentaiMama falló:", e.message);
      throw kino.error("unavailable", e.message);
    }
  }

  // Servidor alternativo VeoHentai.io.
  if (parts[0] === "vhio" && parts[1] && parts[2]) {
    try {
      const title = decodeURIComponent(parts.slice(2).join("~"));
      return await resolveVeoHentaiIo(title, Number(parts[1]) || 1);
    } catch (e) {
      log("VeoHentai.io falló:", e.message);
      throw kino.error("unavailable", e.message);
    }
  }

  // HStream: servidor alternativo final.
  if (parts[0] === "hs" && parts[1] && parts[2]) {
    try {
      return await resolveHStream(decodeURIComponent(parts.slice(2).join("~")), Number(parts[1]) || 1);
    } catch (e) {
      log("HStream falló:", e.message);
      throw kino.error("unavailable", e.message);
    }
  }

  // Servidor alternativo de Hentaila.com.
  if (parts[0] === "p") {
    let dataId;

    try {
      dataId = decodeRef(parts.slice(1).join("~"));
    } catch {
      throw kino.error("not_found", "Servidor alternativo invÃ¡lido");
    }

    try {
      const entry = parseServerDataId(dataId);
      return await playServer(entry, HENTAILA_COM + "/");
    } catch (e) {
      log("FallÃ³ servidor alternativo", e.message);
      throw kino.error("unavailable", e.message);
    }
  }

  // Servidor alternativo VOE.
  if (parts[0] === "vo") {
    let url;
    try {
      url = decodeRef(parts.slice(1).join("~"));
    } catch {
      throw kino.error("not_found", "URL de VOE invÃ¡lida");
    }
    try {
      const stream = await fromVoe(url);
      const probe = await kino.fetch(stream.url, {
        headers: { ...(stream.headers || {}), Range: "bytes=0-0" },
        maxBytes: 1,
        timeoutMs: TIMEOUT
      });
      if (!probe.ok) throw new Error("Video VOE caÃ­do: HTTP " + probe.status);
      return { ...stream, label: "VOE" };
    } catch (e) {
      log("FallÃ³ VOE", e.message);
      throw kino.error("unavailable", e.message);
    }
  }

  // Servidor alternativo YourUpload.
  if (parts[0] === "y") {
    let url;
    try {
      url = decodeRef(parts.slice(1).join("~"));
    } catch {
      throw kino.error("not_found", "URL de YourUpload invÃ¡lida");
    }
    try {
      const cap = await kino.browser.capture(url, {
        headers: { Referer: HENTAILA_COM + "/" }
      });
      const media = cap?.media?.find(item => item.url);
      if (!media) throw new Error("YourUpload no entregÃ³ el video");
      return {
        url: media.url,
        mime: media.mime || mimeOf(media.url),
        headers: {
          Referer: new URL(url).origin + "/",
          ...(media.headers || {})
        }
      };
    } catch (e) {
      log("FallÃ³ YourUpload", e.message);
      throw kino.error("unavailable", e.message);
    }
  }

  // SelecciÃ³n directa de Hentaila.tv.
  if (parts[0] === "t" && parts[1]) {
    try {
      let seriesTitle = "";
      try {
        seriesTitle = parts[3] ? decodeURIComponent(parts.slice(3).join("~")) : "";
      } catch {}
      const stream = await resolveHentailaTv(
        parts[1],
        Number(parts[2]) || 1,
        seriesTitle
      );

      const alternatives = [{
        label: "VeoHentai.io",
        ref: "vhio~" + (Number(parts[2]) || 1) + "~" + encodeURIComponent(seriesTitle || parts[1].replace(/-/g, " "))
      }];
      return {
        ...stream,
        label: "Hentaila TV",
        alternatives
      };
    } catch (e) {
      log("Hentaila.tv fallÃ³", e.message);
      throw kino.error("unavailable", e.message);
    }
  }

  // Episodios procedentes del catÃ¡logo de Hentaila.com.
  if (parts[0] === "he" && parts[1]) {
    const slug = parts[1];
    const num = Number(parts[2]) || 1;
    let seriesTitle = "";
    try { seriesTitle = parts[3] ? decodeURIComponent(parts.slice(3).join("~")) : ""; } catch {}

    try {
      const stream = await resolveHentailaCom(slug, num);
      const alternatives = (stream.alternatives || []).slice();

      alternatives.push({
        label: "Hentaila.tv",
        ref: "t~" + slug + "~" + num
      });
      alternatives.push({
        label: "VeoHentai.io",
        ref: "vhio~" + num + "~" + encodeURIComponent(seriesTitle || slug.replace(/-/g, " "))
      });
      alternatives.push({
        label: "HentaiMama",
        ref: "hm~" + num + "~" + encodeURIComponent(slug.replace(/-/g, " "))
      });
      alternatives.push({
        label: "HStream",
        ref: "hs~" + num + "~" + encodeURIComponent(slug)
      });

      return {
        ...stream,
        label: "Hentaila COM",
        alternatives
      };
    } catch (comError) {
      log("Hentaila.com fallÃ³", comError.message);
    }

    try {
      const stream = await resolveHentailaTv(slug, num);
      return {
        ...stream,
        label: "Hentaila TV",
        alternatives: [{
          label: "VeoHentai.io",
          ref: "vhio~" + num + "~" + encodeURIComponent(seriesTitle || slug.replace(/-/g, " "))
        }, {
          label: "HentaiMama",
          ref: "hm~" + num + "~" + encodeURIComponent(slug.replace(/-/g, " "))
        }, {
          label: "HStream",
          ref: "hs~" + num + "~" + encodeURIComponent(slug)
        }]
      };
    } catch (tvError) {
      log("Hentaila.tv falló", tvError.message);
    }

    try {
      const stream = await resolveVeoHentaiIo(seriesTitle || slug.replace(/-/g, " "), num);
      return { ...stream, label: stream.label || "VeoHentai.io" };
    } catch (vhioError) {
      log("VeoHentai.io falló:", vhioError.message);
    }

    try {
      const stream = await resolveHentaiMama(slug.replace(/-/g, " "), num);
      return { ...stream, label: "HentaiMama" };
    } catch (mamaError) {
      log("HentaiMama falló:", mamaError.message);
    }

    try {
      const stream = await resolveHStream(slug.replace(/-/g, " "), num);
      return { ...stream, label: "HStream" };
    } catch (hsError) {
      log("HStream falló", hsError.message);
      throw kino.error("unavailable", "Fallaron Hentaila.com, Hentaila.tv, HentaiMama y HStream");
    }
  }

  if (parts[0] !== "v" || !parts[1]) {
    throw kino.error("not_found", "Episodio invÃ¡lido");
  }

  const slug = parts[1];
  const num = Number(parts[2]) || 1;
  let seriesTitle = "";

  if (parts[3]) {
    try {
      seriesTitle = decodeURIComponent(parts.slice(3).join("~"));
    } catch {}
  }

  // Primero intenta Hentaila.com.
  try {
    const stream = await resolveHentailaCom(slug, num, seriesTitle);
    const alternatives = (stream.alternatives || []).slice();
    alternatives.push({
      label: "Hentaila.tv",
      ref: "t~" + slug + "~" + num + "~" + encodeURIComponent(seriesTitle || slug.replace(/-/g, " "))
    });
    alternatives.push({
      label: "VeoHentai.io",
      ref: "vhio~" + num + "~" + encodeURIComponent(seriesTitle || slug.replace(/-/g, " "))
    });
    alternatives.push({
      label: "HentaiMama",
      ref: "hm~" + num + "~" + encodeURIComponent(seriesTitle || slug.replace(/-/g, " "))
    });
    alternatives.push({
      label: "HStream",
      ref: "hs~" + num + "~" + encodeURIComponent(seriesTitle || slug)
    });

    return {
      ...stream,
      label: "Hentaila COM",
      alternatives
    };
  } catch (comError) {
    log("Hentaila.com fallÃ³", comError.message);
  }

// Si falla Hentaila.com, intenta Hentaila.tv automÃ¡ticamente.
try {
  const stream = await resolveHentailaTv(slug, num, seriesTitle);
  return {
    ...stream,
    label: "Hentaila TV",
    alternatives: [{
      label: "VeoHentai.io",
      ref: "vhio~" + num + "~" + encodeURIComponent(seriesTitle || slug.replace(/-/g, " "))
    }, {
      label: "HentaiMama",
      ref: "hm~" + num + "~" + encodeURIComponent(seriesTitle || slug.replace(/-/g, " "))
    }, {
      label: "HStream",
      ref: "hs~" + num + "~" + encodeURIComponent(seriesTitle || slug)
    }]
  };
} catch (tvError) {
  log("Hentaila.tv falló: " + tvError.message);
}

try {
  const stream = await resolveVeoHentaiIo(seriesTitle || slug.replace(/-/g, " "), num);
  return { ...stream, label: stream.label || "VeoHentai.io" };
} catch (vhioError) {
  log("VeoHentai.io falló:", vhioError.message);
}

try {
  const stream = await resolveHentaiMama(seriesTitle || slug.replace(/-/g, " "), num);
  return { ...stream, label: "HentaiMama" };
} catch (mamaError) {
  log("HentaiMama falló:", mamaError.message);
}

try {
  const stream = await resolveHStream(seriesTitle || slug.replace(/-/g, " "), num);
  return { ...stream, label: "HStream" };
} catch (hsError) {
  log("HStream falló: " + hsError.message);
  throw kino.error("unavailable", "Fallaron Hentaila.com, Hentaila.tv, HentaiMama y HStream");
}


}

// CachÃ© de sesiÃ³n: las filas del catÃ¡logo son ~52 KB y el estado tope es 64 KB
let seriesEpisodesCache = new Map();
let rowsCache = null;
let genresCache = null;
let genreItemsCache = [];
let genreCacheSlug = null;
let studiosCache = null;
let studioItemsCache = [];
let studioCacheSlug = null;
let exploreItemsCache = [];

export async function screen({ state = {}, device = 'phone', size = 'compact' } = {}) {
  const isTv = device === 'tv';
  const cols = isTv ? 6 : { compact: 3, medium: 4, expanded: 5 };
  const section = state.section === 'genres' ? 'genres' : state.section === 'studios' ? 'studios' : state.section === 'explore' ? 'explore' : 'catalog';
  const results = Array.isArray(state.results) ? state.results : [];
  const genres  = Array.isArray(state.genres) && state.genres.length > 0 ? state.genres : (genresCache || []);
  const genreItems = state.selectedGenre && genreCacheSlug === state.selectedGenre
    ? genreItemsCache
    : (Array.isArray(state.genreItems) ? state.genreItems : []);
  const studios = Array.isArray(state.studios) && state.studios.length > 0 ? state.studios : (studiosCache || []);
  const studioItems = state.selectedStudio && studioCacheSlug === state.selectedStudio
    ? studioItemsCache
    : (Array.isArray(state.studioItems) ? state.studioItems : []);

  // Las filas viven en la cachÃ© de sesiÃ³n: volver al catÃ¡logo no vuelve a pedirlas
  let rows = Array.isArray(state.rows) ? state.rows : rowsCache;
  if (!rows && section === 'catalog' && !state.selectedGenre && !state.searched) {
    try { rows = await home(); rowsCache = rows; } catch (e) { log('home en screen fallido', e.message); rows = []; }
  }
  rows = rows || [];

  // Hero: primer Ã­tem del primer rail
  const heroItem = rows.length > 0 && Array.isArray(rows[0].items) && rows[0].items.length > 0
    ? rows[0].items[0] : null;

  // â”€â”€ body content â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  let bodyChildren = [];

  if (results.length > 0) {
    // Resultados de búsqueda activos
    bodyChildren = [
      { type: 'Row', padding: 16, gap: 8, children: [
        { type: 'Text', text: results.length + ' resultados', style: 'h4', flex: 1 },
        { type: 'TextButton', labelText: 'Limpiar', labelTextEn: 'Clear', onPressed: 'clear-search' }
      ]},
      { type: 'titleGrid', columns: cols, items: results, done: true }
    ];
  } else if (state.searched) {
    bodyChildren = [
      { type: 'emptyState',
        title: 'Sin resultados',
        titleEn: 'No results',
        text: 'Prueba con otro término.',
        textEn: 'Try a different term.' },
      { type: 'Row', mainAxisAlignment: 'center', children: [
        { type: 'TextButton', labelText: 'Limpiar búsqueda', labelTextEn: 'Clear search', onPressed: 'clear-search' }
      ]}
    ];
  } else if (section === 'catalog') {
    if (false && heroItem) {
      bodyChildren.push({
        type: 'heroCard',
        title: heroItem.title,
        image: heroItem.backdrop || heroItem.poster || '',
        text: heroItem.overview || '',
        buttons: [
          { type: 'ElevatedButton', labelText: 'Ver ahora', labelTextEn: 'Watch now',
            onPressed: { event: 'hero-open', arg: JSON.stringify({ id: heroItem.id, ref: heroItem.ref, title: heroItem.title, kind: heroItem.kind || 'series', poster: heroItem.poster || '' }) } }
        ]
      });
    }
    for (const row of rows) {
      bodyChildren.push({ type: 'titleRail', title: row.title, items: row.items, size: 'medium' });
    }
    if (rows.length === 0) {
      bodyChildren.push({ type: 'loading' });
    }
  } else if (section === 'genres') {
    if (state.selectedGenre) {
      // Vista interior de un género
      bodyChildren = [
        { type: 'Row', padding: 16, gap: 8, crossAxisAlignment: 'center', children: [
          { type: 'IconButton', icon: 'arrow_back', labelText: 'Volver', labelTextEn: 'Back', onPressed: 'back-genres' },
          { type: 'Text', text: state.selectedGenreTitle || 'Género', style: 'h3', flex: 1 }
        ]},
        ...(genreItems.length
          ? [{ type: 'list', columns: cols,
               items: genreItems.map(item => ({ type: 'titleCard', item, size: 'medium' })),
               onEndReached: state.genreHasMore ? { event: 'genre-more' } : undefined,
               loadingMore: state.genreLoadingMore === true,
               done: !state.genreHasMore }]
          : [state.genreLoadingMore
              ? { type: 'loading' }
              : { type: 'emptyState', title: 'Sin títulos', titleEn: 'No titles',
                  text: 'Este género no tiene contenido disponible.',
                  textEn: 'This genre has no content available.' }
            ]
        )
      ];
    } else if (genres.length > 0) {
      // Géneros como lista normal: filas con el nombre, sin portadas
      bodyChildren = [
        { type: 'Text', text: 'Explorar por género', textEn: 'Browse by genre',
          style: 'h4', padding: 16 },
        { type: 'Column', gap: 0, children: genres.map(g => ({
            type: 'ListTile',
            key: 'genre-' + g.slug,
            title: g.title,
            dense: true,
            onTap: { event: 'genre', arg: g.slug }
          })) }
      ];
    } else if (state.genresError && state.genresTried) {
      bodyChildren = [{ type: 'errorState',
        title: 'Error al cargar géneros', titleEn: 'Could not load genres',
        text: 'Toca para reintentar.', textEn: 'Tap to retry.',
        onRetry: 'retry-genres' }];
    } else {
      // La secciÃ³n ya estÃ¡ pintada: el tick `hydrate-genres` trae la lista
      bodyChildren = [{ type: 'loading' }];
    }

  } else if (section === 'studios') {
    if (state.selectedStudio) {
      bodyChildren = [
        { type: 'Row', padding: 16, gap: 8, crossAxisAlignment: 'center', children: [
          { type: 'IconButton', icon: 'arrow_back', labelText: 'Volver', labelTextEn: 'Back', onPressed: 'back-studios' },
          { type: 'Text', text: state.selectedStudioTitle || 'Estudio', style: 'h3', flex: 1 }
        ]},
        ...(studioItems.length
          ? [{ type: 'list', columns: cols,
               items: studioItems.map(item => ({ type: 'titleCard', item, size: 'medium' })),
               onEndReached: state.studioHasMore ? { event: 'studio-more' } : undefined,
               loadingMore: state.studioLoadingMore === true,
               done: !state.studioHasMore }]
          : [state.studioLoadingMore
              ? { type: 'loading' }
              : { type: 'emptyState', title: 'Sin t?tulos', titleEn: 'No titles',
                  text: 'Este estudio no tiene contenido disponible.',
                  textEn: 'This studio has no content available.' }
            ]
        )
      ];
    } else if (studios.length > 0) {
      bodyChildren = [
        { type: 'Text', text: 'Explorar por estudio', textEn: 'Browse by studio',
          style: 'h4', padding: 16 },
        { type: 'Column', gap: 0, children: studios.map(studio => ({
            type: 'ListTile',
            key: 'studio-' + studio.slug,
            title: studio.title,
            dense: true,
            onTap: { event: 'studio', arg: studio.slug }
          })) }
      ];
    } else if (state.studiosError && state.studiosTried) {
      bodyChildren = [{ type: 'errorState',
        title: 'Error al cargar estudios', titleEn: 'Could not load studios',
        text: 'Toca para reintentar.', textEn: 'Tap to retry.',
        onRetry: 'retry-studios' }];
    } else {
      bodyChildren = [{ type: 'loading' }];
    }

  } else if (section === 'explore') {
    bodyChildren = exploreItemsCache.length
      ? [{ type: 'list', columns: cols,
          items: exploreItemsCache.map(item => ({ type: 'titleCard', item, size: 'medium' })),
          onEndReached: state.exploreHasMore ? { event: 'explore-more' } : undefined,
          loadingMore: state.exploreLoadingMore === true,
          done: !state.exploreHasMore }]
      : [{ type: 'loading' }];
  }


  // Mientras falten los géneros, un tick los pide y la pantalla ya muestra su secciÃ³n
  const needsGenres = section === 'genres' && genres.length === 0 && !(state.genresTried === true && state.genresError === true);
  const needsStudios = section === 'studios' && studios.length === 0 && !(state.studiosTried === true && state.studiosError === true);
  const hydrationEvent = needsStudios ? 'hydrate-studios' : needsGenres ? 'hydrate-genres' : null;

  // â”€â”€ Scaffold con AppBar + NavigationBar â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  return {
    type: 'Scaffold',
    ...(hydrationEvent ? { every: { ms: 1000, event: hydrationEvent } } : {}),
    appBar: {
      type: 'AppBar',
      dense: true,
      title: 'Veo Hentai',
      mergeWithKinoBar: true,
      leading: {
        type: 'IconButton',
        icon: 'arrow_back',
        labelText: 'Cerrar',
        labelTextEn: 'Close',
        onPressed: { event: 'close-screen' }
      },
      ...(isTv ? {
        bottom: {
          type: 'tabs',
          tabs: [
            { value: 'catalog', label: 'Catálogo' },
            { value: 'explore', label: 'Explorar Hentai' },
            { value: 'genres', label: 'Géneros' },
            { value: 'studios', label: 'Estudios' }
          ],
          value: section,
          onChange: 'section',
          divider: false
        }
      } : {}),
      actions: [
        { type: 'IconButton', icon: 'search', labelText: 'Buscar', labelTextEn: 'Search',
          onPressed: { event: 'open-search' } }
      ]
    },
    ...(isTv ? {} : {
    bottomNavigationBar: {
      type: 'NavigationBar',
      value: section,
      onChanged: 'section',
      items: [
        { key: 'catalog', icon: 'home',  label: 'Catálogo', labelEn: 'Catalog' },
        { key: 'explore', icon: 'list', label: 'Explorar Hentai', labelEn: 'Explore Hentai' },
        { key: 'genres',  icon: 'list',  label: 'Géneros',  labelEn: 'Genres'  },
        { key: 'studios', icon: 'list', label: 'Estudios', labelEn: 'Studios' }
      ]
    }
    }),
    body: {
      type: 'SingleChildScrollView',
      children: [
        ...(state.searchOpen ? [{
          type: 'Column',
          padding: 16,
          gap: 0,
          children: [{
            type: 'TextField',
            key: 'query',
            value: state.query || '',
            hintText: 'Buscar títulos...',
            hintTextEn: 'Search titles...',
            onChange: 'typed',
            onSubmit: 'search',
            trailingIcon: 'search',
            trailingLabel: 'Buscar',
            trailingLabelEn: 'Search',
            onTrailingTap: 'search'
          }]
        }] : []),
        {
  type: 'Column',
  fill: true,
  align: 'stretch',
  gap: 16,
  children: bodyChildren
}
      ]
    }
  };
}

export async function screenEvent({ name, value, arg, state = {} }) {
  if (name === 'close-screen') {
    return { close: true };
  }
  if (name === 'open-search') {
    return { state: { ...state, searchOpen: true }, focus: 'query' };
  }

  if (name === 'section') {
    // Cambia de secciÃ³n al instante: si faltan datos, la pantalla pinta su spinner
    const base = { ...state, section: value, results: [], searched: false, searchOpen: false,
                   selectedGenre: null, genreItems: [],
                   selectedStudio: null, studioItems: [] };
    if (value === 'genres') {
      const cached = Array.isArray(state.genres) && state.genres.length > 0 ? state.genres : genresCache;
      if (cached && cached.length > 0) {
        return { state: { ...base, genres: cached, genresTried: true, genresLoading: false, genresError: false } };
      }
      return { state: { ...base, genres: [], genresLoading: true } };
    }
    if (value === 'explore') {
      try {
        const result = await getExplorePage(1);
        exploreItemsCache = result.items;
        return { state: { ...base, explorePage: 1, exploreHasMore: 1 < result.totalPages, exploreLoadingMore: false, exploreError: false } };
      } catch (e) {
        log('Carga de Explorar fallida', e.message);
        exploreItemsCache = [];
        return { state: { ...base, exploreHasMore: false, exploreLoadingMore: false, exploreError: true } };
      }
    }
    return { state: base };
  }

  // Tick del screen (`every`): trae los géneros sin retener el cambio de secciÃ³n
  if (name === 'explore-more') {
    if (state.exploreLoadingMore || !state.exploreHasMore) return null;
    const page = Number(state.explorePage || 1) + 1;
    try {
      const result = await getExplorePage(page);
      const existing = exploreItemsCache;
      const seen = new Set(existing.map(item => item.id || item.ref || item.title));
      const added = result.items.filter(item => {
        const key = item.id || item.ref || item.title;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      exploreItemsCache = [...existing, ...added];
      return { state: { ...state, explorePage: page, exploreHasMore: page < result.totalPages, exploreLoadingMore: false, exploreError: false } };
    } catch (e) {
      log('Carga adicional de Explorar fallida', e.message);
      return { state: { ...state, exploreLoadingMore: false, exploreError: true }, toast: 'No se pudieron cargar más títulos.' };
    }
  }

  if (name === 'hydrate-genres') {
    if (Array.isArray(state.genres) && state.genres.length > 0) return null;
    try {
      const genres = genresCache && genresCache.length > 0 ? genresCache : await getGenres();
      genresCache = genres;
      return { state: { ...state, genres, genresLoading: false, genresTried: true, genresError: false } };
    } catch (e) {
      log('Carga de géneros fallida', e.message);
      return { state: { ...state, genresLoading: false, genresTried: true, genresError: true } };
    }
  }

  if (name === 'retry-genres') {
    // Vuelve al spinner y deja que el tick reintente
    return { state: { ...state, genres: [], genresLoading: true, genresTried: false, genresError: false } };
  }

  if (name === 'genre') {
    const slug = String(arg || '');
    try {
      const result = await getGenrePage(slug, 1);
      const selected = (state.genres || []).find(g => g.slug === slug);
      genreItemsCache = result.items;
      genreCacheSlug = slug;
      const cleanState = { ...state };
      delete cleanState.genreItems;
      return {
        state: {
          ...cleanState,
          section: 'genres',
          selectedGenre: slug,
          selectedGenreTitle: selected?.title || slug,
          genreItems: result.items,
          genrePage: 1,
          genreHasMore: result.totalPages > 1,
          genreLoadingMore: false
        }
      };
    } catch (e) {
      log('Carga de género fallida', e.message);
      return { toast: 'No se pudo cargar ese género.' };
    }
  }

  if (name === 'genre-more') {
    const slug  = String(state.selectedGenre || '');
    const page  = Number(state.genrePage || 1) + 1;
    try {
      const result   = await getGenrePage(slug, page);
      const existing = genreCacheSlug === slug
        ? genreItemsCache
        : (Array.isArray(state.genreItems) ? state.genreItems : []);
      const seen     = new Set(existing.map(i => i.id || i.ref || i.title));
      const added    = result.items.filter(i => {
        const k = i.id || i.ref || i.title;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      genreItemsCache = [...existing, ...added];
      genreCacheSlug = slug;
      const cleanState = { ...state };
      delete cleanState.genreItems;
      return {
        state: { ...cleanState, genrePage: page,
                 genreHasMore: page < result.totalPages, genreLoadingMore: false }
      };
    } catch (e) {
      log('Carga de mÃ¡s títulos fallida', e.message);
      return { state: { ...state, genreLoadingMore: false }, toast: 'No se pudieron cargar mÃ¡s títulos.' };
    }
  }

  if (name === 'back-genres') {
    genreItemsCache = [];
    genreCacheSlug = null;
    return { state: { ...state, selectedGenre: null, genreItems: [] } };
  }


  if (name === 'hydrate-studios') {
    if (Array.isArray(state.studios) && state.studios.length > 0) return null;
    try {
      const studios = studiosCache && studiosCache.length > 0 ? studiosCache : await getStudios();
      studiosCache = studios;
      return { state: { ...state, studios, studiosLoading: false, studiosTried: true, studiosError: false } };
    } catch (e) {
      log('Carga de estudios fallida', e.message);
      return { state: { ...state, studiosLoading: false, studiosTried: true, studiosError: true } };
    }
  }

  if (name === 'retry-studios') {
    return { state: { ...state, studios: [], studiosLoading: true, studiosTried: false, studiosError: false } };
  }

  if (name === 'studio') {
    const slug = String(arg || '');
    try {
      const result = await getStudioPage(slug, 1);
      const selected = (state.studios || []).find(studio => studio.slug === slug);
      studioItemsCache = result.items;
      studioCacheSlug = slug;
      const cleanState = { ...state };
      delete cleanState.studioItems;
      return {
        state: {
          ...cleanState,
          section: 'studios',
          selectedStudio: slug,
          selectedStudioTitle: selected?.title || slug,
          studioItems: result.items,
          studioPage: 1,
          studioHasMore: result.totalPages > 1,
          studioLoadingMore: false
        }
      };
    } catch (e) {
      log('Carga de estudio fallida', e.message);
      return { toast: 'No se pudo cargar ese estudio.' };
    }
  }

  if (name === 'studio-more') {
    const slug = String(state.selectedStudio || '');
    const page = Number(state.studioPage || 1) + 1;
    try {
      const result = await getStudioPage(slug, page);
      const existing = studioCacheSlug === slug
        ? studioItemsCache
        : (Array.isArray(state.studioItems) ? state.studioItems : []);
      const seen = new Set(existing.map(i => i.id || i.ref || i.title));
      const added = result.items.filter(i => {
        const k = i.id || i.ref || i.title;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      studioItemsCache = [...existing, ...added];
      studioCacheSlug = slug;
      const cleanState = { ...state };
      delete cleanState.studioItems;
      return {
        state: {
          ...cleanState,
          studioPage: page,
          studioHasMore: page < result.totalPages,
          studioLoadingMore: false
        }
      };
    } catch (e) {
      log('Carga de m?s t?tulos del estudio fallida', e.message);
      return { state: { ...state, studioLoadingMore: false }, toast: 'No se pudieron cargar m?s t?tulos.' };
    }
  }

  if (name === 'back-studios') {
    studioItemsCache = [];
    studioCacheSlug = null;
    return { state: { ...state, selectedStudio: null, studioItems: [] } };
  }

  if (name === 'hydrate-studios') {
    if (Array.isArray(state.studios) && state.studios.length > 0) return null;
    try {
      const studios = studiosCache && studiosCache.length > 0 ? studiosCache : await getStudios();
      studiosCache = studios;
      return { state: { ...state, studios, studiosLoading: false, studiosTried: true, studiosError: false } };
    } catch (e) {
      log('Carga de estudios fallida', e.message);
      return { state: { ...state, studiosLoading: false, studiosTried: true, studiosError: true } };
    }
  }

  if (name === 'retry-studios') {
    return { state: { ...state, studios: [], studiosLoading: true, studiosTried: false, studiosError: false } };
  }

  if (name === 'studio') {
    const slug = String(arg || '');
    try {
      const result = await getStudioPage(slug, 1);
      const selected = (state.studios || []).find(x => x.slug === slug);
      studioItemsCache = result.items;
      studioCacheSlug = slug;
      const cleanState = { ...state };
      delete cleanState.studioItems;
      return {
        state: {
          ...cleanState,
          section: 'studios',
          selectedStudio: slug,
          selectedStudioTitle: selected?.title || slug,
          studioItems: result.items,
          studioPage: 1,
          studioHasMore: result.totalPages > 1,
          studioLoadingMore: false
        }
      };
    } catch (e) {
      log('Carga de estudio fallida', e.message);
      return { toast: 'No se pudo cargar ese estudio.' };
    }
  }

  if (name === 'studio-more') {
    const slug = String(state.selectedStudio || '');
    const page = Number(state.studioPage || 1) + 1;
    try {
      const result = await getStudioPage(slug, page);
      const existing = studioCacheSlug === slug
        ? studioItemsCache
        : (Array.isArray(state.studioItems) ? state.studioItems : []);
      const seen = new Set(existing.map(i => i.id || i.ref || i.title));
      const added = result.items.filter(i => {
        const k = i.id || i.ref || i.title;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      studioItemsCache = [...existing, ...added];
      studioCacheSlug = slug;
      const cleanState = { ...state };
      delete cleanState.studioItems;
      return {
        state: { ...cleanState, studioPage: page,
                 studioHasMore: page < result.totalPages, studioLoadingMore: false }
      };
    } catch (e) {
      log('Carga de mas titulos fallida', e.message);
      return { state: { ...state, studioLoadingMore: false }, toast: 'No se pudieron cargar mas titulos.' };
    }
  }

  if (name === 'back-studios') {
    studioItemsCache = [];
    studioCacheSlug = null;
    return { state: { ...state, selectedStudio: null, studioItems: [] } };
  }

  if (name === 'typed') {
    return { state: { ...state, query: value || '' } };
  }

  if (name === 'search') {
    const query = String(state.query || '').trim();
    if (!query) return { toast: 'Escribe un tÃ­tulo para buscar.' };
    try {
      const found = await search({ q: query });
      return {
        state: { ...state, searchOpen: false, query, results: Array.isArray(found) ? found : [], searched: true }
      };
    } catch {
      return {
        state: { ...state, searchOpen: false, results: [], searched: true },
        toast: 'No se pudo completar la búsqueda.'
      };
    }
  }

  // Fix #9: clear-search limpia estado y vuelve a catÃ¡logo
  if (name === 'clear-search') {
    return { state: { ...state, results: [], searched: false, query: '', searchOpen: false, section: 'catalog' } };
  }

  // "Ver ahora" del heroCard: abrir la ficha del tÃ­tulo
  if (name === 'hero-open') {
    try {
      const item = JSON.parse(arg || '{}');
      if (item.ref && item.kind) {
        const go = { ref: item.ref, kind: item.kind };
        if (item.id)    go.id = item.id;
        if (item.title) go.title = item.title;
        return { go: { title: go } };
      }
      log('hero-open sin ref o kind', String(arg || '').slice(0, 80));
    } catch (e) {
      log('hero-open arg invalido', e.message);
    }
    return null;
  }

  return null;
}

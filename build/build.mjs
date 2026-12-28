// Static site generator for tvlogos.austheim.app.
//
// Runs at image build time (see Dockerfile). Reads the logo folders and writes
// plain HTML into dist/: a home page, one page per country folder and one per
// logo, plus the search index, sitemap and a share image. The logo files and
// logos-manifest.json are NOT touched or moved; their URLs stay the same for
// m3u-editor, the EPG browser and everyone else hotlinking them.
//
//   node build/build.mjs            (from the repo root)

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'dist');
const SRC = path.join(ROOT, 'countries');
const SITE = 'https://tvlogos.austheim.app';
const GA_ID = 'G-VLR5C227EK';
const REQUEST_FORM = 'https://forms.gle/BVjAKFXwSCuWhpYi7';
const TURNSTILE_SITEKEY = '0x4AAAAAAHE7Iva01yWtLJgq';
const IMAGE_EXT = /\.(png|jpe?g|webp|svg|gif)$/i;
const TODAY = new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------- helpers

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const urlPath = p => p.split('/').map(encodeURIComponent).join('/');
const write = (rel, data) => {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
};
const hash = buf => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 10);

function slugify(s) {
  return String(s).toLowerCase()
    .replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'logo';
}

// Folder slugs to readable names. Only the ones a plain title-case gets wrong.
const PLACE_NAMES = {
  'united-states': 'United States', 'united-kingdom': 'United Kingdom', 'us-local': 'US local stations',
  'united-arab-emirates': 'United Arab Emirates', 'hong-kong': 'Hong Kong', 'new-zealand': 'New Zealand',
  'south-africa': 'South Africa', 'costa-rica': 'Costa Rica', 'world-africa': 'Pan-African channels', 'world-asia': 'Pan-Asian channels',
  'world-europe': 'Pan-European channels', 'world-latin-america': 'Latin America (regional)', 'world-middle-east': 'Middle East (regional)',
  'world': 'Streaming (FAST)', 'pluto': 'Pluto TV', 'beinsports': 'beIN Sports', 'bein-sports': 'beIN Sports', 'arena-sport': 'Arena Sport',
  'vod': 'Streaming & VOD', '24-7': '24/7 channels', 'misc': 'Miscellaneous',
};
const placeName = slug => PLACE_NAMES[slug] || slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
const folderName = folder => folder.split('/').map(placeName).join(' › ');
const leafName = folder => placeName(folder.split('/').pop());

// Words that should be capitals when a file name is all lower case.
const UPPER = new Set(('epl axn rt kix gmm mcot nbt tnn tpbs pptv cctv dltv tv hd uhd sd fhd 4k 8k bbc itv cnn abc nbc cbs hbo mtv vh1 espn cnbc msnbc amc tnt tbs usa pbs nhk rai zdf ard rtl dr nrk svt sf cw bet cmt ifc ion qvc hsn sbs kbs mbc tvn ocn jtbc rts rtp sic tvi tf1 m6 w9 c8 ntv ct hrt rtv tvp rtk bfm lci tmc nhl nfl nba mlb ufc wwe dazn ssc osn ptv gtv fx fxx bt uk us eu au nz ca de fr es it nl no se dk fi ch at be pl pt gr tr th my ph sg hk id vn jp kr cn ru ua br ar mx cl co pe za ae sa eg ng ie il lb lt lu mt rs ro sk si cz hr hu bg al az is ndr wdr mdr swr hr br3 rbb srf orf atv mgm epix tlc hgtv diy fyi tvo cbc ctv cp24 tsn rds dmax ard3sat').split(' '));
const VOWEL = /[aeiouyæøåäöü]/i;

function niceWord(w) {
  if (!w) return w;
  const l = w.toLowerCase();
  if (UPPER.has(l) || /^\d+[a-z]{1,2}$/.test(l) || /^[a-z]{1,3}\d+$/.test(l)) return w.toUpperCase();
  if (!VOWEL.test(l) && /^[a-z]+$/.test(l) && l.length <= 5) return w.toUpperCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
}

// Many folders add the country code to every file (abc-al.png, NO-Disney-Junior.png,
// TV2-Zebra-NO.png). Find the codes used in a folder, at either end of the name,
// so they can be left out of the display name.
const KEEP_END = new Set('hd uhd sd fhd tv plus max one two pop fun mix net box hit kids gold'.split(' '));
function folderCodes(files) {
  const seen = {};
  let multi = 0;
  for (const f of files) {
    const t = f.replace(IMAGE_EXT, '').split(/[-_ ]+/).filter(Boolean);
    if (t.length < 2) continue;
    multi++;
    const ends = new Set([t[0].toLowerCase(), t[t.length - 1].toLowerCase()]);
    for (const e of ends) if (/^[a-z]{2,3}$/.test(e) && !KEEP_END.has(e)) seen[e] = (seen[e] || 0) + 1;
  }
  const n = multi || 1;
  return new Set(Object.entries(seen).filter(([, c]) => c / n >= 0.3).map(([k]) => k));
}

// Words used to split run-together names such as "truemoviehits" or "skysportfootball".
const VOCAB = new Set(('true movie movies hits hit fox action sport sports sky news family life film films flim asia asian thai series music sci science wild premium cartoon cartoons network discovery history golf food channel kids junior earth lifestyle crime plus one gold cinema classic classics chinese legend main event mix arena cricket football epl racing races drama reality comedy central world international play spark jump inside select shopping explorer exp nat geo people national geographic animal planet kingdom show amazing baby tv hd fhd uhd sd star jr nick disney xd cnn bbc hbo cbs nbc abc espn bein mtv live asia china india zee news24 business money mono club love home channel8 travel nature adventure tennis fight fighting boxing wrestling motor vision speed car cars auto boat boats horse fishing hunting outdoor extreme entertainment ent edge hits global prime max select signature fam en eng english thai th south north east west city local tele radio mutv lfc premier league champions major minor bloomberg warner paramount cinemax edge kbs cctv rtl mcot mono gmm workpoint thairath tsport tfilm france deutsche welle celestial phoenix info euro fashion iconcerts concerts doo bt skynet xzyte').split(' '));
function splitRun(w) {
  const s = w.toLowerCase();
  if (s.length < 6 || !/^[a-z0-9]+$/.test(s)) return null;
  const best = new Array(s.length + 1).fill(null); best[0] = [];
  for (let i = 0; i < s.length; i++) {
    if (!best[i]) continue;
    for (let j = i + 1; j <= s.length; j++) {
      const piece = s.slice(i, j);
      const ok = (piece.length >= 2 && VOCAB.has(piece)) || /^\d+$/.test(piece);
      if (ok && (!best[j] || best[j].length > best[i].length + 1)) best[j] = [...best[i], piece];
    }
  }
  return best[s.length] && best[s.length].length > 1 ? best[s.length] : null;
}
const VARIANT = { hz: '(horizontal)', alt: '(alternative)', flat: '(flat)', icon: '(icon)', custom: '(custom)', bk: '(backup)', bkp: '(backup)', bkp1: '(backup)', old: '(old)', stacked: '(stacked)', light: '(light)', dark: '(dark)', white: '(white)', black: '(black)' };
const DROP = new Set(['logo', 'crop', 'text', 'final', 'png']);

function displayName(file, codes) {
  let t = file.replace(IMAGE_EXT, '').split(/[-_ ]+/).filter(Boolean);
  while (t.length > 1 && codes.has(t[t.length - 1].toLowerCase())) t = t.slice(0, -1);
  while (t.length > 1 && codes.has(t[0].toLowerCase())) t = t.slice(1);
  if (t.length > 1) t = t.filter(w => !DROP.has(w.toLowerCase()));
  const tail = [];
  while (t.length > 1 && VARIANT[t[t.length - 1].toLowerCase()]) tail.unshift(VARIANT[t.pop().toLowerCase()]);
  if (t.length > 1 && /^(hd|sd|fhd|uhd)$/i.test(t[0])) t.push(t.shift().toUpperCase());
  const authored = /[A-Z]/.test(t.join(''));
  const out = [];
  for (const w of t) {
    const parts = !authored || w === w.toLowerCase() ? splitRun(w) : null;
    if (parts) out.push(...parts.map(niceWord));
    else out.push(authored && /[A-Z]/.test(w) ? w : niceWord(w));
  }
  return [...out, ...[...new Set(tail)]].join(' ');
}

// Extra search words for broadcasters that people know by origin country.
const BRAND_WORDS = { dr: 'denmark danish', svt: 'sweden swedish', yle: 'finland finnish', nrk: 'norway norwegian', zdf: 'germany german', ard: 'germany german', rai: 'italy italian', trt: 'turkey turkish', tvp: 'poland polish', zee: 'india indian', bbc: 'uk british', itv: 'uk british', rtl: 'germany', tv4: 'sweden', mcot: 'thailand', dltv: 'thailand education', nhk: 'japan japanese', kbs: 'korea korean', cctv: 'china chinese', tvb: 'hong kong' };
function brandWords(name) {
  const w = name.toLowerCase().split(/[^a-z0-9]+/);
  return [...new Set(w.flatMap(x => (BRAND_WORDS[x] || BRAND_WORDS[x.replace(/\d+$/, '')] || '').split(' ')).filter(Boolean))].join(' ');
}
const OVERRIDES = JSON.parse(fs.readFileSync(path.join(ROOT, 'build/names.json'), 'utf8'));

// Width/height straight from the file header; no image library needed.
function imageSize(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(64 * 1024);
    const n = fs.readSync(fd, b, 0, b.length, 0);
    if (b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), type: 'image/png' };
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i < n - 9) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1], len = b.readUInt16BE(i + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5), type: 'image/jpeg' };
        i += 2 + len;
      }
      return { w: 0, h: 0, type: 'image/jpeg' };
    }
    if (b.toString('ascii', 0, 4) === 'RIFF') return { w: 0, h: 0, type: 'image/webp' };
    if (/<svg/i.test(b.toString('utf8', 0, Math.min(n, 2048)))) return { w: 0, h: 0, type: 'image/svg+xml' };
    return { w: 0, h: 0, type: 'image/gif' };
  } finally { fs.closeSync(fd); }
}

const fmtBytes = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';

// ---------------------------------------------------------------- read logos

const folders = new Map(); // folder -> [logo]
function walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = entries.filter(e => e.isFile() && IMAGE_EXT.test(e.name)).map(e => e.name);
  const folder = path.relative(SRC, dir).split(path.sep).join('/');
  if (files.length) {
    const codes = folderCodes(files);
    const used = new Set();
    const list = files.filter(file => !(OVERRIDES[`${folder}/${file}`] || {}).hidden).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })).map(file => {
      const full = path.join(dir, file);
      const stem = file.replace(IMAGE_EXT, '');
      let slug = slugify(stem), k = 2;
      while (used.has(slug)) slug = slugify(stem) + '-' + k++;
      used.add(slug);
      const size = imageSize(full);
      return {
        file, folder, slug, ...(() => { const o = OVERRIDES[`${folder}/${file}`] || {}; const name = o.name || displayName(file, codes); return { name, keywords: [o.keywords || '', brandWords(name)].join(' ').trim() }; })(),
        path: `/countries/${folder}/${file}`,
        thumb: `/thumbs/${folder}/${stem}.webp`,
        hasThumb: fs.existsSync(path.join(ROOT, 'thumbs', folder, stem + '.webp')),
        bytes: fs.statSync(full).size, ...size,
      };
    });
    folders.set(folder, list);
  }
  for (const e of entries) if (e.isDirectory()) walk(path.join(dir, e.name));
}
walk(SRC);

const allLogos = [...folders.values()].flat();
const total = allLogos.length;
const topFolders = [...new Set([...folders.keys()].map(f => f.split('/')[0]))].sort((a, b) => placeName(a).localeCompare(placeName(b)));
const countIn = prefix => allLogos.filter(l => l.folder === prefix || l.folder.startsWith(prefix + '/')).length;
const childrenOf = prefix => [...new Set([...folders.keys()].filter(f => f.startsWith(prefix + '/')).map(f => f.split('/').slice(0, prefix.split('/').length + 1).join('/')))].sort();

const logoUrl = l => `/logo/${urlPath(l.folder)}/${encodeURIComponent(l.slug)}/`;
const folderUrl = f => `/country/${urlPath(f)}/`;
const imgSrc = l => urlPath(l.hasThumb ? l.thumb : l.path);

console.log(`${total} logos in ${folders.size} folders`);

// ---------------------------------------------------------------- continents
// Website grouping only; the folders on disk (and every logo URL) stay as they are.
const CONTINENTS = [
  ['europe', 'Europe', 'albania austria azerbaijan belgium bulgaria croatia czech-republic france germany greece hungary ireland italy lithuania luxembourg malta netherlands nordic/denmark nordic/finland nordic/iceland nordic nordic/norway nordic/sweden poland portugal romania russia serbia slovakia slovenia spain switzerland turkey ukraine united-kingdom world-europe'],
  ['asia', 'Asia', 'hong-kong india indonesia malaysia philippines singapore thailand world-asia'],
  ['middle-east', 'Middle East', 'israel lebanon united-arab-emirates world-middle-east'],
  ['africa', 'Africa', 'south-africa world-africa'],
  ['americas', 'Americas', 'argentina brazil canada caribbean chile costa-rica mexico united-states world-latin-america'],
  ['oceania', 'Oceania', 'australia new-zealand'],
  ['international', 'International', 'international world'],
];
const unitContinent = {};
for (const [slug, , units] of CONTINENTS) for (const u of units.split(' ')) unitContinent[u] = slug;
const continentName = Object.fromEntries(CONTINENTS.map(([s, n]) => [s, n]));
// A "unit" is what the directory lists: a top folder, or a Nordic country.
const unitOf = folder => { const p = folder.split('/'); return p[0] === 'nordic' && p[1] ? `nordic/${p[1]}` : p[0]; };
const continentOf = folder => unitContinent[unitOf(folder)] || 'international';
const isRegional = u => /^world/.test(u) || u === 'international' || u === 'caribbean' || u === 'nordic';
const unitLogos = u => allLogos.filter(l => unitOf(l.folder) === u);
const unitCount = u => unitLogos(u).length;
const unitLabel = u => u === 'nordic' ? 'Nordic (regional)' : placeName(u.split('/').pop());
const allUnits = [...new Set(allLogos.map(l => unitOf(l.folder)))];
const unitsIn = c => allUnits.filter(u => continentOf(u) === c).sort((a, b) => (isRegional(b) - isRegional(a)) || unitLabel(a).localeCompare(unitLabel(b)));
const regionUrl = c => `/region/${c}/`;
const countryCount = allUnits.filter(u => !isRegional(u)).length;

// ---------------------------------------------------------------- assets

fs.rmSync(OUT, { recursive: true, force: true });
const css = fs.readFileSync(path.join(ROOT, 'build/assets/site.css'));
const js = fs.readFileSync(path.join(ROOT, 'build/assets/app.js'));
const cssFile = `/assets/site.${hash(css)}.css`;
const jsFile = `/assets/app.${hash(js)}.js`;
write(cssFile, css);
write(jsFile, js);

// Compact search index: folders listed once, logos as [name, folderIndex, file, slug, thumb?1:0]
const folderList = [...folders.keys()];
const fIndex = new Map(folderList.map((f, i) => [f, i]));
const searchIndex = JSON.stringify({
  f: folderList.map(f => [f, folderName(f), continentName[continentOf(f)]]),
  l: allLogos.map(l => l.keywords ? [l.name, fIndex.get(l.folder), l.file, l.slug, l.hasThumb ? 1 : 0, l.keywords] : [l.name, fIndex.get(l.folder), l.file, l.slug, l.hasThumb ? 1 : 0]),
});
const searchFile = `/assets/search.${hash(searchIndex)}.json`;
write(searchFile, searchIndex);

// ---------------------------------------------------------------- layout

const EEA = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IS','IE','IT','LV','LI','LT','LU','MT','NL','NO','PL','PT','RO','SK','SI','ES','SE','GB','CH'];

function page({ title, description, canonical, body, jsonld = [], ogImage = '/og.png', ogType = 'website', robots, extraHead = '' }) {
  const url = SITE + canonical;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
${robots ? `<meta name="robots" content="${robots}">` : ''}
<meta name="theme-color" content="#16181c">
<meta property="og:site_name" content="TV Logos">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:type" content="${ogType}">
<meta property="og:image" content="${esc(SITE + ogImage)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${cssFile}">
<link rel="search" type="application/opensearchdescription+xml" title="TV Logos" href="/opensearch.xml">
<script>
window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}
gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied',region:${JSON.stringify(EEA)},wait_for_update:500});
gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'granted'});
try{var c=localStorage.getItem('tvl-consent');if(c)gtag('consent','update',{analytics_storage:c==='yes'?'granted':'denied'});}catch(e){}
gtag('js',new Date());gtag('config','${GA_ID}');
</script>
<script async src="https://www.googletagmanager.com/gtag/js?id=${GA_ID}"></script>
${jsonld.map(j => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('\n')}
${extraHead}
</head>
<body data-search="${searchFile}">
<header class="top">
  <div class="wrap top-in">
    <a class="brand" href="/"><svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="7" width="26" height="18" rx="3"/><path d="M12 29h8"/></svg>TV Logos</a>
    <form class="top-search" action="/" method="get" role="search">
      <input type="search" name="q" placeholder="Search ${total.toLocaleString('en')} logos" aria-label="Search logos" autocomplete="off" spellcheck="false">
      <kbd>/</kbd>
    </form>
    <nav class="top-nav"><a href="/#countries">Countries</a><a href="/submit/">Submit a logo</a><a href="${REQUEST_FORM}" rel="noopener">Request a logo</a></nav>
  </div>
</header>
<main class="wrap">
${body}
</main>
<footer class="foot">
  <div class="wrap">
    <p>${total.toLocaleString('en')} logos from ${countryCount} countries and regions. Logos are trademarks of their owners and are shown here so people can identify channels in their TV apps.</p>
    <p><a href="/about/">About &amp; API</a> · <a href="/privacy/">Privacy</a> · <a href="/terms/">Terms &amp; takedowns</a> · <a href="https://github.com/dj1p/tvlogos" rel="noopener">GitHub</a> · <button type="button" class="linkish" data-consent-open>Cookie settings</button></p>
  </div>
</footer>
<div class="toast" role="status" aria-live="polite"></div>
<script src="${jsFile}" defer></script>
</body>
</html>`;
}

function card(l, { showFolder = false } = {}) {
  return `<li class="card"><a href="${logoUrl(l)}"><span class="tile"><img src="${imgSrc(l)}" alt="${esc(l.name)} logo" loading="lazy" decoding="async" width="120" height="72"></span><span class="nm">${esc(l.name)}</span>${showFolder ? `<span class="sub">${esc(leafName(l.folder))}</span>` : ''}</a><button type="button" class="cp" data-copy="${esc(SITE + urlPath(l.path))}" data-name="${esc(l.name)}" data-folder="${esc(l.folder)}" aria-label="Copy URL for ${esc(l.name)}">Copy URL</button></li>`;
}

const crumbs = items => `<nav class="crumbs" aria-label="Breadcrumb">${items.map((c, i) => i < items.length - 1 ? `<a href="${c.href}">${esc(c.name)}</a>` : `<span aria-current="page">${esc(c.name)}</span>`).join('<span class="sep">/</span>')}</nav>`;
const crumbsLd = items => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: SITE + c.href })) });

function folderCrumbs(folder) {
  const parts = folder.split('/');
  const c = continentOf(folder);
  const steps = parts.map((_, i) => ({ name: placeName(parts[i]), href: folderUrl(parts.slice(0, i + 1).join('/')) })).filter((s, i) => !(i === 0 && parts[0] === 'nordic' && parts.length > 1));
  return [{ name: 'Home', href: '/' }, ...(folder === 'nordic' ? [] : [{ name: continentName[c], href: regionUrl(c) }]), ...steps];
}


const sitemap = [];

// ---------------------------------------------------------------- home

{
  const dir = CONTINENTS.map(([c, name]) => {
    const units = unitsIn(c);
    if (!units.length) return '';
    const n = units.reduce((s, u) => s + unitCount(u), 0);
    return `<div class="dir-group"><h3><a href="${regionUrl(c)}">${esc(name)}</a> <span>${n.toLocaleString('en')}</span></h3><ul class="dir-list">${units.map(u => `<li><a href="${folderUrl(u)}">${esc(unitLabel(u))}</a><span>${unitCount(u).toLocaleString('en')}</span></li>`).join('')}</ul></div>`;
  }).join('');
  const body = `
<section class="hero">
  <h1>TV channel logos</h1>
  <p class="lede">${total.toLocaleString('en')} channel logos from ${countryCount} countries, made for dark backgrounds. Every logo has a direct link you can paste into an IPTV player, Jellyfin, Plex, Kodi or an M3U playlist.</p>
  <form class="big-search" action="/" method="get" role="search">
    <input id="q" type="search" name="q" placeholder="Channel name, e.g. BBC One, TV 2 Norway, Discovery" aria-label="Search logos" autocomplete="off" spellcheck="false">
  </form>
</section>
<section id="results" class="results" hidden aria-live="polite">
  <p class="count"></p>
  <ul class="grid"></ul>
  <button type="button" class="more" hidden>Show more</button>
  <p class="none" hidden>No logos match that. <a href="${REQUEST_FORM}" rel="noopener">Request it</a> and it may be added.</p>
</section>
<section id="countries" class="dir">
  <h2>Browse by region and country</h2>
  ${dir}
</section>`;
  write('index.html', page({
    title: 'TV Logos – free TV channel logos (PNG) for IPTV, Plex and Jellyfin',
    description: `Search ${total.toLocaleString('en')} TV channel logos from ${countryCount} countries. Transparent PNGs for dark backgrounds with direct links for IPTV players, M3U playlists, Plex, Jellyfin and Kodi.`,
    canonical: '/',
    body,
    jsonld: [{
      '@context': 'https://schema.org', '@type': 'WebSite', name: 'TV Logos', url: SITE + '/',
      potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: SITE + '/?q={search_term_string}' }, 'query-input': 'required name=search_term_string' },
    }],
  }));
  sitemap.push({ loc: '/', pri: '1.0' });
}

// ---------------------------------------------------------------- folder pages

const allFolderPages = new Set();
for (const f of folders.keys()) { const p = f.split('/'); for (let i = 1; i <= p.length; i++) allFolderPages.add(p.slice(0, i).join('/')); }

for (const f of [...allFolderPages].sort()) {
  const own = folders.get(f) || [];
  const kids = childrenOf(f);
  const n = countIn(f);
  const name = folderName(f), leaf = leafName(f);
  const items = folderCrumbs(f);
  const kidsHtml = kids.length ? `<ul class="chips">${kids.map(k => `<li><a href="${folderUrl(k)}">${esc(leafName(k))} <span>${countIn(k)}</span></a></li>`).join('')}</ul>` : '';
  const list = own.length ? own : kids.flatMap(k => allLogos.filter(l => l.folder === k || l.folder.startsWith(k + '/')));
  const body = `
${crumbs(items)}
<h1>${esc(leaf)} TV channel logos</h1>
<p class="lede">${n.toLocaleString('en')} ${esc(leaf)} channel logos${kids.length ? `, grouped into ${kids.length} sections` : ''}. Click a logo for details and download, or use <em>Copy URL</em> to get the direct link.</p>
${kidsHtml}
<div class="filter"><input type="search" placeholder="Filter ${esc(leaf)} logos" aria-label="Filter logos on this page" data-filter></div>
<ul class="grid" data-filterable>${list.map(l => card(l, { showFolder: !own.length })).join('')}</ul>`;
  write(`country/${f}/index.html`, page({
    title: `${leaf} TV channel logos (${n}) – TV Logos`,
    description: `${n.toLocaleString('en')} ${leaf} TV channel logos as transparent PNGs for dark backgrounds, with direct links for IPTV, M3U playlists, Plex and Jellyfin.`,
    canonical: folderUrl(f),
    body,
    jsonld: [crumbsLd(items), { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${name} TV channel logos`, url: SITE + folderUrl(f), numberOfItems: n }],
  }));
  sitemap.push({ loc: folderUrl(f), pri: '0.8' });
}

// ---------------------------------------------------------------- logo pages

for (const [f, list] of folders) {
  list.forEach((l, i) => {
    const leaf = leafName(f);
    const items = [...folderCrumbs(f), { name: l.name, href: logoUrl(l) }];
    const direct = SITE + urlPath(l.path);
    const near = [];
    for (let d = 1; near.length < 12 && d < list.length; d++) {
      if (list[i + d]) near.push(list[i + d]);
      if (near.length < 12 && list[i - d]) near.push(list[i - d]);
    }
    near.sort((a, b) => a.name.localeCompare(b.name));
    const dims = l.w ? `${l.w} × ${l.h} px` : '—';
    const fmt = (l.type.split('/')[1] || '').replace('+xml', '').toUpperCase();
    const body = `
${crumbs(items)}
<article class="logo">
  <div class="stage">
    <div class="preview dark" data-preview><img src="${urlPath(l.path)}" alt="${esc(l.name)} logo" ${l.w ? `width="${l.w}" height="${l.h}"` : ''}></div>
    <div class="bg-toggle" role="group" aria-label="Preview background"><button type="button" data-bg="dark" aria-pressed="true">Dark</button><button type="button" data-bg="light" aria-pressed="false">Light</button><button type="button" data-bg="check" aria-pressed="false">Transparent</button></div>
  </div>
  <div class="meta">
    <h1>${esc(l.name)} logo</h1>
    <p class="lede">${esc(l.name)} channel logo from ${esc(folderName(f))}, as a ${fmt} with a transparent background, made for dark screens.</p>
    <label class="lbl" for="u">Direct link</label>
    <div class="url"><input id="u" type="text" readonly value="${esc(direct)}"><button type="button" class="btn" data-copy="${esc(direct)}" data-name="${esc(l.name)}" data-folder="${esc(f)}">Copy</button></div>
    <p><a class="btn btn-alt" href="${urlPath(l.path)}" download data-download data-name="${esc(l.name)}" data-folder="${esc(f)}">Download ${fmt}</a></p>
    <dl class="facts">
      <dt>Country</dt><dd><a href="${folderUrl(f)}">${esc(folderName(f))}</a></dd>
      <dt>Size</dt><dd>${dims}</dd>
      <dt>File</dt><dd>${esc(l.file)} · ${fmtBytes(l.bytes)}</dd>
    </dl>
    <p class="small">Wrong, outdated or missing a version? <a href="${REQUEST_FORM}" rel="noopener">Let us know</a>.</p>
  </div>
</article>
${near.length ? `<section class="near"><h2>More ${esc(leaf)} logos</h2><ul class="grid">${near.map(n2 => card(n2)).join('')}</ul></section>` : ''}`;
    write(`logo/${f}/${l.slug}/index.html`, page({
      title: `${l.name} logo (${fmt}, transparent) – ${leaf} – TV Logos`,
      description: `Download the ${l.name} TV channel logo${l.w ? ` (${l.w}×${l.h})` : ''}, a transparent ${fmt} for dark backgrounds. Free direct link for IPTV players, M3U playlists, Plex and Jellyfin.`,
      canonical: logoUrl(l),
      ogImage: urlPath(l.path),
      ogType: 'article',
      body,
      jsonld: [crumbsLd(items), {
        '@context': 'https://schema.org', '@type': 'ImageObject', name: `${l.name} logo`, contentUrl: direct, url: SITE + logoUrl(l),
        encodingFormat: l.type, ...(l.w ? { width: l.w, height: l.h } : {}), contentSize: fmtBytes(l.bytes),
        description: `${l.name} TV channel logo (${folderName(f)})`,
      }],
    }));
    sitemap.push({ loc: logoUrl(l), pri: '0.5', img: direct });
  });
}

// ---------------------------------------------------------------- region pages

for (const [c, name] of CONTINENTS) {
  const units = unitsIn(c);
  if (!units.length) continue;
  const n = units.reduce((s, u) => s + unitCount(u), 0);
  const items = [{ name: 'Home', href: '/' }, { name, href: regionUrl(c) }];
  const sections = units.map(u => {
    const list = unitLogos(u);
    const label = unitLabel(u);
    return `<section class="region-unit"><h2><a href="${folderUrl(u)}">${esc(label)}</a> <span class="small">${list.length.toLocaleString('en')} logos</span></h2><ul class="grid">${list.slice(0, 12).map(l => card(l)).join('')}</ul>${list.length > 12 ? `<p><a class="btn btn-alt" href="${folderUrl(u)}">All ${list.length.toLocaleString('en')} ${esc(label)} logos</a></p>` : ''}</section>`;
  }).join('');
  write(`region/${c}/index.html`, page({
    title: `${name} TV channel logos – TV Logos`,
    description: `${n.toLocaleString('en')} TV channel logos from ${name}, as transparent PNGs for dark backgrounds with direct links for IPTV, Plex and Jellyfin.`,
    canonical: regionUrl(c),
    body: `${crumbs(items)}<h1>${esc(name)} TV channel logos</h1><p class="lede">${n.toLocaleString('en')} logos in ${units.length} ${units.length === 1 ? 'group' : 'countries and groups'}.</p><ul class="chips">${units.map(u => `<li><a href="${folderUrl(u)}">${esc(unitLabel(u))} <span>${unitCount(u)}</span></a></li>`).join('')}</ul>${sections}`,
    jsonld: [crumbsLd(items), { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${name} TV channel logos`, url: SITE + regionUrl(c), numberOfItems: n }],
  }));
  sitemap.push({ loc: regionUrl(c), pri: '0.9' });
}

// ---------------------------------------------------------------- text pages

function textPage(slug, title, description, html) {
  write(`${slug}/index.html`, page({ title: `${title} – TV Logos`, description, canonical: `/${slug}/`, body: `<article class="prose"><h1>${esc(title)}</h1>${html}</article>` }));
  sitemap.push({ loc: `/${slug}/`, pri: '0.3' });
}

textPage('about', 'About & API', 'What TV Logos is, how to link to logos directly, and the JSON index for apps.', `
<p>TV Logos is a collection of ${total.toLocaleString('en')} TV channel logos, sized for TV apps and adjusted to look right on dark backgrounds. It started as a fork of tapio.sinnertwin's collection and is kept up to date by hand.</p>
<h2>Linking to a logo</h2>
<p>Every logo has a fixed address you can use directly, for example in the <code>tvg-logo</code> attribute of an M3U playlist:</p>
<pre><code>#EXTINF:-1 tvg-logo="${SITE}/countries/united-kingdom/bbc-one-uk.png",BBC One</code></pre>
<p>When a channel rebrands, the file is replaced at the same address, so links update by themselves.</p>
<h2>JSON index</h2>
<p>Apps can fetch the full list at <a href="/logos-manifest.json"><code>/logos-manifest.json</code></a>. Every entry has the file name, the image path, a small WebP thumbnail path and the country folder. Cross-origin requests are allowed.</p>
<h2>Missing a channel?</h2>
<p>Use the <a href="${REQUEST_FORM}" rel="noopener">request form</a>.</p>`);

textPage('privacy', 'Privacy', 'What data tvlogos.austheim.app collects and how analytics consent works.', `
<p class="small">Last updated ${TODAY}</p>
<h2>Analytics</h2>
<p>We use Google Analytics 4 to count visits, see which logos and searches are popular, and find broken pages. It records pages viewed, search terms typed on the site, which logo links were copied or downloaded, rough location (country/city), device type and the referring site. IP addresses are not stored by Google Analytics 4.</p>
<p>Visitors in the EU, EEA, UK and Switzerland are asked first; analytics cookies are only set after you choose <em>Allow</em>. Everywhere else analytics is on by default. You can change your choice at any time with <button type="button" class="linkish" data-consent-open>Cookie settings</button>. No advertising cookies are used.</p>
<h2>Server logs</h2>
<p>The servers and Cloudflare, which sits in front of them, keep standard access logs (IP address, requested address, time, browser) for security and troubleshooting.</p>
<h2>Apps that use our logos</h2>
<p>Logo images and the JSON index can be loaded by other apps. Those apps' own privacy policies apply to what they do.</p>
<h2>Contact</h2>
<p>Questions can be sent through the <a href="${REQUEST_FORM}" rel="noopener">contact form</a>.</p>`);

textPage('terms', 'Terms & takedowns', 'Terms of use for TV Logos and how rights holders can have a logo removed.', `
<p class="small">Last updated ${TODAY}</p>
<h2>What this is</h2>
<p>A free collection of TV channel logos so people can recognise channels in IPTV players, media centres, EPG tools and similar software.</p>
<h2>Ownership</h2>
<p>We do not own the logos. Each logo is a trademark of the channel or network it belongs to, and using this site gives you no rights in it. The logos are shown to identify the channels they belong to.</p>
<h2>Use</h2>
<ul>
<li>You may use the logos to label channels in personal, non-commercial setups such as IPTV playlists, media centres and EPG tools.</li>
<li>You may not sell the logos, offer the collection as your own product, or use a logo in a way that suggests the channel endorses you.</li>
<li>If you reuse the collection, please credit this site.</li>
</ul>
<h2>No guarantee</h2>
<p>Logos and links are provided as they are. Files can be replaced, renamed or removed, for example after a rebrand. We are not liable for damage arising from use of the site or the logos.</p>
<h2>Takedown requests</h2>
<p>If you own a logo shown here and want it removed or replaced, send the logo's address and your relationship to the brand through the <a href="${REQUEST_FORM}" rel="noopener">contact form</a>. Legitimate requests are handled promptly, normally within a few days.</p>`);

{
  const opts = [...folders.keys()].sort((a, b) => folderName(a).localeCompare(folderName(b))).map(f => `<option value="${esc(f)}">${esc(folderName(f))}</option>`).join('');
  write('submit/index.html', page({
    title: 'Submit a logo – TV Logos',
    description: 'Send in a TV channel logo for the collection. Every submission is reviewed before it is published.',
    canonical: '/submit/',
    extraHead: '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>',
    body: `<article class="prose">
<h1>Submit a logo</h1>
<p class="lede">Have a logo that's missing or out of date? Send it in. Every submission is checked by hand before it goes on the site, usually within a few days.</p>
<ul class="small">
<li>PNG with a transparent background, at least 256 px wide (512 px is ideal), up to 2 MB.</li>
<li>The logo should look right on a dark background.</li>
<li>Only official channel logos. Don't send logos you made up or artwork that isn't a channel logo.</li>
</ul>
<form class="submit-form" data-submit novalidate>
  <label class="lbl" for="s-name">Channel name</label>
  <input id="s-name" name="name" required maxlength="100" placeholder="e.g. TV 2 Sport 1">
  <label class="lbl" for="s-folder">Country</label>
  <select id="s-folder" name="folder" required><option value="">Choose…</option>${opts}</select>
  <label class="lbl" for="s-file">Logo file (PNG)</label>
  <input id="s-file" name="file" type="file" accept="image/png" required>
  <div class="s-preview" hidden><img alt="Preview of your logo"></div>
  <label class="lbl" for="s-note">Note (optional)</label>
  <textarea id="s-note" name="note" maxlength="1000" rows="3" placeholder="Replaces an old logo? Anything else we should know?"></textarea>
  <label class="lbl" for="s-contact">Your email (optional, only used if we have a question)</label>
  <input id="s-contact" name="contact" type="email" maxlength="200">
  <div class="cf-turnstile" data-sitekey="${TURNSTILE_SITEKEY}" data-theme="auto"></div>
  <p class="small">By submitting you confirm the file is an official channel logo and that it may be published here under the <a href="/terms/">terms</a>.</p>
  <button type="submit" class="btn">Send for review</button>
  <p class="s-msg" role="status" aria-live="polite"></p>
</form>
</article>`,
  }));
  sitemap.push({ loc: '/submit/', pri: '0.4' });
}

write('404.html', page({ title: 'Page not found – TV Logos', description: 'This page does not exist.', canonical: '/404', robots: 'noindex', body: `<section class="hero"><h1>Page not found</h1><p class="lede">That page doesn't exist, or the logo was renamed. Try searching:</p><form class="big-search" action="/" method="get" role="search"><input type="search" name="q" placeholder="Channel name" aria-label="Search logos" autocomplete="off"></form></section>` }));

// ---------------------------------------------------------------- sitemap, robots, misc

{
  const CHUNK = 40000;
  const files = [];
  for (let i = 0; i < sitemap.length; i += CHUNK) {
    const part = sitemap.slice(i, i + CHUNK);
    const name = `sitemap-${files.length + 1}.xml`;
    write(name, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${part.map(u => `<url><loc>${esc(SITE + u.loc)}</loc><lastmod>${TODAY}</lastmod><priority>${u.pri}</priority>${u.img ? `<image:image><image:loc>${esc(u.img)}</image:loc></image:image>` : ''}</url>`).join('\n')}\n</urlset>\n`);
    files.push(name);
  }
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${files.map(f => `<sitemap><loc>${SITE}/${f}</loc><lastmod>${TODAY}</lastmod></sitemap>`).join('\n')}\n</sitemapindex>\n`);
}
write('robots.txt', `User-agent: *\nAllow: /\nDisallow: /assets/search.\n\nSitemap: ${SITE}/sitemap.xml\n`);
write('favicon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#16181c"/><rect x="6" y="9" width="20" height="13" rx="2" fill="none" stroke="#e9a23b" stroke-width="2.4"/><path d="M12 25.5h8" stroke="#e9a23b" stroke-width="2.4" stroke-linecap="round"/></svg>`);
write('opensearch.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"><ShortName>TV Logos</ShortName><Description>Search TV channel logos</Description><Url type="text/html" template="${SITE}/?q={searchTerms}"/></OpenSearchDescription>\n`);
for (const f of fs.readdirSync(ROOT)) if (/^google[0-9a-f]+\.html$/.test(f)) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));

// ---------------------------------------------------------------- share image (1200x630)

try {
  const { default: sharp } = await import('sharp');
  const picks = ['united-kingdom', 'united-states', 'nordic/norway', 'germany', 'thailand', 'italy', 'france', 'australia']
    .flatMap(f => (folders.get(f) || []).filter(l => l.hasThumb && l.type === 'image/png').slice(0, 40))
    .filter((_, i) => i % 7 === 0).slice(0, 18);
  const comps = [];
  for (let i = 0; i < picks.length; i++) {
    const buf = await sharp(path.join(ROOT, picks[i].thumb)).resize(150, 84, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    comps.push({ input: buf, left: 60 + (i % 6) * 185, top: 250 + Math.floor(i / 6) * 120 });
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#16181c"/><text x="60" y="120" font-family="DejaVu Sans, Arial, sans-serif" font-size="64" font-weight="700" fill="#f2f2f2">TV Logos</text><text x="60" y="180" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" fill="#a8adb5">${total.toLocaleString('en')} channel logos · ${countryCount} countries · free direct links</text></svg>`;
  await sharp(Buffer.from(svg)).composite(comps).png({ compressionLevel: 9 }).toFile(path.join(OUT, 'og.png'));
} catch (e) {
  console.warn('share image skipped:', e.message);
}

console.log(`wrote ${sitemap.length} pages`);

// tvlogos-submit: takes logo submissions from the public form, keeps them in a
// review queue, and on approval commits the logo (plus its thumbnail) to the
// GitHub repo. The site then rebuilds through the normal Coolify deploy.
//
// Routes (behind Cloudflare Tunnel):
//   POST /api/submit           public, Turnstile-protected
//   GET  /admin/               review page      } Cloudflare Access (owner only),
//   /admin/api/*, /admin/img/* review actions   } also verified here
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import nodemailer from 'nodemailer';

const run = promisify(execFile);
const env = process.env;
const PORT = +(env.PORT || 8080);
const DATA = env.DATA_DIR || '/data';
const SITE = env.SITE_URL || 'https://tvlogos.austheim.app';
const REPO = env.GIT_REPO || 'git@github.com:dj1p/tvlogos.git';
const TEAM = env.ACCESS_TEAM_DOMAIN;            // e.g. something.cloudflareaccess.com
const AUD = env.ACCESS_AUD;                     // Access application audience tag
const OWNER = (env.OWNER_EMAIL || '').toLowerCase();
const MAX_BYTES = 2 * 1024 * 1024;
const MIN_WIDTH = 256;
const MAX_PENDING = 300;
const DIRS = ['pending', 'approved', 'rejected'].map(d => path.join(DATA, d));
for (const d of DIRS) fs.mkdirSync(d, { recursive: true });
const [PENDING, APPROVED, REJECTED] = DIRS;

const log = (...a) => console.log(new Date().toISOString(), ...a);
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clientIp = req => String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');

// ------------------------------------------------------------------ folders (from the live manifest)
let folders = [];
async function refreshFolders() {
  try {
    const r = await fetch(SITE + '/logos-manifest.json');
    const d = await r.json();
    folders = [...new Set(d.logos.map(l => l.country))].sort();
    folderCodes = {};
    const byFolder = {};
    for (const l of d.logos) (byFolder[l.country] ||= []).push(l.name);
    for (const [f, names] of Object.entries(byFolder)) folderCodes[f] = dominantSuffix(names);
  } catch (e) { log('folder refresh failed', e.message); }
}
let folderCodes = {};
function dominantSuffix(names) {
  const c = {};
  for (const n of names) { const t = n.replace(/\.[^.]+$/, '').split(/[-_]/); const z = t[t.length - 1].toLowerCase(); if (t.length > 1 && /^[a-z]{2,3}$/.test(z)) c[z] = (c[z] || 0) + 1; }
  const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  return top && top[1] / names.length >= 0.4 ? top[0] : '';
}
const slug = s => String(s).toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const defaultFile = (name, folder) => { const s = slug(name) || 'logo'; const c = folderCodes[folder]; return c && !s.endsWith('-' + c) ? `${s}-${c}` : s; };
refreshFolders();
setInterval(refreshFolders, 30 * 60 * 1000);

// ------------------------------------------------------------------ helpers
async function readBody(req, limit) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw Object.assign(new Error('too large'), { code: 413 }); chunks.push(c); }
  return Buffer.concat(chunks);
}
async function verifyTurnstile(token, ip) {
  if (!token) return false;
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
  });
  const d = await r.json();
  return d.success === true && (!d.hostname || d.hostname === new URL(SITE).hostname);
}
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now(), w = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  w.push(now); hits.set(ip, w);
  return w.length > 6;
}
async function listDir(dir) {
  const out = [];
  for (const id of await fsp.readdir(dir)) {
    try { out.push(JSON.parse(await fsp.readFile(path.join(dir, id, 'meta.json'), 'utf8'))); } catch { /* half-written */ }
  }
  return out.sort((a, b) => a.created.localeCompare(b.created));
}

// ------------------------------------------------------------------ email
const mailer = env.SMTP_USER ? nodemailer.createTransport({ host: env.SMTP_HOST || 'smtp.gmail.com', port: +(env.SMTP_PORT || 465), secure: true, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }) : null;
function notify(meta) {
  if (!mailer || !env.NOTIFY_TO) return;
  mailer.sendMail({
    from: `TV Logos <${env.SMTP_USER}>`, to: env.NOTIFY_TO,
    subject: `New logo submitted: ${meta.name} (${meta.folder})`,
    text: `${meta.name}\nFolder: ${meta.folder}\nSize: ${meta.width}x${meta.height}\nNote: ${meta.note || '-'}\n\nReview: ${SITE}/admin/`,
  }).catch(e => log('mail failed', e.message));
}

// ------------------------------------------------------------------ Cloudflare Access check
let jwks = { at: 0, keys: [] };
async function accessKeys() {
  if (Date.now() - jwks.at < 3600e3 && jwks.keys.length) return jwks.keys;
  const r = await fetch(`https://${TEAM}/cdn-cgi/access/certs`);
  jwks = { at: Date.now(), keys: (await r.json()).keys };
  return jwks.keys;
}
async function accessEmail(req) {
  const tok = req.headers['cf-access-jwt-assertion'];
  if (!tok || !TEAM || !AUD) return null;
  const [h, p, s] = String(tok).split('.');
  if (!s) return null;
  const head = JSON.parse(Buffer.from(h, 'base64url'));
  const jwk = (await accessKeys()).find(k => k.kid === head.kid);
  if (!jwk || head.alg !== 'RS256') return null;
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'));
  if (!ok) return null;
  const c = JSON.parse(Buffer.from(p, 'base64url'));
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(AUD) || c.exp * 1000 < Date.now() || c.iss !== `https://${TEAM}`) return null;
  const email = String(c.email || '').toLowerCase();
  return OWNER && email !== OWNER ? null : email;
}

// ------------------------------------------------------------------ submit
async function handleSubmit(req, res) {
  const ip = clientIp(req);
  if (rateLimited(ip)) return json(res, 429, { error: 'Too many submissions from your address. Try again in an hour.' });
  const raw = await readBody(req, MAX_BYTES + 64 * 1024);
  const form = await new Request('http://x/', { method: 'POST', headers: { 'content-type': req.headers['content-type'] || '' }, body: raw }).formData();
  if (!(await verifyTurnstile(form.get('cf-turnstile-response'), ip))) return json(res, 400, { error: 'The spam check failed. Reload the page and try again.' });
  const name = String(form.get('name') || '').trim().slice(0, 100);
  const folder = String(form.get('folder') || '');
  const note = String(form.get('note') || '').trim().slice(0, 1000);
  const contact = String(form.get('contact') || '').trim().slice(0, 200);
  const file = form.get('file');
  if (!name) return json(res, 400, { error: 'Enter the channel name.' });
  if (!folders.includes(folder)) return json(res, 400, { error: 'Choose a country.' });
  if (!file || typeof file === 'string') return json(res, 400, { error: 'Choose a PNG file.' });
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.length > MAX_BYTES) return json(res, 400, { error: 'The file is larger than 2 MB.' });
  let meta;
  try { meta = await sharp(buf).metadata(); } catch { return json(res, 400, { error: 'That file is not a readable image.' }); }
  if (meta.format !== 'png') return json(res, 400, { error: 'Only PNG files are accepted.' });
  if (!meta.hasAlpha) return json(res, 400, { error: 'The logo needs a transparent background.' });
  if (meta.width < MIN_WIDTH) return json(res, 400, { error: `The logo must be at least ${MIN_WIDTH} px wide (this one is ${meta.width} px).` });
  if ((await fsp.readdir(PENDING)).length >= MAX_PENDING) return json(res, 503, { error: 'The review queue is full right now. Please try again later.' });
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  for (const m of await listDir(PENDING)) if (m.sha256 === sha) return json(res, 200, { ok: true });
  const id = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14) + '-' + crypto.randomBytes(3).toString('hex');
  const dir = path.join(PENDING, id);
  await fsp.mkdir(dir);
  await fsp.writeFile(path.join(dir, 'logo.png'), buf);
  const record = {
    id, name, folder, note, contact, created: new Date().toISOString(), width: meta.width, height: meta.height, bytes: buf.length, sha256: sha,
    ipHash: crypto.createHash('sha256').update(ip + (env.TURNSTILE_SECRET || '')).digest('hex').slice(0, 16), file: defaultFile(name, folder),
  };
  await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify(record, null, 2));
  log('submitted', id, folder, name);
  notify(record);
  json(res, 200, { ok: true });
}

// ------------------------------------------------------------------ approve (git)
const REPO_DIR = path.join(DATA, 'repo');
const git = (...a) => run('git', a, { cwd: REPO_DIR, env: { ...process.env, GIT_SSH_COMMAND: `ssh -i ${env.DEPLOY_KEY || '/secrets/deploy_key'} -o IdentitiesOnly=yes -o UserKnownHostsFile=/app/known_hosts -o StrictHostKeyChecking=yes` }, maxBuffer: 16 << 20 });
let gitBusy = Promise.resolve();
async function syncRepo() {
  if (!fs.existsSync(path.join(REPO_DIR, '.git'))) {
    await fsp.rm(REPO_DIR, { recursive: true, force: true });
    await run('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', REPO, REPO_DIR], { env: { ...process.env, GIT_SSH_COMMAND: `ssh -i ${env.DEPLOY_KEY || '/secrets/deploy_key'} -o IdentitiesOnly=yes -o UserKnownHostsFile=/app/known_hosts -o StrictHostKeyChecking=yes` } });
    await git('sparse-checkout', 'set', '--no-cone', '/README.md');
    await git('config', 'user.name', 'tvlogos-submit');
    await git('config', 'user.email', 'tvlogos-submit@users.noreply.github.com');
  }
  await git('fetch', '--depth', '1', 'origin', 'main');
  await git('reset', '--hard', 'origin/main');
}
async function approve(id, folder, file, name) {
  const dir = path.join(PENDING, id);
  const meta = JSON.parse(await fsp.readFile(path.join(dir, 'meta.json'), 'utf8'));
  if (!folders.includes(folder)) throw new Error('Unknown folder');
  file = slug(file);
  if (!file) throw new Error('Empty file name');
  const logoRel = `countries/${folder}/${file}.png`, thumbRel = `thumbs/${folder}/${file}.webp`;
  const src = await fsp.readFile(path.join(dir, 'logo.png'));
  const img = sharp(src);
  const m = await img.metadata();
  const logo = await (m.width > 512 ? img.resize({ width: 512 }) : img).png({ compressionLevel: 9 }).toBuffer();
  const thumb = await sharp(logo).resize(120, 120, { fit: 'inside' }).webp({ quality: 80 }).toBuffer();
  const job = gitBusy.then(async () => {
    await syncRepo();
    try { await git('cat-file', '-e', `HEAD:${logoRel}`); throw new Error(`${logoRel} already exists. Pick another file name.`); } catch (e) { if (e.message.includes('already exists')) throw e; }
    for (const [rel, data] of [[logoRel, logo], [thumbRel, thumb]]) {
      await fsp.mkdir(path.join(REPO_DIR, path.dirname(rel)), { recursive: true });
      await fsp.writeFile(path.join(REPO_DIR, rel), data);
    }
    await git('add', '--sparse', logoRel, thumbRel);
    await git('commit', '-m', `Add ${name || meta.name} logo (${folder})`, '-m', `Submitted ${meta.created.slice(0, 10)} through the site, approved in review.`);
    await git('push', 'origin', 'HEAD:main');
  });
  gitBusy = job.catch(() => {});
  await job;
  Object.assign(meta, { approved: new Date().toISOString(), folder, file, name: name || meta.name, path: '/' + logoRel });
  await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  await fsp.rename(dir, path.join(APPROVED, id));
  log('approved', id, logoRel);
  return meta;
}
async function reject(id) {
  const dir = path.join(PENDING, id);
  const meta = JSON.parse(await fsp.readFile(path.join(dir, 'meta.json'), 'utf8'));
  meta.rejected = new Date().toISOString();
  await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  await fsp.rename(dir, path.join(REJECTED, id));
  log('rejected', id);
}
// rejected submissions are kept 30 days, then removed
setInterval(async () => {
  for (const m of await listDir(REJECTED)) if (Date.now() - Date.parse(m.rejected || m.created) > 30 * 864e5) await fsp.rm(path.join(REJECTED, m.id), { recursive: true, force: true });
}, 6 * 3600e3);

// ------------------------------------------------------------------ admin page
const ADMIN_HTML = fs.readFileSync(new URL('./admin.html', import.meta.url), 'utf8');

const validId = id => /^[0-9]{14}-[0-9a-f]{6}$/.test(id || '');

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (p === '/healthz') return json(res, 200, { ok: true });
    if (p === '/api/submit' && req.method === 'POST') return await handleSubmit(req, res);
    if (p === '/api/folders') return json(res, 200, { folders });

    if (p === '/admin' || p.startsWith('/admin/')) {
      const who = await accessEmail(req);
      if (!who) { res.writeHead(403, { 'content-type': 'text/plain' }); return res.end('Forbidden'); }
      if (p === '/admin' || p === '/admin/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(ADMIN_HTML); }
      if (p === '/admin/api/list') return json(res, 200, { pending: await listDir(PENDING), recent: (await listDir(APPROVED)).slice(-20).reverse(), folders, who });
      const im = p.match(/^\/admin\/img\/([^/]+)$/);
      if (im && validId(im[1])) {
        const f = path.join(PENDING, im[1], 'logo.png');
        if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'" });
        return fs.createReadStream(f).pipe(res);
      }
      if (req.method === 'POST' && (p === '/admin/api/approve' || p === '/admin/api/reject')) {
        const body = JSON.parse((await readBody(req, 64 * 1024)).toString() || '{}');
        if (!validId(body.id) || !fs.existsSync(path.join(PENDING, body.id))) return json(res, 404, { error: 'Not found' });
        if (p.endsWith('reject')) { await reject(body.id); return json(res, 200, { ok: true }); }
        try { return json(res, 200, { ok: true, meta: await approve(body.id, String(body.folder || ''), String(body.file || ''), String(body.name || '').trim()) }); }
        catch (e) { log('approve failed', body.id, e.message); return json(res, 400, { error: e.message.split('\n')[0] }); }
      }
    }
    res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found');
  } catch (e) {
    log('error', e.message);
    if (!res.headersSent) json(res, e.code === 413 ? 413 : 500, { error: e.code === 413 ? 'The file is larger than 2 MB.' : 'Something went wrong. Please try again.' });
  }
}).listen(PORT, () => log('listening on', PORT));

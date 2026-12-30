const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
async function redis(...cmd) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const awal = () => ({ queue: [], ws: 0, seen: [], settings: { title: 'ANTRIAN ZAM', on: true, biasa: 5000, skip: 15000, skipall: 30000 } });
async function baca() { const v = await redis('GET', 'zam'); return v ? JSON.parse(v) : awal(); }
// kunci supaya dua donasi bersamaan tidak saling menimpa
async function ubah(fn) {
  for (let i = 0; i < 30; i++) {
    if (await redis('SET', 'zam:lock', '1', 'NX', 'EX', 5)) {
      try { const s = await baca(); fn(s); await redis('SET', 'zam', JSON.stringify(s)); return s; }
      finally { await redis('DEL', 'zam:lock'); }
    }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Sibuk, coba lagi');
}
const rank = { biasa: 1, skip: 2, skipall: 3 };
function masuk(s, { nama, id, jenis }) {
  const item = { key: crypto.randomUUID(), nama: String(nama || 'Anonim').slice(0, 30), id: String(id || ''), jenis: rank[jenis] ? jenis : 'biasa' };
  let i = s.queue.findIndex((x, n) => n > 0 && rank[x.jenis] < rank[item.jenis]);
  s.queue.splice(i < 0 ? s.queue.length : i, 0, item);
}
async function webhook(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const token = process.env.SOCIABUZZ_TOKEN;
  if (!token || req.headers['sb-webhook-token'] !== token) return res.status(401).json({ error: 'token salah' });
  const d = req.body || {};
  await ubah(s => {
    const kode = String(d.id || '');
    if (kode && s.seen.includes(kode)) return;
    const n = Number(d.amount), h = s.settings;
    if ((d.currency && d.currency !== 'IDR') || !(n >= h.biasa)) return;
    const jenis = n >= h.skipall ? 'skipall' : n >= h.skip ? 'skip' : 'biasa';
    const id = String(d.message || '').match(/\b\d{8,12}\b/)?.[0];
    masuk(s, { nama: d.supporter, id, jenis });
    if (kode) s.seen = [...s.seen, kode].slice(-200);
  });
  res.json({ ok: true });
}
async function queue(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') { const { seen, ...s } = await baca(); return res.json(s); }
  const pass = process.env.ADMIN_PASSWORD;
  if (!pass || req.headers['x-password'] !== encodeURIComponent(pass)) return res.status(401).json({ error: 'password salah' });
  const b = req.body || {};
  const { seen, ...s } = await ubah(s => {
    const i = s.queue.findIndex(x => x.key === b.key);
    if (b.aksi === 'next' && s.queue[0]?.key === b.key) s.queue.shift();
    if (b.aksi === 'lewati' && s.queue.length > 1) s.queue.push(s.queue.shift());
    if (b.aksi === 'hapus' && i >= 0) s.queue.splice(i, 1);
    if (b.aksi === 'id' && i >= 0) s.queue[i].id = String(b.id).slice(0, 12);
    if (b.aksi === 'ws') s.ws = b.reset ? 0 : s.ws + 1;
    if (b.aksi === 'tambah') masuk(s, b);
    if (b.aksi === 'on') s.settings.on = !s.settings.on;
    if (b.aksi === 'atur') {
      s.settings.title = String(b.title).slice(0, 30);
      for (const k of ['biasa', 'skip', 'skipall']) if (+b[k] > 0) s.settings[k] = +b[k];
    }
  });
  res.json(s);
}
export default function handler(req, res) {
  return req.method === 'POST' && req.headers['x-password'] === undefined ? webhook(req, res) : queue(req, res);
}

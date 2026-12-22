/* Gives the page the same window.claude it has inside Claude, backed by Supabase. */
{
// The publishable key is meant to be public: row level security in Supabase protects the data.
const cfg = { url: 'https://pbjvaikrutcrwtkhgfao.supabase.co', key: 'sb_publishable_lUAxbbMQKVteKOOe3JKd0w_kKtFaWcB' }, wait = {};
let done; const signed = new Promise(r => done = r);           // resolves {sb,user,cfg} or null
const get = k => { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }, put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} };
const MSG = { signed_out: 'از حساب خارج شده‌ای. صفحه را دوباره باز کن و وارد شو.', email_not_allowed: 'این ایمیل اجازهٔ استفاده ندارد. با ایمیلی که در Supabase ثبت شده وارد شو.', daily_limit: 'سقف امروز پر شد. فردا ادامه بده.', no_key: 'هنوز کلید هوش مصنوعی (ANTHROPIC_API_KEY) در Supabase ثبت نشده.', bad_key: 'کلید Anthropic درست نیست.', no_credit: 'اعتبار حساب API تمام شده است.', rate_limited: 'سرویس شلوغ است؛ کمی بعد دوباره امتحان کن.', net: 'به اینترنت یا Supabase وصل نشد.' };
const err = (code) => Object.assign(new Error(code), { code: code === 'rate_limited' ? code : 'failed', fa: MSG[code] || 'جواب نیامد. دوباره امتحان کن.' });
const b64 = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(b) });

function makeSample({ sb, cfg }) {
  const sample = async (input, o = {}) => {
    const { data } = await sb.auth.getSession(); if (!data.session) throw err('signed_out');
    const messages = typeof input === 'string' ? [{ role: 'user', content: input }] : input;
    let r; try { r = await fetch(cfg.url + '/functions/v1/ai', { method: 'POST', signal: o.signal, headers: { 'content-type': 'application/json', apikey: cfg.key, authorization: 'Bearer ' + data.session.access_token }, body: JSON.stringify({ messages, images: o.images ? await Promise.all(o.images.map(b64)) : [] }) }) } catch { throw err('net') }
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw err(r.status === 404 ? 'net' : j.code) }
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '', text = '', stop = '', end = false;
    try { for (;;) { const { value, done: d } = await rd.read(); if (d) break; buf += dec.decode(value, { stream: true }); const parts = buf.split('\n'); buf = parts.pop();
      for (const l of parts) { if (!l.startsWith('data:')) continue; const e = JSON.parse(l.slice(5));
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') { text += e.delta.text; o.onText?.({ text, delta: e.delta.text }) }
        else if (e.type === 'message_delta') stop = e.delta.stop_reason || stop; else if (e.type === 'message_stop') end = true; else if (e.type === 'error') throw err(/overloaded|rate/.test(e.error?.type) ? 'rate_limited' : 'x') } } }
    catch (e) { throw e.fa ? e : err('net') }
    if (!end || !text) throw err('x'); return { text, truncated: stop === 'max_tokens' };
  };
  sample.json = async (i, o) => { const { text } = await sample(i, o), a = text.search(/[[{]/), z = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']')); try { return JSON.parse(text.slice(a, z + 1)) } catch { throw err('x') } };
  sample.limits = async () => ({ images: true });
  return sample;
}
/* One row per document. Writes wait in an outbox, so work done offline is kept and sent later. */
function makeDb({ sb, user }) {
  const pre = 'data/users/' + user.id + '/', OB = 'pq-' + user.id, rows = new Map(), subs = new Set(); let loaded = false, out = get(OB) || {}, busy = false, at = 0;
  const strip = p => { if (!p.startsWith(pre)) throw new Error('path'); return p.slice(pre.length) };
  const val = p => p in out ? out[p] : rows.get(p) ?? null, snap = (id, d) => ({ id, exists: d != null, data: () => d == null ? undefined : structuredClone(d), metadata: { fromCache: false } });
  const emit = p => { if (loaded) for (const s of subs) if (!p || s.hit(p)) s.run() };
  async function load() { const got = new Map(); for (let i = 0; ; i += 1000) { const { data, error } = await sb.from('docs').select('path,data').order('path').range(i, i + 999); if (error) throw error; data.forEach(r => got.set(r.path, r.data)); if (data.length < 1000) break } rows.clear(); got.forEach((v, k) => rows.set(k, v)); loaded = true; at = Date.now(); emit() }
  async function flush() { if (busy) return; busy = true; try { let bad = false; while (!bad && Object.keys(out).length) for (const p of Object.keys(out)) { const v = out[p], q = v === null ? sb.from('docs').delete().eq('path', p) : sb.from('docs').upsert({ user_id: user.id, path: p, data: v, updated_at: new Date().toISOString() }, { onConflict: 'user_id,path' }); const { error } = await q; if (error) { bad = true; break } v === null ? rows.delete(p) : rows.set(p, v); if (out[p] === v) { delete out[p]; put(OB, out) } } } catch {} busy = false }
  const tick = async () => { await flush(); if (!loaded || Date.now() - at > 60000) await load().catch(e => { if (!loaded) wait.note?.(e) }) };
  tick(); setInterval(() => { if (!loaded || Object.keys(out).length) tick() }, 15000); addEventListener('focus', tick); addEventListener('online', tick);
  const write = (p, v) => { out[p] = v; put(OB, out); emit(p); flush(); return Promise.resolve() };
  const sub = s => { subs.add(s); if (loaded) s.run(); return () => subs.delete(s) };
  return { doc(full) { const p = strip(full), id = p.split('/').pop(); return { set: async d => write(p, structuredClone(d)), delete: async () => write(p, null), get: async () => snap(id, val(p)), onSnapshot: f => sub({ hit: x => x === p, run: () => f(snap(id, val(p))) }) } },
    collection(full) { const p = strip(full) + '/', all = () => ({ docs: [...new Set([...rows.keys(), ...Object.keys(out)])].filter(k => k.startsWith(p) && val(k) != null).map(k => snap(k.slice(p.length), val(k))), metadata: { fromCache: false } }); return { get: async () => all(), onSnapshot: f => sub({ hit: x => x.startsWith(p), run: () => f(all()) }) } } };
}
let box; const once = signed.then(c => c && { sample: makeSample(c), db: makeDb(c), user: { id: async () => c.user.id } });
let bip; const ready = new Promise(r => addEventListener('beforeinstallprompt', e => { e.preventDefault(); bip = e; r('available') }));
const alone = matchMedia('(display-mode: standalone)').matches || navigator.standalone, ios = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const install = { state: async () => alone ? 'unavailable' : ios ? 'available' : Promise.race([ready, new Promise(r => setTimeout(r, 6000, 'unavailable'))]),
  request: async () => { if (ios) { screen(`<h1>نصب روی آیفون</h1><p>این صفحه را در Safari باز کن. دکمهٔ Share را بزن و «Add to Home Screen» را انتخاب کن.</p><button class="go">باشه</button>`, async () => { box.remove(); box = null }); return 'cancelled' } if (!bip) return 'unavailable'; const e = bip; bip = null; e.prompt(); const { outcome } = await e.userChoice; return outcome === 'accepted' ? 'installed' : 'cancelled' } };
window.claude = { use: async n => n === 'desktop' ? { install } : (await once)?.[n] ?? null };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------- first run and sign-in ---------- */
const CSS = `:host{all:initial}.w{position:fixed;inset:0;z-index:99;background:#0b5d73;display:grid;place-items:center;overflow:auto;font:16px/1.8 Figtree,Vazirmatn,Tahoma,sans-serif;color:#0b2b36;direction:rtl;padding:16px}form{background:#fff;border-radius:22px;padding:26px;width:min(440px,100%);box-sizing:border-box;display:grid;gap:12px}h1{margin:0;font-size:26px}p{margin:0}label{display:grid;gap:4px;font-weight:600}input{font:inherit;direction:ltr;padding:9px 12px;border:2px solid #c3dfe2;border-radius:12px;min-width:0;width:100%;box-sizing:border-box;background:#fff;color:#0b2b36}button{font:inherit;font-weight:600;min-height:44px;border:0;border-radius:12px;background:#e3f3f4;color:#0b2b36;cursor:pointer;padding:6px 14px}.go{background:#ffd84a}:focus-visible{outline:3px solid #c9432a}.e{color:#a52f19;min-height:1.8em}.r{display:flex;gap:8px;flex-wrap:wrap}.r button{flex:1}button:disabled{opacity:.5}`;
function screen(html, act) { if (!box) { box = document.createElement('div'); box.attachShadow({ mode: 'open' }); document.documentElement.append(box) } const s = box.shadowRoot; s.innerHTML = `<style>${CSS}</style><div class="w"><form novalidate>${html}<p class="e" role="alert"></p></form></div>`; const f = s.querySelector('form'), e = s.querySelector('.e'), go = async k => { const bs = [...f.querySelectorAll('button')]; bs.forEach(b => b.disabled = true); e.textContent = ''; try { await act(k, n => s.getElementById(n)?.value.trim() || '', t => e.textContent = t) } catch { e.textContent = 'وصل نشد. اینترنت و نشانی پروژه را بررسی کن.' } bs.forEach(b => b.disabled = false) }; f.onsubmit = x => { x.preventDefault(); go('ok') }; f.querySelectorAll('[data-k]').forEach(b => b.onclick = () => go(b.dataset.k)); f.querySelector('input')?.focus() }
const close = c => { box?.remove(); box = null; done(c) };
const here = location.origin + location.pathname;
function login(sb) { screen(`<h1>ورود به Parliamo</h1><p>پیشرفتت در حساب خودت ذخیره می‌شود.</p><label>ایمیل<input id="m" type="email" autocomplete="username"></label><label>رمز عبور<input id="p" type="password" autocomplete="current-password"></label><button class="go">ورود</button><div class="r"><button type="button" data-k="up">ساختن حساب</button><button type="button" data-k="link">رمزم یادم نیست</button></div><button type="button" data-k="skip">فعلاً بدون حساب (بدون هوش مصنوعی)</button>`, async (a, v, say) => {
  if (a === 'skip') return close(null); const email = v('m'), password = v('p');
  if (a === 'link') { if (!email) return say('اول ایمیلت را بنویس.'); const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: here } }); return say(error ? 'لینک فرستاده نشد. ایمیل را بررسی کن یا کمی بعد امتحان کن.' : 'لینک ورود به ایمیلت فرستاده شد.') } if (!email || password.length < 6) return say('ایمیل و رمز دست‌کم ۶ حرفی را وارد کن.');
  if (a === 'up') { const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: here } }); if (error) return say(error.status === 429 ? 'تعداد درخواست‌ها زیاد شد؛ کمی بعد امتحان کن.' : 'حساب ساخته نشد: ' + error.message); if (!data.session) return say('ایمیل تأیید برایت فرستاده شد. لینکش را باز کن، بعد همین‌جا وارد شو.'); return close({ sb, cfg, user: data.user }) }
  const { data, error } = await sb.auth.signInWithPassword({ email, password }); if (error) return say(error.code === 'email_not_confirmed' ? 'اول لینک تأیید داخل ایمیلت را باز کن.' : error.code === 'invalid_credentials' ? 'ایمیل یا رمز درست نیست.' : 'ورود انجام نشد: ' + error.message); close({ sb, cfg, user: data.user }) }) }
(async () => { if (!window.supabase) return close(null); const sb = supabase.createClient(cfg.url, cfg.key); window.parliamoSignOut = async () => { await sb.auth.signOut({ scope: 'local' }); ['p', 'w', 'e', 'g', 'c', 'r'].forEach(k => localStorage.removeItem('parl-' + k)); location.reload() }; const { data } = await sb.auth.getSession(); data.session ? close({ sb, cfg, user: data.session.user }) : login(sb) })();
}

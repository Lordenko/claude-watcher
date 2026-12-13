// 2D panel: sessions grouped by state, what every agent does, the action log, replies, permissions and questions.
import type { Snapshot } from '../../src/shared/types';

const $ = (s: string): any => document.querySelector(s);
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const ENTRY = { 'claude-desktop': 'Застосунок Claude', cli: 'Термінал', 'claude-vscode': 'VS Code', 'sdk-cli': 'Headless', 'sdk-ts': 'Agent SDK', 'sdk-py': 'Agent SDK' };
const CATS = [['read', 'читання / пошук'], ['edit', 'редагування'], ['run', 'команди'], ['web', 'веб / браузер'], ['agent', 'запуск субагента'], ['other', 'інше'], ['think', 'думає'], ['text', 'пише'], ['prompt', 'твоє повідомлення']];

const TOKEN = (document.querySelector('meta[name="monitor-token"]') as HTMLMetaElement | null)?.content || '';
let data: Snapshot | null = null, WIN = 60 * 60e3; // журнал і завершені субагенти: остання година
const urlSel = new URLSearchParams(location.search).get('s');
if (urlSel) { localStorage.setItem('cm.sel', urlSel); history.replaceState(null, '', location.pathname); }
let selId = urlSel || localStorage.getItem('cm.sel') || null, selAgent = 'main', selEv = null; // selEv = { sid, i }
const detailCache = new Map();

function el(tag: string, cls?: string | null, text?: unknown): any { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; }
function family(m: string | null | undefined): string { m = (m || '').toLowerCase(); return ['opus', 'sonnet', 'haiku', 'fable'].find(f => m.includes(f)) || 'unknown'; }
const mvar = (m: string | null | undefined): string => `var(--${family(m)})`;
const mname = (m: string | null | undefined): string => m ? m.replace(/^claude-/, '') : 'модель ?';
function ago(t: number | null | undefined): string { if (!t) return ''; const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? s + ' с' : s < 3600 ? Math.round(s / 60) + ' хв' : Math.round(s / 3600) + ' год'; }
function dur(ms: number): string { const s = Math.round(ms / 1000); return s < 60 ? s + ' с' : s < 3600 ? Math.floor(s / 60) + ' хв ' + (s % 60) + ' с' : Math.floor(s / 3600) + ' год ' + Math.floor(s % 3600 / 60) + ' хв'; }
function clock(t: number): string { return new Date(t).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
function kfmt(n: number): string { return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n || 0); }
function effortBars(e: string | null | undefined): any { const w = el('span', 'eff'); const n = EFFORTS.indexOf(e) + 1; for (let i = 1; i <= 5; i++) w.append(el('i', i <= n ? 'f' : '')); w.title = 'effort: ' + (e || '?'); return w; }
function modelTag(m: string | null | undefined): any { const s = el('span', 'mdl', mname(m)); s.style.color = mvar(m); return s; }
function stateOf(s: any): string { const h = s.hooks; if (s.live && h && h.perm) return 'perm'; if (s.live && h && h.ask) return 'ask'; if (h && h.awaiting) return 'wait'; return s.busy ? 'busy' : s.live ? 'wait' : 'gone'; }
const STATE_TXT = { perm: 'чекає дозволу', ask: 'ставить запитання', busy: 'працює', wait: 'чекає на тебе', gone: 'процес завершено' };
function actionText(a: any): string { return a && a.action ? a.action.tool + (a.action.detail ? ' · ' + a.action.detail : '') : ''; }
function orderSubs(subs: any[], parent: string, depth: number, out: any[]): any[] { for (const x of subs.filter(s => s.parent === parent)) { out.push([x, depth]); orderSubs(subs, x.id, depth + 1, out); } return out; }
function agentsOf(s: any): any[] { return [['main', s.main, 0, 'Основний агент'], ...orderSubs(s.subagents, 'main', 1, []).map(([x, d]) => [x.id, x, d, x.type])]; }
function findSession(id: string | null): any { return data && data.sessions.find(s => s.id === id); }

// ---------- sidebar ----------
function renderSide() {
  const S = $('#side'); const top = S.scrollTop; S.replaceChildren();
  const ss = data.sessions;
  const groups: [string, string, string, any[]][] = [
    ['perm', 'Чекає дозволу', 'Claude просить підтвердити дію', ss.filter(s => stateOf(s) === 'perm')],
    ['ask', 'Ставить запитання', 'Claude чекає на твій вибір', ss.filter(s => stateOf(s) === 'ask')],
    ['wait', 'Чекає на тебе', 'Claude закінчив і чекає на повідомлення', ss.filter(s => stateOf(s) === 'wait')],
    ['busy', 'Працює', '', ss.filter(s => stateOf(s) === 'busy')],
    ['gone', 'Нещодавні', 'процес уже закрито', ss.filter(s => stateOf(s) === 'gone')],
  ];
  if (!ss.length) { S.append(el('div', 'empty', 'Сесій Claude Code поки немає.')); return; }
  for (const [k, title, hint, list] of groups) {
    if (!list.length) continue;
    const g = el('div', 'grp ' + k); g.append(el('span', null, title), el('span', 'cnt', list.length)); if (hint) g.append(el('span', 'hint', hint)); S.append(g);
    list.sort((a, b) => (b.main.lastAt || 0) - (a.main.lastAt || 0));
    for (const s of list) {
      const it = el('div', 'item' + (s.id === selId ? ' sel' : '') + (k === 'wait' ? ' waiting' : '') + (k === 'perm' ? ' permwait' : '') + (k === 'ask' ? ' askwait' : ''));
      it.onclick = () => select(s.id);
      const r1 = el('div', 'r1'); r1.append(el('span', 'dot ' + k), el('span', 'nm', s.name), el('span', 'tm', ago(s.main.lastAt))); it.append(r1);
      it.append(el('div', 'r2', [s.project, ENTRY[s.entrypoint] || s.entrypoint].filter(Boolean).join(' · ')));
      const r3 = el('div', 'r3'); r3.append(modelTag(s.main.model), effortBars(s.main.effort));
      const run = s.subagents.filter(x => x.running).length;
      if (s.subagents.length) r3.append(el('span', 'subs' + (run ? ' on' : ''), run ? `субагентів: ${run}` : `субагентів: ${s.subagents.length} (готово)`));
      it.append(r3);
      if (k === 'busy' && s.main.action) it.append(el('div', 'r4', actionText(s.main)));
      if (k === 'ask') it.append(el('div', 'r4', 'запитання: ' + ((s.hooks.ask.questions[0] || {}).question || '')));
      if (k === 'perm') it.append(el('div', 'r4', 'дозвіл: ' + ((s.hooks.perm.tool || '') + ' ' + (s.hooks.perm.input || s.hooks.perm.message || '')).trim()));
      if (s.hooks && s.hooks.awaiting) it.append(el('div', 'r4', 'чекає на відповідь з панелі'));
      S.append(it);
    }
  }
  S.scrollTop = top;
}

// ---------- center ----------
function renderCenter() {
  const C = $('#cbody'); const feedTop = C.querySelector('.feed')?.scrollTop || 0; C.replaceChildren();
  const SH = $('#sh'); SH.replaceChildren();
  const s = findSession(selId);
  if (!s) { C.append(el('div', 'empty', 'Вибери сесію ліворуч.')); return; }
  const now = Date.now(), from = now - WIN, st = stateOf(s);

  const sh = el('div', 'sh'); const hb = el('div'); hb.append(el('h2', null, s.name));
  const ch = el('div', 'chips');
  const chip = (t: string, c?: string) => ch.append(el('span', 'chip' + (c ? ' ' + c : ''), t));
  chip(STATE_TXT[st], st);
  chip(s.project + ' · ' + (ENTRY[s.entrypoint] || s.entrypoint));
  if (s.startedAt) chip('запущено ' + ago(s.startedAt) + ' тому');
  if (s.main.ctx) chip('контекст ' + kfmt(s.main.ctx) + ' токенів');
  const outTok = s.main.tokens + s.subagents.reduce((n, x) => n + (x.tokens || 0), 0);
  if (outTok) chip('згенеровано ' + kfmt(outTok) + ' токенів');
  hb.append(ch); sh.append(hb); SH.append(sh);

  // what every agent is doing now
  const card = el('div', 'card');
  const h = el('div', 'cardh'); h.append(el('b', null, 'Що зараз роблять агенти'), el('span', null, 'клацни рядок, щоб побачити деталі праворуч')); card.append(h);
  const g = el('div', 'gantt');
  const showDone = $('#showDone').checked;
  const POINT = ['think', 'text', 'prompt'];
  for (const [key, a, depth, title] of agentsOf(s)) {
    const running = key === 'main' ? s.busy : a.running;
    if (key !== 'main' && !running && !showDone) continue;
    if (key !== 'main' && !running && (a.lastAt || 0) < from) continue;
    const isSel = selAgent === key && !selEv;
    const gl = el('div', 'gl' + (depth ? ' sub' : '') + (key !== 'main' && !running ? ' done' : '') + (isSel ? ' sel' : ''));
    gl.style.setProperty('--mc', mvar(a.model));
    if (depth) { gl.style.paddingLeft = (10 + depth * 16) + 'px'; gl.style.setProperty('--x', (10 + (depth - 1) * 16 + 4) + 'px'); }
    const pick = () => { selAgent = key; selEv = null; renderAll(); showDetails(); };
    gl.onclick = pick;
    const ra = el('div', 'a'); ra.append(el('span', 'node' + (running ? ' run' : '')));
    const n = el('span', 'n', title); if (a.description) n.append(el('small', null, ' · ' + a.description)); n.title = n.textContent; ra.append(n);
    const rb = el('div', 'b'); rb.append(modelTag(a.model), effortBars(a.effort), el('span', null, a.effort || '?'));
    gl.append(ra, rb); g.append(gl);

    // right cell: state + current action as text
    const cell = el('div', 'doing' + (key !== 'main' && !running ? ' done' : '') + (isSel ? ' sel' : ''));
    cell.onclick = pick;
    const last = [...a.events].reverse().find(e => e.c !== 'prompt');
    const st = el('div', 'st');
    let stateTxt, stateCls, timing = '';
    if (key === 'main') { const k = stateOf(s); stateTxt = STATE_TXT[k]; stateCls = k; }
    else { stateTxt = running ? 'працює' : 'завершено'; stateCls = running ? 'busy' : ''; }
    if (running && last && last.e == null && !POINT.includes(last.c)) timing = 'дія триває ' + dur(now - last.s);
    else if (running && a.actionAt) timing = 'почав ' + ago(a.actionAt) + ' тому';
    else if (!running && key !== 'main' && a.firstAt && a.lastAt) timing = 'працював ' + dur(a.lastAt - a.firstAt) + ', завершив ' + ago(a.lastAt) + ' тому';
    else if (a.lastAt) timing = 'остання дія ' + ago(a.lastAt) + ' тому';
    st.append(el('span', 'chip ' + stateCls, stateTxt));
    if (timing) st.append(el('span', null, timing));
    cell.append(st);
    const w = el('div', 'w');
    let chip, text, cat;
    if (key === 'main' && stateOf(s) === 'ask') { chip = 'запитання'; text = s.hooks.ask.questions.map(q => q.question).join(' · '); cat = 'read'; }
    else if (key === 'main' && stateOf(s) === 'perm') { chip = 'дозвіл'; text = ((s.hooks.perm.tool || '') + ' ' + (s.hooks.perm.input || s.hooks.perm.message || '')).trim(); cat = 'err'; }
    else if (a.action) { chip = a.action.tool; text = a.action.detail || ''; cat = last ? last.c : 'other'; }
    else { chip = running ? 'старт' : '—'; text = running ? 'запускається…' : ''; cat = 'other'; }
    if (chip === 'SubagentHandback') { chip = 'здав звіт'; text = ''; cat = 'text'; }
    const cb = el('b', null, (running ? '' : 'остання: ') + chip);
    cb.style.background = cat === 'err' ? 'var(--err)' : `var(--c-${cat})`;
    if (['think', 'other', 'agent'].includes(cat)) cb.style.color = 'var(--text)';
    if (cat === 'prompt') cb.style.color = 'var(--bg)';
    if (last && a.action) cb.onclick = (ev) => { ev.stopPropagation(); selectEvent(s.id, key, last.i); };
    const tx = el('span', null, text); tx.title = text;
    w.append(cb, tx); cell.append(w);
    g.append(cell);
  }
  card.append(g);

  // model share in this session, % of generated tokens
  const by = new Map();
  for (const a of [s.main, ...s.subagents]) for (const [m, n] of Object.entries(a.byModel || {})) if (n) by.set(m, (by.get(m) || 0) + n);
  const total = [...by.values()].reduce((x, y) => x + y, 0);
  const mr = el('div', 'mixrow');
  if (!total) mr.append(el('span', null, 'Моделі в цій сесії: даних ще немає'));
  else {
    const rows = [...by.entries()].sort((x, y) => y[1] - x[1]);
    mr.title = 'Частка за згенерованими токенами (основний агент і субагенти цієї сесії)\n' + rows.map(([m, n]) => `${mname(m)}: ${kfmt(n)} токенів`).join('\n');
    mr.append(el('span', null, 'Моделі в цій сесії:'));
    const bar = el('div', 'mixbar');
    for (const [m, n] of rows) { const sp = el('span'); sp.style.width = (n / total * 100) + '%'; sp.style.background = mvar(m); bar.append(sp); }
    mr.append(bar);
    const txt = el('div', 'mixtxt');
    for (const [m, n] of rows) { const pct = n / total * 100; const t = el('span'); const b = el('b', null, mname(m)); b.style.color = mvar(m); t.append(b, document.createTextNode(' ' + (pct < 1 ? '<1' : Math.round(pct)) + '%')); txt.append(t); }
    mr.append(txt);
    mr.append(el('span', null, '(за згенерованими токенами)'));
  }
  card.append(mr);
  C.append(card);

  // feed
  const fc = el('div', 'card');
  const fh = el('div', 'cardh'); fh.append(el('b', null, 'Журнал дій'), el('span', null, 'найновіші зверху · поки курсор над журналом, він не оновлюється')); fc.append(fh);
  const feed = el('div', 'feed');
  const rows = [];
  for (const [key, a, , title] of agentsOf(s)) for (const e of a.events) if ((e.e ?? now) >= from) rows.push([key, a, title, e]);
  rows.sort((x, y) => y[3].s - x[3].s);
  if (!rows.length) feed.append(el('div', 'empty', 'За вибраний проміжок дій не було.'));
  for (const [key, a, title, e] of rows.slice(0, 250)) {
    const r = el('div', 'fr' + (selEv && selEv.i === e.i ? ' sel' : ''));
    r.onclick = () => selectEvent(s.id, key, e.i);
    r.append(el('span', 't', clock(e.s)));
    const ag = el('span', 'ag'); const dot = el('i'); dot.style.background = mvar(a.model); ag.append(dot, document.createTextNode(title)); r.append(ag);
    const w = el('span', 'w'); const tb = el('b', null, e.t); tb.style.background = `var(--c-${e.c})`; if (['think', 'other', 'agent'].includes(e.c)) tb.style.color = 'var(--text)'; if (e.c === 'prompt') tb.style.color = 'var(--bg)';
    w.append(tb, document.createTextNode(e.d || '')); w.title = e.d || ''; r.append(w);
    const isPoint = ['think', 'text', 'prompt'].includes(e.c);
    r.append(el('span', 'd' + (e.e == null && !isPoint ? ' open' : '') + (e.x ? ' err' : ''), isPoint ? '' : e.e == null ? 'триває' : e.x ? 'помилка' : dur(e.e - e.s)));
    feed.append(r);
  }
  fc.append(feed); C.append(fc);
  feed.scrollTop = feedTop;
}

function ticks(from: number, now: number): number[] { const step = WIN <= 5 * 60e3 ? 60e3 : WIN <= 15 * 60e3 ? 3 * 60e3 : 10 * 60e3; const out = []; for (let t = Math.ceil(from / step) * step; t < now; t += step) out.push(t); return out; }
function axis(now: number, from: number): any {
  const ax = el('div', 'axis');
  for (const t of ticks(from, now)) { if (now - t < WIN / 12) continue; const s = el('span', null, '−' + Math.round((now - t) / 60e3) + ' хв'); s.style.left = ((t - from) / WIN * 100) + '%'; ax.append(s); }
  const n = el('span', 'now', 'зараз'); n.style.left = '100%'; ax.append(n);
  return ax;
}


// ---------- control box: replies and permissions (kept between re-renders) ----------
const drafts = new Map();
let ctlFor = null, ctlKey = '', ctlErr = '';
const C2: Record<string, any> = { box: $('#ctl') };
(function buildCtl() {
  const b = C2.box;
  C2.ask = el('div'); b.append(C2.ask);
  C2.perm = el('div'); b.append(C2.perm);
  const lab = el('div', 'sec', 'Відповісти Claude'); lab.style.marginTop = '0'; b.append(lab);
  C2.ta = el('textarea'); C2.ta.placeholder = 'Напиши повідомлення для цієї сесії'; b.append(C2.ta);
  C2.ta.addEventListener('input', () => { if (ctlFor) drafts.set(ctlFor, C2.ta.value); });
  C2.ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); });
  const row = el('div', 'crow');
  C2.send = el('button', 'b1', 'Надіслати'); C2.send.onclick = send;
  const tl = el('label', 'tog'); C2.ctlBox = el('input'); C2.ctlBox.type = 'checkbox'; tl.append(C2.ctlBox, document.createTextNode('Керувати з панелі'));
  tl.title = 'Після кожного ходу Claude чекатиме відповіді тут до 10 хв. Запити дозволів приходитимуть сюди (до 2 хв), а запитання Claude — до 3 хв';
  C2.ctlBox.onchange = () => act({ action: 'control', on: C2.ctlBox.checked });
  C2.stat = el('span', 'cstat');
  row.append(C2.send, tl, C2.stat); b.append(row);
  C2.err = el('div', 'cerr'); b.append(C2.err);
  C2.inbox = el('div', 'inbox'); b.append(C2.inbox);
})();

async function act(body: Record<string, unknown>): Promise<any> {
  try {
    const r = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Monitor-Token': TOKEN }, body: JSON.stringify({ sid: selId, ...body }) });
    const j = await r.json(); ctlErr = j.ok ? '' : (j.error || 'Не вдалося'); ctlKey = ''; return j;
  } catch { ctlErr = 'Сервер панелі недоступний'; ctlKey = ''; return { ok: false }; }
}
async function send() {
  const text = C2.ta.value.trim(); if (!text) { ctlErr = 'Спершу напиши повідомлення'; ctlKey = ''; renderCtl(); return; }
  const j = await act({ action: 'reply', text });
  if (j.ok) { C2.ta.value = ''; drafts.delete(selId); }
  renderCtl();
}

function renderCtl() {
  const s = findSession(selId);
  const b = C2.box;
  if (!s || !s.live) { b.classList.add('hidden'); ctlFor = selId; return; }
  b.classList.remove('hidden');
  if (ctlFor !== selId) { ctlFor = selId; C2.ta.value = drafts.get(selId) || ''; ctlErr = ''; ctlKey = ''; }
  const h = s.hooks;
  if (h && h.ask && C2.ask.dataset.id === String(h.ask.id) && C2.ask.contains(document.activeElement)) return; // don't disturb typing
  const k = JSON.stringify([selId, h, s.busy, ctlErr, Math.floor(Date.now() / 30000)]);
  if (k === ctlKey) return; ctlKey = k;
  C2.err.textContent = ctlErr;
  C2.perm.replaceChildren(); C2.ask.replaceChildren();
  if (!h) {
    C2.ta.disabled = true; C2.send.disabled = true; C2.ctlBox.disabled = true; C2.ctlBox.checked = false;
    C2.stat.textContent = 'Хуки ще не бачили цю сесію. Відповідати можна в сесіях, які запустились (або щось зробили) після встановлення хуків.';
    C2.stat.className = 'cstat'; C2.inbox.replaceChildren(); return;
  }
  C2.ta.disabled = false; C2.send.disabled = false; C2.ctlBox.disabled = false; C2.ctlBox.checked = !!h.control;
  if (h.ask) renderAsk(h.ask);
  if (h.perm) {
    const p = el('div', 'perm');
    p.append(el('h4', null, 'Claude просить дозвіл' + (h.perm.tool ? ': ' + h.perm.tool : '') + (h.perm.agent ? ' (субагент ' + h.perm.agent + ')' : '')));
    if (h.perm.input || h.perm.message) p.append(el('pre', null, h.perm.input || h.perm.message));
    const a = el('div', 'acts');
    if (h.perm.waiting) {
      const y = el('button', 'b1', 'Дозволити'); y.onclick = async () => { await act({ action: 'permission', id: h.perm.id, decision: 'allow' }); renderCtl(); };
      const n = el('button', 'b2', 'Відхилити'); n.onclick = async () => { await act({ action: 'permission', id: h.perm.id, decision: 'deny' }); renderCtl(); };
      a.append(y, n, el('span', 'cstat', 'Запит чекає тут до 2 хв, потім з’явиться в самій сесії.'));
    } else a.append(el('span', 'cstat', 'Цей запит видно лише в самій сесії. Увімкни «Керувати з панелі», щоб наступні запити приходили сюди.'));
    p.append(a); C2.perm.append(p);
  }
  let st, hot = false;
  if (h.awaiting) { st = 'Claude закінчив хід і чекає на твою відповідь тут (ще ' + Math.max(0, Math.ceil((h.awaiting + 600000 - Date.now()) / 60000)) + ' хв).'; hot = true; }
  else if (s.busy) st = 'Claude працює. Повідомлення буде доставлено, щойно він завершить поточний хід.';
  else if (h.control) st = 'Сесія простоює. Повідомлення буде доставлено після наступного ходу Claude; відтоді він чекатиме відповідей тут.';
  else st = 'Сесія простоює. Звідси повідомлення дійде лише після наступного ходу Claude. Увімкни «Керувати з панелі», щоб Claude чекав відповіді тут.';
  C2.stat.textContent = st; C2.stat.className = 'cstat' + (hot ? ' hot' : '');
  C2.inbox.replaceChildren();
  for (const m of h.inbox) {
    const d = el('div'); d.append(el('span', null, 'У черзі: ' + m.text));
    const x = el('a', null, 'скасувати'); x.onclick = async () => { await act({ action: 'cancel', id: m.id }); renderCtl(); };
    d.append(x); C2.inbox.append(d);
  }
}


// ---------- Claude's questions (AskUserQuestion) ----------
const askSel = new Map(); // ask id -> [{ sel: Set(labels), other: '' }]
function renderAsk(ask: any): void {
  if (!askSel.has(ask.id)) askSel.set(ask.id, ask.questions.map(() => ({ sel: new Set(), other: '' })));
  const st = askSel.get(ask.id);
  const box = el('div', 'askc');
  box.append(el('h4', null, ask.questions.length > 1 ? `Claude ставить ${ask.questions.length} запитання` : 'Claude ставить запитання' + (ask.agent ? ' (субагент ' + ask.agent + ')' : '')));
  ask.questions.forEach((q, qi) => {
    const wrap = el('div', 'askq');
    const head = el('div');
    if (q.header) head.append(el('span', 'qh', q.header));
    head.append(el('span', 'qt', q.question || ''));
    if (q.multiSelect) head.append(el('span', 'qm', 'можна кілька'));
    wrap.append(head);
    for (const o of q.options || []) {
      const lab = el('label', 'opt');
      const inp = el('input'); inp.type = q.multiSelect ? 'checkbox' : 'radio'; inp.name = `ask-${ask.id}-${qi}`;
      inp.checked = st[qi].sel.has(o.label); inp.disabled = !ask.waiting;
      inp.onchange = () => { if (!q.multiSelect) st[qi].sel.clear(); if (inp.checked) st[qi].sel.add(o.label); else st[qi].sel.delete(o.label); };
      const t = el('div'); t.append(el('div', 'ol', o.label)); if (o.description) t.append(el('div', 'od', o.description));
      lab.append(inp, t); wrap.append(lab);
    }
    const oth = el('div', 'other'); const oi = el('input'); oi.placeholder = 'Свій варіант'; oi.value = st[qi].other; oi.disabled = !ask.waiting;
    oi.oninput = () => { st[qi].other = oi.value; };
    oth.append(el('span', null, 'Інше:'), oi); wrap.append(oth);
    box.append(wrap);
  });
  const acts = el('div', 'acts');
  if (ask.waiting) {
    const go = el('button', 'b1', 'Відповісти');
    go.onclick = async () => {
      const answers = {};
      ask.questions.forEach((q, qi) => {
        const parts = (q.options || []).map(o => o.label).filter(l => st[qi].sel.has(l));
        if (st[qi].other.trim()) parts.push(st[qi].other.trim());
        if (parts.length) answers[q.question] = parts.join(', ');
      });
      if (!Object.keys(answers).length) { ctlErr = 'Обери варіант або напиши свій'; ctlKey = ''; renderCtl(); return; }
      const j = await act({ action: 'answer', id: ask.id, answers });
      if (j.ok) askSel.delete(ask.id);
      renderCtl();
    };
    acts.append(go, el('span', 'cstat', 'Claude чекає відповіді тут до 3 хв, потім запитання з’явиться в самій сесії.'));
  } else acts.append(el('span', 'cstat', 'На це запитання можна відповісти лише в самій сесії. Увімкни «Керувати з панелі», щоб наступні запитання приходили сюди.'));
  box.append(acts);
  C2.ask.append(box); C2.ask.dataset.id = String(ask.id);
}

// ---------- right panel ----------
let rightKey = '';
function renderRight(force?: boolean): any {
  const R = $('#right');
  const s = findSession(selId);
  if (!s) { R.replaceChildren(el('div', 'empty', 'Тут будуть деталі агента або дії.')); rightKey = ''; return; }
  if (selEv) return renderEvent(R, s, force);
  const ag = agentsOf(s).find(x => x[0] === selAgent) || agentsOf(s)[0];
  const [key, a, , title] = ag;
  const running = key === 'main' ? s.busy : a.running;
  const k = JSON.stringify([s.id, key, a.model, a.effort, a.action, a.tokens, a.ctx, running, a.lastAt, s.subagents.length]);
  if (k === rightKey && !force) return; rightKey = k;
  R.replaceChildren();
  R.append(el('h3', null, title));
  if (a.description) R.append(el('div', 'muted', a.description));
  const kv = el('div', 'kv'); const row = (l, v) => { kv.append(el('span', null, l)); const c = el('span'); if (v instanceof Node) c.append(v); else c.textContent = v; kv.append(c); };
  row('Стан', running ? 'працює' : key === 'main' ? STATE_TXT[stateOf(s)] : 'завершено');
  row('Модель', modelTag(a.model));
  const ef = el('span'); ef.append(effortBars(a.effort), document.createTextNode(' ' + (a.effort || '?'))); row('Effort', ef);
  if (a.firstAt) row('Почав', clock(a.firstAt) + ' (' + ago(a.firstAt) + ' тому)');
  if (a.firstAt && a.lastAt) row('Тривалість', dur((running ? Date.now() : a.lastAt) - a.firstAt));
  row('Згенеровано', kfmt(a.tokens) + ' токенів');
  if (a.ctx) row('Контекст', kfmt(a.ctx) + ' токенів');
  row('Дій', String(a.events.filter(e => !['think', 'text', 'prompt'].includes(e.c)).length) + ' за годину');
  R.append(kv);
  R.append(el('div', 'sec', running ? 'Робить зараз' : 'Остання дія'));
  R.append(el('pre', null, actionText(a) || '—'));
  if (key === 'main') {
    const subs = s.subagents;
    if (subs.length) {
      R.append(el('div', 'sec', 'Субагенти'));
      for (const [x, d] of orderSubs(subs, 'main', 1, [])) {
        const it = el('div', 'item'); it.style.margin = '2px 0'; it.style.paddingLeft = (10 + (d - 1) * 14) + 'px';
        it.onclick = () => { selAgent = x.id; selEv = null; renderAll(); };
        const r1 = el('div', 'r1'); r1.append(el('span', 'dot' + (x.running ? ' busy' : '')), el('span', 'nm', x.type + (x.description ? ' · ' + x.description : '')));
        const r3 = el('div', 'r3'); r3.append(modelTag(x.model), effortBars(x.effort), el('span', 'muted', x.running ? 'працює' : 'завершено'));
        it.append(r1, r3); R.append(it);
      }
    }
    if (s.lastPrompt) { R.append(el('div', 'sec', 'Останнє твоє повідомлення')); R.append(el('pre', null, s.lastPrompt)); }
    R.append(el('div', 'sec', 'Папка')); R.append(el('pre', null, s.cwd));
  }
  R.append(el('p', 'muted', 'Клацни блок на діаграмі або рядок у журналі, щоб побачити повну команду й результат.'));
}

function findEvent(s: any, i: number): any { for (const [key, a, , title] of agentsOf(s)) { const e = a.events.find(x => x.i === i); if (e) return { key, a, title, e }; } return null; }

async function renderEvent(R: any, s: any, force?: boolean): Promise<void> {
  const f = findEvent(s, selEv.i);
  if (!f) { selEv = null; return renderRight(true); }
  const { a, title, e } = f;
  let d = detailCache.get(e.i);
  const stale = !d || (d.open && e.e != null);
  const k = JSON.stringify([e.i, e.e, !!d, stale]);
  if (k === rightKey && !force) return; rightKey = k;
  if (stale && !d?.loading) {
    detailCache.set(e.i, { ...(d || {}), loading: true });
    fetch(`/api/event?sid=${encodeURIComponent(s.id)}&i=${e.i}`).then(r => r.json()).then(j => { detailCache.set(e.i, { ...j, open: e.e == null }); rightKey = ''; renderRight(); }).catch(() => detailCache.delete(e.i));
  }
  d = detailCache.get(e.i) || {};
  R.replaceChildren();
  const back = el('span', 'back', '← до агента'); back.onclick = () => { selEv = null; renderAll(); }; R.append(back);
  R.append(el('h3', null, e.t));
  const kv = el('div', 'kv'); const row = (l, v) => { kv.append(el('span', null, l)); const c = el('span'); if (v instanceof Node) c.append(v); else c.textContent = v; kv.append(c); };
  const who = el('span'); who.append(document.createTextNode(title + ' · '), modelTag(a.model)); row('Агент', who);
  row('Початок', clock(e.s));
  const point = ['think', 'text', 'prompt'].includes(e.c);
  if (!point) row('Тривалість', e.e == null ? 'триває ' + dur(Date.now() - e.s) : dur(e.e - e.s));
  if (!point) row('Результат', e.e == null ? 'ще виконується' : e.x ? 'помилка' : 'успішно');
  R.append(kv);
  const label = { think: 'Думки', text: 'Текст відповіді', prompt: 'Повідомлення' }[e.c] || 'Вхідні дані';
  R.append(el('div', 'sec', label));
  R.append(el('pre', null, d.loading && !d.full ? 'завантаження…' : (d.full || e.d || '—')));
  if (!point) {
    R.append(el('div', 'sec', 'Результат'));
    R.append(el('pre', e.x ? 'err' : '', e.e == null ? 'ще виконується…' : d.loading && d.out == null ? 'завантаження…' : (d.out || '(порожньо)')));
  }
}

// ---------- selection ----------
const isPhone = () => matchMedia('(max-width:760px)').matches;
function select(id: string): void { selId = id; selAgent = 'main'; selEv = null; localStorage.setItem('cm.sel', id); document.body.classList.add('m-detail'); renderAll(); if (isPhone()) scrollTo(0, 0); }
$('#mback').onclick = () => { document.body.classList.remove('m-detail'); scrollTo(0, 0); };
if (urlSel) document.body.classList.add('m-detail');
function showDetails() { if (isPhone()) $('#right').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
function selectEvent(sid: string, agentKey: string, i: number): void { selEv = { sid, i }; selAgent = agentKey; renderAll(); showDetails(); }

function renderKpi() {
  const ss = data.sessions, K = $('#kpi'); K.replaceChildren();
  const add = (n, l) => { const s = el('span'); s.append(el('b', null, n), document.createTextNode(l)); K.append(s); };
  add(ss.filter(s => s.live).length, 'запущено');
  add(ss.filter(s => s.busy).length, 'працюють');
  add(ss.filter(s => stateOf(s) === 'perm').length, 'чекають дозволу');
  add(ss.filter(s => stateOf(s) === 'ask').length, 'ставлять запитання');
  add(ss.filter(s => stateOf(s) === 'wait').length, 'чекають на тебе');
  add(ss.reduce((n, s) => n + s.subagents.filter(x => x.running).length, 0), 'субагентів у роботі');
  renderLimits();
  const urgent = ss.filter(s => ['perm', 'ask'].includes(stateOf(s))).length;
  document.title = (urgent ? `(${urgent}) ` : '') + 'Claude Monitor';
}

function untilText(t: number): string {
  const m = Math.max(0, Math.round((t - Date.now()) / 60000));
  if (m < 60) return `через ${m} хв`;
  const h = Math.floor(m / 60);
  if (h < 24) return `через ${h} год ${m % 60} хв`;
  return `через ${Math.floor(h / 24)} д ${h % 24} год`;
}
function resetLabel(t: number, long: boolean): string {
  const d = new Date(t);
  const time = d.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  return long ? d.toLocaleDateString('uk-UA', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + time : time;
}
function renderLimits() {
  const L = $('#limits'); L.replaceChildren();
  const lim = data && data.limits;
  if (!lim || (!lim.fiveHour && !lim.sevenDay)) {
    const n = el('span', 'none', 'Ліміти: ще немає даних');
    n.title = 'Ліміти приходять зі статус-рядка Claude Code після першої відповіді Claude в сесії. Потрібні встановлені хуки (npm run hooks:install).';
    L.append(n); return;
  }
  const one = (label, w, long) => {
    if (!w) return;
    const box = el('span', 'lim');
    const pct = Math.max(0, Math.min(100, w.used));
    const lvl = pct >= 85 ? ' hi' : pct >= 60 ? ' mid' : '';
    const tr = el('span', 'track'); const f = el('span', 'fill' + lvl); f.style.width = pct + '%'; f.style.display = 'block'; tr.append(f);
    box.append(el('span', 'lb', label), tr, el('span', 'pc' + lvl, Math.round(pct) + '%'));
    if (w.resetsAt) box.append(el('span', null, untilText(w.resetsAt)));
    else if (w.reset) box.append(el('span', null, 'вже скинуто'));
    const extra = long && lim.extra && lim.extra.length ? '\n' + lim.extra.map(x => `${x.label}: ${Math.round(x.used)}%`).join('\n') : '';
    box.title = `${label}: використано ${pct.toFixed(1)}%` + (w.resetsAt ? `\nСкидання: ${resetLabel(w.resetsAt, true)}` : '') + extra + `\nДані оновлено ${ago(lim.at)} тому` + (lim.source === 'app' ? ' (із застосунку Claude)' : ' (зі статус-рядка)') + (lim.plan ? `\nПлан: ${lim.plan}` : '');
    L.append(box);
  };
  one('5 год', lim.fiveHour, false);
  one('Тиждень', lim.sevenDay, true);
  const age = el('span', 'none', 'оновлено ' + ago(lim.at) + ' тому'); L.append(age);
}

function ensureSel() {
  if (!findSession(selId)) { const pick = data.sessions.find(s => s.busy) || data.sessions[0]; if (pick) { selId = pick.id; selAgent = 'main'; selEv = null; } }
}
function renderAll() {
  if (!data) return;
  ensureSel();
  renderKpi(); renderSide(); renderCenter(); renderCtl(); renderRight(true);
}

// tooltip
const tip = $('#tip');
document.addEventListener('mousemove', (e) => {
  const tg = e.target as any; const t = tg.closest && tg.closest('[data-tip]');
  if (!t) { tip.style.display = 'none'; return; }
  tip.textContent = t.dataset.tip; tip.style.display = 'block';
  tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + 'px';
  tip.style.top = (e.clientY + 16 + tip.offsetHeight > innerHeight ? e.clientY - tip.offsetHeight - 10 : e.clientY + 16) + 'px';
});
$('#showDone').onchange = renderAll;

let pressing = false, overFeed = false;
document.addEventListener('mouseover', (e) => { const tg = e.target as any; overFeed = !!(tg.closest && tg.closest('.feed')); });
document.addEventListener('pointerdown', () => { pressing = true; }, true);
document.addEventListener('pointerup', () => setTimeout(() => { pressing = false; }, 60), true);

function connect() {
  const es = new EventSource('/events');
  es.onopen = () => $('#ld').classList.add('on');
  es.onmessage = (e) => { data = JSON.parse(e.data); if (pressing) return; ensureSel(); renderKpi(); renderSide(); if (!overFeed) renderCenter(); renderCtl(); renderRight(false); };
  es.onerror = () => $('#ld').classList.remove('on');
}
setInterval(() => { if (data && !pressing) { ensureSel(); renderKpi(); renderSide(); if (!overFeed) renderCenter(); renderCtl(); renderRight(false); } }, 1000);
connect();

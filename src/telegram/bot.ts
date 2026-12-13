// Telegram bot: tells you when Claude needs a permission, asks a question or finishes, and lets you answer.
// It uses long polling, so it needs no public address and runs right next to Claude Code.
import { Bot, InlineKeyboard, type Context } from 'grammy';
import type { BotConfig } from 'grammy';
import type { Config } from '../config.js';
import type { Control, StopInfo } from '../core/control.js';
import type { Monitor } from '../core/monitor.js';
import type { HookView, SessionView } from '../shared/types.js';

type Sent = { chat: number; msg: number };
interface AskState { sid: string; id: number; questions: NonNullable<HookView['ask']>['questions']; sel: Set<string>[]; other: string[]; waiting: boolean; sent: Sent[] }
interface PermState { sid: string; id: number; text: string; sent: Sent[] }

export interface BotOptions {
  /** For tests: skip getMe and long polling, and route API calls through a transformer. */
  botInfo?: NonNullable<BotConfig<Context>['botInfo']>;
  noPolling?: boolean;
  transformer?: Parameters<Bot['api']['config']['use']>[0];
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
function dur(sec: number | null): string {
  if (sec == null) return '';
  if (sec < 60) return `${sec} с`;
  const m = Math.floor(sec / 60);
  return m < 60 ? `${m} хв ${sec % 60} с` : `${Math.floor(m / 60)} год ${m % 60} хв`;
}

export async function startBot(cfg: Config, control: Control, monitor: Monitor, opts: BotOptions = {}) {
  const bot = new Bot(cfg.telegram.token, opts.botInfo ? { botInfo: opts.botInfo } : undefined);
  if (opts.transformer) bot.api.config.use(opts.transformer);
  const allowed = new Set(cfg.telegram.allowedIds);
  if (!allowed.size) console.warn('[telegram] TELEGRAM_ALLOWED_IDS is empty: the bot answers only /start with your ID and sends no notifications.');

  // --- bookkeeping: which message belongs to which session, permission or question ---
  const keyOf = new Map<string, number>(); const sidOf = new Map<number, string>(); let keySeq = 0;
  const key = (sid: string) => { let k = keyOf.get(sid); if (!k) { k = ++keySeq; keyOf.set(sid, k); sidOf.set(k, sid); } return k; };
  const msgSession = new Map<string, string>();               // "chat:msg" -> session id, for replies
  const asks = new Map<number, AskState>();
  const perms = new Map<number, PermState>();
  const stops = new Map<number, { text: string; sent: Promise<Sent[]> }>(); // turn ends that wait for a reply here
  const remember = (sid: string, sent: Sent) => {
    msgSession.set(`${sent.chat}:${sent.msg}`, sid);
    if (msgSession.size > 2000) msgSession.delete(msgSession.keys().next().value!);
  };

  const session = (sid: string): SessionView | undefined => monitor.snapshot().sessions.find((s) => s.id === sid);
  const title = (sid: string) => { const s = session(sid); return s ? `${esc(s.name)}${s.project ? ` <i>(${esc(s.project)})</i>` : ''}` : `<code>${esc(sid.slice(0, 8))}</code>`; };
  const controlButton = (sid: string, on: boolean) => new InlineKeyboard().text(on ? '🎛 Вимкнути керування з Telegram' : '🎛 Керувати з Telegram', `c:${on ? 0 : 1}:${key(sid)}`);

  async function broadcast(text: string, keyboard?: InlineKeyboard, sid?: string): Promise<Sent[]> {
    const sent: Sent[] = [];
    for (const chat of allowed) {
      try {
        const m = await bot.api.sendMessage(chat, text, { parse_mode: 'HTML', reply_markup: keyboard, link_preview_options: { is_disabled: true } });
        const s = { chat, msg: m.message_id };
        sent.push(s);
        if (sid) remember(sid, s);
      } catch (e) { console.error(`[telegram] send to ${chat} failed:`, (e as Error).message); }
    }
    return sent;
  }
  async function editAll(sent: Sent[], text: string, keyboard?: InlineKeyboard) {
    for (const s of sent) {
      try { await bot.api.editMessageText(s.chat, s.msg, text, { parse_mode: 'HTML', reply_markup: keyboard, link_preview_options: { is_disabled: true } }); }
      catch { /* unchanged or too old */ }
    }
  }

  // --- permissions ---
  const permText = (sid: string, p: NonNullable<HookView['perm']>) =>
    `🔐 ${title(sid)} чекає дозволу` + (p.tool ? `\n<b>${esc(p.tool)}</b>` : '') + (p.agent ? ` · субагент ${esc(p.agent)}` : '') +
    (p.input || p.message ? `\n<pre>${esc(cut(p.input || p.message || '', 3000))}</pre>` : '');
  control.on('permission', async (sid, p) => {
    const text = permText(sid, p);
    const kb = p.waiting
      ? new InlineKeyboard().text('✅ Дозволити', `p:1:${p.id}`).text('⛔ Відхилити', `p:0:${p.id}`)
      : controlButton(sid, false);
    const note = p.waiting ? `\n\nClaude чекає рішення тут до ${Math.round(cfg.permWaitMs / 60000)} хв.` : '\n\nВідповісти можна лише в самій сесії. Увімкни керування, щоб наступні запити приходили сюди з кнопками.';
    const sent = await broadcast(text + note, kb, sid);
    perms.set(p.id, { sid, id: p.id, text, sent });
  });

  // --- questions ---
  function askKeyboard(a: AskState): InlineKeyboard {
    const kb = new InlineKeyboard();
    a.questions.forEach((q, qi) => {
      (q.options || []).forEach((o, oi) => {
        const on = a.sel[qi].has(o.label);
        kb.text(`${on ? '✓ ' : ''}${a.questions.length > 1 ? `${qi + 1}. ` : ''}${cut(o.label, 40)}`, `q:${a.id}:${qi}:${oi}`).row();
      });
    });
    const simple = a.questions.length === 1 && !a.questions[0].multiSelect;
    if (!simple) kb.text('📨 Надіслати відповіді', `q:${a.id}:send`);
    return kb;
  }
  function askText(a: AskState): string {
    const head = `❓ ${title(a.sid)} ставить ${a.questions.length > 1 ? `${a.questions.length} запитання` : 'запитання'}`;
    const body = a.questions.map((q, qi) => {
      const opts = (q.options || []).map((o) => `• <b>${esc(o.label)}</b>${o.description ? ` — ${esc(o.description)}` : ''}`).join('\n');
      const chosen = [...a.sel[qi], ...(a.other[qi] ? [a.other[qi]] : [])];
      return `\n\n${a.questions.length > 1 ? `<b>${qi + 1}.</b> ` : ''}${q.header ? `[${esc(q.header)}] ` : ''}<b>${esc(q.question)}</b>${q.multiSelect ? ' <i>(можна кілька)</i>' : ''}\n${opts}` +
        (chosen.length ? `\n→ <i>${esc(chosen.join(', '))}</i>` : '');
    }).join('');
    const tail = a.waiting
      ? `\n\nОбери варіант кнопкою або відповідай reply'єм зі своїм варіантом. Claude чекає тут до ${Math.round(cfg.askWaitMs / 60000)} хв.`
      : '\n\nВідповісти можна лише в самій сесії. Увімкни керування, щоб наступні запитання приходили сюди з кнопками.';
    return head + body + tail;
  }
  control.on('question', async (sid, ask) => {
    const a: AskState = { sid, id: ask.id, questions: ask.questions, sel: ask.questions.map(() => new Set<string>()), other: ask.questions.map(() => ''), waiting: ask.waiting, sent: [] };
    asks.set(a.id, a);
    a.sent = await broadcast(askText(a), a.waiting ? askKeyboard(a) : controlButton(sid, false), sid);
  });
  function submitAsk(a: AskState): { ok: boolean; error?: string } {
    const answers: Record<string, string> = {};
    a.questions.forEach((q, qi) => {
      const parts = (q.options || []).map((o) => o.label).filter((l) => a.sel[qi].has(l));
      if (a.other[qi].trim()) parts.push(a.other[qi].trim());
      if (parts.length) answers[q.question] = parts.join(', ');
    });
    if (!Object.keys(answers).length) return { ok: false, error: 'Обери хоча б один варіант' };
    return control.action({ sid: a.sid, action: 'answer', id: a.id, answers });
  }

  // --- finished work ---
  control.on('stop', async (info: StopInfo) => {
    if (!cfg.telegram.notifyDone && !info.awaiting) return;
    if (!info.awaiting && info.turnSeconds != null && info.turnSeconds < cfg.telegram.doneMinSeconds) return;
    const s = session(info.sid);
    const head = `✅ ${title(info.sid)} завершив роботу${info.turnSeconds != null ? ` за ${dur(info.turnSeconds)}` : ''}`;
    const msg = info.lastMessage ? `\n<blockquote expandable>${esc(cut(info.lastMessage.trim(), 1500))}</blockquote>` : '';
    const tail = info.awaiting
      ? `\n\n💬 Claude чекає твоєї відповіді тут до ${Math.round(cfg.replyWaitMs / 60000)} хв. Відповідай reply'єм на це повідомлення.`
      : '\n\nReply на це повідомлення стане в чергу й дійде, коли Claude наступного разу завершить хід. Увімкни керування, щоб після ходу Claude чекав твоєї відповіді тут.';
    const sent = broadcast(head + msg + tail, info.awaiting ? undefined : controlButton(info.sid, !!s?.hooks?.control), info.sid);
    if (info.awaiting) stops.set(info.id, { text: head + msg, sent });
    await sent;
  });

  // --- outcomes: update the messages so stale buttons disappear ---
  control.on('resolved', async (sid, kind, id, how) => {
    if (kind === 'reply') {
      const st = stops.get(id); if (!st) return;
      stops.delete(id);
      const queued = 'Reply стане в чергу й дійде, коли Claude наступного разу завершить хід.';
      const label = how === 'answered' ? '📨 Відповідь надіслано Claude'
        : how === 'resumed' ? `↪️ Claude продовжив роботу сам: прийшов результат фонового завдання або нове повідомлення в сесії. ${queued}`
          : how === 'timeout' ? `⌛ Час очікування минув. ${queued}`
            : `⌛ Claude більше не чекає відповіді тут. ${queued}`;
      return void (await editAll(await st.sent, `${st.text}\n\n<b>${label}</b>`));
    }
    const label = how === 'allowed' ? '✅ Дозволено' : how === 'denied' ? '⛔ Відхилено' : how === 'answered in the session' ? '↪️ Відповіли в самій сесії' : how === 'cancelled' ? '⌛ Запит більше не актуальний' : '✅ Відповідь надіслано';
    if (kind === 'permission') {
      const p = perms.get(id); if (!p) return;
      perms.delete(id);
      await editAll(p.sent, `${p.text}\n\n<b>${label}</b>`);
    } else if (kind === 'question') {
      const a = asks.get(id); if (!a) return;
      asks.delete(id);
      a.waiting = false;
      const text = askText(a).replace(/\n\n(Обери варіант|Відповісти можна)[\s\S]*$/, '');
      await editAll(a.sent, `${text}\n\n<b>${label}</b>${kind === 'question' && how.includes('→') ? `\n<i>${esc(how)}</i>` : ''}`);
    }
  });

  // --- access control: only listed Telegram users ---
  bot.use(async (ctx: Context, next) => {
    const uid = ctx.from?.id;
    if (uid && allowed.has(uid)) return next();
    if (ctx.callbackQuery) return void (await ctx.answerCallbackQuery({ text: 'Доступ заборонено' }).catch(() => {}));
    if (ctx.message) console.log(`[telegram] доступ заборонено для ${ctx.from?.username ? '@' + ctx.from.username : ctx.from?.first_name ?? '?'} (ID ${uid}). Щоб дозволити, додай ${uid} у TELEGRAM_ALLOWED_IDS.`);
    if (ctx.message) await ctx.reply(`⛔ Доступ заборонено.\nТвій Telegram ID: <code>${uid}</code>\nДодай його в TELEGRAM_ALLOWED_IDS і перезапусти Claude Watcher.`, { parse_mode: 'HTML' });
  });

  const help = () =>
    '👋 Це Claude Watcher. Я пишу, коли Claude Code:\n' +
    '• просить дозвіл — кнопки «Дозволити / Відхилити»;\n' +
    '• ставить запитання — кнопки з варіантами або reply зі своїм варіантом;\n' +
    '• завершив роботу — reply на повідомлення стане новим завданням.\n\n' +
    'Кнопки працюють для сесій з увімкненим керуванням (кнопка «Керувати з Telegram» або CONTROL_DEFAULT=true). ' +
    'Тоді Claude чекає твоєї відповіді тут, а не в самій сесії.\n\n/sessions — сесії й керування';
  bot.command(['start', 'help'], (ctx) => ctx.reply(`${help()}\n\nТвій Telegram ID: <code>${ctx.from?.id}</code>`, { parse_mode: 'HTML' }));

  bot.command('sessions', async (ctx) => {
    const list = monitor.snapshot().sessions.filter((s) => s.live);
    if (!list.length) return void (await ctx.reply('Зараз немає запущених сесій Claude Code.'));
    for (const s of list.slice(0, 15)) {
      const st = s.hooks?.perm ? '🔐 чекає дозволу' : s.hooks?.ask ? '❓ ставить запитання' : s.hooks?.awaiting ? '💬 чекає відповіді тут' : s.busy ? '⚙️ працює' : '💤 чекає на повідомлення';
      const run = s.subagents.filter((x) => x.running).length;
      const text = `<b>${esc(s.name)}</b>${s.project ? ` <i>(${esc(s.project)})</i>` : ''}\n${st}${run ? ` · субагентів у роботі: ${run}` : ''}` +
        (s.busy && s.main.action ? `\n<code>${esc(cut(`${s.main.action.tool} ${s.main.action.detail}`, 200))}</code>` : '') +
        `\nКерування з Telegram: ${s.hooks?.control ? 'увімкнено' : 'вимкнено'}`;
      const m = await ctx.reply(text, { parse_mode: 'HTML', reply_markup: controlButton(s.id, !!s.hooks?.control) });
      remember(s.id, { chat: ctx.chat!.id, msg: m.message_id });
    }
  });

  // --- buttons ---
  bot.callbackQuery(/^p:([01]):(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[2]);
    const p = perms.get(id);
    if (!p) return void (await ctx.answerCallbackQuery({ text: 'Цей запит уже неактивний' }));
    const r = control.action({ sid: p.sid, action: 'permission', id, decision: ctx.match[1] === '1' ? 'allow' : 'deny' });
    await ctx.answerCallbackQuery({ text: r.ok ? (ctx.match[1] === '1' ? 'Дозволено' : 'Відхилено') : r.error });
  });
  bot.callbackQuery(/^q:(\d+):(\d+):(\d+)$/, async (ctx) => {
    const a = asks.get(Number(ctx.match[1]));
    if (!a || !a.waiting) return void (await ctx.answerCallbackQuery({ text: 'Це запитання вже неактивне' }));
    const qi = Number(ctx.match[2]), oi = Number(ctx.match[3]);
    const q = a.questions[qi]; const label = q?.options?.[oi]?.label;
    if (!label) return void (await ctx.answerCallbackQuery());
    if (q.multiSelect) { if (a.sel[qi].has(label)) a.sel[qi].delete(label); else a.sel[qi].add(label); }
    else { a.sel[qi].clear(); a.sel[qi].add(label); a.other[qi] = ''; }
    if (a.questions.length === 1 && !q.multiSelect) {
      const r = submitAsk(a);
      return void (await ctx.answerCallbackQuery({ text: r.ok ? `Відповідь: ${label}` : r.error }));
    }
    await ctx.answerCallbackQuery();
    await editAll(a.sent, askText(a), askKeyboard(a));
  });
  bot.callbackQuery(/^q:(\d+):send$/, async (ctx) => {
    const a = asks.get(Number(ctx.match[1]));
    if (!a || !a.waiting) return void (await ctx.answerCallbackQuery({ text: 'Це запитання вже неактивне' }));
    const r = submitAsk(a);
    await ctx.answerCallbackQuery({ text: r.ok ? 'Відповіді надіслано' : r.error });
  });
  bot.callbackQuery(/^c:([01]):(\d+)$/, async (ctx) => {
    const sid = sidOf.get(Number(ctx.match[2]));
    if (!sid) return void (await ctx.answerCallbackQuery({ text: 'Сесію не знайдено' }));
    const on = ctx.match[1] === '1';
    control.action({ sid, action: 'control', on });
    await ctx.answerCallbackQuery({ text: on ? 'Керування увімкнено: дозволи, запитання й кінець ходу приходитимуть сюди' : 'Керування вимкнено' });
    await ctx.editMessageReplyMarkup({ reply_markup: controlButton(sid, on) }).catch(() => {});
  });

  // --- text: a reply to one of our messages goes to that session ---
  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith('/')) return;
    const replyTo = ctx.message.reply_to_message?.message_id;
    let sid = replyTo ? msgSession.get(`${ctx.chat.id}:${replyTo}`) : undefined;
    // a reply to a question message is a free-form answer ("Інше")
    if (sid && replyTo) {
      const a = [...asks.values()].find((x) => x.waiting && x.sent.some((s) => s.chat === ctx.chat.id && s.msg === replyTo));
      if (a) {
        a.questions.forEach((_, qi) => { if (!a.sel[qi].size) a.other[qi] = text; });
        if (a.questions.every((_, qi) => a.sel[qi].size || a.other[qi])) {
          const r = submitAsk(a);
          return void (await ctx.reply(r.ok ? '📨 Відповідь надіслано Claude' : `⚠️ ${r.error}`));
        }
        await editAll(a.sent, askText(a), askKeyboard(a));
        return void (await ctx.reply('Записав. Обери варіанти для решти запитань і натисни «Надіслати».'));
      }
    }
    if (!sid) {
      // without a reply: the only session that waits for an answer here, if there is exactly one
      const waiting = monitor.snapshot().sessions.filter((s) => s.hooks?.awaiting);
      if (waiting.length === 1) sid = waiting[0].id;
      else return void (await ctx.reply(waiting.length ? 'Кілька сесій чекають на відповідь. Відповідай reply\'єм на повідомлення потрібної сесії.' : 'Щоб написати Claude, відповідай reply\'єм на повідомлення про сесію (або /sessions).'));
    }
    const r = control.action({ sid, action: 'reply', text });
    if (!r.ok) return void (await ctx.reply(`⚠️ ${r.error}`));
    await ctx.reply(r.delivered ? '📨 Надіслано Claude' : '🕓 Повідомлення в черзі: дійде, коли Claude наступного разу завершить хід.' +
      (control.view(sid)?.control ? '' : ' Щоб він чекав твоєї відповіді тут, увімкни керування (/sessions).'));
  });

  bot.catch((e) => console.error('[telegram]', e.error instanceof Error ? e.error.message : e.error));

  if (!opts.noPolling) {
    await bot.api.setMyCommands([{ command: 'sessions', description: 'Сесії Claude Code і керування' }, { command: 'help', description: 'Як це працює' }]).catch(() => {});
    bot.start({ drop_pending_updates: true, onStart: (me) => console.log(`  Telegram: @${me.username}`) })
      .catch((e) => console.error('[telegram] bot stopped:', (e as Error).message));
  }
  return { bot, stop: () => bot.stop() };
}

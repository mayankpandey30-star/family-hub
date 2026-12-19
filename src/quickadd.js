// "Add anything": paste a message or email, add a screenshot, photo, PDF or email file, or speak, and Claude
// suggests what to add (events, to-dos, groceries, reminders, trips, bookings, recipes, dinners, school
// holidays). Each suggestion is shown as a card: nothing is saved until someone taps Add, and Edit
// opens the usual form first. The server side is api/ai/add.js; each read counts toward the family's
// monthly cap. Android can share straight in when the app is installed (see public/sw.js).
import { htmlToText } from './tripscan.js';
import * as V from './vault.js';

const KIND_LABEL = { event: 'Event', todo: 'To-do', grocery: 'Groceries', reminder: 'To-do', trip: 'New trip', booking: 'Trip booking', recipe: 'Recipe', meal: 'Meal', school_holiday: 'No school', vault: 'Key date', away: 'Where they are' };
const KIND_TAB = { event: 'week', todo: 'todos', grocery: 'groceries', reminder: 'todos', trip: 'trips', booking: 'trips', recipe: 'meals', meal: 'meals', school_holiday: 'school', vault: 'house', away: 'family' };
const REPEAT_WORDS = { daily: 'every day', weekdays: 'weekdays', weekends: 'weekends', weekly: 'every week', schoolday: 'school days', termweekly: 'weekly in term' };
const MAX_FILES = 4, MAX_PDF = 2_200_000, MAX_SIDE = 1800;
const SR = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

/* ---------- reading files ---------- */
const b64 = (buf) => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
// Pictures are shrunk and sent as JPEG: quicker to send, cheaper to read, and still sharp enough for text.
async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Couldn’t open that picture. Try a screenshot of it instead.')); i.src = url; });
    const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, MAX_SIDE / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  } finally { URL.revokeObjectURL(url); }
}
function quotedPrintable(t) {
  t = t.replace(/=\r?\n/g, ''); const out = []; const enc = new TextEncoder();
  for (let i = 0; i < t.length; i++) {
    const hex = t.substr(i + 1, 2);
    if (t[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(hex)) { out.push(parseInt(hex, 16)); i += 2; } else out.push(...enc.encode(t[i]));
  }
  return new TextDecoder().decode(new Uint8Array(out));
}
function decodePart(head, body) {
  if (/content-transfer-encoding:\s*base64/i.test(head)) { try { const bin = atob(body.replace(/\s+/g, '')); body = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))); } catch (e) {} }
  else if (/content-transfer-encoding:\s*quoted-printable/i.test(head)) body = quotedPrintable(body);
  return /content-type:\s*text\/html/i.test(head) ? htmlToText(body) : body;
}
// A saved email (.eml): keeps the subject, sender, date and readable text, and drops the rest.
export function emailToText(raw) {
  const s = String(raw || '').replace(/\r\n/g, '\n');
  const cut = s.indexOf('\n\n');
  if (cut < 0 || !/^(subject|from|date|received|return-path|mime-version|delivered-to|to):/im.test(s.slice(0, cut))) return /<\w+[^>]*>/.test(s) ? htmlToText(s) : s;
  const head = s.slice(0, cut).replace(/\n[ \t]+/g, ' ');
  const h = (k) => (head.match(new RegExp('^' + k + ':[ \\t]*(.*)$', 'im')) || [])[1] || '';
  let body = s.slice(cut + 2);
  const parts = body.split(/\n--[^\n]*\n/).map((p) => { const c = p.indexOf('\n\n'); return c < 0 ? null : [p.slice(0, c), p.slice(c + 2)]; }).filter(Boolean);
  const pick = parts.find(([ph]) => /content-type:\s*text\/plain/i.test(ph)) || parts.find(([ph]) => /content-type:\s*text\/html/i.test(ph));
  body = pick ? decodePart(pick[0], pick[1]) : decodePart(head, body);
  return ['Subject: ' + h('subject'), 'From: ' + h('from'), 'Date: ' + h('date'), '', body.replace(/\n{3,}/g, '\n\n').trim()].join('\n');
}

/* ---------- the dialog ---------- */
export function setupQuickAdd(app) {
  const { S, esc, uid, ymd, parse, fmtD, fmtT } = app;
  const Q = { files: [], busy: false, err: '', result: null, usage: null, pending: false };
  let rec = null;
  const dlg = document.getElementById('qa');
  dlg.innerHTML = '<div class="qa">' +
    '<div class="qahead"><h2 id="qaTitle">Add anything</h2><button type="button" class="x" id="qaClose" aria-label="Close">×</button></div>' +
    '<p class="note">Paste a message or email, add a screenshot, photo or PDF, or speak. Claude suggests what to add, and nothing is saved until you tap Add.</p>' +
    '<div class="qadrop" id="qaDrop"><textarea id="qaText" rows="5" aria-label="What to add" placeholder="Paste or type here, for example “Football moves to Thursdays 5pm from next week, bring £3 for the kit”"></textarea><div class="qafiles" id="qaFiles"></div></div>' +
    '<div class="qaacts"><label class="btn small ghost" tabindex="0" id="qaPick"><input type="file" id="qaFile" multiple accept="image/*,application/pdf,.pdf,.eml,message/rfc822,.txt,text/plain" hidden>Add picture or file</label>' +
    (SR ? '<button type="button" class="btn small ghost" id="qaMic" aria-pressed="false">Speak</button>' : '') +
    '<span class="qaspace"></span><button type="button" class="linkish" id="qaClear">Clear</button><button type="button" class="btn" id="qaGo">Read it</button></div>' +
    '<div id="qaOut" aria-live="polite"></div><p class="note qafoot" id="qaFoot"></p></div>';
  const $q = (id) => document.getElementById(id);
  const ta = $q('qaText');

  /* context the server gets, so Claude can match people, trips, lists and recipes */
  function context() {
    const td = new Date(), cutoff = ymd(new Date(td.getFullYear(), td.getMonth(), td.getDate() - 7));
    const lists = [...new Set([...app.LISTS, ...S.todos.filter((t) => !t.trip && !app.isGroc(t)).map((t) => t.list || 'Home')])];
    return {
      today: ymd(td),
      members: S.members.map((m) => ({ id: m.id, name: m.name, role: m.role || '' })),
      trips: app.trips().filter((t) => app.tripEnd(t) >= cutoff).map((t) => ({ id: t.id, title: t.title, date: t.date, until: app.tripEnd(t) })),
      where: app.whereLines ? app.whereLines() : [],
      lists, recipes: app.recipes().map((r) => ({ id: r.id, title: r.title })),
    };
  }

  /* turning a suggestion into the app's own item */
  const slotOf = (it) => (app.SLOT_LABEL[it.meal_slot] ? it.meal_slot : 'dinner');
  const names = (ids) => (ids || []).map(app.mem).filter(Boolean).map((m) => m.name).join(', ');
  function build(it) {
    const who = it.who || [];
    const listNames = new Set([...app.LISTS, ...S.todos.filter((t) => !t.trip && !app.isGroc(t)).map((t) => t.list || 'Home')]);
    const trip = app.tripById(it.trip_id);
    switch (it.kind) {
      case 'event': {
        const multi = it.repeat === 'none' && it.end_date && it.end_date > it.date;
        return { c: 'events', obj: { id: uid(), title: it.title, date: it.date, time: it.time, end: it.end_time, who, repeat: multi ? 'daily' : it.repeat || 'none', until: multi || it.repeat !== 'none' ? it.end_date : '', notes: it.notes } };
      }
      case 'todo': case 'grocery': {
        const o = { id: uid(), text: it.title, list: it.kind === 'grocery' ? 'Groceries' : listNames.has(it.list) ? it.list : 'Home', who, due: it.date, done: false, created: Date.now() };
        if (it.kind === 'todo' && trip) { o.trip = trip.id; o.list = 'Trip'; }
        return { c: 'todos', obj: o };
      }
      case 'reminder': return { c: 'todos', obj: { id: uid(), text: it.title, list: trip ? 'Trip' : 'Home', due: it.date || '', time: it.date ? it.time || '' : '', who, done: false, created: Date.now(), ...(trip ? { trip: trip.id } : {}) } };
      case 'trip': return { c: 'events', obj: { id: uid(), type: 'trip', title: it.title, date: it.date, until: it.end_date || it.date, who, bookings: it.notes, notes: '', repeat: 'daily' } };
      case 'booking': {
        if (!trip) return null;
        const line = it.title + (it.notes && !it.title.includes(it.notes) ? ' · ' + it.notes : '');
        return { c: 'events', obj: { ...trip, bookings: (trip.bookings ? trip.bookings.replace(/\s+$/, '') + '\n' : '') + line }, was: trip };
      }
      case 'recipe': return { c: 'events', obj: { id: uid(), type: 'recipe', title: it.title, ingredients: (it.ingredients || []).join('\n'), link: it.link, tags: '', notes: it.notes } };
      case 'meal': { const slot = slotOf(it), id = app.mealId(it.date, slot), was = S.events.find((e) => e.id === id); return { c: 'events', obj: { id, type: 'meal', date: it.date, slot, recipe: it.recipe_id, title: it.recipe_id ? '' : it.title }, was }; }
      case 'vault': {
        const c = V.VCAT[it.vault_type] || V.VCAT.other, noYear = /^1900-/.test(it.date);
        const date = noYear ? ymd(new Date()).slice(0, 4) + it.date.slice(4) : it.date;
        const title = c.id === 'birthday' && who.length === 1 && app.mem(who[0])?.name === it.title ? '' : it.title;
        return { c: 'events', obj: { id: uid(), type: 'vault', cat: c.id, title, date, who, every: c.every, lead: c.lead, noYear: noYear && c.group === 'Celebrations', notes: it.notes } };
      }
      case 'away': return { away: { who, name: it.title, from: it.date, until: it.end_date } };
      case 'school_holiday': return { holiday: { name: it.title, start: it.date, end: it.end_date && it.end_date >= it.date ? it.end_date : it.date } };
    }
    return null;
  }
  function detail(it) {
    const bits = [], when = (d, t) => (d ? fmtD(d) : '') + (t ? (d ? ', ' : '') + fmtT(t) : '');
    const trip = app.tripById(it.trip_id);
    if (it.kind === 'event') { bits.push(when(it.date, it.time) + (it.end_time ? ' to ' + fmtT(it.end_time) : '')); if (it.repeat && it.repeat !== 'none') bits.push('↻ ' + REPEAT_WORDS[it.repeat] + (it.end_date ? ' until ' + fmtD(it.end_date) : '')); else if (it.end_date > it.date) bits.push('to ' + fmtD(it.end_date)); }
    if (it.kind === 'todo') bits.push(trip ? trip.title + ' trip' : (it.list || 'Home') + ' list', it.date ? 'due ' + fmtD(it.date) : '');
    if (it.kind === 'reminder') bits.push(when(it.date, it.time), trip ? trip.title + ' trip' : '');
    if (it.kind === 'away') bits.push(it.date ? 'from ' + fmtD(it.date) : 'from now', it.end_date ? 'until ' + fmtD(it.end_date) : '');
    if (it.kind === 'trip' || it.kind === 'school_holiday') bits.push(fmtD(it.date) + (it.end_date && it.end_date !== it.date ? ' to ' + fmtD(it.end_date) : ''));
    if (it.kind === 'booking' && trip) bits.push('Adds to the ' + trip.title + ' trip');
    if (it.kind === 'vault') { const c = V.VCAT[it.vault_type] || V.VCAT.other; bits.push(c.label, it.date ? (/^1900-/.test(it.date) ? fmtD(ymd(new Date()).slice(0, 4) + it.date.slice(4)).replace(/^\w+ /, '') : fmtD(it.date)) : ''); }
    if (it.kind === 'recipe') bits.push((it.ingredients || []).length + ' ingredients');
    if (it.kind === 'meal') { bits.push(app.SLOT_LABEL[slotOf(it)] + ', ' + fmtD(it.date)); const was = S.events.find((e) => e.id === app.mealId(it.date, slotOf(it))); if (was && app.mealName(was)) bits.push('replaces ' + app.mealName(was)); }
    if (it.kind !== 'school_holiday' && it.kind !== 'recipe' && it.kind !== 'booking') bits.push(names(it.who) || 'everyone');
    if (it.notes && it.kind !== 'trip' && it.kind !== 'booking') bits.push(it.notes);
    return bits.filter(Boolean).join(' · ');
  }
  const mealTitle = (it) => (it.kind === 'vault' ? V.vaultName({ cat: it.vault_type, title: it.title, who: it.who }, names) : it.kind === 'meal' && it.recipe_id ? app.recipes().find((r) => r.id === it.recipe_id)?.title || it.title : it.title);

  function addOne(card, edited) {
    const it = card.it, b = build(it);
    if (!b) { card.state = 'gone'; draw(); return; }
    if (b.away) {
      const before = app.whereSnapshot();
      card.state = 'adding'; draw();
      app.saveWhereMany(b.away).then((ok) => { card.state = ok ? 'added' : 'new'; if (ok) card.undo = () => app.restoreWhere(before); draw(); });
      return;
    }
    if (b.holiday) {
      const before = app.termsRec()?.breaks || [];
      app.saveBreaks([...before, b.holiday]);
      card.undo = () => app.saveBreaks(before);
    } else {
      const obj = edited || b.obj;
      if (edited && it.kind !== 'booking') card.it = { ...it, title: edited.title || edited.text || it.title, date: edited.date || edited.due || it.date, time: edited.time ?? it.time, who: edited.who || it.who };
      if (!edited) app.put(b.c, obj);
      card.undo = b.was ? () => app.put(b.c, b.was) : () => app.del(b.c, obj.id);
    }
    card.state = 'added'; draw();
  }
  function editOne(card) {
    const b = build(card.it); if (!b) return;
    if (b.holiday || b.away) { addOne(card); return; }
    app.openDlg(b.c, b.obj, !b.was, { noDelete: true, after: (saved) => addOne(card, saved) });
  }

  /* drawing */
  function drawFiles() {
    $q('qaFiles').innerHTML = Q.files.map((f, i) => '<span class="qafile">' + (f.media.startsWith('image/') ? '<img alt="" src="data:' + f.media + ';base64,' + f.data + '">' : '<span class="gtag">PDF</span>') + '<span class="qaname">' + esc(f.name || 'Picture') + '</span><button type="button" class="x" data-qarm="' + i + '" aria-label="Remove ' + esc(f.name || 'picture') + '">×</button></span>').join('');
  }
  function draw() {
    drawFiles();
    $q('qaGo').disabled = Q.busy; $q('qaGo').textContent = Q.busy ? 'Reading…' : 'Read it';
    const mic = $q('qaMic'); if (mic) { mic.textContent = rec ? 'Stop' : 'Speak'; mic.setAttribute('aria-pressed', String(!!rec)); mic.classList.toggle('on', !!rec); }
    let h = '';
    if (Q.err) h += '<p class="note err" role="alert">' + esc(Q.err) + '</p>';
    if (Q.busy) h += '<p class="empty">Claude is reading it…</p>';
    else if (Q.result) {
      const cards = Q.result.cards.filter((c) => c.state !== 'gone');
      const left = cards.filter((c) => c.state === 'new').length;
      h += '<div class="sechead qasum"><span class="note">' + esc(Q.result.summary || '') + '</span>' + (left > 1 ? '<button type="button" class="btn small" data-qaall="1">Add all ' + left + '</button>' : '') + '</div>';
      if (!cards.length) h += '<p class="empty">' + (Q.result.cards.length ? 'All done.' : 'Nothing to add from that.') + '</p>';
      h += cards.map((c) => {
        const i = Q.result.cards.indexOf(c), it = c.it, done = c.state === 'added';
        return '<div class="qacard' + (done ? ' done' : '') + '"><span class="qak">' + esc(KIND_LABEL[it.kind]) + '</span><div class="qat"><b>' + esc(mealTitle(it)) + '</b><span class="sn">' + esc(detail(it)) + '</span>' + (it.alt_date && !done ? '<button type="button" class="linkish qaalt" data-qaalt="' + i + '">Or did you mean ' + esc(fmtD(it.alt_date)) + '?</button>' : '') + '</div><div class="ma">' +
          (done ? '<span class="qaok">Added</span><a class="btn small ghost" href="#' + KIND_TAB[it.kind] + '" data-qago="1">Open</a><button type="button" class="btn small ghost" data-qaundo="' + i + '">Undo</button>'
            : '<button type="button" class="btn small" data-qaadd="' + i + '">Add</button>' + (it.kind !== 'school_holiday' && it.kind !== 'away' ? '<button type="button" class="btn small ghost" data-qaedit="' + i + '">Edit</button>' : '') + '<button type="button" class="btn small ghost" data-qaskip="' + i + '">Skip</button>') + '</div></div>';
      }).join('');
    }
    $q('qaOut').innerHTML = h;
    $q('qaFoot').textContent = 'What you add here is sent to Claude to read.' + (Q.usage ? ' ' + Q.usage.used + ' of ' + Q.usage.limit + ' AI reads used this month.' : '');
  }

  /* input: files, paste, drag and drop, voice */
  async function addFiles(list) {
    Q.err = '';
    for (const f of [...(list || [])]) {
      try {
        if (Q.files.length >= MAX_FILES && (f.type.startsWith('image/') || /pdf/i.test(f.type + f.name))) { Q.err = 'Up to ' + MAX_FILES + ' pictures or PDFs at a time.'; break; }
        if (f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|gif)$/i.test(f.name)) Q.files.push({ name: f.name || 'Picture', media: 'image/jpeg', data: await shrinkImage(f) });
        else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          if (f.size > MAX_PDF) { Q.err = f.name + ' is too big (2 MB at most). Try a screenshot of the page that matters.'; continue; }
          Q.files.push({ name: f.name, media: 'application/pdf', data: b64(await f.arrayBuffer()) });
        } else if (/^text\//.test(f.type) || f.type === 'message/rfc822' || /\.(eml|txt|html?)$/i.test(f.name) || !f.type) {
          const t = emailToText(await f.text()).slice(0, 18000);
          ta.value = (ta.value.trim() ? ta.value.trim() + '\n\n' : '') + t;
        } else Q.err = 'Can’t read ' + (f.name || 'that kind of file') + '. Try a picture, PDF, saved email or text.';
      } catch (e) { Q.err = String(e.message || e); }
    }
    draw();
  }
  function toggleMic() {
    if (rec) { rec.stop(); return; }
    const r = new SR(); r.lang = navigator.language || 'en-GB'; r.continuous = true; r.interimResults = true;
    const base = ta.value.trim() ? ta.value.trim() + ' ' : ''; let said = '';
    r.onresult = (e) => { let now = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const x = e.results[i]; if (x.isFinal) said += x[0].transcript.trim() + ' '; else now += x[0].transcript; } ta.value = base + said + now; };
    r.onerror = (e) => { Q.err = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'Allow the microphone for Family Hub to speak a note, or use your keyboard’s dictation.' : e.error === 'no-speech' ? '' : 'Dictation stopped (' + e.error + ').'; };
    r.onend = () => { rec = null; if (said) ta.value = (base + said).trim(); draw(); };
    rec = r; Q.err = '';
    try { r.start(); } catch (e) { rec = null; Q.err = 'Couldn’t start dictation.'; }
    draw();
  }

  async function read() {
    if (rec) rec.stop();
    const text = ta.value.trim();
    if (!text && !Q.files.length) { Q.err = 'Paste some text, add a picture, or tap Speak first.'; draw(); ta.focus(); return; }
    Q.busy = true; Q.err = ''; Q.result = null; draw();
    try {
      const tok = await app.getToken(); if (!tok) throw new Error('Please sign in again.');
      const r = await fetch('/api/ai/add', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, files: Q.files.map((f) => ({ media: f.media, data: f.data, name: f.name })), context: context() }) });
      const j = await r.json().catch(() => ({}));
      if (j.usage) Q.usage = j.usage;
      if (r.status === 413) throw new Error('That’s too big to send. Try fewer or smaller pictures.');
      if (!r.ok) throw new Error(j.error || 'Couldn’t read that just now (' + r.status + ').');
      if (j.enabled === false) throw new Error('Claude reading isn’t switched on for this app yet. It needs ANTHROPIC_API_KEY in Vercel (SETUP.md explains).');
      // Leave out what belongs to a module the family has switched off (Family > Modules).
      const all = j.items || [], keep = all.filter((it) => !app.kindOn || app.kindOn(it.kind === 'vault' && /^(birthday|anniversary)$/.test(it.vault_type || '') ? 'event' : it.kind)), off = all.length - keep.length;
      Q.result = { summary: (j.summary || '') + (off ? (j.summary ? ' ' : '') + (off === 1 ? '1 thing was' : off + ' things were') + ' left out because its module is switched off in Family.' : ''), cards: keep.map((it) => ({ it, state: 'new' })) };
    } catch (e) { Q.err = String(e.message || e); }
    finally { Q.busy = false; draw(); }
  }
  function clear() { if (rec) rec.stop(); ta.value = ''; Q.files = []; Q.result = null; Q.err = ''; draw(); ta.focus(); }

  dlg.addEventListener('click', (e) => {
    const t = e.target;
    if (t === dlg || t.id === 'qaClose') { if (rec) rec.stop(); dlg.close(); return; }
    if (t.id === 'qaGo') { read(); return; }
    if (t.id === 'qaClear') { clear(); return; }
    if (t.id === 'qaMic') { toggleMic(); return; }
    const b = t.closest('[data-qaalt],[data-qarm],[data-qaadd],[data-qaedit],[data-qaskip],[data-qaundo],[data-qaall],[data-qago]'); if (!b) return;
    if (b.dataset.qago) { dlg.close(); return; }
    if (b.dataset.qarm) { Q.files.splice(+b.dataset.qarm, 1); draw(); return; }
    if (b.dataset.qaall) { Q.result.cards.filter((c) => c.state === 'new').forEach((c) => addOne(c)); app.toast('Added to your plans'); return; }
    const card = Q.result?.cards[+(b.dataset.qaalt || b.dataset.qaadd || b.dataset.qaedit || b.dataset.qaskip || b.dataset.qaundo)]; if (!card) return;
    if (b.dataset.qaalt) { // swap to the other day it could mean, moving an end date along with it
      const it = card.it, gap = Math.round((new Date(it.alt_date + 'T12:00:00') - new Date(it.date + 'T12:00:00')) / 864e5);
      const shift = (d) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + gap); return ymd(x); };
      card.it = { ...it, date: it.alt_date, alt_date: it.date, end_date: it.end_date && (it.repeat || 'none') === 'none' ? shift(it.end_date) : it.end_date };
      draw(); return;
    }
    if (b.dataset.qaadd) addOne(card);
    else if (b.dataset.qaedit) editOne(card);
    else if (b.dataset.qaskip) { card.state = 'gone'; draw(); }
    else if (b.dataset.qaundo) { card.undo?.(); card.undo = null; card.state = 'new'; draw(); }
  });
  $q('qaPick').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $q('qaFile').click(); } });
  $q('qaFile').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); read(); } });
  dlg.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files || [])]; if (!fs.length) return; if (!e.clipboardData.getData('text/plain')) e.preventDefault(); addFiles(fs); });
  const drop = $q('qaDrop');
  dlg.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  dlg.addEventListener('dragleave', (e) => { if (!dlg.contains(e.relatedTarget)) drop.classList.remove('over'); });
  dlg.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); else { const t = e.dataTransfer.getData('text/plain'); if (t) ta.value = (ta.value.trim() ? ta.value.trim() + '\n\n' : '') + t; } });
  dlg.addEventListener('close', () => { if (rec) rec.stop(); });

  // Something shared in from another app (Android, once installed): the service worker kept it for us.
  async function takeShared() {
    if (!('caches' in window)) return;
    try {
      if (!(await caches.has('fh-share'))) return;
      const c = await caches.open('fh-share'); const m = await c.match('/__share/meta');
      if (m) {
        const meta = await m.json(); const files = [];
        for (const f of meta.files || []) { const r = await c.match(f.key); if (r) files.push(new File([await r.blob()], f.name || 'Shared', { type: f.type || '' })); }
        const text = [...new Set([meta.title, meta.text, meta.url].filter(Boolean))].join('\n');
        clear(); if (text) ta.value = text; await addFiles(files);
      }
      await caches.delete('fh-share');
    } catch (e) {}
  }

  async function open(shared) {
    if (!app.ready()) { Q.pending = shared ? 'shared' : 'open'; return; }
    Q.pending = false;
    if (!dlg.open) { try { dlg.showModal(); } catch (e) { dlg.setAttribute('open', ''); } }
    draw();
    if (shared) await takeShared();
    if (!Q.result) ta.focus();
  }
  return { open, onReady() { if (Q.pending) open(Q.pending === 'shared'); } };
}

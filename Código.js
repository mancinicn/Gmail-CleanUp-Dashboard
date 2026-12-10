// Gmail Manager — index + Clean up (bulk actions, one-click unsubscribe, undo) + Organize (sort senders into labels) + Insights + Private list.
//
// - Indexes metadata of your emails (sender, recipients, subject, date, labels,
// first ~200 characters) into a Google Sheet in YOUR Drive. Never full bodies.
// - Senders/domains/labels on your Private list are excluded from the Gmail
// query itself, so the script never receives those emails at all.
// - Works through your whole history in the background, then keeps up hourly.
// - Actions (archive, mark read, labels, trash, unsubscribe) only run when you confirm
// them in the web app; every change except unsubscribing can be undone from History.
// Private emails are never changed; Starred ones only if you tick "include starred" (marking read is always allowed).
// Gmail's automatic Important marker does not protect an email. It never deletes permanently.
//
// Start: run setup() once, then save your Private list in the web app: indexing waits for that.  Progress: run status().  Stop: run pause().

const LIMIT_MS = 4 * 60 * 1000;      // stop each run well before Google's 6-minute limit (leaves room for retries)
const MAX_CALLS_PER_MIN = 280;      // Gmail allows 6,000 quota units/min per user; one message fetch costs 20 (since May 2026)
const REBUILD_MINUTES = 1;          // while the index is being built: short runs that use a minute's allowance in one go,
const REBUILD_MS = 40 * 1000;       // so that a run is over when the next one starts
const REBUILD_EMAILS = 250;         // instead of long ones that mostly wait. Leaves Gmail some room for your own actions.
const PAGE_SIZE = 200;
const FIND_MAX = 500;               // max rows/groups returned to the Find screen
const HEADERS = ['id', 'threadId', 'date', 'month', 'weekday', 'hour', 'fromName', 'fromEmail',
  'domain', 'to', 'subject', 'snippet', 'category', 'labels', 'unread', 'starred', 'important',
  'sent', 'hasUnsubscribe', 'sizeKB'];
const COL = Object.fromEntries(HEADERS.map((h, i) => [h, i]));
const TEXT_COLS = [COL.fromName, COL.fromEmail, COL.domain, COL.to, COL.subject, COL.snippet, COL.labels];
const TZ = Session.getScriptTimeZone();
const props = () => PropertiesService.getScriptProperties();

// Keyword topics in English / German / Spanish (matched in subject + snippet).
const TOPICS = {
  bills: /invoice|rechnung|factura|receipt|quittung|beleg|recibo|payment|zahlung|pago|abrechnung|mahnung|lastschrift|bill\b|amount due|fällig|vencimiento|cobro|kontoauszug|statement/i,
  appointments: /appointment|termin|cita\b|booking|buchung|reserv|confirmation|bestätigung|confirmación|meeting|reunión|einladung|invitation|invitación|calendar|kalender/i,
  shipping: /shipped|shipping|versand|versendet|envío|enviado|delivery|lieferung|zustellung|entrega|tracking|sendungsverfolgung|paket|package|paquete|pedido|bestellung|order\b/i,
  security: /password|passwort|contraseña|security alert|sicherheit|seguridad|verification code|verifizierung|verificación|sign-?in|log-?in|anmeldung|inicio de sesión|2fa|two-factor/i,
};

// Event emails (invitations, bookings, tickets, appointments, trips) in English / German / Spanish.
const word_ = list => new RegExp(`(?<!\\p{L})(?:${list})(?!\\p{L})`, 'iu');
const EVENT = {
  subject: word_('events?|tickets?|concerts?|webinars?|workshops?|conference|meetups?|rsvp|appointments?|bookings?|reservations?|itinerary|flights?|boarding pass|check-?in|your (?:trip|stay)|you[’\']re invited|(?:updated )?invitation:|accepted:|declined:|' +
    'veranstaltung(?:en)?|konzerte?|eintrittskarten?|termin(?:e|bestätigung|erinnerung|einladung|absage|änderung)?|buchung(?:sbestätigung)?|reservierung(?:sbestätigung)?|fl(?:ug|üge)|bordkarten?|reiseplan|reisebestätigung|(?:ihre|deine) reise|(?:aktualisierte )?einladung:|zugesagt:|abgesagt:|abgelehnt:|' +
    'eventos?|entradas|conciertos?|taller|seminario|turnos?|citas?|reservas?|reservación|vuelos?|tarjetas? de embarque|itinerario|(?:tu|su) (?:viaje|estadía|estancia)|invitación(?: actualizada)?:|aceptado:|rechazado:'),
  preview: word_('boarding pass|bordkarte|tarjeta de embarque|invitation from google calendar|einladung (?:von|aus) google (?:kalender|calendar)|invitación de google calendar|booking (?:is )?confirmed|your (?:booking|reservation|appointment)|(?:ihre|deine) (?:buchung|reservierung)|(?:ihr|dein) termin|(?:tu|su) (?:reserva|cita|turno)'),
  cancelled: word_('cancell?ed|cancell?ation|storniert|stornierung|abgesagt|absage|terminabsage|entfällt|cancelad[oa]s?|cancelación|anulad[oa]s?'),
  support: /support ticket|soporte|ticket\s*(?:#|id\b|nr\b|no\b|n[°º]|\d)\S*/gi,        // not a ticket to an event
  soon: word_('today|tomorrow|heute|(?<!guten )morgen|hoy|(?<!la )mañana'),
};
const MONTHS = ['jan|ene', 'feb', 'mar|mär|mrz', 'apr|abr', 'may|mai', 'jun', 'jul', 'aug|ago', 'sep|set', 'oct|okt', 'nov', 'dec|dez|dic'];
const MONTH_WORD = 'jan(?:uary|uar)?|ene(?:ro)?|feb(?:ruary|ruar|rero)?|mar(?:ch|zo)?|märz?|mrz|apr(?:il)?|abr(?:il)?|may(?:o)?|mai|june?|juni(?:o)?|july?|juli(?:o)?|aug(?:ust)?|ago(?:sto)?|sept?(?:ember|iembre)?|set(?:iembre)?|oct(?:ober|ubre)?|okt(?:ober)?|nov(?:ember|iembre)?|dec(?:ember)?|dez(?:ember)?|dic(?:iembre)?';
const DATE_FORMS = {
  iso: /(?<!\d)((?:19|20)\d\d)-(\d\d)-(\d\d)(?!\d)/g,
  dots: /(?<![\d.])(\d{1,2})\.\s?(\d{1,2})\.(?:\s?((?:19|20)\d\d|\d\d)(?![\d:.]))?/g,
  slashes: /(?<![\d\/])(\d{1,2})\/(\d{1,2})\/((?:19|20)\d\d|\d\d)(?![\d\/])/g,
  dayFirst: new RegExp(`(?<![\\d.:,])(\\d{1,2})(?:\\.|st|nd|rd|th|º)?\\s?(?:de |of )?(${MONTH_WORD})(?!\\p{L})\\.?,?(?:\\s(?:de |del )?((?:19|20)\\d\\d)(?!\\d))?`, 'giu'),
  // not "mar 25 de ago", which is a Tuesday in August
  monthFirst: new RegExp(`(?<!\\p{L})(${MONTH_WORD})\\.?\\s(\\d{1,2})(?:st|nd|rd|th)?(?:\\s?[-–]\\s?(\\d{1,2})(?:st|nd|rd|th)?)?(?![\\d%:.€$]|\\s?(?:am|pm|%|€)|\\.?\\s(?:de )?(?:${MONTH_WORD})(?!\\p{L}))(?:,?\\s((?:19|20)\\d\\d)(?!\\d))?`, 'giu'),
};

// ======================= setup & status =======================

function setup() {
  const p = props();
  if (!p.getProperty('SHEET_ID')) {
    const ss = SpreadsheetApp.create('Gmail Manager – data');
    const sh = ss.getSheets()[0];
    sh.setName('messages');
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    const ex = ss.insertSheet('private');
    ex.getRange(1, 1).setValue('Private: one per line — email (a@b.com), domain (bank.de) or label:Name').setFontWeight('bold');
    p.setProperties({ SHEET_ID: ss.getId(), WAIT_PRIVATE: '1' });
  }
  Logger.log('Data sheet: ' + ss_().getUrl());
  if (p.getProperty('WAIT_PRIVATE')) { Logger.log('Ready. Now open the web app and save your Private list: nothing is indexed before that.'); return; }
  setTrigger_(p.getProperty('BACKFILL_DONE') ? 60 : REBUILD_MINUTES);
  Logger.log('Background indexing scheduled.');
}

/** A new installation starts indexing once its Private list is saved (it may be empty), so private mail is never fetched. */
function startIndexing_() {
  const p = props();
  if (!p.getProperty('WAIT_PRIVATE')) return false;
  p.setProperty('INCR_SINCE', String(Math.floor(Date.now() / 1000)));
  p.deleteProperty('HISTORY_ID');                                // the index is empty: changes count from now
  setTrigger_(REBUILD_MINUTES);
  p.deleteProperty('WAIT_PRIVATE');                              // last, so saving again repeats a start that failed
  return true;
}

function status() {
  const g = getProgress();
  Logger.log(g.done ? `Complete: ${g.indexed} emails indexed; new mail is added hourly.`
    : `Processed ${g.indexed} of ≈ ${g.total ?? '?'} emails (${g.pct ?? '?'}%). Remaining ≈ ${g.remaining ?? '?'}.` +
      (g.perDay ? ` Speed ≈ ${g.perDay}/day → ≈ ${g.etaDays} days left.` : ' Speed: known after a few runs.'));
  if (g.priv) Logger.log(`≈ ${g.priv} private emails are excluded and not counted.`);
  Logger.log('Data sheet: ' + ss_().getUrl());
}

/** Stops all background work (keeps the data). Run setup() to resume. */
function pause() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  Logger.log('Paused. Run setup() to resume.');
}

function setTrigger_(minutes) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'run')
    .forEach(t => ScriptApp.deleteTrigger(t));
  const b = ScriptApp.newTrigger('run').timeBased();
  (minutes >= 60 ? b.everyHours(Math.round(minutes / 60)) : b.everyMinutes(minutes)).create();
  props().setProperty('RUN_EVERY', String(minutes));
}

// ======================= indexing =======================

function run() {
  if (props().getProperty('WAIT_PRIVATE')) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;            // a previous run is still busy
  const start = Date.now();
  try {
    if (props().getProperty('PURGE_PENDING')) purgePrivate_();
    if (!props().getProperty('IDS_CHECKED')) repairIds_();
    if (!props().getProperty('FORMULAS_CHECKED')) repairFormulas_();
    const building = !props().getProperty('BACKFILL_DONE'), counted = (JSON.parse(props().getProperty('TOTALS') || 'null') || {}).at || 0;
    if (building && props().getProperty('RUN_EVERY') !== String(REBUILD_MINUTES)) setTrigger_(REBUILD_MINUTES);
    if (!building || start - counted > 10 * 60 * 1000) try { refreshTotals_(); } catch (e) { Logger.log('Could not refresh mailbox totals: ' + e); }
    const t = Date.now();
    try { syncOrCompare_(); Logger.log(`Sync took ${Math.round((Date.now() - t) / 100) / 10} s`); } catch (e) { Logger.log('Could not sync changes from Gmail: ' + e); }
    if (Date.now() - start < 15 * 1000) { try { fillSizes_(); } catch (e) { Logger.log('Could not look up sizes of trashed emails: ' + e); } }
    if (Date.now() - start > 90 * 1000) return;                  // a long comparison used this run's time; indexing goes on next time
    if (props().getProperty('REFETCH') && props().getProperty('BACKFILL_DONE')) relist_();
    props().getProperty('BACKFILL_DONE') ? incremental_() : backfill_();
    recordProgress_();
  } finally {
    recordRuntime_(Date.now() - start);
    lock.releaseLock();
  }
}

/** Adds up the background time per day (Google allows about 90 minutes on a free account). */
function recordRuntime_(ms) {
  try {
    const log = JSON.parse(props().getProperty('RUNTIME_LOG') || '{}'), day = fmt_(new Date());
    log[day] = (log[day] || 0) + Math.round(ms / 1000);
    const days = Object.keys(log).sort().slice(-14);
    props().setProperty('RUNTIME_LOG', JSON.stringify(Object.fromEntries(days.map(d => [d, log[d]]))));
    Logger.log(`This run took ${Math.round(ms / 1000)} s; background time per day in seconds: ${days.map(d => d + ': ' + log[d]).join(', ')}`);
  } catch (e) { Logger.log('Could not record the runtime: ' + e); }
}

/** One-time repair: turns anything from an email that Sheets took for a formula back into plain text. */
function repairFormulas_() {
  withIndex_(() => {
    let n = 0;
    ['messages', 'unsubscribed', 'skipped', 'senders', 'actions'].forEach(name => {
      const sh = ss_().getSheetByName(name);
      if (!sh || sh.getLastRow() < 2) return;
      sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getFormulas().forEach((row, i) => row.forEach((f, j) => {
        if (f) { sh.getRange(i + 2, j + 1).setValue(safe_(f)); n++; }
      }));
    });
    props().setProperty('FORMULAS_CHECKED', String(n));
    Logger.log(`Formula check: ${n} cells from emails were formulas and are plain text now.`);
  });
}

/**
 * One-time repair. Sheets used to turn ids such as 19123456789012e5 into numbers, which Gmail then refuses.
 * Damaged rows are ignored everywhere (see idOk_); this restarts the listing so those emails are fetched again.
 * Rows are not deleted, so an action running at the same time can't hit the wrong row.
 */
function repairIds_() {
  const p = props(), sh = sheet_(), n = sh.getLastRow() - 1;
  const bad = n > 0 ? sh.getRange(2, COL.id + 1, n, 1).getValues().map(r => r[0]).filter(id => !idOk_(id)) : [];
  if (bad.length) relist_();
  p.setProperty('IDS_CHECKED', `${bad.length} of ${Math.max(0, n)} damaged`);
  CacheService.getScriptCache().removeAll(['stats', 'suggest2']);
  Logger.log(`Message id check: ${bad.length} of ${Math.max(0, n)} rows have a damaged id` +
    (bad.length ? ` (for example ${bad.slice(0, 3).join(', ')}). Fetching those emails again.` : '.'));
}

/** Goes through the mailbox again and fetches only the emails that aren't in the index. */
function relist_() {
  const p = props();
  p.setProperties({ PAGE_TOKEN: '', PENDING: '[]' });
  if (p.getProperty('BACKFILL_DONE')) { p.deleteProperty('BACKFILL_DONE'); setTrigger_(REBUILD_MINUTES); }
  p.deleteProperty('REFETCH');
}

/** Walks the whole mailbox newest → oldest, up to REBUILD_EMAILS per run, resuming across runs. */
function backfill_() {
  const p = props(), start = Date.now(), sh = sheet_();
  const ex = getPrivate_(), q = privateQuery_(ex);
  if (p.getProperty('BACKFILL_Q') !== q) {
    // Private list changed: restart the listing with the new query (already-indexed ids are skipped).
    p.setProperties({ BACKFILL_Q: q, PAGE_TOKEN: '', PENDING: '[]' });
  }
  const known = knownIds_(sh);
  let token = p.getProperty('PAGE_TOKEN') || '';
  let pending = JSON.parse(p.getProperty('PENDING') || '[]').filter(id => !known.has(id));   // a run that was cut off may have added some already
  let added = 0, fetched = 0;

  while (Date.now() - start < REBUILD_MS && fetched < REBUILD_EMAILS) {
    if (!pending.length) {
      if (token === 'END') {
        p.setProperty('BACKFILL_DONE', new Date().toISOString());
        setTrigger_(60);
        Logger.log('Backfill complete; switching to hourly updates.');
        return;
      }
      const opts = { maxResults: PAGE_SIZE, includeSpamTrash: false };
      if (q) opts.q = q;
      if (token) opts.pageToken = token;
      const res = gmail_(() => Gmail.Users.Messages.list('me', opts));
      pending = (res.messages || []).map(m => m.id).filter(id => !known.has(id));
      token = res.nextPageToken || 'END';
      saveState_(token, pending);
      continue;
    }
    const since = props().getProperty('HISTORY_ID'), batch = pending.slice(0, REBUILD_EMAILS - fetched), got = fetchMany_(batch, start + REBUILD_MS), rows = [];
    got.forEach((m, id) => {
      known.add(id);
      const row = m && toRow_(m);
      if (row && !isPrivateRow_(row, ex)) rows.push(row);
    });
    pending = pending.filter(id => !got.has(id));
    append_(sh, rows, since);
    saveState_(token, pending);
    added += rows.length; fetched += batch.length;
    if (got.size < batch.length) break;                          // Gmail wants a pause: the next run goes on
  }
  Logger.log(`Added ${added} emails in ${Math.round((Date.now() - start) / 1000)} s${BATCH_OFF_ ? ', one by one' : ''}`);
}

/** After the backfill: adds mail that arrived since the last run. */
function incremental_() {
  const p = props(), start = Date.now(), sh = sheet_();
  const ex = getPrivate_(), q = privateQuery_(ex);
  const since = Number(p.getProperty('INCR_SINCE') || 0) - 86400;   // 1-day overlap, deduped
  const runStarted = Math.floor(Date.now() / 1000);
  const known = knownIds_(sh);

  const ids = [];
  let token;
  do {
    const opts = { q: `after:${since} ${q}`.trim(), maxResults: 500, includeSpamTrash: false };
    if (token) opts.pageToken = token;
    const res = gmail_(() => Gmail.Users.Messages.list('me', opts));
    (res.messages || []).forEach(m => { if (!known.has(m.id)) ids.push(m.id); });
    token = res.nextPageToken;
  } while (token);

  const rows = [], mark = p.getProperty('HISTORY_ID');
  for (const id of ids) {
    if (Date.now() - start > LIMIT_MS) { append_(sh, rows, mark); return; }   // finish next run
    const m = fetch_(id);
    if (m) {
      const row = toRow_(m);
      if (!isPrivateRow_(row, ex)) rows.push(row);
    }
  }
  append_(sh, rows, mark);
  p.setProperty('INCR_SINCE', String(runStarted));
  CacheService.getScriptCache().removeAll(['stats', 'suggest2']);
}

const META_HEADERS = ['From', 'To', 'Cc', 'Subject', 'List-Unsubscribe'];
function fetch_(id) {
  return gmail_(() => Gmail.Users.Messages.get('me', id,
    { format: 'metadata', metadataHeaders: META_HEADERS }));
}

/**
 * Fetches many emails, several per request. Returns a Map id → email (null = deleted meanwhile).
 * When Gmail says "too many at once", the batches get smaller after a short pause. Single emails that fail are fetched alone.
 * Ids missing from the result weren't reached: the deadline, or Gmail kept refusing.
 */
const BATCH_SIZE = 25;
let BATCH_OFF_ = false, BATCH_NOW_ = BATCH_SIZE;                 // for this run: batches don't work; the size that does
function fetchMany_(ids, deadline) {
  const out = new Map(), tried = new Set();
  for (let refused = 0; !BATCH_OFF_ && Date.now() < deadline;) {
    const part = ids.filter(id => !out.has(id) && !tried.has(id)).slice(0, BATCH_NOW_);
    if (!part.length) break;
    pace_(part.length);
    let slow;
    try { slow = fetchBatch_(part, out); }
    catch (e) { BATCH_OFF_ = true; Logger.log('Fetching emails one by one, batches failed: ' + String(e).slice(0, 300)); break; }
    if (!slow) { part.forEach(id => tried.add(id)); refused = 0; continue; }
    const got = part.filter(id => out.has(id)).length;
    Logger.log(`Gmail refused ${part.length - got} of ${part.length} emails: ${slow}`);
    WINDOW_CALLS_ -= part.length - got;                          // not delivered, so they don't use up the minute
    refused = got ? 0 : refused + 1;
    if (refused > 2) return out;                                 // the next run goes on
    BATCH_NOW_ = Math.max(5, Math.floor(BATCH_NOW_ * 0.6));
    Utilities.sleep(2000 * (refused + 1));
  }
  for (const id of ids) {
    if (Date.now() >= deadline) break;
    if (!out.has(id)) out.set(id, fetch_(id));
  }
  return out;
}
/** One batch request. Adds the emails it got to out; returns Gmail's reason if it said "slow down" for some of them, else ''. */
function fetchBatch_(ids, out) {
  const mark = 'batch_' + Utilities.getUuid(), query = 'format=metadata' + META_HEADERS.map(h => '&metadataHeaders=' + h).join('');
  const res = UrlFetchApp.fetch('https://gmail.googleapis.com/batch/gmail/v1', {
    method: 'post', contentType: `multipart/mixed; boundary=${mark}`, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true,
    payload: ids.map(id => `--${mark}\r\nContent-Type: application/http\r\nContent-ID: <${id}>\r\n\r\nGET /gmail/v1/users/me/messages/${id}?${query}\r\n\r\n`).join('') + `--${mark}--`,
  });
  const code = res.getResponseCode(), text = res.getContentText('UTF-8');
  if (code === 429 || code >= 500) return `${code} for the whole request`;
  if (code !== 200) throw new Error(`Gmail answered ${code}`);
  const wanted = new Set(ids), edge = text.trimStart().split(/\r?\n/, 1)[0];
  let slow = '', read = 0;
  text.split(edge).forEach(part => {
    const id = (part.match(/^Content-ID:\s*<?response-([0-9a-f]+)/im) || [])[1], status = Number((part.match(/^HTTP\/\S+ (\d{3})/m) || [])[1]);
    if (!wanted.has(id) || !status) return;
    read++;
    if (status === 404) { out.set(id, null); return; }
    if (status !== 200) { if (status === 429 || status === 403) slow = slow || `${status} ${(part.match(/"message":\s*"([^"]{0,200})/) || [])[1] || ''}`; return; }
    const m = JSON.parse(part.slice(part.indexOf('{'), part.lastIndexOf('}') + 1));
    if (m.id === id && m.internalDate && m.payload) out.set(id, m);
  });
  if (!read) throw new Error('unexpected answer from Gmail');
  return slow;
}

let WINDOW_START_ = 0, WINDOW_CALLS_ = 0;
/** Waits if n more calls would exceed the calls allowed per minute. */
function pace_(n) {
  const now = Date.now();
  if (now - WINDOW_START_ >= 60000) { WINDOW_START_ = now; WINDOW_CALLS_ = 0; }
  WINDOW_CALLS_ += n;
  if (WINDOW_CALLS_ > MAX_CALLS_PER_MIN) {
    Utilities.sleep(Math.max(0, 60000 - (now - WINDOW_START_)) + 500);
    WINDOW_START_ = Date.now(); WINDOW_CALLS_ = n;
  }
}
/** Calls the Gmail API at a safe pace; waits and retries when Gmail says "slow down". */
/** Calls Gmail with retries. write = true: a 404 is an error, not "deleted meanwhile", so a failed change is never counted as done. */
function gmail_(fn, write) {
  for (let attempt = 0; ; attempt++) {
    pace_(1);
    try {
      return fn();
    } catch (e) {
      const msg = String(e);
      if (!write && /not found|404/i.test(msg)) return null;            // reading an email deleted meanwhile
      if (/quota|rate ?limit|429|too many|backend error|50[03]/i.test(msg) && attempt < 4) {
        Utilities.sleep(Math.min(60000, 5000 * Math.pow(2, attempt)));  // 5s, 10s, 20s, 40s
        WINDOW_START_ = Date.now(); WINDOW_CALLS_ = 0;
        continue;
      }
      throw e;
    }
  }
}

let LABELS_ = null;
function labelName_(id) {
  if (!LABELS_) {
    LABELS_ = {};
    (gmail_(() => Gmail.Users.Labels.list('me')).labels || []).forEach(l => { LABELS_[l.id] = l.name; });
  }
  return LABELS_[id] || id;
}

function toRow_(m) {
  const h = {};
  ((m.payload && m.payload.headers) || []).forEach(x => { h[x.name.toLowerCase()] = x.value; });
  const [fromName, fromEmail] = parseAddr_(h.from || '');
  const d = new Date(Number(m.internalDate));
  const ids = m.labelIds || [];
  const cat = (ids.find(l => l.indexOf('CATEGORY_') === 0) || '').replace('CATEGORY_', '').toLowerCase();
  const names = ids.filter(l => l.indexOf('CATEGORY_') !== 0).map(labelName_);
  const to = [h.to, h.cc].filter(Boolean).join(', ');
  return [
    m.id, m.threadId, d,
    Utilities.formatDate(d, TZ, 'yyyy-MM'),
    Number(Utilities.formatDate(d, TZ, 'u')) - 1,       // 0 = Monday … 6 = Sunday
    Number(Utilities.formatDate(d, TZ, 'H')),
    safe_(fromName), safe_(fromEmail), safe_(fromEmail.split('@')[1] || ''),
    safe_(to.slice(0, 500)),
    safe_((h.subject || '').slice(0, 300)),
    safe_(decode_(m.snippet || '').slice(0, 200)),
    cat || 'other', safe_(names.join('|')),
    ids.includes('UNREAD'), ids.includes('STARRED'), ids.includes('IMPORTANT'), ids.includes('SENT'),
    !!h['list-unsubscribe'], Math.round((m.sizeEstimate || 0) / 1024),
  ];
}

// ======================= progress =======================

/** Mailbox size per Gmail (its total leaves Trash out) minus ≈ private emails. Re-checked once per run. */
function refreshTotals_() {
  const all = gmail_(() => Gmail.Users.getProfile('me')).messagesTotal || 0;
  let priv = 0;
  const ex = getPrivate_();
  const terms = [];
  ex.emails.concat(ex.domains).forEach(a => terms.push(`from:${a}`, `to:${a}`, `cc:${a}`));
  ex.labels.forEach(l => terms.push(`label:${l.replace(/[\s\/]+/g, '-')}`));
  if (terms.length) {
    const r = gmail_(() => Gmail.Users.Messages.list('me', { q: `{${terms.join(' ')}}`, maxResults: 1, includeSpamTrash: false }));
    priv = (r && r.resultSizeEstimate) || 0;     // Gmail only gives an estimate here
  }
  Logger.log(`Gmail counts: ${all} emails without Trash, ≈ ${priv} private`);
  props().setProperty('TOTALS', JSON.stringify({ toProcess: Math.max(0, all - priv), priv, at: Date.now() }));
}

/** Remembers how many emails were indexed at each run, to estimate the speed. */
function recordProgress_() {
  const p = props();
  const log = JSON.parse(p.getProperty('PROGRESS_LOG') || '[]');
  log.push([Date.now(), Math.max(0, sheet_().getLastRow() - 1)]);
  p.setProperty('PROGRESS_LOG', JSON.stringify(log.slice(-100)));   // ~1 day at 15-min runs
}

function progress_(indexed) {
  const p = props();
  const done = !!p.getProperty('BACKFILL_DONE');
  const t = JSON.parse(p.getProperty('TOTALS') || 'null');
  const out = { indexed, done, total: null, remaining: null, pct: done ? 100 : null, perDay: null, etaDays: null, priv: t ? t.priv : null };
  if (t && t.toProcess) {
    out.total = Math.max(t.toProcess, indexed);
    out.remaining = done ? 0 : Math.max(0, out.total - indexed);
    if (!done) out.pct = Math.min(99, Math.floor(100 * indexed / out.total));
  }
  const log = JSON.parse(p.getProperty('PROGRESS_LOG') || '[]');
  if (log.length >= 2) {
    const [t0, n0] = log[0], [t1, n1] = log[log.length - 1];
    const days = (t1 - t0) / 86400000;
    if (days > 0.02 && n1 > n0) out.perDay = Math.round((n1 - n0) / days);
  }
  if (!done && out.remaining && out.perDay) out.etaDays = Math.round(10 * out.remaining / out.perDay) / 10;
  return out;
}

/** Web app: progress only (cheap; not cached). */
function getProgress() {
  return Object.assign(progress_(Math.max(0, sheet_().getLastRow() - 1)), { health: syncHealth_(), waiting: !!props().getProperty('WAIT_PRIVATE'), me: me_() });
}

/** The address of this mailbox, so that links open the right account when several are signed in. '' if Gmail doesn't answer. */
function me_() {
  const p = props();
  let me = p.getProperty('ME') || '';
  if (!me) try { me = String(Gmail.Users.getProfile('me').emailAddress || ''); if (me) p.setProperty('ME', me); } catch (e) { Logger.log('Could not read the account address: ' + e); }
  return me;
}

// ======================= Private list =======================

function getPrivate_() {
  const sh = ss_().getSheetByName('private');
  const n = sh ? sh.getLastRow() - 1 : 0;
  return privateFrom_(n > 0 ? sh.getRange(2, 1, n, 1).getValues().map(r => String(r[0]).replace(/^'/, '')).join('\n') : '');
}
/** Reads a Private list: one entry per line, or several separated by commas, semicolons or spaces (a label is always a whole line). */
function privateFrom_(text) {
  const ex = { emails: [], domains: [], labels: [], raw: [], invalid: [] };
  const entries = String(text || '').split('\n').map(l => l.trim()).filter(Boolean)
    .flatMap(l => /^label:/i.test(l) ? [l] : l.split(/[\s,;<>"]+/).filter(Boolean));
  [...new Set(entries)].forEach(e => {
    const v = e.toLowerCase(), domain = /^@?[^\s@.]+(\.[^\s@.]+)+$/;
    if (v.indexOf('label:') === 0 && v.slice(6).trim()) ex.labels.push(v.slice(6).trim());
    else if (/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(v)) ex.emails.push(v);
    else if (domain.test(v)) ex.domains.push(v.replace('@', ''));
    else { ex.invalid.push(e); return; }
    ex.raw.push(e);
  });
  return ex;
}

/** Gmail search terms that leave private mail out of every listing (from AND to). */
function privateQuery_(ex) {
  const parts = [];
  ex.emails.concat(ex.domains).forEach(a => parts.push(`-from:${a}`, `-to:${a}`, `-cc:${a}`));
  ex.labels.forEach(l => parts.push(`-label:${l.replace(/[\s\/]+/g, '-')}`));
  return parts.join(' ');
}

function isPrivateRow_(r, ex) {
  if ([String(r[COL.fromEmail])].concat(emails_(r[COL.to])).some(a => isPrivateAddr_(a, ex))) return true;
  const labels = String(r[COL.labels]).toLowerCase().replace(/^'/, '').split('|');
  return ex.labels.some(l => labels.includes(l));
}
function isPrivateAddr_(a, ex) {
  a = String(a).toLowerCase().replace(/^'/, '');
  const dom = a.split('@')[1] || '';
  return ex.emails.includes(a) || ex.domains.some(d => dom === d || dom.endsWith('.' + d));
}

/** Web app: current Private list as text. */
function getPrivateText() { return getPrivate_().raw.join('\n'); }

/** Why a Private list can't be saved, or ''. Your own address would make nearly all your mail private. */
function privateProblem_(ex) {
  if (ex.invalid.length) return `Not an email address, a domain or a label: ${ex.invalid.slice(0, 5).join(', ')}`;
  const me = String((gmail_(() => Gmail.Users.getProfile('me')) || {}).emailAddress || '').toLowerCase();
  const own = me ? ex.emails.concat(ex.domains).filter(e => e === me || (!e.includes('@') && isPrivateAddr_(me, { emails: [], domains: [e] }))) : [];
  return own.length ? `${own.join(', ')} covers your own address. Mail sent to you would become private, which is nearly everything.` : '';
}

/** Web app: what saving this Private list would do, without doing it. */
function previewPrivate(text) {
  const ex = privateFrom_(text), error = privateProblem_(ex);
  if (error) return { error };
  const { data } = load_(), old = getPrivate_().raw;
  return { error: '', entries: ex.raw, remove: data.filter(r => isPrivateRow_(r, ex)).length, total: data.length, dropped: old.filter(e => !ex.raw.includes(e)) };
}

/** Web app: saves the Private list and deletes what is already stored about private senders and emails. */
function savePrivate(text) {
  const ex = privateFrom_(text), entries = ex.raw, error = privateProblem_(ex);
  if (error) throw new Error(error);
  withIndex_(() => {
    const sh = ss_().getSheetByName('private'), old = sh.getLastRow() - 1;
    if (getPrivate_().raw.some(e => !entries.includes(e))) props().setProperty('REFETCH', '1');   // no longer private: fetch those emails again
    props().setProperty('PURGE_PENDING', '1');                   // until the purge below has finished
    if (entries.length) sh.getRange(2, 1, entries.length, 1).setValues(entries.map(e => [safe_(e)]));
    if (old > entries.length) sh.getRange(2 + entries.length, 1, old - entries.length, 1).clearContent();
  });
  CacheService.getScriptCache().removeAll(['stats', 'suggest2']);
  if (startIndexing_()) return { saved: entries.length, removed: 0, pending: false, started: true };
  try { return { saved: entries.length, removed: purgePrivate_(), pending: false }; }
  catch (e) { Logger.log('Private emails will be removed by the next background run: ' + e); return { saved: entries.length, removed: 0, pending: true }; }
}

/** Removes private emails from the index, and private senders from the other lists. Returns the number of emails. */
function purgePrivate_() {
  return withIndex_(() => {
    const ex = getPrivate_();
    const removed = keepRows_(sheet_(), HEADERS.length, r => !isPrivateRow_(r, ex), cleanRow_);
    [['unsubscribed', 5, 1], ['skipped', 3, 1], ['triage', 2, 1], ['senders', 8, 0]].forEach(([name, width, col]) => {
      const sh = ss_().getSheetByName(name);
      if (sh) keepRows_(sh, width, r => !isPrivateAddr_(r[col], ex), r => r.forEach((v, i) => { if (typeof v === 'string') r[i] = safe_(v); }));
    });
    props().deleteProperty('PURGE_PENDING');
    CacheService.getScriptCache().removeAll(['stats', 'suggest2']);
    return removed;
  });
}

/** Prepares an index row that was read from the sheet for writing it back. */
function cleanRow_(r) {
  TEXT_COLS.forEach(c => { r[c] = safe_(r[c]); });               // keep text from turning into formulas
  if (!idOk_(r[COL.id])) r[COL.id] = '';                         // a damaged id must not pass as text
}

/** Keeps only the rows that pass the test. Writes them before clearing the rest, so a cut-off run loses nothing. */
function keepRows_(sh, width, test, clean) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return 0;
  const data = sh.getRange(2, 1, n, width).getValues(), keep = data.filter(test);
  if (keep.length === n) return 0;
  keep.forEach(clean);
  const kept = keep.length;
  while (keep.length < n) keep.push(new Array(width).fill(''));  // one write for both, so a cut-off run can't leave rows twice
  width === HEADERS.length ? writeRows_(sh, 2, keep) : sh.getRange(2, 1, n, width).setValues(keep);
  sh.getRange(2 + kept, 1, n - kept, width).clearContent();
  return n - kept;
}

// ======================= web app =======================

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Dashboard')
    .setTitle('Gmail Manager')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Insights tab. Cached for 10 minutes. */
function getStats() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('stats');
  if (hit && JSON.parse(hit).cleanup) return JSON.parse(hit);      // an older version of the app may have cached it without

  const { data, contacts } = load_();
  const months = {}, senders = {};
  const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
  const topicUnread = { bills: 0, appointments: 0, shipping: 0, security: 0 };
  let sent = 0, unread = 0, inbox = 0, live = 0;

  data.forEach(r => {
    if (inTrash_(r)) return;
    live++;
    const at = r[COL.date], month = at instanceof Date ? `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}` : '';   // Sheets turns the month column into dates
    const M = months[month] = months[month] || { r: 0, s: 0 };
    if (r[COL.sent] === true) { sent++; M.s++; return; }
    M.r++;
    if (hasLabel_(r, 'INBOX')) inbox++;
    const isUnread = r[COL.unread] === true;
    if (isUnread) {
      unread++;
      const text = r[COL.subject] + ' ' + r[COL.snippet];
      Object.keys(TOPICS).forEach(t => { if (TOPICS[t].test(text)) topicUnread[t]++; });
    }
    const wd = Number(r[COL.weekday]), hr = Number(r[COL.hour]);
    if (wd >= 0 && wd < 7 && hr >= 0 && hr < 24) heat[wd][hr]++;
    const e = r[COL.fromEmail];
    const s = senders[e] = senders[e] || { email: e, name: String(r[COL.fromName]), n: 0, unread: 0, unsub: false, last: null };
    s.n++;
    if (isUnread) s.unread++;
    if (r[COL.hasUnsubscribe] === true) s.unsub = true;
    const d = r[COL.date];
    if (d instanceof Date && (!s.last || d > s.last)) s.last = d;
  });

  const list = Object.values(senders);
  const out = {
    totals: { received: live - sent, inbox, unread, sent, senders: list.length, newsletters: list.filter(s => s.unsub).length },
    topicUnread, cleanup: cleanup_(data),
    months: Object.keys(months).filter(Boolean).sort().map(m => [m, months[m].r, months[m].s]),
    heat,
    peopleUnread: list.filter(s => contacts.has(s.email) && s.unread > 0)
      .sort((a, b) => b.unread - a.unread).slice(0, 15)
      .map(s => ({ email: s.email, name: s.name, n: s.n, unread: s.unread, last: fmt_(s.last) })),
  };
  try { cache.put('stats', JSON.stringify(out), 600); } catch (e) { /* too large to cache: fine */ }
  return out;
}

/**
 * What this app has cleaned up so far, without anything undone. Each email counts once: trashed wins over archived.
 * Sizes are stored with each Trash action, because Gmail deletes those emails after 30 days.
 */
function cleanup_(data) {
  const sh = actionsSheet_(), n = sh.getLastRow() - 1, sizes = new Map(data.map(r => [r[COL.id], Number(r[COL.sizeKB]) || 0]));
  const archived = new Set(), trashed = new Map(), labelled = new Set();
  let since = null;
  (n > 0 ? sh.getRange(2, 1, n, 11).getValues() : []).forEach(r => {
    if (r[9] === true || r[9] === 'started' || !r[8] || r[8] === '[]') return;
    const add = JSON.parse(r[6]), remove = JSON.parse(r[7]), ids = JSON.parse(r[8]), kb = sizesOf_(r[10], ids);
    if (r[1] instanceof Date && (!since || r[1] < since)) since = r[1];
    if (add.includes('TRASH')) ids.forEach((id, i) => trashed.set(id, typeof kb[i] === 'number' ? kb[i] : sizes.get(id)));
    else if (add.some(name => !['INBOX', 'UNREAD'].includes(name))) ids.forEach(id => labelled.add(id));   // moving back or marking unread isn't labelling
    if (remove.includes('INBOX')) ids.forEach(id => archived.add(id));
  });
  const known = [...trashed.values()].filter(v => v !== undefined), un = ss_().getSheetByName('unsubscribed'), m = un ? un.getLastRow() - 1 : 0;
  return {
    since: fmt_(since), archived: [...archived].filter(id => !trashed.has(id)).length, labelled: labelled.size,
    trashed: trashed.size, trashedKB: known.reduce((a, b) => a + b, 0), sizeUnknown: trashed.size - known.length, estimated: props().getProperty('SIZES_FILLED') === 'estimated',
    unsubscribed: new Set((m > 0 ? un.getRange(2, 2, m, 3).getValues() : []).filter(r => r[2] === 'done').map(r => String(r[0]).toLowerCase())).size,
  };
}

/** The sizes stored with an action, in the order of its ids: KB, '' = can't be found, null = not looked up yet. */
function sizesOf_(cell, ids) {
  const kb = cell ? JSON.parse(cell) : [];
  return kb.length === ids.length ? kb : ids.map(() => null);
}

/**
 * Once, for emails trashed before sizes were stored: takes the size from the index, or estimates it from Gmail's search
 * by size (500 emails per request; asking for each email would take hours). Private emails are left out of the search.
 */
const SIZE_STEPS = [0, 5, 10, 20, 30, 50, 75, 100, 150, 250, 500, 1000, 2500, 5000, 10000, 26000];   // KB
function fillSizes_() {
  if (props().getProperty('SIZES_FILLED')) return;
  const sh = actionsSheet_(), n = sh.getLastRow() - 1, todo = new Map();
  (n > 0 ? sh.getRange(2, 1, n, 11).getValues() : []).forEach((r, i) => {
    if (r[9] === false && r[8] !== '[]' && JSON.parse(r[6]).includes('TRASH') && sizesOf_(r[10], JSON.parse(r[8])).includes(null)) todo.set(i, r);
  });
  if (todo.size) {
    const kb = new Map(), q = privateQuery_(getPrivate_());
    SIZE_STEPS.slice(1).forEach((to, i) => {
      const from = SIZE_STEPS[i], guess = Math.round(Math.sqrt(Math.max(1, from) * to));
      let token;
      do {
        const opts = { maxResults: 500, includeSpamTrash: true, labelIds: ['TRASH'], q: `${from ? `larger:${from * 1024 - 1} ` : ''}smaller:${to * 1024} ${q}`.trim() };
        if (token) opts.pageToken = token;
        const res = gmail_(() => Gmail.Users.Messages.list('me', opts));
        if (!res) throw new Error('Gmail did not return the list of emails.');
        (res.messages || []).forEach(m => kb.set(m.id, guess));
        token = res.nextPageToken;
      } while (token);
    });
    load_().data.forEach(r => kb.set(r[COL.id], Number(r[COL.sizeKB]) || 0));
    withIndex_(() => {
      const now = sh.getRange(2, 9, n, 3).getValues();           // an undo may have changed a row meanwhile
      sh.getRange(2, 11, n, 1).setValues(now.map((r, i) => {
        if (!todo.has(i) || r[0] !== todo.get(i)[8]) return [r[2]];
        const ids = JSON.parse(r[0]);
        return [JSON.stringify(sizesOf_(r[2], ids).map((v, k) => v !== null ? v : kb.has(ids[k]) ? kb.get(ids[k]) : ''))];
      }));
    });
    CacheService.getScriptCache().removeAll(['stats', 'suggest2']);
  }
  props().setProperty('SIZES_FILLED', todo.size ? 'estimated' : 'none');
  Logger.log(`Sizes of trashed emails: ${todo.size} earlier actions completed.`);
}

/**
 * What an email says about an event, from its subject and preview: null, or { status, date }.
 * status: upcoming | past | cancelled | unknown (no date found). date = the last day mentioned, so when in doubt it isn't past yet.
 */
function eventOf_(r, today) {
  const subject = String(r[COL.subject]), preview = String(r[COL.snippet]);
  if (!EVENT.subject.test(subject.replace(EVENT.support, ' ')) && !EVENT.preview.test(preview)) return null;
  const sent = fmt_(r[COL.date]), days = eventDays_(subject + ' · ' + preview, sent);
  if (!days.length && sent && EVENT.soon.test(subject)) days.push(addDays_(sent, 1));
  const date = days.sort().pop() || '';
  return { date, status: EVENT.cancelled.test(subject) ? 'cancelled' : !date ? 'unknown' : date < (today || fmt_(new Date())) ? 'past' : 'upcoming' };
}
function addDays_(day, n) { return new Date(Date.parse(day + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10); }

/** All plausible days ('yyyy-MM-dd') named in a text. sent = the day of the email; a date without a year is the nearest one after it. */
function eventDays_(text, sent) {
  const out = [];
  if (!sent) return out;
  const oldest = addDays_(sent, -60), newest = addDays_(sent, 3 * 365);
  const add = (y, m, d) => {
    const make = yy => {
      const t = new Date(Date.UTC(yy, m - 1, d));
      return t.getUTCMonth() === m - 1 && t.getUTCDate() === Number(d) ? t.toISOString().slice(0, 10) : '';
    };
    let day = make(y ? Number(y) + (Number(y) < 100 ? 2000 : 0) : Number(sent.slice(0, 4)));
    if (!y && day && day < oldest) day = make(Number(sent.slice(0, 4)) + 1);
    if (!y && day > addDays_(sent, 305)) day = make(Number(sent.slice(0, 4)) - 1);               // "28 Dec" in an email from January
    if (day && day >= oldest && day <= newest) out.push(day);
  };
  const month = w => MONTHS.findIndex(m => new RegExp(`^(?:${m})`, 'i').test(w)) + 1;
  for (const m of text.matchAll(DATE_FORMS.iso)) add(m[1], Number(m[2]), m[3]);
  for (const m of text.matchAll(DATE_FORMS.dots)) add(m[3], Number(m[2]), m[1]);
  for (const m of text.matchAll(DATE_FORMS.slashes)) { add(m[3], Number(m[2]), m[1]); add(m[3], Number(m[1]), m[2]); }   // day or month first: the later one counts
  for (const m of text.matchAll(DATE_FORMS.dayFirst)) if (m[2] !== 'may') add(m[3], month(m[2]), m[1]);
  for (const m of text.matchAll(DATE_FORMS.monthFirst)) if (m[1] !== 'may') { add(m[4], month(m[1]), m[2]); if (m[3]) add(m[4], month(m[1]), m[3]); }
  return out;
}

/** Builds the row test for a filter object (shared by Find, preview and actions). */
function matcher_(f, contacts, data) {
  f = f || {};
  const bySender = Number(f.inactive) > 0 || f.neverRead === '1' ? senderFacts_(data) : null;
  const inactiveD = Number(f.inactive) > 0 ? new Date(Date.now() - Number(f.inactive) * 86400000) : null;
  const fromD = f.from ? new Date(f.from + 'T00:00:00') : null;
  const toD = f.to ? new Date(f.to + 'T23:59:59') : null;
  const olderD = Number(f.olderThanDays) > 0 ? new Date(Date.now() - Number(f.olderThanDays) * 86400000) : null;
  const lc = s => String(s == null ? '' : s).trim().toLowerCase();
  const text = lc(f.text), sender = lc(f.sender), domain = lc(f.domain).replace(/^@/, ''), label = lc(f.label);
  const topic = TOPICS[f.topic], today = fmt_(new Date());
  const direction = f.direction || 'received';
  return r => {
    if (inTrash_(r)) return false;
    const isSent = r[COL.sent] === true;
    if (direction === 'received' && isSent) return false;
    if (direction === 'sent' && !isSent) return false;
    const d = r[COL.date];
    if (fromD && !(d >= fromD)) return false;
    if (toD && !(d <= toD)) return false;
    if (olderD && !(d < olderD)) return false;
    if (f.location === 'inbox' && !hasLabel_(r, 'INBOX')) return false;
    if (f.location === 'archived' && hasLabel_(r, 'INBOX')) return false;
    if (f.category && f.category !== 'any' && r[COL.category] !== f.category) return false;
    if (f.read === 'unread' && r[COL.unread] !== true) return false;
    if (f.read === 'read' && r[COL.unread] === true) return false;
    if (f.newsletter === 'yes' && r[COL.hasUnsubscribe] !== true) return false;
    if (f.newsletter === 'no' && r[COL.hasUnsubscribe] === true) return false;
    if (f.starred === 'yes' && r[COL.starred] !== true) return false;
    if (f.starred === 'no' && r[COL.starred] === true) return false;
    if (f.relation === 'never' && contacts.has(r[COL.fromEmail])) return false;
    if (f.relation === 'known' && !contacts.has(r[COL.fromEmail])) return false;
    if (sender && !(lc(r[COL.fromEmail]).includes(sender) || lc(r[COL.fromName]).includes(sender))) return false;
    if (domain) { const dm = lc(r[COL.domain]); if (!(dm === domain || dm.endsWith('.' + domain))) return false; }
    if (label && !lc(r[COL.labels]).split('|').some(l => l.includes(label))) return false;
    if (topic && !topic.test(r[COL.subject] + ' ' + r[COL.snippet])) return false;
    if (text && !lc(r[COL.subject] + ' ' + r[COL.snippet] + ' ' + r[COL.fromName] + ' ' + r[COL.fromEmail]).includes(text)) return false;
    if (bySender) {
      const s = bySender.get(r[COL.fromEmail]);
      if (inactiveD && !(s && s.last < inactiveD)) return false;                 // the sender's newest email is older than that
      if (f.neverRead === '1' && !(s && s.read === 0)) return false;              // you never opened any of their emails
    }
    if (f.event) { const e = eventOf_(r, today); if (!e || (f.event !== 'all' && e.status !== f.event)) return false; }
    return true;
  };
}
/** Per sender, over all received emails not in Trash: newest date and how many were read. */
function senderFacts_(data) {
  if (!data) throw new Error('Sender filters need the index.');
  const m = new Map();
  data.forEach(r => {
    if (r[COL.sent] === true || inTrash_(r)) return;
    const k = r[COL.fromEmail], s = m.get(k) || { last: 0, read: 0 };
    if (r[COL.date] > s.last) s.last = r[COL.date];
    if (r[COL.unread] !== true) s.read++;
    m.set(k, s);
  });
  return m;
}

// What the column titles in the web app sort by.
const time_ = d => d instanceof Date ? d.getTime() : '';
const EMAIL_COLUMNS = { date: r => time_(r[COL.date]), from: r => String(r[COL.fromName] || r[COL.fromEmail]), subject: r => String(r[COL.subject]), size: r => Number(r[COL.sizeKB]) || 0 };
const GROUP_COLUMNS = { sender: g => g.name || g.key, emails: g => g.n, unread: g => g.unread / g.n, last: g => time_(g.last) };

/** Sorts by a clicked column title, order = 'column:asc|desc'. Empty values come last; equal ones, and unknown columns, keep their order. */
function sortBy_(list, order, columns) {
  const [name, dir] = String(order || '').split(':'), value = Object.prototype.hasOwnProperty.call(columns, name) && columns[name];
  if (!value) return list;
  const low = v => typeof v === 'string' ? v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim() : v, sign = dir === 'asc' ? 1 : -1;
  return list.map(x => [low(value(x)), x]).sort(([a], [b]) => a === b ? 0 : a === '' ? 1 : b === '' ? -1 : a < b ? -sign : sign).map(p => p[1]);
}

/**
 * Clean up / Find. f = filter fields (see matcher_) plus:
 *   groupBy: sender|domain|none, sort: count|unreadRate|last, minEmails, hideUnsubscribed: '1'
 *   order: a clicked column title, 'column:asc' or 'column:desc' (see EMAIL_COLUMNS, GROUP_COLUMNS); goes before sort and emailSort
 *   for single emails (groupBy none): emailSort: newest|oldest|largest|event (nearest event day first), page: 0 = first
 */
function find(f) {
  const t = Date.now(), out = find_(f);
  Logger.log(`Search took ${Date.now() - t} ms`);
  return out;
}
function find_(f) {
  f = f || {};
  const { data, contacts } = load_();
  const match = matcher_(f, contacts, data);
  let hits = data.filter(match);
  const out = { total: hits.length, unread: hits.filter(r => r[COL.unread] === true).length,
                groupBy: f.groupBy || 'sender', location: f.location || 'any', truncated: false };

  if (out.groupBy === 'none') {
    const newest = (a, b) => b[COL.date] - a[COL.date];
    hits.sort(f.emailSort === 'oldest' ? (a, b) => newest(b, a) : f.emailSort === 'largest' ? (a, b) => b[COL.sizeKB] - a[COL.sizeKB] || newest(a, b) : newest);
    if (f.emailSort === 'event') {
      const today = fmt_(new Date()), away = new Map(hits.map(r => { const e = eventOf_(r, today); return [r, e && e.date ? Math.abs(Date.parse(e.date) - Date.parse(today)) : Infinity]; }));
      hits.sort((a, b) => away.get(a) === away.get(b) ? newest(a, b) : away.get(a) - away.get(b));
    }
    hits = sortBy_(hits, f.order, EMAIL_COLUMNS);
    out.truncated = hits.length > FIND_MAX;
    out.sizeKB = hits.reduce((n, r) => n + (Number(r[COL.sizeKB]) || 0), 0);
    out.pages = Math.max(1, Math.ceil(hits.length / FIND_MAX));
    out.page = Math.min(Math.max(0, Math.floor(Number(f.page) || 0)), out.pages - 1);   // the last page may have emptied
    out.first = out.page * FIND_MAX;
    out.rows = hits.slice(out.first, out.first + FIND_MAX).map(r => Object.assign(emailRow_(r), f.event ? { event: eventOf_(r) } : {}));
    return out;
  }

  const unsubscribed = unsubscribedSet_();
  const key = out.groupBy === 'domain' ? COL.domain : COL.fromEmail;
  const groups = {};
  hits.forEach(r => {
    const k = String(r[key]);
    const g = groups[k] = groups[k] || { key: k, name: '', n: 0, unread: 0, inbox: 0, starred: 0, unsub: false, known: false, last: null };
    g.n++;
    if (!g.name && out.groupBy === 'sender') g.name = String(r[COL.fromName]);
    if (r[COL.unread] === true) g.unread++;
    if (hasLabel_(r, 'INBOX')) g.inbox++;
    if (r[COL.starred] === true) g.starred++;
    if (r[COL.hasUnsubscribe] === true) g.unsub = true;
    if (contacts.has(r[COL.fromEmail])) g.known = true;
    const d = r[COL.date];
    if (d instanceof Date && (!g.last || d > g.last)) g.last = d;
    if (f.event && (!g.sample || d > g.sample[COL.date])) g.sample = r;
  });
  let list = Object.values(groups);
  list.forEach(g => { g.unsubscribed = out.groupBy === 'sender' && unsubscribed.has(g.key); });
  list = list.filter(g => groupListed_(f, g.n, g.unsubscribed));
  const sorts = {
    count: (a, b) => b.n - a.n,
    unreadRate: (a, b) => (b.unread / b.n - a.unread / a.n) || (b.n - a.n),
    last: (a, b) => (b.last || 0) - (a.last || 0),
  };
  list = sortBy_(list.sort(sorts[f.sort] || sorts.count), f.order, GROUP_COLUMNS);
  // When groups were filtered out, recompute the totals so the numbers match the list.
  if (Number(f.minEmails) > 0 || f.hideUnsubscribed === '1') {
    out.total = list.reduce((s, g) => s + g.n, 0);
    out.unread = list.reduce((s, g) => s + g.unread, 0);
  }
  out.groupCount = list.length;
  out.truncated = list.length > FIND_MAX;
  // Event lists show each sender's newest matching email as an example.
  out.groups = list.slice(0, FIND_MAX).map(g => Object.assign(g, { last: fmt_(g.last) }, g.sample ? { sample: { subject: String(g.sample[COL.subject]), event: eventOf_(g.sample) } } : {}));
  return out;
}

/** One email as the web app shows it. */
function emailRow_(r) {
  return {
    id: r[COL.id], threadId: r[COL.threadId], date: fmt_(r[COL.date]), fromName: String(r[COL.fromName]),
    fromEmail: r[COL.fromEmail], subject: String(r[COL.subject]), snippet: String(r[COL.snippet]),
    unread: r[COL.unread] === true, inbox: hasLabel_(r, 'INBOX'), unsub: r[COL.hasUnsubscribe] === true,
    starred: r[COL.starred] === true, sizeKB: Number(r[COL.sizeKB]) || 0,
    place: hasLabel_(r, 'SPAM') ? 'spam' : hasLabel_(r, 'DRAFT') ? 'draft' : r[COL.sent] === true ? 'sent' : 'archived',   // when not in the inbox
    to: r[COL.sent] === true ? String(r[COL.to]) : '',
  };
}

/** Web app: the newest emails of one sender or domain that match the current filters; all = up to FIND_MAX instead of 10. */
function peek(f, key, all) {
  f = f || {};
  const { data, contacts } = load_();
  const match = matcher_(f, contacts, data), col = f.groupBy === 'domain' ? COL.domain : COL.fromEmail;
  const hits = data.filter(r => String(r[col]) === String(key) && match(r)).sort((a, b) => b[COL.date] - a[COL.date]);
  return { total: hits.length, rows: hits.slice(0, all === true ? FIND_MAX : 10).map(r => Object.assign(emailRow_(r), f.event ? { event: eventOf_(r) } : {})) };
}

/** Whether a sender/domain group is listed, given the filters that apply to whole groups. */
function groupListed_(f, n, unsubscribed) {
  return !(Number(f.minEmails) > 0 && n < Number(f.minEmails)) && !(f.hideUnsubscribed === '1' && unsubscribed);
}

// ======================= actions =======================

const ACTIONS = {
  archive:  { title: 'Archive',   remove: ['INBOX'],  needs: r => hasLabel_(r, 'INBOX') },
  markRead: { title: 'Mark read', remove: ['UNREAD'], needs: r => r[COL.unread] === true },
  markUnread: { title: 'Mark unread', add: ['UNREAD'], needs: r => r[COL.unread] !== true },
  inbox:    { title: 'Move to inbox', add: ['INBOX'], needs: r => !hasLabel_(r, 'INBOX') && !inTrash_(r) && !hasLabel_(r, 'SPAM') },
  trash:    { title: 'Trash',     add: ['TRASH'],     needs: r => !inTrash_(r) },
  label:    { title: 'Add label' },
  unlabel:  { title: 'Remove label' },
};

/**
 * Turns a selection into the emails an action would change.
 * sel = { filter, keys?: [group keys], ids?: [message ids] }  (neither keys nor ids = all matching)
 * opts = { labelName?, includeStarred?, includeKept? }  Starred emails are skipped unless includeStarred is true.
 * Past events picked by sender or all at once: what Triage would keep (an open invoice, for example) is skipped unless includeKept is true.
 */
function plan_(action, sel, opts, context) {
  const A = Object.prototype.hasOwnProperty.call(ACTIONS, action) && ACTIONS[action];
  if (!A) throw new Error('Unknown action: ' + action);
  const { data, contacts } = context || load_();   // context: the index, already loaded for several plans
  const f = Object.assign({}, sel.filter || {});
  // From Triage: only its candidates, only archiving. Each email is judged again now, also when it was ticked by hand.
  let judge = null;
  if (f.triage) {
    const rules = triageRules_(), stop = triageStop_(rules);
    if (action !== 'archive') throw new Error('Triage only archives.');
    if (stop) throw new Error(stop);
    judge = triager_(data, contacts, rules);
  }
  const candidate = r => { const j = judge(r); return j.status === 'candidate' && (!f.rule || j.rule === f.rule); };
  const match = matcher_(f, contacts, data);
  const keyCol = (f.groupBy || 'sender') === 'domain' ? COL.domain : COL.fromEmail;
  let keys = sel.keys ? new Set(sel.keys.map(String)) : null;
  const ids = sel.ids ? new Set(sel.ids.map(String)) : null;
  // "Select all": only the senders/domains the list shows, not those hidden by a group filter.
  if (!judge && !keys && !ids && f.groupBy !== 'none' && (Number(f.minEmails) > 0 || f.hideUnsubscribed === '1')) {
    const counts = new Map(), gone = keyCol === COL.fromEmail ? unsubscribedSet_() : new Set();
    data.forEach(r => { if (match(r)) { const k = String(r[keyCol]); counts.set(k, (counts.get(k) || 0) + 1); } });
    keys = new Set([...counts.keys()].filter(k => groupListed_(f, counts.get(k), gone.has(k))));
  }
  const ex = getPrivate_();
  let guard = null;
  if (f.event === 'past' && !ids && !judge && ['archive', 'trash'].includes(action) && !(opts && opts.includeKept === true)) {
    const rules = triageRules_();
    if (rules.errors.length) throw new Error('Triage rules can’t be read, so important emails can’t be recognised: ' + rules.errors[0]);
    guard = triager_(data, contacts, rules);
  }
  const keepStarred = !['markRead', 'markUnread', 'inbox'].includes(action) && !(opts && opts.includeStarred === true);   // these never hide or file an email

  let addNames = A.add || [], removeNames = A.remove || [];
  let needs = A.needs;
  if (action === 'label' || action === 'unlabel') {
    const name = userLabelName_(opts && opts.labelName);
    if (action === 'label') { addNames = [name]; needs = r => !hasLabel_(r, name); }
    else { removeNames = [name]; needs = r => hasLabel_(r, name); }
  }

  const res = { action, title: A.title + (judge ? ' from Triage' : ''), ids: [], sizes: {}, sent: 0, kept: 0, keptSample: [], protected: 0, already: 0, senders: new Set(), sample: [], addNames, removeNames };
  data.forEach(r => {
    if (judge ? (ids && !ids.has(String(r[COL.id]))) || !inTriage_(r) || !candidate(r) : ids ? !ids.has(String(r[COL.id])) : !match(r)) return;
    if (keys && !keys.has(String(r[keyCol]))) return;
    if (isPrivateRow_(r, ex)) return;                                        // never touch private mail
    if (!needs(r)) { res.already++; return; }
    if (keepStarred && r[COL.starred] === true) { res.protected++; return; }
    const why = guard && r[COL.starred] !== true ? guard(r) : null;
    if (why && why.status === 'keep') {
      res.kept++;
      if (res.keptSample.length < 5) res.keptSample.push({ from: String(r[COL.fromName] || r[COL.fromEmail]), subject: String(r[COL.subject]), why: why.why });
      return;
    }
    res.ids.push(String(r[COL.id]));
    res.sizes[r[COL.id]] = Number(r[COL.sizeKB]) || 0;
    if (r[COL.sent] === true) res.sent++;
    res.senders.add(r[COL.fromEmail]);
    if (res.sample.length < 5) res.sample.push({ date: fmt_(r[COL.date]), from: String(r[COL.fromName] || r[COL.fromEmail]), subject: String(r[COL.subject]) });
  });
  return res;
}

/**
 * Several changes in one step. choices = { location: ''|'archive'|'inbox', read: ''|'read'|'unread', addLabel, removeLabel }.
 * Each change is planned on its own with all its protections; an email gets exactly the changes it qualifies for.
 */
function comboParts_(choices) {
  const c = choices || {}, parts = [];
  const pick = (v, map, what) => { if (!v) return; if (!Object.prototype.hasOwnProperty.call(map, v)) throw new Error('Unknown ' + what + ': ' + v); parts.push([map[v], {}]); };
  pick(c.location, { archive: 'archive', inbox: 'inbox' }, 'place');
  pick(c.read, { read: 'markRead', unread: 'markUnread' }, 'read status');
  const add = c.addLabel ? userLabelName_(c.addLabel) : '', remove = c.removeLabel ? userLabelName_(c.removeLabel) : '';
  if (add && remove && add.toLowerCase() === remove.toLowerCase()) throw new Error('Adding and removing the same label cancels out. Choose one.');
  if (add) parts.push(['label', { labelName: add }]);
  if (remove) parts.push(['unlabel', { labelName: remove }]);
  if (!parts.length) throw new Error('Choose at least one change.');
  return parts;
}
function comboPlan_(sel, choices, opts) {
  const context = load_();
  const parts = comboParts_(choices).map(([action, o]) => {
    const p = plan_(action, sel, Object.assign({}, opts, o), context);
    return { action, p, title: p.title + (o.labelName ? ` "${o.labelName}"` : '') };
  });
  parts.data = context.data;
  return parts;
}
/** One step per combination of changes, so each email gets exactly its own. */
function comboSteps_(parts) {
  const per = new Map();
  parts.forEach(({ p }) => p.ids.forEach(id => {
    const d = per.get(id) || { addNames: [], removeNames: [] };
    d.addNames.push(...p.addNames); d.removeNames.push(...p.removeNames);
    per.set(id, d);
  }));
  const steps = new Map();
  per.forEach((d, id) => {
    const k = JSON.stringify([d.addNames, d.removeNames]);
    if (!steps.has(k)) steps.set(k, { ids: [], addNames: d.addNames, removeNames: d.removeNames });
    steps.get(k).ids.push(id);
  });
  return [...steps.values()];
}
/** Web app: what several changes at once would do, without doing them. */
function previewCombo(sel, choices, opts) {
  const parts = comboPlan_(sel, choices, opts), steps = comboSteps_(parts), senders = new Set(), first = parts.find(x => x.p.sample.length) || parts[0];
  parts.forEach(x => x.p.senders.forEach(s => senders.add(s)));
  return {
    count: steps.reduce((n, s) => n + s.ids.length, 0), senders: senders.size, sample: first.p.sample,
    parts: parts.map(x => ({ action: x.action, title: x.title, count: x.p.ids.length, already: x.p.already, protected: x.p.protected, kept: x.p.kept })),
    protected: Math.max(...parts.map(x => x.p.protected)), kept: Math.max(...parts.map(x => x.p.kept)),
    keptSample: (parts.find(x => x.p.kept) || first).p.keptSample,
    shown: Object.fromEntries(parts.map(x => [x.action, x.p.ids.join()])),
  };
}
/** Web app: applies several changes as one action with one Undo. Only what the preview showed (opts.shown). */
function actCombo(sel, choices, opts) {
  if (!opts || !opts.shown || typeof opts.shown !== 'object') throw new Error('Preview the changes first.');
  const stale = refresh_();
  if (stale) return stale;
  const parts = comboPlan_(sel, choices, opts), ids = new Set();
  let left = 0;
  parts.forEach(x => {
    left += onlyShown_([x.p], { shown: typeof opts.shown[x.action] === 'string' ? opts.shown[x.action] : '' });
    x.p.ids.forEach(id => ids.add(id));
  });
  const senders = new Set(parts.data.filter(r => ids.has(String(r[COL.id]))).map(r => r[COL.fromEmail]));
  return Object.assign(execute_('combined', parts.map(x => x.title).join(' + '), senders.size, comboSteps_(parts)), { left });
}

/**
 * Web app: the Home page. Cards with ready-made clean-ups, counted from the index. Each card is a Clean up filter,
 * so "Review" and "Archive…" use the normal list, preview, confirmation and Undo. Starred and Private emails are not counted.
 */
const SUGGEST_HIDE_DAYS = 30;
function suggestions() {
  const cache = CacheService.getScriptCache(), hit = cache.get('suggest2');
  const hidden = hiddenSuggestions_();
  let all;
  if (hit) all = JSON.parse(hit);
  else {
    const { data, contacts } = load_(), ex = getPrivate_();
    const base = { location: 'inbox', direction: 'received', groupBy: 'sender', sort: 'count' };
    const defs = [
      { id: 'inactive', title: 'Senders who stopped writing', text: 'No email from them in over a year, but their emails are still in your inbox. People you have written to are left out.', action: 'archive', filter: Object.assign({}, base, { inactive: '365', relation: 'never' }) },
      { id: 'unopened', title: 'Newsletters you never open', text: 'Newsletters with 5 or more emails, none of them ever opened.', action: 'review', filter: Object.assign({}, base, { newsletter: 'yes', neverRead: '1', minEmails: '5' }) },
      { id: 'events', title: 'Past events', text: 'Invitations, bookings and tickets whose date has passed.', action: 'archive', filter: Object.assign({}, base, { event: 'past' }) },
      { id: 'oldunread', title: 'Old unread', text: 'Unread for over a year and still in your inbox.', action: 'review', filter: Object.assign({}, base, { read: 'unread', olderThanDays: '365' }) },
      { id: 'promos', title: 'Old promotions', text: 'Promotions older than 30 days, still in your inbox.', action: 'archive', filter: Object.assign({}, base, { category: 'promotions', olderThanDays: '30' }) },
    ];
    all = defs.map(d => {
      const match = matcher_(d.filter, contacts, data), per = new Map();
      data.forEach(r => {
        if (r[COL.starred] === true || !match(r) || isPrivateRow_(r, ex)) return;
        const k = String(r[COL.fromEmail]), g = per.get(k) || { n: 0, name: String(r[COL.fromName] || k) };
        g.n++; per.set(k, g);
      });
      const groups = [...per.values()].filter(g => g.n >= (Number(d.filter.minEmails) || 1)).sort((a, b) => b.n - a.n);
      return Object.assign(d, { count: groups.reduce((n, g) => n + g.n, 0), senders: groups.length, examples: groups.slice(0, 3).map(g => g.name) });
    });
    try {
      const t = triage({ status: 'candidate' });
      if (!t.stop) all.splice(2, 0, { id: 'triage', title: 'Ready for Triage', text: 'Emails your Triage rules would archive. You check them there first.', action: 'triage', count: t.counts.candidate, senders: 0, examples: [] });
    } catch (e) { Logger.log('Triage card skipped: ' + e); }
    cache.put('suggest2', JSON.stringify(all), 600);
  }
  return { cards: all.filter(c => c.count > 0 && !hidden[c.id]), hidden: all.filter(c => c.count > 0 && hidden[c.id]).length };
}
function hiddenSuggestions_() {
  const now = Date.now(), h = JSON.parse(props().getProperty('SUGGEST_HIDDEN') || '{}');
  Object.keys(h).forEach(k => { if (!(h[k] > now)) delete h[k]; });
  return h;
}
/** Web app: "Not now" hides a card for 30 days; on = false shows all hidden cards again. */
function hideSuggestion(id, on) {
  const h = on === false ? {} : hiddenSuggestions_();
  if (on !== false) {
    if (!/^[a-z]{1,20}$/.test(String(id))) throw new Error('Unknown suggestion.');
    h[id] = Date.now() + SUGGEST_HIDE_DAYS * 86400000;
  }
  props().setProperty('SUGGEST_HIDDEN', JSON.stringify(h));
  return suggestions();
}

/** Web app: what an action would do, without doing it. */
function preview(action, sel, opts) {
  const p = plan_(action, sel, opts);
  return { title: p.title, shown: p.ids.join(), count: p.ids.length, sent: p.sent, kept: p.kept, keptSample: p.keptSample, protected: p.protected, already: p.already,
           senders: p.senders.size, sample: p.sample, labelName: (opts && opts.labelName) || '' };
}

/**
 * Web app: performs an action, updates the index and logs it for Undo.
 * Returns { count, skipped, error, … }. error with count 0 means nothing was changed.
 */
function act(action, sel, opts) {
  const stale = refresh_();
  if (stale) return stale;
  const p = plan_(action, sel, opts), left = onlyShown_([p], opts);
  const title = p.title + (opts && opts.labelName ? ` "${opts.labelName}"` : '');
  return Object.assign(execute_(action, title, p.senders.size, [{ ids: p.ids, addNames: p.addNames, removeNames: p.removeNames, sizes: action === 'trash' ? p.sizes : null }]), { left });
}

/** Before any change: brings in the latest changes from Gmail. Returns a result to show if that isn't possible. */
function refresh_() {
  try { syncChanges_(); return null; }
  catch (e) { return { count: 0, skipped: 0, left: 0, error: 'Could not check the latest state in Gmail: ' + String(e.message || e).slice(0, 250) }; }
}

/**
 * Limits a plan to the emails its preview showed (opts.shown = their ids, as the preview returned them).
 * Returns how many of those no longer qualify, for example because they were starred or archived meanwhile.
 */
function onlyShown_(steps, opts) {
  if (!opts || typeof opts.shown !== 'string') return 0;
  const shown = new Set(opts.shown.split(',').filter(Boolean));
  let n = 0;
  steps.forEach(s => { s.ids = s.ids.filter(id => shown.has(id)); n += s.ids.length; });
  return shown.size - n;
}

/**
 * Changes emails in Gmail, updates the index and logs it as one action for Undo.
 * steps = [{ ids, addNames, removeNames, sizes? }], sizes = { id: KB } to keep for the cleanup totals. Stops at the first error; what was changed until then can be undone.
 */
function execute_(action, title, senders, steps) {
  const planned = steps.reduce((n, s) => n + s.ids.length, 0);
  if (!planned) return { count: 0, skipped: 0 };
  const describe = n => `${title}: ${n} email${n === 1 ? '' : 's'} from ${senders} sender${senders === 1 ? '' : 's'}`;
  const actionId = 'a' + Utilities.getUuid();                     // starts with a letter so Sheets keeps it as text; whole id, so two actions never share one
  const changes = {}, mark = props().getProperty('HISTORY_ID');
  let count = 0, skipped = 0, error = '', firstRow = 0;
  try {
    // All labels first: if one can't be created, nothing has been changed yet.
    steps.forEach(s => {
      s.add = s.addNames.map(n => labelId_(n, true));
      s.remove = s.removeNames.map(n => labelId_(n, false)).filter(Boolean);
    });
    steps.forEach(s => {
      for (let i = 0; i < s.ids.length; i += 1000) {
        // Each batch is logged before Gmail is asked, so even a run that is cut off can be undone.
        const batch = s.ids.slice(i, i + 1000), done = [];
        const row = log_(actionId, action, describe(planned), batch, s);
        try {
          skipped += modify_(batch, s.add, s.remove, ids => done.push(...ids)).length;
        } finally {
          count += done.length;
          done.forEach(id => { changes[id] = { add: s.addNames, remove: s.removeNames }; });
          if (done.length) firstRow = firstRow || row;
          actionsSheet_().getRange(row, 9, 1, 3).setValues([[JSON.stringify(done), false, s.sizes ? JSON.stringify(done.map(id => s.sizes[id])) : '']]);
        }
      }
    });
  } catch (e) {
    error = String(e.message || e).slice(0, 300);
  }
  if (!count) return { count: 0, skipped, error };
  const desc = describe(count);
  if (count !== planned) actionsSheet_().getRange(firstRow, 4).setValue(safe_(desc));
  updateIndex_(changes, mark);
  return { count, actionId, description: desc, skipped, error };
}

/**
 * After Gmail was changed. If the index can't be updated now, the next sync brings the same changes in.
 * mark = the sync position before the change: if a sync ran meanwhile, it is replayed so newer changes win.
 */
function updateIndex_(changes, mark) {
  try { withIndex_(() => { applyNow_(changes); rewind_(mark); }); } catch (e) { Logger.log('The index will be updated by the next sync: ' + e); }
  CacheService.getScriptCache().removeAll(['stats', 'suggest2']);
}

/**
 * Web app: reverses a logged action, part by part. If it fails midway, undoing again continues with the rest.
 * Emails that aren't in the index (private by now, or missing) are left alone (skipped) and stay open in History.
 * Trashed emails are the exception: a rebuilt index has no Trash, so Gmail is asked what is in there, without private mail.
 * Returns { count, skipped, trash: skipped means no longer in Trash (or private), refetch: some have to be indexed again }.
 */
function undo(actionId) {
  try { syncChanges_(); }                                        // an email may have got a private label
  catch (e) { if (comparePending_() || getPrivate_().labels.length) throw e; Logger.log('Undoing without a sync: ' + e); }
  if (props().getProperty('PURGE_PENDING')) purgePrivate_();
  const sh = actionsSheet_();
  const n = sh.getLastRow() - 1;
  if (n < 1) throw new Error('Nothing to undo.');
  const mine = sh.getRange(2, 1, n, 11).getValues().map((r, i) => ({ r, i })).filter(x => String(x.r[0]) === String(actionId) && x.r[8] !== '[]');
  if (!mine.length) throw new Error('Action not found.');
  const open = mine.filter(x => x.r[9] !== true);
  if (!open.length) throw new Error('Already undone.');
  const indexed = knownIds_(sheet_()), changes = {}, mark = props().getProperty('HISTORY_ID');
  const fromTrash = x => JSON.parse(x.r[6]).includes('TRASH'), trash = open.some(fromTrash);
  const trashed = trash ? listTrash_() : new Set(), gone = new Set(trash ? load_().data.filter(r => inTrash_(r) && !trashed.has(r[COL.id])).map(r => r[COL.id]) : []);
  const refetch = open.some(x => fromTrash(x) && JSON.parse(x.r[8]).some(id => trashed.has(id) && !indexed.has(id)));
  if (refetch) props().setProperty('REFETCH', '1');              // before Gmail is changed, so a run that is cut off can't lose them
  let count = 0, skipped = 0;
  try {
    open.forEach(x => {
      const [add, remove, addNames, removeNames, ids] = x.r.slice(4, 9).map(v => JSON.parse(v));
      const allowed = ids.filter(id => fromTrash(x) ? trashed.has(id) || (indexed.has(id) && !gone.has(id)) : indexed.has(id)), undone = new Set();
      modify_(allowed, remove, add, done => {                    // inverse
        count += done.length;
        done.forEach(id => { undone.add(id); changes[id] = { add: removeNames, remove: addNames }; });
      });
      const rest = ids.filter(id => !undone.has(id)), kb = sizesOf_(x.r[10], ids).filter((v, i) => !undone.has(ids[i]));
      skipped += rest.length;
      if (rest.length && !undone.size) return;                   // nothing undone here: leave it as it is
      withIndex_(() => {
        if (rest.length) sh.getRange(sh.getLastRow() + 1, 1, 1, 11).setValues([x.r.slice(0, 3).concat(safe_(x.r[3]), x.r.slice(4, 8), JSON.stringify(rest), false, x.r[10] ? JSON.stringify(kb) : '')]);
        sh.getRange(x.i + 2, 9, 1, 2).setValues([[JSON.stringify([...undone]), true]]);
      });
    });
  } finally {
    updateIndex_(changes, mark);
  }
  return { count, skipped, trash, refetch, description: mine[0].r[3] };
}

/** The ids of all emails in Gmail's Trash, without private ones. */
function listTrash_() {
  const ids = new Set(), q = privateQuery_(getPrivate_());
  let token;
  do {
    const opts = { maxResults: 500, includeSpamTrash: true, labelIds: ['TRASH'] };
    if (q) opts.q = q;
    if (token) opts.pageToken = token;
    const res = gmail_(() => Gmail.Users.Messages.list('me', opts));
    if (!res) throw new Error('Gmail did not return the list of emails.');
    (res.messages || []).forEach(m => ids.add(m.id));
    token = res.nextPageToken;
  } while (token);
  return ids;
}

/** Web app: recent actions for the History tab. */
function getHistory() {
  const out = [];
  const sh = actionsSheet_(), n = sh.getLastRow() - 1;
  if (n > 0) {
    const seen = {};
    sh.getRange(2, 1, n, 10).getValues().forEach(r => {
      const id = String(r[0]);
      if (r[8] === '[]') return;                                 // logged, but Gmail changed nothing
      if (!seen[id]) { seen[id] = { actionId: id, time: fmtTime_(r[1]), action: r[2], description: String(r[3]), undone: true }; out.push(seen[id]); }
      if (r[9] !== true) seen[id].undone = false;                // partly undone can be undone further
      if (r[9] === 'started') seen[id].started = true;           // running, or cut off before it could finish
    });
  }
  const un = ss_().getSheetByName('unsubscribed');
  const m = un ? un.getLastRow() - 1 : 0;
  const unsubs = m > 0 ? un.getRange(2, 1, m, 5).getValues().map(r => ({
    time: fmtTime_(r[0]), sender: String(r[1]), method: String(r[2]), status: String(r[3]), note: String(r[4]) })) : [];
  const done = unsubscribedSet_();
  unsubs.forEach(u => { u.open = u.status === 'link' && !done.has(u.sender.toLowerCase()); });   // a page you still have to visit
  return { actions: out.reverse().slice(0, 1000), unsubscribes: unsubs.reverse().slice(0, 1000) };
}

/** Web app: your Gmail labels (for the label picker). */
function getLabels() {
  return (gmail_(() => Gmail.Users.Labels.list('me')).labels || [])
    .filter(l => l.type === 'user').map(l => l.name).sort((a, b) => a.localeCompare(b));
}

// ======================= organize =======================

const DAY_MS = 86400000;
const ORGANIZE_MAX = 100;           // senders shown at once
/**
 * The labels Organize sorts into.
 * sender: domains that settle it. words: matched in the subject, then the snippet (English / German / Spanish),
 * in the order listed here. leaves: whether an email also leaves the inbox when it is sorted.
 */
const FOLDERS = [
  { name: 'Accounts', hint: 'Logins, security, account notices', when: 'older than 30 days', leaves: (r, age) => age > 30 * DAY_MS,
    sender: /(^|\.)accounts\.google\.com$/,
    words: /passwor[dt]|contraseña|security alert|sicherheits(warnung|hinweis|code)|alerta de seguridad|verification|verify your|verifizier|verificación|bestätigungscode|código de acceso|sign-?in\b|log-?in\b|neue anmeldung|inicio de sesión|\b2fa\b|two-factor|terms of (service|use)|nutzungsbedingungen|privacy policy|datenschutzerklärung|política de privacidad/i },
  { name: 'Travel & Events', hint: 'Bookings, check-in, tickets', when: 'older than 6 months', leaves: (r, age) => age > 182 * DAY_MS,
    sender: /(^|[.-])(booking|airbnb|expedia|hotels|lufthansa|ryanair|easyjet|eurowings|iberia|vueling|klm|bahn|flixbus|renfe|trainline|eventbrite|ticketmaster|eventim)\./,
    words: /\bflights?\b|\bflug|\bvuelos?\b|boarding|check-?in\b|itinerary|\breise|\bviajes?\b|\bhotel|\breservas?\b|reservation|reservierung|buchung|\bbooking|\be-?tickets?\b|your tickets|deine tickets|ihre tickets|tus entradas|konzert|concert/i },
  { name: 'Official & Health', hint: 'Authorities, insurance, doctors, contracts', when: '', leaves: () => false,
    sender: /(^|[.-])(elster|aok|tk|barmer|dak|allianz|huk|doctolib|bund|gob|gov)(\.|$)|finanzamt|versicherung|krankenkasse/,
    words: /finanzamt|\bsteuer(n|erklärung|bescheid)?\b|\btax(es)?\b|impuesto|versicherung|\binsurance|\bseguro (de|médico)|krankenkasse|\barzt|arztpraxis|\bdoctor|\bmédic|\bclinic|klinik|behörde|bürgeramt|embassy|botschaft|consulado|vertrag|\bcontract\b|\bcontrato|\bappointment|\btermin\b|\bcita\b/i },
  { name: 'Finance', hint: 'Banks, bills, invoices, receipts, subscriptions', when: 'already read', leaves: r => r[COL.unread] !== true,
    sender: /(^|[.-])(paypal|klarna|n26|revolut|wise|stripe|visa|mastercard|americanexpress|traderepublic|comdirect|ing|dkb)\.|bank|sparkasse/,
    words: /invoice|rechnung|factura|\breceipt|quittung|\bbeleg|\brecibo|payment|zahlung|\bpagos?\b|mahnung|lastschrift|\bbill\b|amount due|fällig|vencimiento|\bcobro|kontoauszug|extracto|account statement|überweisung|transferencia|subscription|\babo\b|abonnement|suscripción|renewal/i },
  { name: 'Orders', hint: 'Purchases, shipping, returns', when: 'already read', leaves: r => r[COL.unread] !== true,
    sender: /(^|[.-])(amazon|ebay|zalando|dhl|myhermes|dpd|gls|ups|fedex|correos|etsy|aliexpress|mercadolibre|otto)\./,
    words: /\border(ed|s)?\b|bestell|\bpedido|shipped|shipping|shipment|versand|versendet|\benvío|\benviado|delivery|delivered|lieferung|zustellung|\bentrega|tracking|\bsendung|\bpaket|\bpackage|\bpaquete|retoure|rücksendung|devolución/i },
  { name: 'Newsletters', hint: 'Only the ones you want to keep', when: 'all of them', leaves: () => true },
];
const isSorted_ = r => FOLDERS.some(F => hasLabel_(r, F.name));

/** The label one email points to, or ''. Bulk promotions count as newsletters whatever they say ("order now"). */
function folderOf_(r) {
  const bulk = r[COL.hasUnsubscribe] === true;
  if (bulk && ['promotions', 'social', 'forums'].includes(r[COL.category])) return 'Newsletters';
  const by = test => (FOLDERS.find(F => F.words && test(F)) || {}).name;
  const domain = String(r[COL.domain]).toLowerCase();
  return by(F => F.sender.test(domain)) || by(F => F.words.test(r[COL.subject])) || by(F => F.words.test(r[COL.snippet])) || (bulk ? 'Newsletters' : '');
}

/** Received emails that Organize may look at: not trashed, not private, without one of its labels yet. */
function unsorted_(data, location) {
  const ex = getPrivate_();
  return data.filter(r => r[COL.sent] !== true && r[COL.fromEmail] && !inTrash_(r) && (location === 'any' || hasLabel_(r, 'INBOX'))
    && !isSorted_(r) && !isPrivateRow_(r, ex));
}

/**
 * Web app: the biggest senders still to sort, each with a suggested label.
 * opts = { view: todo|rare|people|skipped, location: inbox|any }. Starred emails aren't counted: sorting leaves them alone.
 */
function organize(opts) {
  opts = opts || {};
  const { data, contacts } = load_();
  const senders = {};
  unsorted_(data, opts.location).forEach(r => {
    if (r[COL.starred] === true) return;
    const k = String(r[COL.fromEmail]);
    const g = senders[k] = senders[k] || { key: k, name: String(r[COL.fromName]), n: 0, unread: 0, unsub: false, last: null, votes: {} };
    g.n++;
    if (r[COL.unread] === true) g.unread++;
    if (r[COL.hasUnsubscribe] === true) g.unsub = true;
    if (r[COL.date] instanceof Date && (!g.last || r[COL.date] > g.last)) g.last = r[COL.date];
    const v = folderOf_(r);
    if (v) g.votes[v] = (g.votes[v] || 0) + 1;
  });
  const skipped = skippedSet_(), gone = unsubscribedSet_();
  const views = { todo: [], rare: [], people: [], skipped: [] };
  Object.values(senders).forEach(g => {
    const votes = Object.entries(g.votes).sort((a, b) => b[1] - a[1]);
    g.suggested = votes.length && votes[0][1] * 2 > g.n ? votes[0][0] : '';      // only if most of their emails agree
    g.votes = votes;
    g.known = contacts.has(g.key);
    const news = g.suggested === 'Newsletters';
    if (news && gone.has(g.key)) return;                                         // unsubscribed: nothing to keep
    const view = skipped.has(g.key) ? 'skipped' : g.known && !g.unsub ? 'people' : news && g.n >= 3 && g.unread >= g.n * 0.8 ? 'rare' : 'todo';
    if (view === 'people') g.suggested = '';                                     // people stay in the inbox unless you choose a label
    views[view].push(g);
  });
  const list = (views[opts.view] || views.todo).sort((a, b) => b.n - a.n);
  return {
    folders: FOLDERS.map(F => ({ name: F.name, hint: F.hint, when: F.when })),
    views: Object.fromEntries(Object.keys(views).map(k => [k, views[k].length])),
    emails: list.reduce((n, g) => n + g.n, 0),
    groups: list.slice(0, ORGANIZE_MAX).map(g => Object.assign(g, { last: fmt_(g.last) })),
  };
}

/** choices = [{ sender, label }]; opts = { location, archive, includeStarred }. */
function sortPlan_(choices, opts) {
  opts = opts || {};
  const bySender = new Map((choices || []).map(c => {
    const F = FOLDERS.find(x => x.name === c.label);
    if (!F) throw new Error('Unknown label: ' + c.label);
    return [String(c.sender), F];
  }));
  const steps = {}, labels = {}, senders = new Set(), leaving = [];
  const mayLeave = typeof opts.shownLeaving === 'string' ? new Set(opts.shownLeaving.split(',')) : null;   // archive only what the preview listed
  let starred = 0;
  unsorted_(load_().data, opts.location).forEach(r => {
    const F = bySender.get(String(r[COL.fromEmail]));
    if (!F) return;
    if (r[COL.starred] === true && opts.includeStarred !== true) { starred++; return; }
    const id = String(r[COL.id]);
    const leaves = hasLabel_(r, 'INBOX') && F.leaves(r, Date.now() - r[COL.date]) && (!mayLeave || mayLeave.has(id));
    const L = labels[F.name] = labels[F.name] || { name: F.name, when: F.when, count: 0, leaving: 0, senders: new Set() };
    L.count++; L.senders.add(r[COL.fromEmail]); senders.add(r[COL.fromEmail]);
    if (leaves) { L.leaving++; leaving.push(id); }
    const out = leaves && opts.archive === true, k = F.name + (out ? '|out' : '');
    (steps[k] = steps[k] || { ids: [], addNames: [F.name], removeNames: out ? ['INBOX'] : [] }).ids.push(id);
  });
  return { steps: Object.values(steps), leaving, labels: Object.values(labels), senders: senders.size, protected: starred };
}

/** Web app: what sorting would do, without doing it. */
function sortPreview(choices, opts) {
  const p = sortPlan_(choices, opts);
  return { shown: p.steps.map(s => s.ids.join()).join(), shownLeaving: p.leaving.join(),
           count: p.labels.reduce((n, L) => n + L.count, 0), leaving: p.leaving.length, senders: p.senders,
           protected: p.protected, labels: p.labels.map(L => Object.assign(L, { senders: L.senders.size })) };
}

/** Web app: adds the chosen labels (and archives, if opts.archive) as one action that can be undone. */
function sortSenders(choices, opts) {
  const stale = refresh_();
  if (stale) return stale;
  const p = sortPlan_(choices, opts), left = onlyShown_(p.steps, opts);
  return Object.assign(execute_('sort', 'Sort into ' + p.labels.map(L => L.name).join(', '), p.senders, p.steps), { left });
}

/** Web app: hides a sender from Organize, or brings it back. Changes nothing in Gmail. */
function setSkipped(sender, on) {
  withIndex_(() => {
    const ss = ss_();
    let sh = ss.getSheetByName('skipped');
    if (!sh) {
      sh = ss.insertSheet('skipped');
      sh.getRange(1, 1, 1, 3).setValues([['time', 'sender', 'skipped']]).setFontWeight('bold');
    }
    sh.appendRow([new Date(), safe_(sender), on === true]);
  });
}
function skippedSet_() {
  const sh = ss_().getSheetByName('skipped'), n = sh ? sh.getLastRow() - 1 : 0, out = new Set();
  if (n > 0) sh.getRange(2, 2, n, 2).getValues().forEach(r => {            // the newest entry counts
    const k = String(r[0]).replace(/^'/, '');
    r[1] === true ? out.add(k) : out.delete(k);
  });
  return out;
}

// ======================= triage =======================

/**
 * Sorts received inbox emails into keep, candidate (for archiving) and unsure. Only proposes: archiving goes through act().
 * Protections are checked first and one match is enough. They live here, so the 'triage' sheet can add to them but not switch them off.
 * Patterns are matched against plain_() text: without accents (fällig = fallig), in English / German / Spanish.
 */
const any_ = (...list) => new RegExp(`\\b(?:${list.join('|')})`, 'i');
const TRIAGE_DAYS = { codeDays: 7, newsDays: 30 };
const TRIAGE_SAMPLE = 75;
const TRIAGE_KEEP = [
  ['money', 'Money matter', any_(
    'invoices?\\b', 'receipts?\\b', '(?:re)?payments?\\b', 'pay (?:now|by|your)\\b', 'bills?\\b', 'billing\\b', 'amount due', 'direct debit', 'bank (?:transfer|account|statement|details)', 'statements?\\b', 'credit note', 'tax(?:es)?\\b', 'salary', 'pay ?slip', 'payroll', 'loans?\\b', 'mortgage', 'pension', 'debts?\\b', 'charge(?:d|back)\\b', 'transactions?\\b', 'payouts?\\b', 'iban\\b', 'your (?:\\w+ )?(?:credit|balance)s?\\b',
    '\\w*rechnung', '\\w*mahnung', '\\w*zahlung', '(?:be)?zahlen\\b', 'zahlbar', 'quittung', '\\w*belege?\\b', '\\w*lastschrift', 'uberweis', 'ueberweis', 'kontoaus', 'kontostand', '\\w*steuer(?!ung|n\\b)', 'gehalt', '\\w*kredit', 'darlehen', 'gutschrift', 'rente\\b', 'inkasso', 'forderung', '\\w*guthaben',
    'facturas?\\b', 'facturacion', 'recibos?\\b', 'pagos?\\b', 'pagar\\b', 'abonar\\b', 'cobros?\\b', 'transferencia', 'extracto', 'resumen de (?:cuenta|tarjeta)', 'debito', 'impuesto', 'nomina\\b', 'sueldo', 'prestamo', 'hipoteca', 'deudas?\\b', 'monotributo', 'expensas', 'saldos?\\b', 'cuotas?\\b(?! (?:sin interes|fijas))')],
  ['legal', 'Legal or contract matter', any_(
    'contracts?\\b', 'agreements?\\b', 'legal\\b', 'lawyer', 'attorney', 'court\\b', 'lawsuit', 'landlord', '(?:flat|apartment|property) viewing', 'lease\\b', 'tenan', 'terms (?:of|and)\\b', 'updat\\w+ (?:to )?(?:our|the) (?:\\w+ )?(?:terms|polic)', 'privacy (?:policy|notice)', 'changes? to (?:your|our)\\b', 'your (?:subscription|membership|plan)\\b',
    '\\w*vertrag', '\\w*anwalt', '\\w*gericht(?:e?s|lich)?\\b', 'widerspruch', 'klage\\b', 'vermieter', '\\w*vermietung', 'wohnungs(?:bau|besicht|angebot|gesuch)', 'besichtigung', 'hausverwaltung', '\\w*miete\\b', 'nutzungsbeding', 'geschaftsbeding', 'agb\\b', 'datenschutz(?:erkl|best|hinw)', 'anderung(?:en)? (?:an|bei|der|des|deine|ihre|unsere)', '(?:dein|ihr)e? (?:abo|mitgliedschaft|tarif)',
    'contratos?\\b', 'abogad', 'juzgado', 'demanda judicial', 'alquiler', 'visita (?:al|a la|del|de la) (?:departamento|piso|vivienda|casa)', 'propietario', 'inquilin', 'escriban', 'notari', 'terminos (?:y|de)\\b', 'condiciones (?:de|del|generales)\\b', 'politica de privacidad', 'cambios? en (?:tu|su|nuestr)', '(?:tu|su) (?:suscripcion|membresia|plan)\\b')],
  ['medical', 'Health matter', any_(
    'doctors?\\b', 'medical', 'hospital', 'clinic', 'prescription', 'diagnos', '(?:lab|test) results?\\b', 'vaccin', 'dentist', 'patients?\\b',
    '\\w*arzt(?:in|e|es|lich\\w*|praxis|termin)?\\b', '\\w*arztin', 'praxis\\b', '\\w*klinik', 'krankenhaus', 'krankenkasse', 'krankmeldung', '(?:e-?)?rezept\\b', 'befund', 'impf', 'laborwert', 'therapie',
    'medic[oa]s?\\b', 'receta medica', 'vacuna', 'paciente', 'obra social', 'odontolog', 'resultados de\\b', 'estudios? medico')],
  ['official', 'Official matter or insurance', any_(
    'insurance', 'insurer', 'government', 'embassy', 'consulate', 'visas?\\b', 'passport', 'immigration', 'residence permit', 'citizenship', 'social security', 'authorit(?:y|ies)\\b',
    '\\w*versicherung', '\\w*behorde', '(?:finanz|burger|buerger|standes|auslander|melde|einwohnermelde|jugend|sozial|arbeits|ordnungs|gesundheits|bezirks|landrats|landes|bundes|patent|zoll)amt', '\\w*bescheid\\b', 'bescheinigung', 'ausweis', 'personalausweis', 'reisepass', 'aufenthalt', 'elster\\b', 'botschaft\\b', 'konsulat', 'wahlbenachrichtigung', 'rundfunkbeitrag', 'zoll\\b',
    'seguros?\\b(?= (?:de|del|medico|social|hogar|auto)\\b)', 'aseguradora', 'poliza', 'embajada', 'consulado', 'pasaporte', 'migraciones', 'extranjeria', 'ciudadania', 'dni\\b', 'anses\\b', 'afip\\b', 'arca\\b', 'hacienda\\b', 'seguridad social', 'ministerio', 'municipalidad', 'ayuntamiento', 'gobierno', 'aduana')],
  ['security', 'Account security', any_(
    'passwords?\\b', 'passcode', 'passkey', 'security (?:alert|notice|warning|update|issue|info|settings|check)', '(?:new|recent|unusual|suspicious|failed|blocked|unknown|unrecogni[sz]ed) (?:\\w+ ){0,2}(?:sign-?ins?|log-?ins?|logon|access|activity|devices?|attempts?)\\b', '(?:sign|log)-?(?:in|on) (?:attempt|alert|from|detected|notification)', '(?:signed|logged) in\\b', 'two-factor', '2-step', '2fa\\b', '(?:backup|recovery|reset) (?:codes?|keys?|phone|email|link)', 'account recovery', 'data breach', 'hacked', 'compromised', 'phishing', 'fraud', 'unauthori[sz]ed', 'verify your\\b', 'api keys?\\b', '(?:request|tr(?:y|ying)|attempt)\\w* to (?:access|sign|log|reset|recover|get (?:back )?into)', '(?:get|getting) back into', 'something .{0,15}\\b(?:different|unusual|wrong)',
    'accounts?\\b.{0,40}\\b(?:delet|clos(?:e|ed|ing|ure)\\b|deactivat|inactiv|suspen|lock|restrict|terminat|disabl)', '(?:delet|clos(?:e|ed|ing|ure)\\b|deactivat|suspen|lock|restrict|terminat|disabl)\\w* .{0,20}\\baccount',
    'passwort', 'kennwort', 'sicherheits(?!code)', '(?:neue|ungewohnliche|verdachtige|unbekannte|fehlgeschlagene)[rsn]? (?:\\w+ ){0,2}(?:anmeldung|login|aktivitat|zugriff|gerat|anmeldeversuch)', 'anmeldeversuch', '(?:anfrage|versuch)\\w* .{0,20}\\b(?:zugriff|zugang|anmeld)', 'zugriff auf (?:ihr|dein)', 'etwas .{0,15}\\b(?:anders|ungewohnlich|verdachtig)', 'zwei-faktor', 'wiederherstell', 'zurucksetzen', 'datenleck', 'betrug', 'gehackt', 'unbefugt', 'konto\\b.{0,40}\\b(?:gelosch|geschlossen|schliess|gesperrt|sperr|deaktivier|inaktiv|eingeschrankt)', 'kontosperrung',
    'contrasena', 'alerta de seguridad', 'aviso de seguridad', '(?:nuevo|nueva|reciente|inusual|sospechos[oa]|desconocid[oa]) (?:\\w+ ){0,2}(?:inicio|acceso|actividad|dispositivo|ingreso|intento)', '(?:inicio de sesion|acceso|actividad|ingreso|intento)s? (?:\\w+ ){0,3}(?:nuevo|nueva|inusual|sospechos|desconocid|fallid)', '(?:solicitud|intento|intenta\\w*) (?:de |para )?(?:acce[ds]|ingres|inici|recuper)', 'algo .{0,15}\\b(?:distinto|diferente|inusual|raro|extrano)', 'dos pasos', 'dos factores', 'recuperacion', 'restablec', 'fraude', 'no autorizad', 'verifica tu\\b', 'cuenta\\b.{0,40}\\b(?:elimin|cerr|cierre|suspend|suspens|desactiv|inactiv|bloque|restring)')],
  ['open', 'Something may still be open', any_(
    '(?:action|response|reply|signature|attention) (?:is )?(?:required|needed|requested)', 'please (?:confirm|reply|respond|sign|complete|submit)\\b', '(?:sign|review) (?:the|your|this) document', 'docusign', 'due\\b(?! to\\b)', 'overdue', 'deadlines?\\b', 'no later than', '(?:final|last) (?:notice|warning|call to)', 'your .{0,40}\\b(?:expires?|expired|expiring|will expire)', 'points?\\b.{0,20}\\bexpir', 'trial\\b.{0,25}\\b(?:end|expir|over)', 'cancel(?! any ?time|s? at any time|lation is free)\\w*', 'refund', 'reimburse', 'renew', 'auto-?renew', 'your (?:\\w+ )?(?:application|interview|documents?|warranty)\\b', 'job offer', 'recall\\b', 'safety notice',
    'price (?:increase|change|adjustment|rise|update)', 'prices? .{0,25}\\b(?:going up|increas|chang|ris(?:e|ing)\\b|go up)', '(?:increas|rais)\\w* (?:\\w+ ){0,3}pric', '(?:update|change)s? (?:to|in|of) .{0,25}\\b(?:pricing|prices?|rates?|fees?)\\b', 'pricing (?:update|change)', 'your (?:\\w+ )?(?:trial|quote)\\b', 'left (?:of|in|on) (?:your|the) .{0,15}\\btrial', 'quotations?\\b', '(?:offer|give) you a (?:place|spot|position)', 'new (?:price|rate|pricing)\\b.{0,20}\\b(?:from|for your|starting|effective)',
    '(?:handlung|aktion|antwort|ruckmeldung|unterschrift) (?:ist )?(?:erforderlich|notwendig|notig|erbeten)', 'bitte .{0,30}\\b(?:bestatig|antwort|unterschreib|bezahl|ausfull|einreich)', 'unterschreib', '(?:uber)?fa(?:e)?llig', 'bewerbung', 'kostenvoranschlag', '(?:dein|ihr) (?:\\w+ )?angebot (?:vom|nr|nummer)', '(?:zusage|absage|platz anbieten)\\b', 'unterlagen', 'ruckruf', '(?:deine|ihre) garantie', 'frist(?:en|ende|gerecht|ablauf)?\\b', '\\w+frist(?:en)?\\b', 'stichtag', 'spatestens', 'letzte (?:warnung|aufforderung)', 'ablauf(?:datum|en)?\\b', 'lauft .{0,25}\\bab\\b', 'verfall', 'probe(?:abo|monat|zeitraum)', 'test(?:phase|zeitraum)', 'kundig', '\\w*k(?:u|ue)ndigung', 'stornier', '\\w*erstatt', 'ruckzahlung', '\\w*verlanger', 'preis(?:erhohung|anpassung|anderung|e steigen)', '(?:preis|tarif|beitrag|gebuhr)\\w*\\b.{0,30}\\b(?:steig|erhoh|ander|anpass)', '(?:erhoh|anpass)\\w* .{0,25}\\b(?:preis|tarif|beitrag)',
    'accion (?:requerida|necesaria)', '(?:requiere|necesita)\\w* (?:tu|su) (?:accion|respuesta|firma|atencion)', 'por favor,? (?:confirm|respond|complet|firm)', 'firmar\\b', 'vencimiento', 'venc(?:e|en|ido|ida|era|io)\\b', 'pendientes?\\b', 'plazos?\\b(?! fijo)', 'fecha limite', 'a mas tardar', 'ultimo aviso', 'caduc', 'expira', 'periodo de prueba', 'prueba gratuita', 'cancela(?! cuando quieras| en cualquier momento)\\w*', 'anulacion', '(?<!\\b(?:dar(?:se|te|me)? de|temporada) )baja\\b', 'reembols', 'devolucion', 'reintegro', 'renov', 'postulacion', 'cotizacion', 'presupuesto', '(?:ofrecerte|ofrecerle|darte) (?:un|una) (?:lugar|plaza|puesto|vacante)', 'document(?:os?|acion)\\b', 'retiro del mercado', '(?:tu|su) garantia', 'recordatorio de',
    '(?:aumento|suba|cambio|ajuste|actualizacion|incremento)s? (?:de|del|en) (?:\\w+ )?(?:precio|tarifa|cuota|abono)', '(?:precio|tarifa)s?\\b.{0,25}\\b(?:aument|sub(?:e|en|ira|iran)\\b|cambi)')],
];
/** Banks and official services by address, in addition to the senders Organize knows. */
const BANK = /bank|sparkasse|(?:^|[.@-])(?:hsbc|bbva|santander|galicia|macro|icbc|citi|barclays|caixa|caixabank|sabadell|bankia|bancogalicia|brubank|uala|mercadopago|naranjax|ing|dkb|n26|postbank|commerz|monzo|chase|wellsfargo|hypovereins|unicredit|volksbank|consors|binance|coinbase|kraken|bitpanda|scalable|etoro)\./;
const OFFICIAL = /(?:^|[.@-])(?:\w*bund|bundid|berlin|service\.berlin|europa|gov|gob|gub)\.(?:de|eu|uk|ar|es|uy|com)\b|bundid/;
const LOGIN_CODE = any_(
  '(?:verification|security|log-?in|sign-?in|authentication|one-?time|single-?use|2fa) (?:pass)?codes?\\b', 'one-?time (?:password|pin)\\b', 'otp\\b', 'code to (?:sign|log) in\\b',
  '(?:bestatigungs|bestaetigungs|verifizierungs|anmelde|sicherheits|login-?|einmal)code\\b', 'einmal(?:passwort|kennwort)\\b', 'code (?:zur|fur die) (?:anmeldung|verifizierung)\\b',
  'codigo (?:de )?(?:verificacion|seguridad|inicio de sesion|autenticacion|un solo uso)\\b', 'clave de un solo uso\\b', 'codigo para iniciar sesion\\b').source;
const CODE_PHRASE = new RegExp(LOGIN_CODE, 'gi');
const CODE_ITSELF = '(?<![\\w.,:/#-])(?:(?!(?:19|20)\\d\\d\\b)\\d{4,8}|\\d{3}[ -]\\d{3}|[A-Z]-\\d{5,8}|(?=[A-Z0-9]*\\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,8})(?![\\w/%€$]|[.,:-]\\d)';
/** More than a code: an offer, a purchase, a delivery or a place to go. */
const NOT_ONLY_A_CODE = /[%€$£]|\b(?:eur|usd|ars)\b|\b(?:order|purchase|offer|discount|voucher|coupon|gift|parcel|package|deliver\w*|pick-?up|door|bestell\w*|einkauf|angebot|rabatt|gutschein|paket|liefer\w*|abhol\w*|compra|pedido|oferta|descuento|cupon|regalo|paquete|entrega|retiro)\b/i;
/** A purchase or delivery of your own inside promotional mail. */
const OWN_ORDER = any_(
  'your (?:\\w+ )?(?:order|purchase|package|parcel|delivery|shipment|return|gift card|voucher)\\b(?! now)', 'order (?:confirm|number|no\\b|#|\\d|received|update|status)', 'shipped\\b', 'out for delivery', 'delivered\\b', 'tracking (?:number|id|link)', 'thank(?:s| you) for (?:your )?(?:order|purchas|shopping|buying)',
  '(?:deine?|ihre?)(?:r|n|s|m)? (?:\\w+ )?(?:bestellung|sendung|paket|lieferung|einkauf|rucksendung|geschenk\\w*)\\b', 'bestell(?:bestatigung|nummer|status)', 'auftrags', 'versandbest', 'versendet', 'verschickt', 'unterwegs', 'zugestellt', 'zustellung', 'sendungs', 'retoure',
  '(?:tu|su) (?:\\w+ )?(?:pedido|envio|compra|paquete|orden|tarjeta de regalo)\\b', 'pedido (?:n|#|\\d|confirm|recib)', 'numero de (?:pedido|orden|seguimiento)', 'enviado\\b', 'entregado\\b', 'en camino', 'gracias por (?:tu|su) (?:compra|pedido)');
const REPLY = /^\s*(?:re|aw|antw|fw|fwd|wg|rv|rta|res)\s*:/i;

/** Text as the patterns expect it: no accents, plain quotes and spaces. Same length as `shown`, so a match can be quoted from there. */
function plain_(s) {
  const shown = String(s == null ? '' : s).normalize('NFC').replace(/[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/g, '').replace(/\s/g, ' ');
  return { shown, text: shown.replace(/[^\x00-\x7f]/g, c => c === 'ß' ? 's' : c === '’' || c === '‘' ? "'" : /[\u2010-\u2015]/.test(c) ? '-' : c.normalize('NFD')[0]) };
}

/** Whether this is a login code and nothing else. The code has to stand close to the words that announce it. */
function isLoginCode_(subject, preview) {
  const C = '\u0001', put = t => t.replace(new RegExp(CODE_ITSELF, 'g'), C);
  const near = t => new RegExp(`(?:${LOGIN_CODE})[^.!?]{0,60}?${C}|${C}[^.!?]{0,60}?(?:${LOGIN_CODE})`, 'i').test(put(t));
  const announced = new RegExp(LOGIN_CODE, 'i').test(subject) && new RegExp(CODE_ITSELF).test(subject + ' · ' + preview.slice(0, 120));
  return (announced || near(subject) || near(preview)) && !NOT_ONLY_A_CODE.test(subject + ' ' + preview);
}

/**
 * Returns the function that judges one email: { status: keep|candidate|unsure, rule, why }.
 * all = every indexed email: which conversations you wrote in. contacts = everyone you wrote to.
 */
function triager_(all, contacts, rules) {
  const now = Date.now(), today = fmt_(new Date()), threads = new Set();
  all.forEach(r => { if (r[COL.sent] === true && !/unsubscribe|abbestellen|darse de baja/i.test(String(r[COL.subject]))) threads.add(String(r[COL.threadId])); });
  const sender = name => FOLDERS.find(F => F.name === name).sender;
  const keep = (rule, why) => ({ status: 'keep', rule, why }), unsure = why => ({ status: 'unsure', rule: '', why });
  return r => {
    const from = String(r[COL.fromEmail]).replace(/^'/, '').toLowerCase(), domain = from.split('@')[1] || '';
    // ---- protections
    if (r[COL.starred] === true) return keep('starred', 'Starred');
    if (isPrivateAddr_(from, rules)) return keep('yours', 'On your keep list: sender');
    if (contacts.has(from)) return keep('people', 'You have written to this sender');
    if (threads.has(String(r[COL.threadId]))) return keep('people', 'You wrote in this conversation');
    const S = plain_(r[COL.subject]), P = plain_(r[COL.snippet]), subject = S.text, preview = P.text;
    const text = subject + ' · ' + preview, shown = S.shown + ' · ' + P.shown;
    const own = rules.words.find(w => w.test.test(plain_(r[COL.fromName]).text + ' · ' + text));
    if (own) return keep('yours', `On your keep list: “${own.word}”`);
    const isCode = isLoginCode_(subject, preview);
    const rest = text.replace(CODE_PHRASE, m => ' '.repeat(m.length));       // "one-time password" alone is no security matter
    for (const [rule, why, pattern] of TRIAGE_KEEP) {
      const m = pattern.exec(rest);
      if (m) return keep(rule, `${why}: “${shown.substr(m.index, m[0].length).trim()}”`);
    }
    if (sender('Finance').test(domain) || BANK.test(from)) return keep('money', 'Money matter: bank or payment service');
    if (sender('Official & Health').test(domain) || OFFICIAL.test(from)) return keep('official', 'Official or health sender');
    if (sender('Accounts').test(domain) && !isCode) return keep('security', 'Account security: sent by Google Accounts');
    const event = eventOf_(r, today);
    if (event && event.status === 'upcoming') return keep('event', `Upcoming event: ${event.date}`);
    // ---- archive rules
    if (event) return unsure({ past: `Past event (${event.date}): a refund or invoice may be open`, cancelled: 'Cancelled event: a refund may be open', unknown: 'Event without a clear date' }[event.status]);
    const age = r[COL.date] instanceof Date ? Math.floor((now - r[COL.date]) / DAY_MS) : NaN;
    if (!(age >= 0)) return unsure('No usable date');
    if (REPLY.test(subject)) return unsure('Looks like a reply or a forwarded email');
    if (OWN_ORDER.test(text)) return unsure('Order or delivery');
    const bulk = r[COL.hasUnsubscribe] === true, category = r[COL.category];
    if (isCode) return age > rules.codeDays ? { status: 'candidate', rule: 'code', why: `Login code, ${age} days old` } : unsure(`Login code, not older than ${rules.codeDays} days yet`);
    if (bulk && category === 'promotions') return age > rules.newsDays ? { status: 'candidate', rule: 'news', why: `Newsletter or promotion, ${age} days old` } : unsure(`Newsletter or promotion, not older than ${rules.newsDays} days yet`);
    return unsure(category === 'social' ? 'Social notification' : bulk ? 'Newsletter outside Promotions' : 'No rule fits');
  };
}

/** Received emails in the inbox, the only ones triage looks at. */
const inTriage_ = r => r[COL.sent] !== true && hasLabel_(r, 'INBOX') && !inTrash_(r) && !hasLabel_(r, 'SPAM') && !hasLabel_(r, 'DRAFT');

/**
 * Your own rules from the 'triage' sheet, one per row: sender | address or domain, word | text, codeDays | n, newsDays | n.
 * Anything that can't be read ends up in errors, and triage archives nothing until it is corrected.
 */
function triageRules_() {
  const out = { emails: [], domains: [], words: [], raw: [], errors: [], codeDays: TRIAGE_DAYS.codeDays, newsDays: TRIAGE_DAYS.newsDays };
  const sh = ss_().getSheetByName('triage'), n = sh ? sh.getLastRow() - 1 : 0;
  if (!sh && props().getProperty('TRIAGE_RULES')) out.errors.push('The “triage” tab is missing from the data sheet. Save your rules again to create it.');
  if (n > 0) sh.getRange(2, 1, n, 2).getValues().forEach(([kind, value], i) => {
    const k = String(kind).trim(), v = value instanceof Date ? '' : String(value).replace(/^'/, '').trim();
    if (!k && !v && !(value instanceof Date)) return;
    const e = k in TRIAGE_DAYS ? daysProblem_(v) : k === 'sender' || k === 'word' ? keepEntry_(v, out, k) : 'unknown kind of rule';
    if (e) out.errors.push(`Row ${i + 2} of the “triage” tab: ${e}`);
    else if (k in TRIAGE_DAYS) out[k] = Number(v);
  });
  return out;
}
const daysProblem_ = v => /^\d{1,4}$/.test(String(v).trim()) && Number(v) >= 1 ? '' : 'the number of days has to be a whole number from 1 to 9999';
/** Adds one entry of the keep list to rules. Returns what is wrong with it, or ''. */
function keepEntry_(entry, rules, kind) {
  const v = String(entry).trim(), low = v.toLowerCase();
  const address = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(low), domain = /^@?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(low);
  if (kind === 'sender' || (!kind && (address || domain || v.includes('@')))) {
    if (!address && !domain) return `“${v}” is not an email address or a domain`;
    address ? rules.emails.push(low) : rules.domains.push(low.replace('@', ''));
    rules.raw.push(['sender', v]);
    return '';
  }
  const text = plain_(v).text;
  if (text.replace(/[^\p{L}\p{N}]/gu, '').length < 3) return `“${v}” is too short: use at least 3 letters or digits`;
  rules.words.push({ word: v, test: new RegExp('(?<![\\p{L}\\p{N}])' + text.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&').replace(/ +/g, '\\s+'), 'iu') });
  rules.raw.push(['word', v]);
  return '';
}

/** Why triage may not archive right now, or ''. */
function triageStop_(rules) {
  if (rules.errors.length) return 'Triage is paused: a rule can’t be read. ' + rules.errors[0];
  if (comparePending_()) return COMPARE_FIRST;
  if (!props().getProperty('BACKFILL_DONE') || props().getProperty('REFETCH')) return 'Triage can’t archive yet: the index is still being built, so people you wrote to may be missing.';
  return '';
}

/**
 * Web app: one triage list.
 * opts = { status: candidate|unsure|keep, rule?: news|code, page, order?: as in find, sample?: any text: 75 emails picked at random, the same ones for the same text }
 */
function triage(opts) {
  const t = Date.now();
  opts = opts || {};
  const { data, contacts } = load_(), rules = triageRules_(), judge = triager_(data, contacts, rules), ex = getPrivate_();
  const status = ['candidate', 'unsure', 'keep'].includes(opts.status) ? opts.status : 'candidate';
  const out = { status, rule: status === 'candidate' && opts.rule || '', counts: { candidate: 0, unsure: 0, keep: 0 }, byRule: { news: 0, code: 0 },
                stop: triageStop_(rules), errors: rules.errors, rules: { keep: rules.raw.map(e => e[1]).join('\n'), codeDays: rules.codeDays, newsDays: rules.newsDays } };
  let hits = [];
  data.forEach(r => {
    if (!inTriage_(r) || isPrivateRow_(r, ex)) return;
    const j = judge(r);
    out.counts[j.status]++;
    if (j.status === 'candidate') out.byRule[j.rule]++;
    if (j.status === status && (!out.rule || j.rule === out.rule)) hits.push([r, j]);
  });
  out.total = hits.length;
  if (opts.sample) {
    const order = id => { let h = 2166136261; for (const c of opts.sample + id) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822507); return (h ^ h >>> 13) >>> 0; };
    hits = hits.map(h => [order(String(h[0][COL.id])), h]).sort((a, b) => a[0] - b[0]).slice(0, TRIAGE_SAMPLE).map(x => x[1]);
  }
  hits.sort((a, b) => b[0][COL.date] - a[0][COL.date]);
  hits = sortBy_(hits, opts.order, { date: h => EMAIL_COLUMNS.date(h[0]), from: h => EMAIL_COLUMNS.from(h[0]), subject: h => EMAIL_COLUMNS.subject(h[0]) });
  out.sample = !!opts.sample;
  out.pages = Math.max(1, Math.ceil(hits.length / FIND_MAX));
  out.page = Math.min(Math.max(0, Math.floor(Number(opts.page) || 0)), out.pages - 1);
  out.first = out.page * FIND_MAX;
  out.rows = hits.slice(out.first, out.first + FIND_MAX).map(([r, j]) => Object.assign(emailRow_(r), { why: j.why }));
  Logger.log(`Triage took ${Date.now() - t} ms`);
  return out;
}

/** Web app: saves your keep list (one entry per line) and the two age limits. Returns { error }. Changes nothing in Gmail. */
function saveTriageRules(text, codeDays, newsDays) {
  const r = { emails: [], domains: [], words: [], raw: [] };
  const entries = [...new Set(String(text || '').split('\n').map(l => l.trim()).filter(Boolean))];
  const error = daysProblem_(codeDays) || daysProblem_(newsDays) || entries.map(e => keepEntry_(e, r)).find(Boolean);
  if (error) return { error };
  withIndex_(() => writeTriage_([['codeDays', String(Number(codeDays))], ['newsDays', String(Number(newsDays))]].concat(r.raw)));
  return { error: '' };
}

/** Web app: always keep a sender's emails (on), or take the sender off the keep list again. */
function keepSender(sender, on) {
  withIndex_(() => {
    const rules = triageRules_(), v = String(sender).toLowerCase();
    if (rules.errors.length) throw new Error(rules.errors[0]);
    const problem = keepEntry_(v, { emails: [], domains: [], words: [], raw: [] }, 'sender');
    if (problem) throw new Error(problem);
    const list = rules.raw.filter(e => !(e[0] === 'sender' && e[1].toLowerCase() === v));
    if (on === true) list.push(['sender', v]);
    writeTriage_([['codeDays', String(rules.codeDays)], ['newsDays', String(rules.newsDays)]].concat(list));
  });
}
/** Writes all rules in one go, as text so Sheets doesn't turn them into numbers or dates. */
function writeTriage_(rows) {
  const ss = ss_(), sh = ss.getSheetByName('triage') || ss.insertSheet('triage'), n = Math.max(rows.length, sh.getLastRow() - 1);
  const all = [['rule', 'value']].concat(rows.map(([k, v]) => [k, safe_(v)]));
  while (all.length < n + 1) all.push(['', '']);
  sh.getRange(1, 1, all.length, 2).setNumberFormat('@').setValues(all);
  props().setProperty('TRIAGE_RULES', '1');
}

// ======================= unsubscribe =======================

/**
 * Web app: unsubscribes from senders (by email address) and, if opts.archive,
 * archives all their existing received emails (undoable). Senders that only offer a web page aren't unsubscribed yet: see confirmUnsub.
 * Returns one result per sender: done (one-click or email), link (you must open it), or failed.
 * blocked = the index couldn't be brought up to date, so nobody was contacted.
 */
function unsubscribe(senders, opts) {
  const start = Date.now(), stale = refresh_();
  if (stale) return { results: [], archived: null, blocked: stale.error };
  const { data } = load_();
  const ex = getPrivate_();
  const results = [];
  (senders || []).forEach(sender => {
    sender = String(sender).toLowerCase();
    if (Date.now() - start > 3 * 60 * 1000) { results.push({ sender, status: 'skipped', note: 'Time limit — run again for the rest.' }); return; }
    // newest indexed email from this sender that carries an unsubscribe header
    let latest = null;
    data.forEach(r => {
      if (r[COL.fromEmail] === sender && r[COL.hasUnsubscribe] === true && !inTrash_(r) && !hasLabel_(r, 'SPAM') && !isPrivateRow_(r, ex)
          && (!latest || r[COL.date] > latest[COL.date])) latest = r;
    });
    let res;
    try {
      res = latest ? unsubOne_(String(latest[COL.id])) : { status: 'failed', note: 'No unsubscribe information found.' };
    } catch (e) {
      res = { status: 'failed', note: String(e.message || e).slice(0, 200) };
    }
    res.sender = sender;
    results.push(res);
    unsubLog_(res);
  });

  let archived = null;
  if (opts && opts.archive) {
    const done = results.filter(r => r.status === 'done').map(r => r.sender);
    if (done.length) archived = act('archive', { filter: { direction: 'received', groupBy: 'sender' }, keys: done }, {});
  }
  return { results, archived };
}

/** Web app: you unsubscribed on the sender's own web page. Only now the sender counts as unsubscribed and, if opts.archive, is archived. */
function confirmUnsub(sender, opts) {
  sender = String(sender).toLowerCase();
  const sh = ss_().getSheetByName('unsubscribed'), n = sh ? sh.getLastRow() - 1 : 0;
  if (!(n > 0 && sh.getRange(2, 2, n, 3).getValues().some(r => String(r[0]).replace(/^'/, '').toLowerCase() === sender && r[2] === 'link'))) throw new Error('There is no unsubscribe page for this sender.');
  if (!unsubscribedSet_().has(sender)) unsubLog_({ sender, status: 'done', method: 'web page' });
  return { archived: opts && opts.archive ? act('archive', { filter: { direction: 'received', groupBy: 'sender' }, keys: [sender] }, {}) : null };
}

function unsubOne_(messageId) {
  const m = gmail_(() => Gmail.Users.Messages.get('me', messageId,
    { format: 'metadata', metadataHeaders: ['List-Unsubscribe', 'List-Unsubscribe-Post'] }));
  const h = {};
  ((m && m.payload && m.payload.headers) || []).forEach(x => { h[x.name.toLowerCase()] = x.value; });
  const entries = (String(h['list-unsubscribe'] || '').match(/<([^>]+)>/g) || []).map(e => e.slice(1, -1).trim());
  const https = entries.find(e => /^https:\/\//i.test(e));
  const http = entries.find(e => /^http:\/\//i.test(e));
  const mailto = entries.find(e => /^mailto:/i.test(e));

  // 1) RFC 8058 one-click: a POST to the sender's https endpoint, no page to visit.
  if (https && /^\s*List-Unsubscribe=One-Click\s*$/i.test(h['list-unsubscribe-post'] || '')) {
    const resp = UrlFetchApp.fetch(https, { method: 'post', contentType: 'application/x-www-form-urlencoded',
      payload: 'List-Unsubscribe=One-Click', muteHttpExceptions: true, followRedirects: true });
    const code = resp.getResponseCode();
    if (code >= 200 && code < 300) return { status: 'done', method: 'one-click' };   // a redirect that isn't followed, or an error, is not proof
  }
  // 2) Unsubscribe email.
  if (mailto) {
    sendUnsubEmail_(mailto);
    return { status: 'done', method: 'email' };
  }
  // 3) A web page you have to open yourself.
  if (https || http) return { status: 'link', method: 'link', url: https || http };
  return { status: 'failed', note: 'The sender gives no usable unsubscribe method.' };
}

function sendUnsubEmail_(mailto) {
  const [addrPart, query] = mailto.replace(/^mailto:/i, '').split('?');
  const to = decodeURIComponent(addrPart).trim();
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) throw new Error('Invalid unsubscribe address.');
  const params = {};
  String(query || '').split('&').forEach(kv => {
    const [k, v] = kv.split('=');
    if (k) params[k.toLowerCase()] = decodeURIComponent((v || '').replace(/\+/g, ' '));
  });
  const clean = s => String(s || '').replace(/[\r\n]+/g, ' ').slice(0, 200);
  const raw = [`To: ${to}`, `Subject: ${clean(params.subject) || 'unsubscribe'}`,
    'Content-Type: text/plain; charset=UTF-8', '', clean(params.body) || 'unsubscribe'].join('\r\n');
  gmail_(() => Gmail.Users.Messages.send({ raw: Utilities.base64EncodeWebSafe(raw) }, 'me'), true);
}

function unsubLog_(res) {
  withIndex_(() => {
    const ss = ss_();
    let sh = ss.getSheetByName('unsubscribed');
    if (!sh) {
      sh = ss.insertSheet('unsubscribed');
      sh.getRange(1, 1, 1, 5).setValues([['time', 'sender', 'method', 'status', 'note']]).setFontWeight('bold');
    }
    sh.appendRow([new Date(), safe_(res.sender), res.method || '', res.status, safe_(res.url || res.note || '')]);
    CacheService.getScriptCache().removeAll(['stats', 'suggest2']);
  });
}

function unsubscribedSet_() {
  const sh = ss_().getSheetByName('unsubscribed');
  const n = sh ? sh.getLastRow() - 1 : 0;
  return new Set(n > 0 ? sh.getRange(2, 2, n, 3).getValues()
    .filter(r => r[2] === 'done').map(r => String(r[0]).replace(/^'/, '').toLowerCase()) : []);
}

// ======================= action helpers =======================

/**
 * Applies label changes in chunks of 1,000 (Gmail's batch limit). Calls onDone(ids) with what was changed
 * after each chunk, even if it then fails. Returns the ids Gmail refused as invalid (skipped).
 */
function modify_(ids, add, remove, onDone) {
  const refused = [];
  // One email at a time: one Gmail no longer has is left out (skipped), not counted as changed.
  const one = (id, fn, ok) => {
    try { gmail_(fn, true); ok.push(id); }
    catch (e) { if (/not found|404/i.test(String(e))) refused.push(id); else throw e; }
  };
  const change = (chunk, ok) => {
    try {
      gmail_(() => Gmail.Users.Messages.batchModify({ ids: chunk, addLabelIds: add, removeLabelIds: remove }, 'me'), true);
      ok.push(...chunk);
    } catch (e) {
      // One invalid id makes Gmail refuse the whole batch: halve it until only the bad ids are left out.
      if (/invalid ids? value/i.test(String(e))) {
        if (chunk.length === 1) { refused.push(chunk[0]); return; }
        const half = Math.ceil(chunk.length / 2);
        change(chunk.slice(0, half), ok);
        change(chunk.slice(half), ok);
      }
      // Some accounts refuse TRASH via batchModify: fall back to the dedicated calls.
      else if (add.includes('TRASH') && add.length === 1 && !remove.length) chunk.forEach(id => one(id, () => Gmail.Users.Messages.trash('me', id), ok));
      else if (remove.includes('TRASH') && remove.length === 1 && !add.length) chunk.forEach(id => one(id, () => Gmail.Users.Messages.untrash('me', id), ok));
      else throw e;
    }
  };
  for (let i = 0; i < ids.length; i += 1000) {
    const ok = [];
    try { change(ids.slice(i, i + 1000), ok); }
    finally { if (ok.length && onDone) onDone(ok); }
  }
  if (refused.length) Logger.log(`Gmail refused ${refused.length} message ids, for example ${refused.slice(0, 3).join(', ')}`);
  return refused;
}

/** A label name you may add or remove. Gmail's own labels would archive, trash or mark emails without their own checks. */
const SYSTEM_LABELS = ['INBOX', 'UNREAD', 'TRASH', 'STARRED', 'IMPORTANT', 'SPAM', 'SENT', 'DRAFT', 'CHAT', 'SNOOZED', 'SCHEDULED', 'OUTBOX'];
function userLabelName_(name) {
  name = String(name || '').trim();
  if (!name) throw new Error('Choose a label name.');
  if (SYSTEM_LABELS.includes(name.toUpperCase()) || /^CATEGORY_/i.test(name)) throw new Error(`“${name}” is one of Gmail’s own labels. Use Archive, Mark read, Trash or Gmail itself for that.`);
  return name;
}

/** Label name → id. System labels (INBOX, UNREAD, TRASH…) use their name as id. */
function labelId_(name, createIfMissing) {
  if (/^[A-Z_]+$/.test(name) && ['INBOX', 'UNREAD', 'TRASH', 'STARRED', 'IMPORTANT', 'SPAM'].includes(name)) return name;
  const labels = gmail_(() => Gmail.Users.Labels.list('me')).labels || [];
  const hit = labels.find(l => l.type !== 'system' && l.name.toLowerCase() === name.toLowerCase());
  if (hit) return hit.id;
  if (!createIfMissing) return null;
  const created = gmail_(() => Gmail.Users.Labels.create({ name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }, 'me'));
  LABELS_ = null;
  return created.id;
}

/**
 * Applies label changes to indexed rows. changes = { messageId: { add: [names], remove: [names] } }.
 * Updates the labels, unread, starred and important columns (which sit side by side).
 */
function applyChanges_(changes) { return withIndex_(() => applyNow_(changes)); }
function applyNow_(changes) {
  const sh = sheet_(), n = sh.getLastRow() - 1;
  if (n < 1 || !Object.keys(changes).length) return 0;
  const idCol = sh.getRange(2, COL.id + 1, n, 1).getValues();
  const block = sh.getRange(2, COL.labels + 1, n, 4).getValues();   // labels, unread, starred, important
  const same = (a, b) => a.toLowerCase() === b.toLowerCase(), hidden = getPrivate_().labels;
  let changed = 0, nowPrivate = false;
  idCol.forEach((r, i) => {
    const c = changes[String(r[0])];
    if (!c) return;
    let labels = String(block[i][0]).replace(/^'/, '').split('|').filter(Boolean);
    labels = labels.filter(l => !c.remove.some(x => same(x, l)));
    c.add.forEach(x => { if (!labels.some(l => same(l, x))) labels.push(x); });
    block[i][0] = safe_(labels.join('|'));
    block[i][1] = labels.includes('UNREAD');
    block[i][2] = labels.includes('STARRED');
    block[i][3] = labels.includes('IMPORTANT');
    if (labels.some(l => hidden.includes(l.toLowerCase()))) nowPrivate = true;
    changed++;
  });
  if (changed) sh.getRange(2, COL.labels + 1, n, 4).setValues(block);
  if (nowPrivate) purgePrivate_();                               // got a private label: remove it from the index
  return changed;
}

// ======================= sync with Gmail =======================

/**
 * Runs fn while nothing else changes the index. Held for seconds only, unlike the script lock, which a background
 * run keeps for minutes: actions wait for this one, never for indexing. Don't call Gmail inside.
 */
let INDEX_HELD_ = false;
function withIndex_(fn) {
  if (INDEX_HELD_) return fn();
  const lock = LockService.getUserLock();                        // only you run this app, so one user lock covers everything
  if (!lock.tryLock(60000)) throw new Error('The index is busy. Try again in a minute.');
  INDEX_HELD_ = true;
  try {
    const out = fn();
    SpreadsheetApp.flush();                                      // others must see the result before it is their turn
    return out;
  } finally {
    INDEX_HELD_ = false;
    lock.releaseLock();
  }
}

/**
 * Pulls changes made anywhere (Gmail app, phone, filters, this tool) since the last sync,
 * using Gmail's change history, and applies them to the index. Cheap: only changes are read.
 * Throws while the index has to be compared with Gmail (see comparePending_), so nothing acts on unreliable data.
 */
function syncChanges_() {
  try {
    const n = applyHistory_();
    props().setProperty('SYNC_OK', String(Date.now()));
    props().deleteProperty('SYNC_ERROR');
    return n;
  } catch (e) {
    if (!comparePending_()) props().setProperty('SYNC_ERROR', JSON.stringify({ at: Date.now(), message: String(e.message || e).slice(0, 250) }));
    throw e;
  }
}
function applyHistory_() {
  const p = props();
  for (let attempt = 0; attempt < 5; attempt++) {
    if (comparePending_()) throw new Error(COMPARE_FIRST);
    const start = p.getProperty('HISTORY_ID');
    if (!start) {                                                // an empty index can simply start from now
      const now = String(gmail_(() => Gmail.Users.getProfile('me')).historyId);
      const fresh = withIndex_(() => {
        if (p.getProperty('HISTORY_ID') || sheet_().getLastRow() > 1) return false;
        p.setProperties({ HISTORY_ID: now, COMPARED_AT: String(Date.now()) });
        return true;
      });
      if (fresh) return 0;
      needCompare_('missing', start);
      continue;
    }
    const found = readHistory_(start);
    if (!found) { needCompare_('expired', start); continue; }
    const n = withIndex_(() => {
      if (p.getProperty('HISTORY_ID') !== start || p.getProperty('COMPARE')) return null;   // another sync was faster: start again from its position
      const changed = applyNow_(found.changes);
      SpreadsheetApp.flush();
      p.setProperty('HISTORY_ID', String(found.latest));
      return changed;
    });
    if (n === null) continue;
    if (n) CacheService.getScriptCache().removeAll(['stats', 'suggest2']);
    return n;
  }
  throw new Error('The index is busy. Try again in a minute.');
}

/** Goes back to an earlier sync position, so the next sync replays the changes since then. Use inside withIndex_. */
function rewind_(mark) {
  if (mark && Number(props().getProperty('HISTORY_ID')) > Number(mark)) props().setProperty('HISTORY_ID', String(mark));
}

/** Changes since a sync position, or null if Gmail no longer has them (it keeps about a week). */
function readHistory_(start) {
  const changes = {};
  const get = id => (changes[id] = changes[id] || { add: [], remove: [] });
  let token, latest = start;
  try {
    do {
      const opts = { startHistoryId: start, historyTypes: ['labelAdded', 'labelRemoved', 'messageDeleted'], maxResults: 500 };
      if (token) opts.pageToken = token;
      const res = gmail_(() => Gmail.Users.History.list('me', opts));
      if (!res) return null;                                     // gmail_ returns null on 404
      (res.history || []).forEach(h => {
        (h.labelsAdded || []).forEach(x => {
          const c = get(x.message.id);
          (x.labelIds || []).filter(l => l.indexOf('CATEGORY_') !== 0).map(labelName_).forEach(name => {
            c.remove = c.remove.filter(r => r !== name); c.add.push(name);
          });
        });
        (h.labelsRemoved || []).forEach(x => {
          const c = get(x.message.id);
          (x.labelIds || []).filter(l => l.indexOf('CATEGORY_') !== 0).map(labelName_).forEach(name => {
            c.add = c.add.filter(a => a !== name); c.remove.push(name);
          });
        });
        // Permanently deleted: hide it like trashed mail.
        (h.messagesDeleted || []).forEach(x => { const c = get(x.message.id); c.add.push('TRASH'); c.remove.push('INBOX'); });
      });
      if (res.historyId) latest = res.historyId;
      token = res.nextPageToken;
    } while (token);
  } catch (e) {
    if (/historyId/i.test(String(e))) return null;
    throw e;
  }
  return { changes, latest };
}

// ---- comparing the whole index with Gmail, when the change history can't tell what happened

const COMPARE_FIRST = 'Paused: the index has to be compared with Gmail first.';
const COMPARE_ROWS = 10000;          // indexed emails per step; progress is saved after each one

/**
 * The comparison that is still to be finished, or null. Kept in the COMPARE property until every email was compared:
 * { reason: expired|missing|unverified|restored, since, from: sync position to continue from, before: compared down to this date, done, rows: smaller steps }
 */
function comparePending_() {
  const p = props(), c = p.getProperty('COMPARE');
  if (c) return JSON.parse(c);
  // Earlier versions skipped changes without a trace when the history expired, so an older index is checked once.
  if (p.getProperty('COMPARED_AT') || sheet_().getLastRow() < 2) return null;
  needCompare_('unverified', p.getProperty('HISTORY_ID'));
  return JSON.parse(p.getProperty('COMPARE') || 'null');
}
/** Records that changes may have been missed, unless another sync has moved on from that position. */
function needCompare_(reason, position) {
  withIndex_(() => {
    const p = props();
    if (p.getProperty('COMPARE') || p.getProperty('HISTORY_ID') !== position) return;
    p.setProperty('COMPARE', JSON.stringify({ reason, since: Date.now(), done: 0 }));
    Logger.log(`Sync position ${reason}: actions are paused until the index has been compared with Gmail.`);
  });
}

/**
 * Run this in the script editor to see whether the index is complete. Compares ids only and changes nothing.
 * Private mail is left out of the listing, as everywhere.
 */
function checkIndex() {
  const ex = getPrivate_(), q = privateQuery_(ex), inGmail = new Set();
  let token;
  do {
    const opts = { maxResults: 500, includeSpamTrash: false };
    if (q) opts.q = q;
    if (token) opts.pageToken = token;
    const res = gmail_(() => Gmail.Users.Messages.list('me', opts));
    (res.messages || []).forEach(x => inGmail.add(x.id));
    token = res.nextPageToken;
  } while (token);
  const sh = sheet_(), n = sh.getLastRow() - 1, rows = n > 0 ? sh.getRange(2, 1, n, HEADERS.length).getValues() : [];
  const ids = rows.map(r => r[COL.id]).filter(idOk_), indexed = new Set(ids);
  const out = { gmail: inGmail.size, rows: rows.length, missing: [...inGmail].filter(id => !indexed.has(id)).length, duplicates: ids.length - indexed.size, damaged: rows.length - ids.length,
    private: rows.filter(r => isPrivateRow_(r, ex)).length, notListed: rows.filter(r => idOk_(r[COL.id]) && !inGmail.has(r[COL.id]) && !inTrash_(r) && !hasLabel_(r, 'SPAM')).length, privateEntries: ex.raw.length };
  Logger.log('Index check: ' + JSON.stringify(out));
  return out;
}

/** Run this once in the script editor after restoring the data sheet from its version history. */
function recheck() {
  withIndex_(() => {
    props().setProperties({ COMPARE: JSON.stringify({ reason: 'restored', since: Date.now(), done: 0 }), REFETCH: '1', PURGE_PENDING: '1' });
    props().deleteProperty('FORMULAS_CHECKED');
  });
  CacheService.getScriptCache().removeAll(['stats', 'suggest2']);
  Logger.log('Actions are paused until the index has been compared with Gmail.');
}

/** Syncs; if the index has to be compared first, does that. Needs the script lock, so no emails are being added meanwhile. */
function syncOrCompare_() {
  try { return syncChanges_(); }
  catch (e) { if (!comparePending_()) throw e; }
  let changed = 0;
  try { changed = compareAll_(); }
  catch (e) {
    props().setProperty('SYNC_ERROR', JSON.stringify({ at: Date.now(), message: String(e.message || e).slice(0, 250) }));
    throw e;
  }
  return comparePending_() ? changed : changed + syncChanges_();
}

/**
 * Compares the index with Gmail from the newest to the oldest email and corrects it. Reads ids only, without private mail.
 * Stops after a few minutes and continues there next time. Returns the number of corrected emails.
 */
function compareAll_() {
  const p = props(), start = Date.now(), q = privateQuery_(getPrivate_());
  const save = c => p.setProperty('COMPARE', JSON.stringify(c));
  const c = comparePending_();
  if (c.from && c.q !== q) { c.before = null; c.done = 0; }      // the Private list has changed: start again
  if (!c.from) c.from = String(gmail_(() => Gmail.Users.getProfile('me')).historyId);   // later changes come with the next sync
  c.q = q; save(c);
  const system = ['INBOX', 'UNREAD', 'STARRED', 'IMPORTANT', 'TRASH', 'SPAM'].map(l => ({ id: l, name: l }));
  const labels = system.concat((gmail_(() => Gmail.Users.Labels.list('me')).labels || []).filter(l => l.type === 'user'));
  let changed = 0;
  while (Date.now() - start < LIMIT_MS / 2) {
    const sh = sheet_(), n = sh.getLastRow() - 1;
    const dates = (n > 0 ? sh.getRange(2, COL.date + 1, n, 1).getValues() : []).map(r => Number(r[0])).filter(d => d > 0 && (c.before == null || d < c.before)).sort((a, b) => b - a);
    if (!dates.length) {
      withIndex_(() => {
        p.setProperties({ HISTORY_ID: c.from, COMPARED_AT: String(Date.now()) });
        p.deleteProperty('COMPARE');
      });
      Logger.log(`The index has been compared with Gmail; ${changed} emails corrected in this run.`);
      break;
    }
    const size = c.rows || COMPARE_ROWS, oldest = dates[Math.min(size, dates.length) - 1];
    const now = listLabels_(labels, q, oldest, c.before, start);
    if (!now) {                                                  // out of time: smaller steps from now on, so it always gets further
      c.rows = Math.max(1, Math.ceil(size / 2)); save(c);
      Logger.log(`Comparing ${size} emails took too long; continuing with ${c.rows} at a time.`);
      break;
    }
    const r = withIndex_(() => compareRows_(now, oldest, c.before));
    if (r.missing) p.setProperty('REFETCH', '1');                // emails Gmail has and the index doesn't
    changed += r.changed; c.done += r.compared; c.before = oldest;
    save(c);
  }
  CacheService.getScriptCache().removeAll(['stats', 'suggest2']);
  return changed;
}

/** { id: [label names] } for the emails between two dates (a day more on each side; compareRows_ is exact), or null if out of time. */
function listLabels_(labels, q, oldest, before, start) {
  const range = `after:${Math.floor(oldest / 1000) - 86400}` + (before == null ? '' : ` before:${Math.ceil(before / 1000) + 86400}`);
  const list = labelId => {
    const ids = [];
    let token;
    do {
      if (Date.now() - start > LIMIT_MS) return null;
      const opts = { maxResults: 500, includeSpamTrash: true, q: `${range} ${q}`.trim() };
      if (labelId) opts.labelIds = [labelId];
      if (token) opts.pageToken = token;
      const res = gmail_(() => Gmail.Users.Messages.list('me', opts));
      if (!res) throw new Error('Gmail did not return the list of emails.');   // never take a failed listing for "no emails"
      (res.messages || []).forEach(m => ids.push(m.id));
      token = res.nextPageToken;
    } while (token);
    return ids;
  };
  const now = {}, all = list();
  if (!all) return null;
  all.forEach(id => { now[id] = []; });
  for (const l of labels) {
    const ids = list(l.id);
    if (!ids) return null;
    ids.forEach(id => { if (now[id]) now[id].push(l.name); });
  }
  return now;
}

/** Corrects the index rows between two dates. Not listed = deleted for good or private by now: neither belongs in the index. */
function compareRows_(now, oldest, before) {
  const sh = sheet_(), inside = d => Number(d) >= oldest && (before == null || Number(d) < before);
  const gone = keepRows_(sh, HEADERS.length, r => !idOk_(r[COL.id]) || !inside(r[COL.date]) || now[r[COL.id]], cleanRow_);
  const n = sh.getLastRow() - 1, changes = {}, known = knownIds_(sh);
  let compared = gone;
  if (n > 0) {
    const ids = sh.getRange(2, COL.id + 1, n, 1).getValues(), dates = sh.getRange(2, COL.date + 1, n, 1).getValues(), had = sh.getRange(2, COL.labels + 1, n, 1).getValues();
    ids.forEach(([id], i) => {
      if (!now[id] || !inside(dates[i][0])) return;
      compared++;
      const old = String(had[i][0]).replace(/^'/, '').split('|').filter(l => l && !['SENT', 'DRAFT', 'CHAT'].includes(l));
      const add = now[id].filter(l => !old.includes(l)), remove = old.filter(l => !now[id].includes(l));
      if (add.length || remove.length) changes[id] = { add, remove };
    });
  }
  const missing = Object.keys(now).some(id => !known.has(id) && !now[id].includes('TRASH') && !now[id].includes('SPAM'));
  return { changed: gone + applyNow_(changes), compared, missing };
}

/**
 * How far the index can be trusted. state:
 * ok = in step with Gmail · late = no sync for 3 hours · failed = the last sync failed · paused = must be compared with Gmail first
 * Every action syncs first, so late and failed only block an action if that sync fails too. paused always blocks.
 */
function syncHealth_() {
  const p = props(), c = comparePending_(), ok = Number(p.getProperty('SYNC_OK')) || 0, err = JSON.parse(p.getProperty('SYNC_ERROR') || 'null');
  const out = { state: 'ok', lastSync: ok ? fmtTime_(new Date(ok)) : '', error: err ? err.message : '' };
  if (c) return Object.assign(out, { state: 'paused', reason: c.reason, done: c.done, rows: Math.max(0, sheet_().getLastRow() - 1) });
  if (out.error) out.state = 'failed';
  else if (Date.now() - ok > 3 * 3600 * 1000) out.state = 'late';
  return out;
}

/** Web app: sync now, comparing the whole index if that is needed. busy = a background run is adding emails just now. */
function syncNow() {
  try { return { changed: syncChanges_(), health: syncHealth_() }; }
  catch (e) { if (!comparePending_()) throw e; }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { changed: 0, busy: true, health: syncHealth_() };
  try { return { changed: syncOrCompare_(), health: syncHealth_() }; }
  finally { lock.releaseLock(); }
}

function actionsSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName('actions');
  if (!sh) {
    sh = ss.insertSheet('actions');
    sh.getRange(1, 1, 1, 11).setValues([['actionId', 'time', 'action', 'description', 'addIds', 'removeIds',
      'addNames', 'removeNames', 'messageIds (chunk)', 'undone', 'sizesKB']]).setFontWeight('bold');
  }
  return sh;
}

/** Logs a batch that is about to be changed ('started' in the last column until it is finished). Returns its row. */
function log_(actionId, action, desc, ids, s) {
  return withIndex_(() => {
    const sh = actionsSheet_(), row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, 10).setValues([[actionId, new Date(), action, safe_(desc), JSON.stringify(s.add), JSON.stringify(s.remove),
      JSON.stringify(s.addNames), JSON.stringify(s.removeNames), JSON.stringify(ids), 'started']]);
    return row;
  });
}

/** Writes a 'senders' sheet (top 500 senders) — input for later rules/skills. */
function buildSenderSummary() {
  const r = find({ groupBy: 'sender', direction: 'received' });
  const ss = ss_();
  const sh = ss.getSheetByName('senders') || ss.insertSheet('senders');
  sh.clear();
  const head = ['email', 'name', 'emails', 'unread', 'unreadPct', 'newsletter', 'youWroteToThem', 'last'];
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
  const rows = r.groups.map(g => [safe_(g.key), safe_(g.name), g.n, g.unread, Math.round(100 * g.unread / g.n), g.unsub, g.known, g.last]);
  if (rows.length) sh.getRange(2, 1, rows.length, head.length).setValues(rows);
  sh.setFrozenRows(1);
}

// ======================= helpers =======================

function ss_() {
  const id = props().getProperty('SHEET_ID');
  if (!id) throw new Error('Run setup() first.');
  return SpreadsheetApp.openById(id);
}
function sheet_() { return ss_().getSheetByName('messages'); }

/** All indexed rows + the set of addresses you have ever written to. */
function load_() {
  const sh = sheet_(), n = sh.getLastRow() - 1;
  let data = n > 0 ? sh.getRange(2, 1, n, HEADERS.length).getValues().filter(r => idOk_(r[COL.id])) : [];
  if (props().getProperty('PURGE_PENDING')) { const ex = getPrivate_(); data = data.filter(r => !isPrivateRow_(r, ex)); }
  const contacts = new Set();
  data.forEach(r => {
    // emails you sent count as "people you write to" — except unsubscribe requests
    if (r[COL.sent] === true && !/unsubscribe|abbestellen|darse de baja/i.test(String(r[COL.subject])))
      emails_(r[COL.to]).forEach(e => { if (!/unsub/i.test(e)) contacts.add(e); });
  });
  return { data, contacts };
}
function knownIds_(sh) {
  const n = sh.getLastRow() - 1;
  return new Set(n > 0 ? sh.getRange(2, 1, n, 1).getValues().map(r => r[0]).filter(idOk_) : []);
}
/**
 * Adds fetched emails to the index. since = the sync position before they were fetched: if a sync ran meanwhile,
 * it couldn't update these rows yet, so the next sync starts from there again (repeating changes is harmless).
 */
function append_(sh, rows, since) {
  if (!rows.length) return;
  withIndex_(() => {
    const ex = getPrivate_();                                    // the Private list may have changed since the fetch
    const keep = rows.filter(r => !isPrivateRow_(r, ex));
    if (keep.length) writeRows_(sh, sh.getLastRow() + 1, keep);
    rewind_(since);
  });
}
/** Writes index rows with id and threadId as plain text, so Sheets can't turn them into numbers. */
function writeRows_(sh, row, rows) {
  sh.getRange(row, COL.id + 1, rows.length, 2).setNumberFormat('@');
  sh.getRange(row, 1, rows.length, HEADERS.length).setValues(rows);
}
/** False for ids that Sheets converted to a number (those can't be trusted even if they look right). */
function idOk_(id) { return typeof id === 'string' && /^[0-9a-f]{12,16}$/.test(id); }
function saveState_(token, pending) {
  props().setProperties({ PAGE_TOKEN: token, PENDING: JSON.stringify(pending) });
}
function parseAddr_(s) {
  const m = s.match(/^\s*"?(.*?)"?\s*<([^>]+)>\s*$/);
  return m ? [m[1].trim(), m[2].trim().toLowerCase()] : ['', s.trim().toLowerCase()];
}
function emails_(s) {
  return (String(s || '').match(/[\w.+'-]+@[\w-]+(\.[\w-]+)+/g) || []).map(e => e.toLowerCase());
}
/** Stops Sheets from treating text starting with = + - @ as a formula. */
function safe_(s) { s = String(s == null ? '' : s); return /^[\s\u0000-\u001f]*[=+\-@]/.test(s) ? "'" + s : s; }
function decode_(s) {
  return s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function hasLabel_(r, name) {
  const n = name.toLowerCase();
  return String(r[COL.labels]).toLowerCase().replace(/^'/, '').split('|').includes(n);
}
function inTrash_(r) { return hasLabel_(r, 'TRASH'); }
function fmtTime_(d) { return d instanceof Date ? Utilities.formatDate(d, TZ, 'yyyy-MM-dd HH:mm') : String(d); }
function fmt_(d) { return d instanceof Date ? Utilities.formatDate(d, TZ, 'yyyy-MM-dd') : ''; }

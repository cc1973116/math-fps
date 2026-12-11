// Teacher area: create a class, then read how the class is doing.
import './teacher.css';
import { api, apiConfigured, ApiError } from '../services/api.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

/** Teaching suggestions for each mistake type (for the teacher, not the students). */
const TIPS = {
  carry: '用直式或積木複習「個位滿十，向十位進一」。',
  borrow: '複習退位：個位不夠減時，向十位借 1 當 10。可用「借一還十」口訣。',
  op: '提醒學生先圈出運算符號再計算。',
  table: '加強這幾排九九乘法的背誦，可用「跳著數」幫助記憶。',
  tens: '請學生計算後回頭檢查十位數。',
  off1: '多為粗心，可以鼓勵學生算完再檢查一次。',
  near: '計算不熟練，可多做同類型的口算練習。',
};
const OP_NAMES = { '+': '加法', '-': '減法', '×': '乘法' };
const STORE_KEY = 'mathfps.teacher';

const state = { code: null, key: null, range: 'month', info: null, report: null, created: null };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.style.opacity = '1';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.style.opacity = '0'), 1800);
}

function setMsg(el, text, tone = 'text-rose-600') {
  el.textContent = text ?? '';
  el.className = `text-sm min-h-5 ${tone}`;
}

function errorText(err, what) {
  if (!(err instanceof ApiError)) return '發生錯誤，請再試一次。';
  if (err.offline) {
    showOffline(err);
    return '目前無法連線到伺服器，請稍後再試。';
  }
  if (err.status === 429) return '操作太頻繁了，請稍等一下再試。';
  if (err.status === 403 && err.code === 'key') return '班級代碼或管理碼不正確。';
  if (err.status === 403 && err.code === 'invite') return '邀請碼不正確，請向網站管理員確認。';
  if (err.status === 422 && err.code === 'label') return '這個班級名稱不適合，請換一個（不可有不雅字詞、電話或網址）。';
  return `${what}失敗（${err.status}），請再試一次。`;
}

function showOffline(err) {
  $('#offline').classList.remove('hidden');
  $('#offline-reason').textContent = err?.code === 'not_configured' ? '（網站尚未設定伺服器網址）' : '';
}

const pct = (r) => (r == null ? '—' : `${Math.round(r * 100)}%`);
const rateClass = (r) =>
  r == null ? 'bg-slate-100 text-slate-400' : r >= 0.8 ? 'bg-emerald-100 text-emerald-800' : r >= 0.6 ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800';
const barColor = (r) => (r == null ? 'bg-slate-300' : r >= 0.8 ? 'bg-emerald-500' : r >= 0.6 ? 'bg-amber-500' : 'bg-rose-500');

function fmtDate(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function fmtAgo(iso) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return '今天';
  if (days === 1) return '昨天';
  if (days < 30) return `${days} 天前`;
  return fmtDate(iso);
}

/** Text node helper: never put student nicknames into innerHTML. */
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------
function showTab(tab) {
  $$('#tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('[data-panel]').forEach((p) => p.classList.add('hidden'));
  if (tab === 'view') {
    (state.code ? $('#panel-report') : $('#panel-login')).classList.remove('hidden');
  } else {
    (state.created ? $('#panel-created') : $('#panel-create')).classList.remove('hidden');
  }
}

// ---------------------------------------------------------------------------
// Sign in / report
// ---------------------------------------------------------------------------
function saveLogin(remember) {
  const data = JSON.stringify({ code: state.code, key: state.key });
  sessionStorage.setItem(STORE_KEY, data);
  if (remember) localStorage.setItem(STORE_KEY, data);
}

function loadLogin() {
  try {
    return JSON.parse(sessionStorage.getItem(STORE_KEY) ?? localStorage.getItem(STORE_KEY) ?? 'null');
  } catch {
    return null;
  }
}

function logout() {
  sessionStorage.removeItem(STORE_KEY);
  localStorage.removeItem(STORE_KEY);
  Object.assign(state, { code: null, key: null, info: null, report: null });
  $('#login-key').value = '';
  showTab('view');
}

async function signIn(code, key, remember) {
  const btn = $('#login-btn');
  btn.disabled = true;
  setMsg($('#login-msg'), '讀取中…', 'text-slate-500');
  try {
    const res = await api.teacherReport(code, key, state.range);
    state.code = res.class.code;
    state.key = key;
    saveLogin(remember);
    setMsg($('#login-msg'), '');
    render(res);
    showTab('view');
  } catch (err) {
    setMsg($('#login-msg'), errorText(err, '讀取'));
  } finally {
    btn.disabled = false;
  }
}

async function reload() {
  $('#r-loading').classList.remove('hidden');
  try {
    render(await api.teacherReport(state.code, state.key, state.range));
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      logout();
      setMsg($('#login-msg'), '管理碼已失效，請重新輸入。');
    } else toast(errorText(err, '讀取'));
  } finally {
    $('#r-loading').classList.add('hidden');
  }
}

function renderClassInfo(info) {
  state.info = info;
  $('#r-label').textContent = info.label;
  $('#r-code').textContent = info.code;
  $('#r-empty-code').textContent = info.code;
  $('#r-expires').textContent = fmtDate(info.expiresAt);
  const expired = new Date(info.expiresAt).getTime() < Date.now();
  const status = $('#r-status');
  if (!info.isActive) {
    status.textContent = '已停用';
    status.className = 'badge bg-slate-200 text-slate-700';
  } else if (expired) {
    status.textContent = '已過期';
    status.className = 'badge bg-rose-100 text-rose-700';
  } else {
    status.textContent = '使用中';
    status.className = 'badge bg-emerald-100 text-emerald-700';
  }
  $('#btn-toggle-active').textContent = info.isActive ? '停用班級' : '重新啟用';
}

function render(res) {
  state.report = res.report;
  renderClassInfo(res.class);
  $$('#range-tabs .chip').forEach((c) => c.classList.toggle('active', c.dataset.range === res.range));

  const r = res.report;
  const empty = r.runs === 0;
  $('#r-empty').classList.toggle('hidden', !empty);
  $('#r-content').classList.toggle('hidden', empty);
  $('#r-truncated').classList.toggle('hidden', !res.truncated);
  if (empty) return;

  $('#s-players').textContent = r.players;
  $('#s-runs').textContent = r.runs;
  $('#s-rate').textContent = pct(r.overall.rate);
  $('#s-wrong').textContent = `${r.overall.w}／${r.overall.m}`;

  // Per-operation bars
  const ops = $('#ops');
  ops.replaceChildren();
  for (const op of ['+', '-', '×']) {
    const o = r.ops[op];
    const row = el('div');
    const head = el('div', 'flex items-baseline justify-between text-sm mb-1');
    head.append(el('span', 'font-bold', `${op} ${OP_NAMES[op]}`));
    head.append(el('span', 'text-slate-500', o.answers ? `${pct(o.rate)}（${o.answers} 題）` : '尚無資料'));
    const track = el('div', 'h-3 rounded-full bg-slate-100 overflow-hidden');
    const bar = el('div', `h-full rounded-full ${barColor(o.rate)}`);
    bar.style.width = `${Math.round((o.rate ?? 0) * 100)}%`;
    track.append(bar);
    row.append(head, track);
    ops.append(row);
  }

  // Mistakes
  const ms = $('#mistakes');
  ms.replaceChildren();
  if (r.mistakes.length === 0) ms.append(el('p', 'text-sm text-slate-500', '這段期間沒有答錯的紀錄 🎉'));
  for (const m of r.mistakes.slice(0, 6)) {
    const row = el('div');
    const head = el('div', 'flex items-baseline justify-between text-sm');
    head.append(el('span', 'font-bold', m.label));
    head.append(el('span', 'text-slate-500', `${m.count} 次・${pct(m.share)}`));
    const track = el('div', 'h-2 mt-1 rounded-full bg-slate-100 overflow-hidden');
    const bar = el('div', 'h-full rounded-full bg-cyan-500');
    bar.style.width = `${Math.round(m.share * 100)}%`;
    track.append(bar);
    row.append(head, track, el('p', 'text-xs text-slate-500 mt-1', `教學建議：${TIPS[m.tag] ?? ''}`));
    ms.append(row);
  }

  // Students who may need attention
  const weak = r.students.filter((s) => s.weak.length);
  $('#attention-card').classList.toggle('hidden', weak.length === 0);
  const att = $('#attention');
  att.replaceChildren();
  for (const s of weak) {
    const li = el('li');
    li.append(el('b', '', s.nickname), document.createTextNode('：'));
    li.append(
      document.createTextNode(s.weak.map((op) => `${OP_NAMES[op]} ${pct(s.ops[op].rate)}`).join('、')),
    );
    if (s.topMistake) li.append(el('span', 'text-slate-500', `（最常見：${s.topMistake.label}）`));
    att.append(li);
  }

  // Student table
  const tb = $('#students');
  tb.replaceChildren();
  for (const s of r.students) {
    const tr = el('tr', 'border-b border-slate-100');
    tr.append(el('td', 'py-2 pr-3 font-bold', s.nickname));
    tr.append(el('td', 'py-2 pr-3 text-right', String(s.runs)));
    tr.append(el('td', 'py-2 pr-3 text-right font-mono', String(s.best)));
    for (const op of ['+', '-', '×']) {
      const td = el('td', 'py-2 pr-3 text-center');
      const o = s.ops[op];
      const chip = el('span', `rate ${rateClass(o.rate)}`, pct(o.rate));
      chip.title = o.answers ? `答對 ${o.c}・答錯 ${o.w}・漏答 ${o.m}` : '尚無資料';
      td.append(chip);
      tr.append(td);
    }
    tr.append(el('td', 'py-2 pr-3 text-slate-600', s.topMistake ? s.topMistake.label : '—'));
    tr.append(el('td', 'py-2 text-slate-500', fmtAgo(s.lastAt)));
    tb.append(tr);
  }
}

function downloadCsv() {
  const r = state.report;
  if (!r) return;
  const rows = [['暱稱', '場次', '最高分', '答對', '答錯', '加法答對率', '減法答對率', '乘法答對率', '最常見錯誤', '最後遊玩']];
  for (const s of r.students) {
    rows.push([
      s.nickname,
      s.runs,
      s.best,
      s.solved,
      s.wrong,
      pct(s.ops['+'].rate),
      pct(s.ops['-'].rate),
      pct(s.ops['×'].rate),
      s.topMistake?.label ?? '',
      fmtDate(s.lastAt),
    ]);
  }
  // Quote every cell; prefix cells that a spreadsheet would read as a formula.
  const cell = (v) => {
    let t = String(v);
    if (/^[=+\-@]/.test(t)) t = `'${t}`;
    return `"${t.replace(/"/g, '""')}"`;
  };
  const csv = '﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${state.info.label}-${state.range}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function updateClass(action, confirmText) {
  if (confirmText && !confirm(confirmText)) return;
  try {
    const res = await api.teacherUpdateClass(state.code, state.key, action);
    renderClassInfo(res.class);
    toast(action === 'extend' ? '已延長 6 個月' : action === 'deactivate' ? '班級已停用' : '班級已重新啟用');
  } catch (err) {
    toast(errorText(err, '更新'));
  }
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------
async function createClass(e) {
  e.preventDefault();
  const btn = $('#create-btn');
  btn.disabled = true;
  setMsg($('#create-msg'), '建立中…', 'text-slate-500');
  try {
    const res = await api.teacherCreateClass(
      $('#create-label').value.trim(),
      Number($('#create-months').value),
      $('#create-invite').value.trim() || undefined,
    );
    state.created = res;
    setMsg($('#create-msg'), '');
    $('#c-label').textContent = res.label;
    $('#c-code').textContent = res.code;
    $('#c-key').textContent = res.key;
    const gameUrl = new URL('./', location.href).href;
    $('#c-note').value =
      `數學射擊遊戲：打開 ${gameUrl} ，在開始畫面的「班級代碼」輸入 ${res.code} ，就能參加「${res.label}」的班級排行榜。\n暱稱請不要用真實姓名。`;
    $('#c-saved').checked = false;
    $('#c-go').disabled = true;
    showTab('create');
  } catch (err) {
    setMsg($('#create-msg'), errorText(err, '建立'));
  } finally {
    btn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
function setup() {
  $$('#tabs .tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

  $('#login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    signIn($('#login-code').value.trim(), $('#login-key').value.trim(), $('#login-remember').checked);
  });
  $$('#range-tabs .chip').forEach((c) =>
    c.addEventListener('click', () => {
      state.range = c.dataset.range;
      reload();
    }),
  );
  $('#btn-logout').addEventListener('click', logout);
  $('#btn-csv').addEventListener('click', downloadCsv);
  $('#btn-print').addEventListener('click', () => print());
  $('#btn-extend').addEventListener('click', () => updateClass('extend'));
  $('#btn-toggle-active').addEventListener('click', () =>
    state.info?.isActive
      ? updateClass('deactivate', '停用後，學生就不能再用這個班級代碼加入，已經有的成績會保留。確定要停用嗎？')
      : updateClass('activate'),
  );

  $('#create-form').addEventListener('submit', createClass);
  $('#c-saved').addEventListener('change', (e) => ($('#c-go').disabled = !e.target.checked));
  $('#c-go').addEventListener('click', () => {
    const { code, key } = state.created;
    state.created = null;
    $('#create-form').reset();
    $('#login-code').value = code;
    $('#login-key').value = key;
    signIn(code, key, false);
  });

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-copy]');
    if (!btn) return;
    const src = $(btn.dataset.copy);
    const text = 'value' in src && src.tagName === 'TEXTAREA' ? src.value : src.textContent;
    try {
      await navigator.clipboard.writeText(text);
      toast('已複製');
    } catch {
      toast('無法自動複製，請手動選取');
    }
  });

  // Warn before leaving while the new admin key is still on screen.
  window.addEventListener('beforeunload', (e) => {
    if (state.created && !$('#c-saved').checked) e.preventDefault();
  });

  if (!apiConfigured) {
    showOffline(new ApiError(0, 'not_configured'));
    $$('form button[type=submit]').forEach((b) => (b.disabled = true));
  } else {
    api
      .teacherConfig()
      .then((cfg) => $('#create-invite-block').classList.toggle('hidden', !cfg.inviteRequired))
      .catch((err) => err instanceof ApiError && err.offline && showOffline(err));
  }

  const saved = loadLogin();
  const params = new URLSearchParams(location.search);
  if (params.get('tab') === 'create') showTab('create');
  else showTab('view');
  if (saved?.code && saved?.key && apiConfigured) {
    $('#login-code').value = saved.code;
    signIn(saved.code, saved.key, !!localStorage.getItem(STORE_KEY));
  }
}

setup();

import { STATE, $ } from '../core/state.js';
import { api, apiConfigured, ApiError } from '../services/api.js';
import { randomSeed } from '@game/rng.js';
import { startGame, requestPointerLockSafe, exitPointerLockSafe } from '../game/game.js';
import { show, hide } from './hud.js';

const LS_NICK = 'mathfps.nickname';
const LS_CLASS = 'mathfps.classCode';
const LS_RULES = 'mathfps.rulesSeen';
const CLASS_RE = /^[A-HJKMNP-Z2-9]{6}$/;
const DEBOUNCE_MS = 400;

const MSG = {
  nickOk: '✓ 可以使用這個暱稱',
  nickBad: '這個暱稱不適合喔，請換一個友善的名字！',
  nickTooLong: '暱稱最多 10 個字',
  nickChecking: '檢查中…',
  classOk: (label) => `✓ ${label}`,
  classBad: '找不到這個班級代碼（或已過期），請向老師確認；不參加班級排行可以留空',
  classFormat: '班級代碼是 6 碼英文和數字',
  rateLimited: '操作太頻繁了，請稍等一下再試',
  outdated: '遊戲已經更新了！請重新整理頁面（按 F5 或下拉重新載入）再開始',
};

const ui = {
  /** 'empty' | 'checking' | 'ok' | 'bad' */
  nick: 'empty',
  /** 'empty' | 'checking' | 'ok' | 'bad' */
  cls: 'empty',
  classLabel: null,
  guest: !apiConfigured,
  starting: false,
};
let nickTimer = null;
let classTimer = null;
let nickSeq = 0;
let classSeq = 0;

export const playerIdentity = () => ({
  nickname: $('nickname-input').value.trim(),
  classCode: ui.cls === 'ok' ? normClass($('class-input').value) : null,
  classLabel: ui.cls === 'ok' ? ui.classLabel : null,
  guest: ui.guest,
});

const normClass = (v) => v.normalize('NFKC').trim().toUpperCase();

function setField(prefix, state, message, tone) {
  const input = $(`${prefix}-input`);
  input.classList.toggle('is-ok', state === 'ok');
  input.classList.toggle('is-bad', state === 'bad');
  $(`${prefix}-icon`).textContent = state === 'ok' ? '✓' : state === 'bad' ? '✗' : '';
  $(`${prefix}-icon`).className =
    `absolute right-3 top-1/2 -translate-y-1/2 text-lg font-black ${state === 'ok' ? 'text-emerald-300' : 'text-rose-400'}`;
  const msg = $(`${prefix}-msg`);
  msg.textContent = message ?? '';
  msg.className = `text-xs mt-1 min-h-4 ${tone ?? 'text-cyan-200/70'}`;
}

/** Short technical reason shown under the guest notice, to help whoever runs the server. */
function guestReason(err) {
  if (!err) return '';
  if (err.code === 'not_configured') return '原因：未設定伺服器網址（VITE_API_BASE）';
  if (err.status === 0 && err.code === 'timeout') return '原因：伺服器回應逾時';
  if (err.status === 0) return '原因：連不上伺服器（網路中斷，或伺服器的 ALLOWED_ORIGINS 不允許這個網址）';
  return `原因：伺服器錯誤 ${err.status}（${err.code}）`;
}

function setGuest(on, err = null) {
  ui.guest = on;
  $('guest-notice').classList.toggle('hidden', !on);
  $('guest-reason').textContent = on ? guestReason(err) : '';
  refreshStartButton();
}

function refreshStartButton() {
  const btn = $('btn-start-game');
  if (ui.starting) {
    btn.disabled = true;
    btn.textContent = '連線中…';
    return;
  }
  if (ui.guest) {
    btn.disabled = false;
    btn.textContent = '以訪客模式開始';
    return;
  }
  const ready = ui.nick === 'ok' && (ui.cls === 'ok' || ui.cls === 'empty');
  btn.disabled = !ready;
  btn.textContent = '開始任務';
}

function handleNetworkError(err) {
  if (err instanceof ApiError && err.offline) {
    setGuest(true, err);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Nickname
// ---------------------------------------------------------------------------
function onNicknameInput() {
  clearTimeout(nickTimer);
  const value = $('nickname-input').value.trim();
  const seq = ++nickSeq;

  if (!value) {
    ui.nick = 'empty';
    setField('nickname', 'empty', '');
  } else if ([...value].length > 10) {
    ui.nick = 'bad';
    setField('nickname', 'bad', MSG.nickTooLong, 'text-rose-300');
  } else {
    ui.nick = 'checking';
    setField('nickname', 'checking', MSG.nickChecking);
    nickTimer = setTimeout(() => checkNicknameNow(value, seq), DEBOUNCE_MS);
  }
  refreshStartButton();
}

async function checkNicknameNow(value, seq) {
  if (!apiConfigured) return;
  try {
    const res = await api.checkNickname(value);
    if (seq !== nickSeq) return; // a newer edit is in flight
    setGuest(false);
    ui.nick = res.ok ? 'ok' : 'bad';
    setField('nickname', ui.nick, res.ok ? MSG.nickOk : MSG.nickBad, res.ok ? 'text-emerald-300' : 'text-rose-300');
    if (res.ok) localStorage.setItem(LS_NICK, value);
  } catch (err) {
    if (seq !== nickSeq) return;
    ui.nick = 'empty';
    if (!handleNetworkError(err)) {
      setField('nickname', 'empty', err.status === 429 ? MSG.rateLimited : '', 'text-amber-300');
    } else {
      setField('nickname', 'empty', '');
    }
  }
  refreshStartButton();
}

// ---------------------------------------------------------------------------
// Class code (optional)
// ---------------------------------------------------------------------------
function onClassInput() {
  clearTimeout(classTimer);
  const input = $('class-input');
  const code = normClass(input.value);
  if (input.value !== code) input.value = code;
  const seq = ++classSeq;
  ui.classLabel = null;

  if (!code) {
    ui.cls = 'empty';
    setField('class', 'empty', '');
    localStorage.removeItem(LS_CLASS);
  } else if (code.length < 6) {
    ui.cls = 'checking';
    setField('class', 'empty', '');
  } else if (!CLASS_RE.test(code)) {
    ui.cls = 'bad';
    setField('class', 'bad', MSG.classFormat, 'text-rose-300');
  } else {
    ui.cls = 'checking';
    setField('class', 'checking', MSG.nickChecking);
    classTimer = setTimeout(() => checkClassNow(code, seq), DEBOUNCE_MS);
  }
  refreshStartButton();
}

async function checkClassNow(code, seq) {
  if (!apiConfigured) return;
  try {
    const res = await api.checkClass(code);
    if (seq !== classSeq) return;
    setGuest(false);
    ui.cls = res.ok ? 'ok' : 'bad';
    ui.classLabel = res.ok ? res.label : null;
    setField('class', ui.cls, res.ok ? MSG.classOk(res.label) : MSG.classBad, res.ok ? 'text-emerald-300' : 'text-rose-300');
    if (res.ok) localStorage.setItem(LS_CLASS, code);
  } catch (err) {
    if (seq !== classSeq) return;
    ui.cls = 'empty';
    if (!handleNetworkError(err)) setField('class', 'empty', err.status === 429 ? MSG.rateLimited : '', 'text-amber-300');
  }
  refreshStartButton();
}

// ---------------------------------------------------------------------------
// Starting a run
// ---------------------------------------------------------------------------

/**
 * Starts a run with the current identity. Used by the start button, "play again"
 * and "restart". Online: asks the server for a session (the server re-checks the
 * nickname — a rejected nickname cannot enter the game).
 */
export async function requestStart() {
  if (ui.starting) return;
  if (ui.guest) {
    startGame({ seed: randomSeed(), sessionId: null, guest: true, nickname: '訪客', classCode: null, classLabel: null });
    return;
  }
  if (ui.nick !== 'ok') {
    backToStart();
    return;
  }

  ui.starting = true;
  refreshStartButton();
  STATE.status = 'starting';
  // Ask for pointer lock while we still have the click (user gesture).
  if (!STATE.isTouchDevice) requestPointerLockSafe();

  const id = playerIdentity();
  try {
    const { sessionId, seed } = await api.startSession(id.nickname, id.classCode, STATE.mode);
    ui.starting = false;
    refreshStartButton();
    startGame({ seed, sessionId, guest: false, nickname: id.nickname, classCode: id.classCode, classLabel: id.classLabel });
  } catch (err) {
    ui.starting = false;
    STATE.status = 'menu';
    exitPointerLockSafe();
    backToStart();
    if (err instanceof ApiError && err.status === 422 && err.code === 'nickname') {
      ui.nick = 'bad';
      setField('nickname', 'bad', MSG.nickBad, 'text-rose-300');
    } else if (err instanceof ApiError && err.status === 422 && err.code === 'class') {
      ui.cls = 'bad';
      setField('class', 'bad', MSG.classBad, 'text-rose-300');
    } else if (err instanceof ApiError && err.status === 409 && err.code === 'outdated') {
      setField('nickname', ui.nick, MSG.outdated, 'text-amber-300');
    } else if (err instanceof ApiError && err.status === 429) {
      setField('nickname', ui.nick, MSG.rateLimited, 'text-amber-300');
    } else {
      handleNetworkError(err);
    }
    refreshStartButton();
  }
}

function backToStart() {
  ['gameover-overlay', 'pause-overlay', 'hud', 'crosshair', 'mobile-controls'].forEach(hide);
  show('start-overlay');
}

// ---------------------------------------------------------------------------
export function setupStartScreen() {
  const nickInput = $('nickname-input');
  const classInput = $('class-input');
  nickInput.addEventListener('input', onNicknameInput);
  classInput.addEventListener('input', onClassInput);
  for (const el of [nickInput, classInput]) {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !$('btn-start-game').disabled) requestStart();
    });
  }
  $('btn-start-game').addEventListener('click', requestStart);

  // Rules dialog on the first visit, before the player types a nickname.
  if (apiConfigured && !localStorage.getItem(LS_RULES)) {
    show('rules-modal');
    $('btn-rules-ok').addEventListener('click', () => {
      localStorage.setItem(LS_RULES, '1');
      hide('rules-modal');
      nickInput.focus();
    });
  }

  setGuest(!apiConfigured, apiConfigured ? null : new ApiError(0, 'not_configured'));
  if (!apiConfigured) {
    // No leaderboard server configured (e.g. local dev): guest mode only.
    ['nickname-rules', 'nickname-block', 'class-block', 'btn-retry-online'].forEach(hide);
  }
  $('btn-retry-online').addEventListener('click', () => {
    setGuest(false);
    onNicknameInput();
    if ($('class-input').value) onClassInput();
  });

  // Prefill from the last visit (re-validated, never trusted).
  const savedNick = localStorage.getItem(LS_NICK);
  const savedClass = localStorage.getItem(LS_CLASS);
  if (savedNick) {
    nickInput.value = savedNick;
    onNicknameInput();
  }
  if (savedClass) {
    classInput.value = savedClass;
    onClassInput();
  }
  refreshStartButton();
}

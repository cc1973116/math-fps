import { MODE_LABELS, $ } from '../core/state.js';
import { api, apiConfigured } from '../services/api.js';
import { playerIdentity } from './startScreen.js';
import { show, hide } from './hud.js';

const DEMO_ROWS = [
  { nickname: '星際小算神', score: 1850, wave: 6, mode: 'mixed' },
  { nickname: '雷射小隊長', score: 1320, wave: 5, mode: 'mul' },
  { nickname: '光速計算機', score: 940, wave: 4, mode: 'addsub' },
  { nickname: '機器人剋星', score: 620, wave: 3, mode: 'mixed' },
];

const lb = { scope: 'week', mode: '', seq: 0 };

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]);
}

function render(rows, { demo = false, me = null } = {}) {
  $('leaderboard-list').innerHTML = rows
    .map((item, idx) => {
      const rankColor = idx === 0 ? 'text-amber-300' : idx === 1 ? 'text-slate-200' : idx === 2 ? 'text-amber-600' : 'text-cyan-400';
      const mine = me && item.nickname === me;
      return `
        <div class="flex items-center justify-between bg-slate-900/75 border ${mine ? 'border-emerald-400/70' : 'border-cyan-500/25'} rounded-xl px-3.5 py-2.5">
          <div class="flex items-center gap-3">
            <span class="font-black w-6 text-center ${rankColor}">#${idx + 1}</span>
            <div>
              <div class="text-sm font-bold text-white">${escapeHtml(item.nickname)}${demo ? ' <span class="text-[10px] text-slate-400 font-normal">（示範）</span>' : ''}</div>
              <div class="text-[10px] text-cyan-300/75">WAVE ${item.wave} · ${MODE_LABELS[item.mode] ?? ''}</div>
            </div>
          </div>
          <div class="text-base font-black text-amber-300">${item.score}</div>
        </div>`;
    })
    .join('');
}

function setStatus(text) {
  $('lb-status').textContent = text;
}

async function load() {
  const seq = ++lb.seq;
  const id = playerIdentity();

  if (!apiConfigured) {
    setStatus('排行榜伺服器尚未設定，以下為示範資料。');
    render(DEMO_ROWS, { demo: true });
    return;
  }
  if (lb.scope === 'class' && !id.classCode) {
    setStatus('在開始畫面輸入班級代碼後，就能看到班級排行榜。');
    render([]);
    return;
  }

  setStatus('載入中…');
  try {
    const data = await api.leaderboard({ scope: lb.scope, mode: lb.mode || null, classCode: id.classCode });
    if (seq !== lb.seq) return;
    if (data.rows.length === 0) {
      setStatus(lb.scope === 'class' ? `${data.classLabel ?? '班級'}還沒有成績，快來當第一名！` : '還沒有人上榜，快來當第一名！以下為示範資料。');
      render(lb.scope === 'class' ? [] : DEMO_ROWS, { demo: true });
      return;
    }
    setStatus(lb.scope === 'class' ? `${data.classLabel}｜每人最佳成績` : lb.scope === 'week' ? '本週（週一起算）｜每人最佳成績' : '總榜｜每人最佳成績');
    render(data.rows, { me: id.guest ? null : id.nickname });
  } catch {
    if (seq !== lb.seq) return;
    setStatus('無法連線到排行榜伺服器，請稍後再試。');
    render([]);
  }
}

export function openLeaderboard(scope) {
  if (scope) selectScope(scope);
  $('lb-tab-class').classList.toggle('hidden', !playerIdentity().classCode);
  if (lb.scope === 'class' && !playerIdentity().classCode) selectScope('week');
  show('leaderboard-overlay');
  load();
}

function selectScope(scope) {
  lb.scope = scope;
  document.querySelectorAll('.lb-tab').forEach((b) => b.classList.toggle('active', b.dataset.scope === scope));
}

export function setupLeaderboard() {
  document.querySelectorAll('.lb-tab').forEach((btn) =>
    btn.addEventListener('click', () => {
      selectScope(btn.dataset.scope);
      load();
    }),
  );
  $('lb-mode').addEventListener('change', (e) => {
    lb.mode = e.target.value;
    load();
  });
  const close = () => hide('leaderboard-overlay');
  $('btn-close-leaderboard').addEventListener('click', close);
  $('btn-close-lb-bottom').addEventListener('click', close);
  $('btn-open-leaderboard').addEventListener('click', () => openLeaderboard());
  $('btn-go-leaderboard').addEventListener('click', () => openLeaderboard());
}

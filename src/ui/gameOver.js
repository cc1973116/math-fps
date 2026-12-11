import { $ } from '../core/state.js';
import { api, ApiError } from '../services/api.js';
import { show } from './hud.js';

const RETRIES = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function status(text, tone = 'text-cyan-200') {
  const el = $('submit-status');
  el.textContent = text;
  el.className = `text-sm font-bold min-h-5 ${tone}`;
}

/** Shows the game-over screen and uploads the run (online sessions only). */
export async function handleGameOver({ run, events, session }) {
  $('go-score').textContent = run.score;
  $('go-solved').textContent = run.solved;
  $('go-wave').textContent = run.wave;
  $('go-player').textContent = session.guest
    ? '訪客模式'
    : `玩家：${session.nickname}${session.classLabel ? `｜${session.classLabel}` : ''}`;
  show('gameover-overlay');

  if (session.guest) {
    status('訪客模式：這次成績不會登上排行榜', 'text-slate-300');
    return;
  }

  status('成績上傳中…');
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const res = await api.submitScore(session.sessionId, events);
      const parts = [`本週第 ${res.rankWeek} 名`];
      if (res.rankClass) parts.push(`班上第 ${res.rankClass} 名`);
      status(`已登錄排行榜！${parts.join('・')}`, 'text-emerald-300');
      return;
    } catch (err) {
      const retryable = err instanceof ApiError && err.offline;
      if (retryable && attempt < RETRIES) {
        await sleep(1000 * attempt);
        continue;
      }
      if (err instanceof ApiError && err.status === 422) {
        status('這次成績沒有通過驗證，未登錄排行榜', 'text-rose-300');
      } else if (err instanceof ApiError && err.status === 409) {
        status('這場遊戲的成績已經上傳過了', 'text-amber-300');
      } else {
        status('無法連線到伺服器，這次成績未能上傳', 'text-rose-300');
      }
      return;
    }
  }
}

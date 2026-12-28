/* ============================================================
   온달 AI 스튜디오 — 앱 로직 (프레임워크 없음)
   데이터: data/status.json (스냅샷) + GitHub 공개 API (실시간 보강)
   ============================================================ */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const LS = {
    queue: 'ondal-studio:queue:v1',
    limits: 'ondal-studio:limits:v1',
    live: 'ondal-studio:live:v1',
    open: 'ondal-studio:open:v1'
  };

  const PROJECT_ACCENT = {
    'k-market': '#1B6B63',
    ondalai: '#C4731A',
    hub: '#2E64A5',
    'agent-room': '#14544E',
    party: '#5F6F82'
  };

  const IC = {
    ext: '<svg class="ext-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    chev: '<svg class="steps-caret" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'
  };

  const GROUPS = [
    { key: 'request', label: '대기 / 요청', cls: 'g-request' },
    { key: 'active', label: '진행 / 최근', cls: 'g-active' },
    { key: 'done', label: '완료', cls: 'g-done' }
  ];

  const LIVE_REPOS = ['k-market', 'kingtaewook.github.io', 'morning-radar', 'benefit-radar'];
  const LIVE_TTL = 15 * 60 * 1000; // 로그인 없이 쓰는 GitHub API 한도(시간당 60회)를 아끼려고 15분 캐시
  const LIVE_FAIL_TTL = 5 * 60 * 1000;

  /* ---------- 상태 ---------- */
  let data = null;
  let liveActive = false;
  let deferredPrompt = null;
  let toastTimer = null;

  const state = {
    project: 'all',
    worker: null,
    view: { type: 'task', id: null },
    pane: 'board',
    queue: load(LS.queue, []),
    manual: load(LS.limits, {}),
    open: load(LS.open, {})
  };

  /* ---------- 유틸 ---------- */
  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 저장 불가 환경은 무시 */ }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function kstLabel(iso, short) {
    if (!iso) return '';
    const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000);
    const s = d.toISOString().slice(0, 16).replace('T', ' ');
    return short ? s.slice(5) : s;
  }
  function clockLabel(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function safeUrl(u) { return typeof u === 'string' && /^https:\/\//.test(u) ? u : ''; }
  function isMobile() { return window.matchMedia('(max-width: 899px)').matches; }
  function projectById(id) { return (data && data.projects || []).find((p) => p.id === id) || null; }
  function projectLabel(id) { const p = projectById(id); return p ? p.label : '전체 · 공통'; }
  function projectAccent(id) { return PROJECT_ACCENT[id] || '#1B6B63'; }
  function workerById(id) { return (data && data.workers || []).find((w) => w.id === id) || null; }
  function workerName(id) { const w = workerById(id); return w ? w.name : id; }
  function queueProjectLabel(id) { return id === 'all' ? '전체 · 공통' : projectLabel(id); }
  function taskById(id) { return (data && data.tasks || []).find((t) => t.id === id) || null; }

  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-show'), 1900);
  }

  /* ---------- 스냅샷 표시 ---------- */
  function setSnapshotSource(mode, ts) {
    const dot = $('#liveDot');
    const sub = $('#snapshotSource');
    dot.classList.remove('is-live', 'is-fallback');
    if (mode === 'live') {
      liveActive = true;
      dot.classList.add('is-live');
      sub.textContent = 'GitHub 실시간 ' + (ts ? clockLabel(ts) : '');
    } else if (mode === 'fallback') {
      liveActive = false;
      dot.classList.add('is-fallback');
      sub.textContent = '저장 스냅샷 · 실시간 제한';
    } else {
      liveActive = false;
      sub.textContent = '저장 스냅샷';
    }
  }
  function setSnapshotBase() {
    $('#updatedAt').textContent = data ? data.generatedLabel : '—';
  }

  /* ---------- 데이터 다시 읽기 ---------- */
  async function reloadStatus() {
    try {
      const res = await fetch('data/status.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const next = await res.json();
      data = next;
      state.manual = Object.assign({ claude: null, chatgpt: null }, state.manual || {});
      // 스냅샷이 새로워졌으면 실시간 보강값은 다음 조회에서 다시 덮는다
      ensureView();
      renderAll();
      setSnapshotBase();
      return true;
    } catch (e) {
      return false;
    }
  }

  async function fetchLive(force) {
    if (!data) return;
    if (!force) {
      const cached = load(LS.live, null);
      if (cached && Date.now() - cached.ts < (cached.fail ? LIVE_FAIL_TTL : LIVE_TTL)) {
        if (cached.payload) {
          applyLive(cached.payload);
          setSnapshotSource('live', cached.ts);
          renderAll();
        } else {
          setSnapshotSource('fallback');
        }
        return;
      }
    }
    try {
      const H = { Accept: 'application/vnd.github+json' };
      const get = async (url) => {
        const r = await fetch(url, { headers: H, cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      };
      const repos = await get('https://api.github.com/users/Kingtaewook/repos?per_page=100&sort=pushed');
      const byName = {};
      (Array.isArray(repos) ? repos : []).forEach((r) => { byName[r.name] = r; });

      const payload = { repos: {} };
      for (const name of LIVE_REPOS) {
        const meta = byName[name];
        if (!meta) continue;
        const entry = { pushed_at: meta.pushed_at };
        const commits = await get('https://api.github.com/repos/Kingtaewook/' + name + '/commits?per_page=1');
        if (Array.isArray(commits) && commits[0]) {
          entry.latestCommit = {
            sha: commits[0].sha.slice(0, 7),
            message: String(commits[0].commit.message || '').split('\n')[0],
            date: kstLabel(commits[0].commit.author.date),
            url: commits[0].html_url
          };
        }
        if (name === 'k-market') {
          const runs = await get('https://api.github.com/repos/Kingtaewook/' + name + '/actions/runs?per_page=5');
          const lr = runs && runs.workflow_runs && runs.workflow_runs[0];
          if (lr) {
            entry.latestRun = {
              name: lr.name,
              status: lr.status,
              conclusion: lr.conclusion || (lr.status !== 'completed' ? '진행 중' : ''),
              updatedAt: kstLabel(lr.updated_at, true),
              url: lr.html_url
            };
          }
        }
        payload.repos[name] = entry;
      }
      save(LS.live, { ts: Date.now(), payload });
      applyLive(payload);
      setSnapshotSource('live', Date.now());
      renderAll();
    } catch (e) {
      save(LS.live, { ts: Date.now(), payload: null, fail: true });
      setSnapshotSource('fallback');
    }
  }

  function applyLive(payload) {
    if (!data || !payload || !payload.repos) return;
    Object.keys(payload.repos).forEach((name) => {
      const target = data.repoStatus && data.repoStatus[name];
      const src = payload.repos[name];
      if (!target || !src) return;
      if (src.latestCommit) target.latestCommit = src.latestCommit;
      if (src.latestRun) target.latestRun = src.latestRun;
    });
  }

  /* ---------- 뷰 보정 ---------- */
  function defaultTaskFor(projectId, workerId) {
    const pool = (data.tasks || []).filter((t) => (projectId === 'all' || t.project === projectId) && (!workerId || t.worker === workerId));
    return pool.find((t) => t.group === 'active') || pool.find((t) => t.group === 'request') || pool[0] || null;
  }
  function ensureView() {
    if (state.view.type === 'task' && !taskById(state.view.id)) {
      const t = defaultTaskFor(state.project, state.worker);
      state.view = t ? { type: 'task', id: t.id } : { type: 'task', id: null };
    }
    if (state.view.type === 'queue' && !state.queue.find((q) => q.id === state.view.id)) {
      const t = defaultTaskFor(state.project, state.worker);
      state.view = t ? { type: 'task', id: t.id } : { type: 'task', id: null };
    }
    if (state.view.type === 'worker' && !workerById(state.worker)) {
      const t = defaultTaskFor(state.project, state.worker);
      state.view = t ? { type: 'task', id: t.id } : { type: 'task', id: null };
    }
    if (!state.view.id && state.view.type === 'task' && (data.tasks || []).length) {
      state.view = { type: 'task', id: data.tasks[0].id };
    }
  }

  function queueMatches(item) {
    if (state.worker) return false;
    if (state.project === 'all') return true;
    return item.project === state.project || item.project === 'all';
  }
  function tasksForBoard() {
    return (data.tasks || []).filter((t) => (state.project === 'all' || t.project === state.project) && (!state.worker || t.worker === state.worker));
  }
  function countForProject(projectId) {
    let n = (data.tasks || []).filter((t) => projectId === 'all' || t.project === projectId).length;
    state.queue.forEach((q) => { if (projectId === 'all' || q.project === 'all' || q.project === projectId) n += 1; });
    return n;
  }

  /* ---------- 렌더: 프로젝트 탭 ---------- */
  function renderTabs() {
    const tabs = [{ id: 'all', label: '전체' }].concat(data.projects || []);
    $('#projectTabs').innerHTML = tabs.map((p) => {
      const active = state.project === p.id;
      const dot = p.id === 'all' ? '' : '<i class="tab-dot" style="background:' + projectAccent(p.id) + '"></i>';
      return '<button type="button" class="tab' + (active ? ' is-active' : '') + '" data-project="' + esc(p.id) + '" aria-pressed="' + active + '">' + dot +
        '<span>' + esc(p.label) + '</span><span class="tab-count">' + countForProject(p.id) + '</span></button>';
    }).join('');
  }

  /* ---------- 렌더: 작업 보드 ---------- */
  function taskCardHtml(t) {
    const active = state.view.type === 'task' && state.view.id === t.id;
    return '<button type="button" class="task-card' + (active ? ' is-active' : '') + '" data-task="' + esc(t.id) + '">' +
      '<span class="status-dot dot-' + esc(t.group) + '"></span>' +
      '<span class="task-main">' +
        '<span class="task-title">' + esc(t.title) + '</span>' +
        '<span class="task-meta">' +
          '<span class="proj-tag"><i class="proj-dot" style="background:' + projectAccent(t.project) + '"></i>' + esc(projectLabel(t.project)) + '</span>' +
          '<span class="meta-sep">·</span><span>' + esc(workerName(t.worker)) + '</span>' +
          '<span class="meta-sep">·</span><span>' + esc(t.updatedLabel || '') + '</span>' +
        '</span>' +
      '</span>' +
    '</button>';
  }
  function queueCardHtml(q) {
    const active = state.view.type === 'queue' && state.view.id === q.id;
    return '<button type="button" class="task-card' + (active ? ' is-active' : '') + '" data-qview="' + esc(q.id) + '">' +
      '<span class="status-dot dot-request"></span>' +
      '<span class="task-main">' +
        '<span class="task-title">' + esc(q.text) + '</span>' +
        '<span class="task-meta">' +
          '<span class="proj-tag"><i class="proj-dot" style="background:' + projectAccent(q.project === 'all' ? 'k-market' : q.project) + '"></i>' + esc(queueProjectLabel(q.project)) + '</span>' +
          '<span class="meta-sep">·</span><span>내가 추가</span>' +
          '<span class="meta-sep">·</span><span>' + esc(clockLabel(q.createdAt)) + '</span>' +
        '</span>' +
      '</span>' +
    '</button>';
  }

  function renderBoard() {
    const list = $('#boardList');
    const visible = tasksForBoard();
    const qItems = state.queue.filter(queueMatches);
    const counts = {
      request: visible.filter((t) => t.group === 'request').length + qItems.length,
      active: visible.filter((t) => t.group === 'active').length,
      done: visible.filter((t) => t.group === 'done').length
    };
    $('#boardSub').textContent = (state.project === 'all' ? '전체' : projectLabel(state.project)) +
      (state.worker ? ' · ' + workerName(state.worker) : '') +
      ' · 대기 ' + counts.request + ' · 진행 ' + counts.active + ' · 완료 ' + counts.done;

    const clearBtn = $('#clearFilters');
    clearBtn.hidden = !(state.worker || state.project !== 'all');

    let html = '';
    GROUPS.forEach((g) => {
      let cards = '';
      if (g.key === 'request') cards += qItems.map(queueCardHtml).join('');
      cards += visible.filter((t) => t.group === g.key).map(taskCardHtml).join('');
      const n = g.key === 'request' ? counts.request : counts[g.key];
      html += '<div class="board-group ' + g.cls + '">' +
        '<div class="group-head"><span class="g-label">' + g.label + '</span><span class="g-count">' + n + '</span><span class="g-line"></span></div>' +
        (cards || '<div class="board-empty">이 그룹에는 아직 없습니다</div>') +
      '</div>';
    });
    list.innerHTML = html;
  }

  /* ---------- 렌더: 저장소 카드 ---------- */
  function conclusionText(run) {
    if (!run) return '';
    const c = run.conclusion;
    if (c === 'success') return '최근 실행 성공';
    if (c === 'failure') return '최근 실행 실패';
    if (c === 'cancelled') return '최근 실행 취소';
    return run.status && run.status !== 'completed' ? '최근 실행 진행 중' : '최근 실행 확인됨';
  }
  function repoRowHtml(name, r) {
    const rows = [];
    rows.push('<div class="repo-row">');
    if (r.private) {
      rows.push('<div class="repo-info"><div class="repo-name">' + esc(name) + '</div>' +
        '<div class="repo-msg">' + esc(r.note || '비공개 저장소') + '</div>' +
        '<div class="repo-meta"><span>최근 갱신 ' + esc(r.pushedAt || '-') + '</span></div></div>' +
        '<span class="repo-state info"><span class="status-dot dot-active"></span>비공개</span>');
    } else {
      const c = r.latestCommit || {};
      const run = r.latestRun || {};
      const t = r.todayRuns || null;
      const stateCls = (t && t.failure > 0) ? 'warn' : (run.conclusion === 'failure' ? 'warn' : 'ok');
      const stateLabel = (t && t.failure > 0) ? '확인 필요' : (run.conclusion === 'success' ? '정상' : (run.conclusion === 'failure' ? '실패 있음' : '확인됨'));
      rows.push('<div class="repo-info">' +
        '<div class="repo-name">' + esc(name) + '</div>' +
        (c.message ? '<div class="repo-msg" title="' + esc(c.message) + '">' + esc(c.message) + '</div>' : '') +
        '<div class="repo-meta">' +
          (c.sha ? '<span>' + esc(c.sha) + '</span>' : '') +
          (c.date ? '<span>' + esc(c.date) + '</span>' : '') +
          (run.name ? '<span>' + esc(conclusionText(run)) + ' ' + esc(run.updatedAt || '') + '</span>' : '') +
          (t ? '<span>오늘 실행 ' + t.total + ' · 성공 ' + t.success + ' · 실패 ' + t.failure + '</span>' : '') +
        '</div></div>' +
        '<span class="repo-state ' + stateCls + '"><span class="status-dot ' + (stateCls === 'ok' ? 'dot-done' : 'dot-request') + '"></span>' + stateLabel + '</span>');
    }
    rows.push('</div>');
    return rows.join('');
  }
  function repoCardHtml(projectId) {
    const p = projectById(projectId);
    if (!p || !p.repoKeys || !p.repoKeys.length) return '';
    const rows = p.repoKeys.map((k) => data.repoStatus && data.repoStatus[k] ? repoRowHtml(k, data.repoStatus[k]) : '').join('');
    if (!rows) return '';
    return '<div class="repo-card"><div class="repo-card-head"><span>저장소 상태</span><span class="muted">' + (liveActive ? 'GitHub 실시간 반영' : '저장 스냅샷 기준') + '</span></div>' + rows + '</div>';
  }

  /* ---------- 렌더: 작업실(가운데) ---------- */
  function stepsTitleFor(t) {
    if (t.group === 'done') return '작업 완료 · ' + t.steps.length + '단계';
    if (t.group === 'active') return '진행 중 · ' + t.steps.length + '단계';
    return '대기 중 · ' + t.steps.length + '단계';
  }
  function taskDetailHtml(t) {
    const w = workerById(t.worker) || { name: t.worker, role: '', state: 'idle' };
    const links = (t.links || []).filter((l) => safeUrl(l.url));
    const openAttr = (state.open[t.id] !== undefined ? state.open[t.id] : t.group !== 'done') ? ' open' : '';
    return '<div class="detail-head">' +
        '<div class="crumb">' +
          '<span class="pill proj"><i class="proj-dot" style="background:' + projectAccent(t.project) + '"></i>' + esc(projectLabel(t.project)) + '</span>' +
          '<span class="pill worker"><span class="status-dot dot-' + esc(w.state || 'idle') + '"></span>' + esc(w.name) + (w.role ? ' · ' + esc(w.role) : '') + '</span>' +
          '<span class="time">' + esc(t.updatedLabel || '') + '</span>' +
        '</div>' +
        '<h2 class="task-h">' + esc(t.title) + '</h2>' +
        '<p class="summary">' + esc(t.summary || '') + '</p>' +
        (links.length ? '<div class="actions">' + links.map((l, i) =>
          '<a class="btn ' + (i === 0 ? 'btn-teal-soft' : 'btn-ghost') + '" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">' + esc(l.label) + IC.ext + '</a>'
        ).join('') + '</div>' : '') +
      '</div>' +
      repoCardHtml(t.project) +
      '<details class="steps-card" data-group="' + esc(t.group) + '" data-task-id="' + esc(t.id) + '"' + openAttr + '>' +
        '<summary>' +
          '<span class="steps-title">' + stepsTitleFor(t) + '</span>' +
          (t.statusLabel ? '<span class="steps-sub">' + esc(t.statusLabel) + '</span>' : '') +
          IC.chev +
        '</summary>' +
        '<ol class="steps">' + (t.steps || []).map((s, i) =>
          '<li class="step"><span class="step-num">' + (i + 1) + '</span><span class="step-text">' + esc(s) + '</span></li>'
        ).join('') + '</ol>' +
      '</details>';
  }
  function workerDetailHtml(w) {
    const wt = (data.tasks || []).filter((t) => t.worker === w.id);
    return '<div class="detail-head">' +
        '<div class="crumb"><span class="pill proj">AI 워커</span><span class="time">맡은 작업 ' + wt.length + '건</span></div>' +
        '<div class="worker-view-head" style="margin-top:13px">' +
          '<span class="worker-avatar">' + esc(w.name.slice(0, 1)) + '</span>' +
          '<div><h2 class="task-h" style="margin-top:0">' + esc(w.name) + '</h2><p class="summary" style="margin-top:2px">' + esc(w.role) + ' · ' + esc(w.note || '') + '</p></div>' +
        '</div>' +
      '</div>' +
      (wt.length ? '<div class="worker-task-list">' + wt.map((t) =>
        '<button type="button" class="worker-task" data-task="' + esc(t.id) + '">' +
          '<span class="status-dot dot-' + esc(t.group) + '"></span>' +
          '<span style="min-width:0;flex:1"><span class="wt-title" style="display:block">' + esc(t.title) + '</span>' +
          '<span class="wt-meta">' + esc(projectLabel(t.project)) + ' · ' + esc(t.updatedLabel || '') + '</span></span>' +
        '</button>'
      ).join('') + '</div>' : '<div class="board-empty">아직 맡은 작업이 없습니다. 작업 큐에서 지시를 넣어 호출해 보세요.</div>');
  }
  function queueActionsHtml(q) {
    return '<button type="button" class="btn btn-teal-soft btn-copy" data-copy="pickle" data-qid="' + esc(q.id) + '">피클용 복사</button>' +
      '<button type="button" class="btn btn-ghost btn-copy" data-copy="other" data-qid="' + esc(q.id) + '">클로드·GPT용 복사</button>' +
      '<a class="btn btn-ghost" href="' + esc(issueUrl(q)) + '" target="_blank" rel="noopener noreferrer">agent-room 이슈로 열기' + IC.ext + '</a>';
  }
  function queueDetailHtml(q) {
    return '<div class="detail-head">' +
        '<div class="crumb"><span class="pill proj"><i class="proj-dot" style="background:' + projectAccent(q.project === 'all' ? 'k-market' : q.project) + '"></i>작업 큐</span>' +
        '<span class="pill worker">' + esc(queueProjectLabel(q.project)) + '</span>' +
        '<span class="time">' + esc(clockLabel(q.createdAt)) + ' 추가</span></div>' +
        '<h2 class="task-h">' + esc(q.text) + '</h2>' +
        '<p class="summary">작업 큐에 추가한 지시입니다. 아래 버튼으로 피클이나 클로드·GPT에 복사해 넘기거나, agent-room 이슈로 열어 둘 수 있습니다. 큐는 이 기기의 브라우저에만 저장됩니다.</p>' +
        '<div class="queue-detail-actions">' + queueActionsHtml(q) +
          '<button type="button" class="btn btn-ghost btn-danger-ghost" data-qdel="' + esc(q.id) + '">큐에서 삭제</button>' +
        '</div>' +
      '</div>';
  }

  function renderDetail() {
    const box = $('#detailView');
    let html = '';
    if (state.view.type === 'worker') {
      const w = workerById(state.worker);
      if (w) html = workerDetailHtml(w);
    } else if (state.view.type === 'queue') {
      const q = state.queue.find((x) => x.id === state.view.id);
      if (q) html = queueDetailHtml(q);
    } else {
      const t = taskById(state.view.id);
      if (t) html = taskDetailHtml(t);
    }
    if (!html) html = '<div class="board-empty">왼쪽 작업 보드에서 항목을 골라 주세요.</div>';
    box.innerHTML = html;
    $$('details.steps-card', box).forEach((d) => {
      d.addEventListener('toggle', () => {
        state.open[d.dataset.taskId] = d.open;
        save(LS.open, state.open);
      });
    });
  }

  /* ---------- 렌더: 우측 레일 ---------- */
  function renderRail() {
    const workers = data.workers || [];
    $('#workerCount').textContent = workers.length + '명';
    $('#workerList').innerHTML = workers.map((w) => {
      const n = (data.tasks || []).filter((t) => t.worker === w.id).length;
      const active = state.worker === w.id;
      return '<button type="button" class="worker-chip' + (active ? ' is-active' : '') + '" data-worker="' + esc(w.id) + '" aria-pressed="' + active + '">' +
        '<span class="status-dot dot-' + esc(w.state) + '"></span>' +
        '<span class="worker-info"><span class="worker-name">' + esc(w.name) + '<span class="worker-role">' + esc(w.role) + '</span></span>' +
        '<span class="worker-note">' + esc(w.note || '') + '</span></span>' +
        '<span class="worker-count">' + n + '</span>' +
      '</button>';
    }).join('');

    $('#routineList').innerHTML = (data.routines || []).map((r) => {
      const dot = r.state === 'ok' ? 'dot-done' : r.state === 'info' ? 'dot-active' : 'dot-request';
      return '<div class="routine-row"><span class="status-dot ' + dot + '"></span>' +
        '<div class="routine-info"><div class="routine-name">' + esc(r.name) + '</div><div class="routine-text">' + esc(r.text) + '</div></div></div>';
    }).join('');
  }

  /* ---------- 렌더: 하단 한도·상태 바 ---------- */
  function renderGauges() {
    const limits = data.limits || [];
    $('#gauges').innerHTML = limits.map((l) => {
      if (l.type === 'manual') {
        const v = state.manual[l.id];
        const has = typeof v === 'number' && !isNaN(v);
        const cls = !has ? 'c-none' : (v < 60 ? '' : (v < 85 ? 'c-warn' : 'c-bad'));
        return '<button type="button" class="gauge" data-gauge="' + esc(l.id) + '" aria-label="' + esc(l.label) + ' 사용량 직접 입력" title="탭해서 사용량 직접 입력">' +
          '<span class="gauge-top"><span class="gauge-name">' + esc(l.label) + '</span>' +
          '<span class="gauge-val">' + (has ? v + '%' : '미입력') + ' <span class="tag-manual">수동 입력</span></span></span>' +
          '<span class="gauge-bottom"><span class="bar"><i class="' + cls + '" style="width:' + (has ? v : 0) + '%"></i></span>' +
          '<span class="gauge-note">' + (has ? '탭해서 조절' : '탭해서 입력') + '</span></span>' +
        '</button>';
      }
      const cls = l.state === 'warn' ? 'c-warn' : (l.state === 'info' ? 'c-info' : (l.state === 'bad' ? 'c-bad' : ''));
      const val = l.id === 'ondal' ? (l.count + '/' + l.limit) : (l.value + '%');
      return '<div class="gauge" title="' + esc(l.text || '') + '">' +
        '<div class="gauge-top"><span class="gauge-name">' + esc(l.label) + '</span><span class="gauge-val">' + esc(val) + '</span></div>' +
        '<div class="gauge-bottom"><div class="bar"><i class="' + cls + '" style="width:' + Math.max(0, Math.min(100, l.value || 0)) + '%"></i></div>' +
        '<span class="gauge-note">' + esc(l.text || '') + '</span></div>' +
      '</div>';
    }).join('');
  }

  /* ---------- 렌더: 작업 큐 (입력창 아래) ---------- */
  function renderQueue() {
    const list = $('#queueList');
    if (!state.queue.length) {
      list.innerHTML = '<div class="queue-empty">아직 대기 중인 지시가 없습니다. 적어 두면 작업 보드의 ‘대기 / 요청’에도 함께 남습니다.</div>';
      return;
    }
    list.innerHTML = state.queue.map((q) => {
      const focus = state.view.type === 'queue' && state.view.id === q.id;
      return '<div class="queue-item' + (focus ? ' is-focus' : '') + '" data-qrow="' + esc(q.id) + '">' +
        '<div class="queue-item-text">' + esc(q.text) +
          '<span class="queue-item-meta">' + esc(queueProjectLabel(q.project)) + ' · ' + esc(clockLabel(q.createdAt)) + ' 추가</span>' +
        '</div>' +
        '<div class="queue-item-actions">' + queueActionsHtml(q) +
          '<button type="button" class="btn btn-ghost btn-danger-ghost btn-sm" data-qdel="' + esc(q.id) + '" aria-label="큐에서 삭제">삭제</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderQueueTargets() {
    const sel = $('#queueProject');
    const cur = sel.value || 'all';
    sel.innerHTML = '<option value="all">전체 · 공통</option>' + (data.projects || []).map((p) =>
      '<option value="' + esc(p.id) + '">' + esc(p.label) + '</option>'
    ).join('');
    sel.value = Array.from(sel.options).some((o) => o.value === cur) ? cur : 'all';
  }

  /* ---------- 렌더: 전체 ---------- */
  function renderAll() {
    renderTabs();
    renderBoard();
    renderDetail();
    renderRail();
    renderGauges();
    renderQueue();
  }

  /* ---------- 작업 큐 동작 ---------- */
  function buildPickleText(q) {
    return '피클, 아래 작업 부탁해.\n\n[지시]\n' + q.text + '\n\n대상: ' + queueProjectLabel(q.project) +
      '\n\n진행 전에 계획 한 줄 먼저 알려 주고, 끝나면 실제로 확인한 결과만 짧게 보고해 줘.';
  }
  function buildOtherText(q) {
    return '[작업 지시]\n- 내용: ' + q.text + '\n- 대상: ' + queueProjectLabel(q.project) +
      '\n- 완료 기준: 실제 화면이나 데이터로 확인 가능한 결과물' +
      '\n- 주의: 기존 동작을 깨지 말고, 바꾼 파일과 확인한 결과를 함께 적어 줘.';
  }
  function issueUrl(q) {
    const title = '[지시] ' + q.text.replace(/\s+/g, ' ').slice(0, 48);
    const body = q.text + '\n\n- 대상: ' + queueProjectLabel(q.project) + '\n- 요청 경로: 온달 AI 스튜디오 작업 큐\n- 완료 기준: 실제 화면/데이터로 확인 가능한 결과';
    return 'https://github.com/Kingtaewook/agent-room/issues/new?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body);
  }
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 폴백 시도 */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  function addQueueItem() {
    const ta = $('#queueInput');
    const text = ta.value.trim();
    if (!text) { ta.focus(); toast('맡길 일을 먼저 적어 주세요'); return; }
    const item = {
      id: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      text: text,
      project: $('#queueProject').value || 'all',
      createdAt: Date.now()
    };
    state.queue.unshift(item);
    save(LS.queue, state.queue);
    ta.value = '';
    autoGrow(ta);
    state.worker = null;
    state.view = { type: 'queue', id: item.id };
    renderAll();
    toast('대기 큐에 추가했습니다');
  }
  function deleteQueueItem(id) {
    state.queue = state.queue.filter((q) => q.id !== id);
    save(LS.queue, state.queue);
    if (state.view.type === 'queue' && state.view.id === id) {
      const t = defaultTaskFor(state.project, state.worker);
      state.view = t ? { type: 'task', id: t.id } : { type: 'task', id: null };
    }
    renderAll();
    toast('큐에서 삭제했습니다');
  }

  /* ---------- 모달 ---------- */
  function openModal() {
    $('#modalBackdrop').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeModal() {
    $('#modalBackdrop').hidden = true;
    $('#modalBody').innerHTML = '';
    document.body.style.overflow = '';
  }
  function openManualModal(id) {
    const limit = (data.limits || []).find((l) => l.id === id);
    if (!limit) return;
    const cur = typeof state.manual[id] === 'number' ? state.manual[id] : null;
    $('#modalBody').innerHTML =
      '<h3 id="modalTitle">' + esc(limit.label) + ' 사용량</h3>' +
      '<p class="modal-desc">구독 한도는 웹에서 자동으로 읽어 올 수 없습니다. 지금 느끼는 사용 비율을 직접 적어 두면 <strong>이 기기에만</strong> 저장됩니다.</p>' +
      '<div class="modal-value"><output id="manualOut">' + (cur == null ? 0 : cur) + '</output><span class="unit">% 사용</span></div>' +
      '<input type="range" id="manualRange" min="0" max="100" step="5" value="' + (cur == null ? 0 : cur) + '" aria-label="사용량 퍼센트">' +
      '<div class="modal-ticks"><span>0</span><span>25</span><span>50</span><span>75</span><span>100</span></div>' +
      '<div class="modal-actions">' +
        '<button type="button" class="btn btn-ghost" data-act="clear">' + (cur == null ? '닫기' : '지우기') + '</button>' +
        '<button type="button" class="btn btn-primary" data-act="save">저장</button>' +
      '</div>';
    openModal();
    const range = $('#manualRange');
    const out = $('#manualOut');
    range.addEventListener('input', () => { out.textContent = range.value; });
    $('[data-act="save"]').addEventListener('click', () => {
      state.manual[id] = Number(range.value);
      save(LS.limits, state.manual);
      closeModal();
      renderGauges();
      toast(limit.label + ' ' + range.value + '% 저장됨');
    });
    $('[data-act="clear"]').addEventListener('click', () => {
      if (cur == null) { closeModal(); return; }
      state.manual[id] = null;
      save(LS.limits, state.manual);
      closeModal();
      renderGauges();
      toast(limit.label + ' 입력을 지웠습니다');
    });
    setTimeout(() => range.focus(), 30);
  }
  function openInstallModal() {
    $('#modalBody').innerHTML =
      '<h3 id="modalTitle">홈 화면에 앱처럼 설치하기</h3>' +
      '<p class="modal-desc">한 번 추가해 두면 주소를 열지 않고 앱 아이콘처럼 바로 실행됩니다. 오프라인에서도 마지막 화면을 보여 줍니다.</p>' +
      '<div class="install-steps">' +
        '<div class="install-block"><h4>Android · Chrome</h4><ol>' +
          '<li>오른쪽 위 ⋮ 메뉴를 누릅니다</li><li>‘홈 화면에 추가’ 또는 ‘앱 설치’를 고릅니다</li><li>이름을 확인하고 ‘추가’를 누릅니다</li>' +
        '</ol></div>' +
        '<div class="install-block"><h4>iPhone · Safari</h4><ol>' +
          '<li>아래쪽 공유 버튼을 누릅니다</li><li>‘홈 화면에 추가’를 고릅니다</li><li>오른쪽 위 ‘추가’를 누릅니다</li>' +
        '</ol></div>' +
        '<div class="install-block"><h4>태블릿 · PC (Chrome / Edge)</h4><ol>' +
          '<li>주소창 오른쪽의 설치 아이콘을 누릅니다</li><li>‘설치’를 누릅니다</li><li>새 창에서 앱처럼 열립니다</li>' +
        '</ol></div>' +
      '</div>';
    openModal();
  }

  /* ---------- 사건 처리 ---------- */
  function selectTask(id, fromBoard) {
    state.view = { type: 'task', id: id };
    renderBoard();
    renderDetail();
    renderQueue();
    const scroller = $('#detailView');
    if (scroller) scroller.scrollTop = 0;
    if (fromBoard && isMobile()) setPane('workspace');
  }
  function selectQueue(id, fromBoard) {
    state.view = { type: 'queue', id: id };
    renderBoard();
    renderDetail();
    renderQueue();
    if (fromBoard && isMobile()) setPane('workspace');
  }
  function selectWorker(id) {
    if (state.worker === id) {
      state.worker = null;
      const t = defaultTaskFor(state.project, null);
      state.view = t ? { type: 'task', id: t.id } : { type: 'task', id: null };
    } else {
      state.worker = id;
      state.project = 'all';
      state.view = { type: 'worker', id: id };
    }
    renderAll();
    if (isMobile()) setPane('workspace');
  }
  function selectProject(id) {
    state.project = id;
    state.worker = null;
    const t = defaultTaskFor(id, null);
    state.view = t ? { type: 'task', id: t.id } : { type: 'task', id: null };
    renderAll();
    const scroller = $('#detailView');
    if (scroller) scroller.scrollTop = 0;
  }
  function setPane(pane) {
    state.pane = pane;
    $('#layout').dataset.pane = pane;
    $$('.mobile-switch .seg').forEach((b) => {
      const on = b.dataset.pane === pane;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
    if (pane === 'workspace') window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function autoGrow(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 96) + 'px';
  }

  function bindStatic() {
    document.addEventListener('click', async (e) => {
      const proj = e.target.closest('[data-project]');
      if (proj) { selectProject(proj.dataset.project); return; }

      const tab = e.target.closest('.tab');
      if (tab) return;

      const seg = e.target.closest('.seg[data-pane]');
      if (seg) { setPane(seg.dataset.pane); return; }

      const worker = e.target.closest('[data-worker]');
      if (worker) { selectWorker(worker.dataset.worker); return; }

      const copyBtn = e.target.closest('[data-copy]');
      if (copyBtn) {
        const q = state.queue.find((x) => x.id === copyBtn.dataset.qid);
        if (!q) return;
        const isPickle = copyBtn.dataset.copy === 'pickle';
        const ok = await copyText(isPickle ? buildPickleText(q) : buildOtherText(q));
        if (ok) {
          const orig = copyBtn.textContent;
          copyBtn.classList.add('is-done');
          copyBtn.textContent = '복사됨';
          setTimeout(() => { copyBtn.classList.remove('is-done'); copyBtn.textContent = orig; }, 1600);
          toast(isPickle ? '피클용 지시를 복사했습니다' : '클로드·GPT용 지시를 복사했습니다');
        } else {
          toast('복사가 막혔습니다 — 길게 눌러 직접 복사해 주세요');
        }
        return;
      }

      const del = e.target.closest('[data-qdel]');
      if (del) { deleteQueueItem(del.dataset.qdel); return; }

      const gauge = e.target.closest('[data-gauge]');
      if (gauge) { openManualModal(gauge.dataset.gauge); return; }

      const qview = e.target.closest('[data-qview]');
      if (qview) { selectQueue(qview.dataset.qview, true); return; }

      const taskBtn = e.target.closest('[data-task]');
      if (taskBtn) {
        const fromBoard = !!taskBtn.closest('#boardPanel');
        selectTask(taskBtn.dataset.task, fromBoard);
        if (!fromBoard && isMobile()) setPane('workspace');
        return;
      }
    });

    $('#queueAdd').addEventListener('click', addQueueItem);
    $('#queueInput').addEventListener('input', (e) => autoGrow(e.target));
    $('#queueInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addQueueItem(); }
    });

    $('#clearFilters').addEventListener('click', () => {
      state.worker = null;
      state.project = 'all';
      const t = defaultTaskFor('all', null);
      state.view = t ? { type: 'task', id: t.id } : { type: 'task', id: null };
      renderAll();
    });

    $('#refreshBtn').addEventListener('click', async () => {
      const btn = $('#refreshBtn');
      if (btn.classList.contains('is-spinning')) return;
      btn.classList.add('is-spinning');
      try {
        const ok = await reloadStatus();
        await fetchLive(true);
        toast(ok ? (liveActive ? 'GitHub에서 최신 상태를 다시 읽었습니다' : '저장 스냅샷을 다시 읽었습니다 (실시간 조회 제한)') : '상태를 불러오지 못했습니다');
      } finally {
        btn.classList.remove('is-spinning');
      }
    });

    $('#installBtn').addEventListener('click', async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        try { await deferredPrompt.userChoice; } catch (e) { /* 무시 */ }
        deferredPrompt = null;
      } else {
        openInstallModal();
      }
    });

    $('#modalClose').addEventListener('click', closeModal);
    $('#modalBackdrop').addEventListener('click', (e) => { if (e.target === $('#modalBackdrop')) closeModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modalBackdrop').hidden) closeModal(); });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
    });
  }

  /* ---------- 시작 ---------- */
  async function init() {
    bindStatic();
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    try {
      const res = await fetch('data/status.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      data = await res.json();
    } catch (e) {
      $('#detailView').innerHTML = '<div class="board-empty">상태 데이터를 불러오지 못했습니다. 잠시 뒤 새로고침을 눌러 주세요.</div>';
      return;
    }
    state.manual = Object.assign({ claude: null, chatgpt: null }, state.manual || {});
    renderQueueTargets();
    ensureView();
    renderAll();
    setSnapshotBase();
    setSnapshotSource('base');
    autoGrow($('#queueInput'));
    fetchLive(false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

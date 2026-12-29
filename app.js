const STORAGE_KEY = 'crossword_tournament_v1';

const DEFAULT_STATE = {
  title: 'การแข่งขันครอสเวิร์ด ประจำปี 2026',
  activeDivisionId: 'div-open',
  divisions: [
    {
      id: 'div-open',
      name: 'รุ่นทั่วไป (Open)',
      players: [],
      rounds: [],
    },
    {
      id: 'div-junior',
      name: 'รุ่นมัธยมต้น',
      players: [],
      rounds: [],
    },
    {
      id: 'div-senior',
      name: 'รุ่นมัธยมปลาย',
      players: [],
      rounds: [],
    },
  ],
};

let state = loadState();
let activeTab = 'players';
let activeRoundIndex = 0;
let projectorMode = 'standings'; // 'standings' | 'pairings'

// ---- Persistence ----
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    if (!parsed.divisions || !parsed.divisions.length) return structuredClone(DEFAULT_STATE);
    return parsed;
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function getDivision() {
  let div = state.divisions.find((d) => d.id === state.activeDivisionId);
  if (!div) {
    div = state.divisions[0];
    state.activeDivisionId = div.id;
  }
  return div;
}

function uid(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

// ---- Toast ----
let toastTimer;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// ---- Standings & Stats Calculation ----
function computeStandings(div) {
  const map = new Map();
  div.players.forEach((p) => {
    map.set(p.id, {
      player: p,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      points: 0, // win=1, draw=0.5
      spread: 0,
      pf: 0,
      pa: 0,
      firstCount: 0,
      hadBye: false,
      opponents: new Set(),
      history: [], // { round, type: 'W'|'L'|'D'|'B', spread }
    });
  });

  div.rounds.forEach((round) => {
    round.matches.forEach((m) => {
      if (m.isBye) {
        const st = map.get(m.p1Id);
        if (!st) return;
        st.played += 1;
        st.wins += 1;
        st.points += 1;
        st.spread += 50;
        st.pf += 50;
        st.hadBye = true;
        st.history.push({ round: round.number, type: 'B', spread: 50 });
        return;
      }

      const s1 = map.get(m.p1Id);
      const s2 = map.get(m.p2Id);
      if (s1) {
        s1.firstCount += 1;
        if (m.p2Id) s1.opponents.add(m.p2Id);
      }
      if (s2 && m.p1Id) {
        s2.opponents.add(m.p1Id);
      }

      const hasScores =
        m.s1 !== null && m.s1 !== '' && m.s2 !== null && m.s2 !== '' && !Number.isNaN(Number(m.s1)) && !Number.isNaN(Number(m.s2));

      if (!hasScores || !s1 || !s2) return;

      const score1 = Number(m.s1);
      const score2 = Number(m.s2);
      const diff = score1 - score2;

      s1.played += 1;
      s2.played += 1;
      s1.pf += score1;
      s1.pa += score2;
      s2.pf += score2;
      s2.pa += score1;
      s1.spread += diff;
      s2.spread -= diff;

      if (score1 > score2) {
        s1.wins += 1;
        s1.points += 1;
        s2.losses += 1;
        s1.history.push({ round: round.number, type: 'W', spread: diff });
        s2.history.push({ round: round.number, type: 'L', spread: -diff });
      } else if (score2 > score1) {
        s2.wins += 1;
        s2.points += 1;
        s1.losses += 1;
        s1.history.push({ round: round.number, type: 'L', spread: diff });
        s2.history.push({ round: round.number, type: 'W', spread: -diff });
      } else {
        s1.draws += 1;
        s2.draws += 1;
        s1.points += 0.5;
        s2.points += 0.5;
        s1.history.push({ round: round.number, type: 'D', spread: 0 });
        s2.history.push({ round: round.number, type: 'D', spread: 0 });
      }
    });
  });

  const rows = Array.from(map.values());
  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.spread !== a.spread) return b.spread - a.spread;
    if (b.pf !== a.pf) return b.pf - a.pf;
    return a.player.name.localeCompare(b.player.name, 'th');
  });

  return rows;
}

// ---- Pairing Engine ----
function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function generateRound(method) {
  const div = getDivision();
  if (div.players.length < 2) {
    showToast('ต้องมีผู้เข้าแข่งขันอย่างน้อย 2 คนก่อนประกบคู่');
    return;
  }

  const standings = computeStandings(div);
  let pool = standings.map((s) => s);

  if (method === 'random') {
    pool = shuffle(pool);
  }

  // Handle BYE if odd
  let byePlayer = null;
  if (pool.length % 2 === 1) {
    if (method === 'random') {
      const noByeIdx = pool.findIndex((s) => !s.hadBye);
      const idx = noByeIdx >= 0 ? noByeIdx : pool.length - 1;
      byePlayer = pool.splice(idx, 1)[0];
    } else {
      // Lowest ranked player who hasn't had a BYE yet
      let idx = -1;
      for (let i = pool.length - 1; i >= 0; i--) {
        if (!pool[i].hadBye) {
          idx = i;
          break;
        }
      }
      if (idx === -1) idx = pool.length - 1;
      byePlayer = pool.splice(idx, 1)[0];
    }
  }

  const matches = [];
  const used = new Set();

  if (method === 'koth' || method === 'random') {
    for (let i = 0; i < pool.length; i += 2) {
      matches.push(createMatch(matches.length + 1, pool[i], pool[i + 1]));
    }
  } else {
    // Swiss: pair top-down, avoid repeats when possible
    for (let i = 0; i < pool.length; i++) {
      const a = pool[i];
      if (used.has(a.player.id)) continue;
      used.add(a.player.id);

      let chosen = null;
      // First pass: find highest-ranked opponent not yet played
      for (let j = i + 1; j < pool.length; j++) {
        const b = pool[j];
        if (!used.has(b.player.id) && !a.opponents.has(b.player.id)) {
          chosen = b;
          break;
        }
      }
      // Fallback: allow repeat if everyone remaining was already played
      if (!chosen) {
        for (let j = i + 1; j < pool.length; j++) {
          const b = pool[j];
          if (!used.has(b.player.id)) {
            chosen = b;
            break;
          }
        }
      }
      if (chosen) {
        used.add(chosen.player.id);
        matches.push(createMatch(matches.length + 1, a, chosen));
      }
    }
  }

  if (byePlayer) {
    matches.push({
      id: uid('m'),
      table: matches.length + 1,
      p1Id: byePlayer.player.id,
      p2Id: null,
      s1: 50,
      s2: 0,
      isBye: true,
    });
  }

  const roundNumber = div.rounds.length + 1;
  div.rounds.push({
    id: uid('r'),
    number: roundNumber,
    method,
    createdAt: new Date().toISOString(),
    matches,
  });

  activeRoundIndex = div.rounds.length - 1;
  saveState();
  renderAll();
  showToast(`สร้างรอบที่ ${roundNumber} เรียบร้อย (${matches.length} โต๊ะ)`);
}

function createMatch(table, statA, statB) {
  // Balance who goes first (p1 goes 1st)
  let first = statA;
  let second = statB;
  if (statA.firstCount > statB.firstCount) {
    first = statB;
    second = statA;
  } else if (statA.firstCount === statB.firstCount && Math.random() < 0.5) {
    first = statB;
    second = statA;
  }
  return {
    id: uid('m'),
    table,
    p1Id: first.player.id,
    p2Id: second.player.id,
    s1: null,
    s2: null,
    isBye: false,
  };
}

// ---- Rendering ----
function renderAll() {
  renderTopbar();
  renderPlayers();
  renderPairings();
  renderStandings();
  if (document.getElementById('projector-modal').classList.contains('open')) {
    renderProjector();
  }
}

function renderTopbar() {
  const titleEl = document.getElementById('tournament-title-display');
  if (document.activeElement !== titleEl) {
    titleEl.textContent = state.title;
  }

  const select = document.getElementById('division-select');
  select.innerHTML = state.divisions
    .map((d) => `<option value="${d.id}" ${d.id === state.activeDivisionId ? 'selected' : ''}>${escapeHtml(d.name)}</option>`)
    .join('');

  const div = getDivision();
  document.getElementById('badge-players').textContent = div.players.length;
  document.getElementById('badge-rounds').textContent = `${div.rounds.length} รอบ`;
}

function renderPlayers() {
  const div = getDivision();
  const query = (document.getElementById('player-search').value || '').trim().toLowerCase();
  const tbody = document.getElementById('players-tbody');
  document.getElementById('player-count').textContent = div.players.length;

  const filtered = div.players.filter(
    (p) => p.name.toLowerCase().includes(query) || (p.org || '').toLowerCase().includes(query)
  );

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="empty-state">${
      div.players.length === 0
        ? 'ยังไม่มีรายชื่อผู้เข้าแข่งขัน — เพิ่มรายชื่อทางซ้าย หรือกด "โหลดรายชื่อตัวอย่าง"'
        : 'ไม่พบรายชื่อที่ค้นหา'
    }</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (p, idx) => `
      <tr>
        <td class="num" style="text-align:left !important;">${idx + 1}</td>
        <td><strong>${escapeHtml(p.name)}</strong></td>
        <td class="muted-sm">${escapeHtml(p.org || '-')}</td>
        <td style="text-align:right;">
          <button class="btn btn-danger-ghost btn-sm" onclick="deletePlayer('${p.id}')">ลบ</button>
        </td>
      </tr>`
    )
    .join('');
}

function renderPairings() {
  const div = getDivision();
  const pillsEl = document.getElementById('round-pills');
  const metaEl = document.getElementById('round-meta');
  const container = document.getElementById('pairings-container');

  if (div.rounds.length === 0) {
    pillsEl.innerHTML = '';
    metaEl.style.display = 'none';
    container.innerHTML = `
      <div class="card empty-card">
        <div class="empty-icon">🎲</div>
        <h3>ยังไม่ได้สร้างรอบการแข่งขัน</h3>
        <p>เลือกรูปแบบการประกบคู่ด้านบน แล้วกด <strong>"+ สร้างรอบประกบคู่ใหม่"</strong> เพื่อเริ่มแข่ง</p>
      </div>`;
    return;
  }

  if (activeRoundIndex >= div.rounds.length) activeRoundIndex = div.rounds.length - 1;
  if (activeRoundIndex < 0) activeRoundIndex = 0;

  pillsEl.innerHTML = div.rounds
    .map(
      (r, idx) => `
      <button class="round-pill ${idx === activeRoundIndex ? 'active' : ''}" onclick="selectRound(${idx})">
        รอบที่ ${r.number}
      </button>`
    )
    .join('');

  const round = div.rounds[activeRoundIndex];
  const playerMap = new Map(div.players.map((p) => [p.id, p]));
  const query = (document.getElementById('pairing-search').value || '').trim().toLowerCase();

  const totalMatches = round.matches.length;
  const scoredMatches = round.matches.filter((m) => m.isBye || (m.s1 !== null && m.s1 !== '' && m.s2 !== null && m.s2 !== '')).length;
  const pct = totalMatches ? Math.round((scoredMatches / totalMatches) * 100) : 0;

  metaEl.style.display = 'flex';
  document.getElementById('round-progress-text').textContent = `รอบที่ ${round.number} • กรอกคะแนนแล้ว ${scoredMatches} / ${totalMatches} โต๊ะ`;
  document.getElementById('round-progress-fill').style.width = `${pct}%`;

  const visibleMatches = round.matches.filter((m) => {
    if (!query) return true;
    const p1 = playerMap.get(m.p1Id);
    const p2 = playerMap.get(m.p2Id);
    return (
      `โต๊ะ ${m.table}`.includes(query) ||
      String(m.table) === query ||
      (p1 && p1.name.toLowerCase().includes(query)) ||
      (p2 && p2.name.toLowerCase().includes(query))
    );
  });

  if (visibleMatches.length === 0) {
    container.innerHTML = `<div class="card empty-card"><p class="muted-sm">ไม่พบโต๊ะหรือผู้เล่นที่ค้นหา</p></div>`;
    return;
  }

  container.innerHTML = visibleMatches
    .map((m) => {
      const p1 = playerMap.get(m.p1Id) || { name: '(ลบแล้ว)', org: '' };
      if (m.isBye) {
        return `
        <div class="match-card bye-card">
          <div class="match-top">
            <span class="table-tag">โต๊ะ ${m.table} • BYE</span>
            <span class="status-tag done">ชนะบาย (+50)</span>
          </div>
          <div class="match-row">
            <div class="player-info">
              <div class="player-name winner">${escapeHtml(p1.name)}</div>
              <div class="player-org">${escapeHtml(p1.org || '-')}</div>
            </div>
            <div class="num"><strong>50</strong></div>
            <div class="spread-pill spread-pos">+50</div>
          </div>
        </div>`;
      }

      const p2 = playerMap.get(m.p2Id) || { name: '(ลบแล้ว)', org: '' };
      const hasScores = m.s1 !== null && m.s1 !== '' && m.s2 !== null && m.s2 !== '';
      const s1Num = hasScores ? Number(m.s1) : null;
      const s2Num = hasScores ? Number(m.s2) : null;
      const diff = hasScores ? s1Num - s2Num : null;

      return `
      <div class="match-card ${hasScores ? 'scored' : ''}">
        <div class="match-top">
          <span class="table-tag">โต๊ะ ${m.table}</span>
          <span class="status-tag ${hasScores ? 'done' : 'pending'}">${hasScores ? 'บันทึกแล้ว' : 'รอกรอกคะแนน'}</span>
        </div>
        <div class="match-row">
          <div class="player-info">
            <div class="player-name ${hasScores && s1Num > s2Num ? 'winner' : ''}">
              ${escapeHtml(p1.name)}
              <span class="first-badge">เริ่มก่อน</span>
            </div>
            <div class="player-org">${escapeHtml(p1.org || '-')}</div>
          </div>
          <input type="number" class="score-input" min="0" max="1500" placeholder="-"
            value="${m.s1 ?? ''}"
            onchange="updateScore('${round.id}', '${m.id}', 's1', this.value)" />
          <div class="spread-pill ${diff === null ? 'spread-zero' : diff > 0 ? 'spread-pos' : diff < 0 ? 'spread-neg' : 'spread-zero'}">
            ${diff === null ? '-' : diff > 0 ? `+${diff}` : diff}
          </div>
        </div>
        <div class="match-row">
          <div class="player-info">
            <div class="player-name ${hasScores && s2Num > s1Num ? 'winner' : ''}">
              ${escapeHtml(p2.name)}
            </div>
            <div class="player-org">${escapeHtml(p2.org || '-')}</div>
          </div>
          <input type="number" class="score-input" min="0" max="1500" placeholder="-"
            value="${m.s2 ?? ''}"
            onchange="updateScore('${round.id}', '${m.id}', 's2', this.value)" />
          <div class="spread-pill ${diff === null ? 'spread-zero' : -diff > 0 ? 'spread-pos' : -diff < 0 ? 'spread-neg' : 'spread-zero'}">
            ${diff === null ? '-' : -diff > 0 ? `+${-diff}` : -diff}
          </div>
        </div>
      </div>`;
    })
    .join('');
}

function renderStandings() {
  const div = getDivision();
  const rows = computeStandings(div);
  const tbody = document.getElementById('standings-tbody');
  const podiumEl = document.getElementById('podium-section');

  if (rows.length === 0) {
    podiumEl.style.display = 'none';
    tbody.innerHTML = `<tr><td colspan="11" class="empty-state">ยังไม่มีข้อมูลผู้เข้าแข่งขัน</td></tr>`;
    return;
  }

  const hasAnyPlayed = rows.some((r) => r.played > 0);
  if (hasAnyPlayed && rows.length >= 1) {
    const top3 = rows.slice(0, 3);
    const medals = ['🥇', '🥈', '🥉'];
    podiumEl.style.display = 'grid';
    podiumEl.innerHTML = top3
      .map(
        (r, i) => `
        <div class="podium-card rank-${i + 1}">
          <div class="medal">${medals[i]}</div>
          <div>
            <div class="muted-sm">อันดับที่ ${i + 1}</div>
            <div class="podium-name">${escapeHtml(r.player.name)}</div>
            <div class="muted-sm">${escapeHtml(r.player.org || '-')}</div>
            <div class="podium-stats">ชนะ ${r.wins}${r.draws ? ` เสมอ ${r.draws}` : ''} • ผลต่าง ${formatSpread(r.spread)}</div>
          </div>
        </div>`
      )
      .join('');
  } else {
    podiumEl.style.display = 'none';
  }

  tbody.innerHTML = rows
    .map((r, idx) => {
      const rank = idx + 1;
      const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : rank;
      const spreadClass = r.spread > 0 ? 'spread-pos' : r.spread < 0 ? 'spread-neg' : 'spread-zero';
      const chips = r.history
        .map((h) => {
          const cls = h.type === 'W' ? 'chip-w' : h.type === 'L' ? 'chip-l' : h.type === 'D' ? 'chip-d' : 'chip-b';
          return `<span class="chip ${cls}" title="รอบ ${h.round}: ${formatSpread(h.spread)}">${h.type}</span>`;
        })
        .join('');

      return `
      <tr>
        <td class="rank-cell">${medal}</td>
        <td><strong>${escapeHtml(r.player.name)}</strong></td>
        <td class="muted-sm">${escapeHtml(r.player.org || '-')}</td>
        <td class="num">${r.played}</td>
        <td class="num"><strong>${r.wins}</strong></td>
        <td class="num">${r.draws}</td>
        <td class="num">${r.losses}</td>
        <td class="num ${spreadClass}"><strong>${formatSpread(r.spread)}</strong></td>
        <td class="num">${r.pf}</td>
        <td class="num">${r.pa}</td>
        <td><div class="history-chips">${chips || '<span class="muted-sm">-</span>'}</div></td>
      </tr>`;
    })
    .join('');
}

// ---- Projector Mode ----
function openProjector(mode = 'standings') {
  projectorMode = mode;
  const modal = document.getElementById('projector-modal');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  renderProjector();
}

function closeProjector() {
  const modal = document.getElementById('projector-modal');
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
}

function renderProjector() {
  const div = getDivision();
  document.getElementById('proj-tournament-name').textContent = state.title;
  document.getElementById('proj-subtitle').textContent = `${div.name} • ผู้เข้าแข่งขัน ${div.players.length} คน • แข่งแล้ว ${div.rounds.length} รอบ`;

  document.getElementById('proj-mode-standings').classList.toggle('active', projectorMode === 'standings');
  document.getElementById('proj-mode-pairings').classList.toggle('active', projectorMode === 'pairings');

  const roundSelect = document.getElementById('proj-round-select');
  const body = document.getElementById('projector-body');

  if (projectorMode === 'standings') {
    roundSelect.style.display = 'none';
    const rows = computeStandings(div);
    if (!rows.length) {
      body.innerHTML = `<p style="text-align:center;color:#94a3b8;margin-top:60px;font-size:1.3rem;">ยังไม่มีข้อมูลคะแนน</p>`;
      return;
    }

    body.innerHTML = `
      <table class="proj-table">
        <thead>
          <tr>
            <th style="width:90px;text-align:center;">อันดับ</th>
            <th>ชื่อ-นามสกุล</th>
            <th>โรงเรียน / สังกัด</th>
            <th class="num">แข่ง</th>
            <th class="num">ชนะ</th>
            <th class="num">ผลต่าง (+/-)</th>
            <th class="num">คะแนนรวม</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r, i) => {
              const rank = i + 1;
              const medal = rank === 1 ? '🥇 1' : rank === 2 ? '🥈 2' : rank === 3 ? '🥉 3' : rank;
              const cls = rank <= 3 ? `top-${rank}` : '';
              return `
              <tr class="${cls}">
                <td style="text-align:center;font-weight:700;">${medal}</td>
                <td><strong>${escapeHtml(r.player.name)}</strong></td>
                <td style="color:#cbd5e1;">${escapeHtml(r.player.org || '-')}</td>
                <td class="num">${r.played}</td>
                <td class="num" style="color:#34d399;font-weight:700;">${r.wins}${r.draws ? `.5` : ''}</td>
                <td class="num" style="font-weight:700;">${formatSpread(r.spread)}</td>
                <td class="num">${r.pf}</td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>`;
  } else {
    if (!div.rounds.length) {
      roundSelect.style.display = 'none';
      body.innerHTML = `<p style="text-align:center;color:#94a3b8;margin-top:60px;font-size:1.3rem;">ยังไม่มีรอบการประกบคู่</p>`;
      return;
    }

    roundSelect.style.display = 'inline-block';
    roundSelect.innerHTML = div.rounds
      .map((r, idx) => `<option value="${idx}" ${idx === activeRoundIndex ? 'selected' : ''}>รอบที่ ${r.number}</option>`)
      .join('');

    const round = div.rounds[activeRoundIndex] || div.rounds[div.rounds.length - 1];
    const playerMap = new Map(div.players.map((p) => [p.id, p]));

    body.innerHTML = `
      <div class="proj-pairings-grid">
        ${round.matches
          .map((m) => {
            const p1 = playerMap.get(m.p1Id) || { name: '-' };
            if (m.isBye) {
              return `
              <div class="proj-match-card">
                <div class="proj-table-num">โต๊ะ ${m.table} • BYE</div>
                <div class="proj-vs-row">
                  <span>${escapeHtml(p1.name)}</span>
                  <span class="proj-score">+50</span>
                </div>
              </div>`;
            }
            const p2 = playerMap.get(m.p2Id) || { name: '-' };
            return `
            <div class="proj-match-card">
              <div class="proj-table-num">โต๊ะ ${m.table}</div>
              <div class="proj-vs-row">
                <span>${escapeHtml(p1.name)} <small style="color:#fbbf24;font-size:0.75rem;">(เริ่มก่อน)</small></span>
                <span class="proj-score">${m.s1 ?? '-'}</span>
              </div>
              <div class="proj-vs-row">
                <span>${escapeHtml(p2.name)}</span>
                <span class="proj-score">${m.s2 ?? '-'}</span>
              </div>
            </div>`;
          })
          .join('')}
      </div>`;
  }
}

// ---- Actions ----
window.selectRound = function (idx) {
  activeRoundIndex = idx;
  renderPairings();
};

window.deletePlayer = function (playerId) {
  const div = getDivision();
  div.players = div.players.filter((p) => p.id !== playerId);
  saveState();
  renderAll();
  showToast('ลบผู้เข้าแข่งขันแล้ว');
};

window.updateScore = function (roundId, matchId, field, value) {
  const div = getDivision();
  const round = div.rounds.find((r) => r.id === roundId);
  if (!round) return;
  const match = round.matches.find((m) => m.id === matchId);
  if (!match) return;

  match[field] = value === '' ? null : Number(value);
  saveState();
  renderPairings();
  renderStandings();
};

function exportCSV() {
  const div = getDivision();
  const rows = computeStandings(div);
  const header = ['อันดับ', 'ชื่อ-นามสกุล', 'โรงเรียน/สังกัด', 'แข่ง', 'ชนะ', 'เสมอ', 'แพ้', 'ผลต่าง', 'คะแนนได้', 'คะแนนเสีย'];
  const lines = [header.join(',')];

  rows.forEach((r, idx) => {
    const vals = [
      idx + 1,
      `"${(r.player.name || '').replace(/"/g, '""')}"`,
      `"${(r.player.org || '').replace(/"/g, '""')}"`,
      r.played,
      r.wins,
      r.draws,
      r.losses,
      r.spread,
      r.pf,
      r.pa,
    ];
    lines.push(vals.join(','));
  });

  // Add UTF-8 BOM for Excel Thai support
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, `crossword-standings-${div.name}.csv`);
  showToast('ส่งออกไฟล์ CSV เรียบร้อย');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---- Helpers ----
function formatSpread(n) {
  return n > 0 ? `+${n}` : String(n);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---- Shareable Read-Only Link (ct-we.com style + deflate compression) ----
function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const binary = atob(b64);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function compressBytes(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function decompressBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') return null;
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function encodeSharePayload(appState) {
  const nonEmpty = appState.divisions.filter((d) => d.players.length > 0);
  const divsToShare = nonEmpty.length ? nonEmpty : [getDivision()];
  const activeIdx = Math.max(
    0,
    divsToShare.findIndex((d) => d.id === appState.activeDivisionId)
  );
  const payload = {
    t: appState.title,
    ts: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }),
    a: activeIdx,
    ds: divsToShare.map((div) => {
      const idToIdx = new Map(div.players.map((p, i) => [p.id, i]));
      return [
        div.name,
        div.players.map((p) => (p.org ? [p.name, p.org] : [p.name])),
        div.rounds.map((r) =>
          r.matches.map((m) =>
            m.isBye
              ? [m.table, idToIdx.get(m.p1Id) ?? -1]
              : [m.table, idToIdx.get(m.p1Id) ?? -1, idToIdx.get(m.p2Id) ?? -1, m.s1, m.s2]
          )
        ),
      ];
    }),
  };

  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const compressed = await compressBytes(bytes);
  if (compressed && compressed.length < bytes.length) {
    return { prefix: '#v=', data: bytesToBase64Url(compressed) };
  }
  return { prefix: '#view=', data: bytesToBase64Url(bytes) };
}

async function decodeSharePayload(prefix, encoded) {
  try {
    let bytes = base64UrlToBytes(encoded);
    if (prefix === '#v=') {
      bytes = await decompressBytes(bytes);
      if (!bytes) return null;
    }
    const raw = JSON.parse(new TextDecoder().decode(bytes));

    // Compact array format (ds entries are arrays [name, players, rounds])
    if (Array.isArray(raw.ds) && Array.isArray(raw.ds[0])) {
      const divisions = raw.ds.map(([name, players, rounds], dIdx) => ({
        id: `d-${dIdx}`,
        name: name || '',
        players: (players || []).map(([pName, org], pIdx) => ({
          id: `p-${dIdx}-${pIdx}`,
          name: pName || '',
          org: org || '',
        })),
        rounds: (rounds || []).map((matches, rIdx) => ({
          id: `r-${rIdx + 1}`,
          number: rIdx + 1,
          matches: (matches || []).map((m) => {
            if (m.length === 2) {
              return {
                id: `m-${rIdx + 1}-${m[0]}`,
                table: m[0],
                p1Id: `p-${dIdx}-${m[1]}`,
                p2Id: null,
                s1: 50,
                s2: 0,
                isBye: true,
              };
            }
            return {
              id: `m-${rIdx + 1}-${m[0]}`,
              table: m[0],
              p1Id: `p-${dIdx}-${m[1]}`,
              p2Id: `p-${dIdx}-${m[2]}`,
              s1: m[3],
              s2: m[4],
              isBye: false,
            };
          }),
        })),
      }));
      const activeDiv = divisions[raw.a] || divisions[0];
      return {
        title: raw.t || 'ผลการแข่งขันครอสเวิร์ด',
        timestamp: raw.ts || '',
        activeDivisionId: activeDiv?.id,
        divisions,
      };
    }

    // Legacy formats
    const divisions = raw.ds
      ? raw.ds.map((d) => ({
          id: d.i,
          name: d.n || '',
          players: (d.p || []).map(([id, name, org]) => ({ id, name, org })),
          rounds: (d.r || []).map(([number, matches]) => ({
            id: `r-${number}`,
            number,
            matches: (matches || []).map(([table, p1Id, p2Id, s1, s2, isBye]) => ({
              id: `m-${number}-${table}`,
              table,
              p1Id,
              p2Id,
              s1,
              s2,
              isBye: Boolean(isBye),
            })),
          })),
        }))
      : [
          {
            id: 'shared',
            name: raw.d || '',
            players: (raw.p || []).map(([id, name, org]) => ({ id, name, org })),
            rounds: (raw.r || []).map(([number, matches]) => ({
              id: `r-${number}`,
              number,
              matches: (matches || []).map(([table, p1Id, p2Id, s1, s2, isBye]) => ({
                id: `m-${number}-${table}`,
                table,
                p1Id,
                p2Id,
                s1,
                s2,
                isBye: Boolean(isBye),
              })),
            })),
          },
        ];

    return {
      title: raw.t || 'ผลการแข่งขันครอสเวิร์ด',
      timestamp: raw.ts || '',
      activeDivisionId: raw.a || divisions[0]?.id,
      divisions,
    };
  } catch {
    return null;
  }
}

async function buildShareUrl() {
  const { prefix, data } = await encodeSharePayload(state);
  const base = window.location.href.split('#')[0];
  return `${base}${prefix}${data}`;
}

function jsonpShorten(endpoint, longUrl, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    const cbName = `__urlShortCb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      delete window[cbName];
      if (script.parentNode) script.parentNode.removeChild(script);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('timeout'));
    }, timeoutMs);

    window[cbName] = (data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      if (data && data.shorturl) resolve(data.shorturl);
      else reject(new Error(data?.errormessage || 'no shorturl'));
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(new Error('script error'));
    };

    script.src = `${endpoint}?format=json&callback=${cbName}&url=${encodeURIComponent(longUrl)}`;
    document.head.appendChild(script);
  });
}

async function shortenUrlAuto(longUrl) {
  // 1. Try is.gd via JSONP (bypasses browser CORS restriction)
  try {
    return await jsonpShorten('https://is.gd/create.php', longUrl);
  } catch {}

  // 2. Try v.gd via JSONP
  try {
    return await jsonpShorten('https://v.gd/create.php', longUrl);
  } catch {}

  // 3. Try spoo.me via CORS POST
  try {
    const res = await fetch('https://spoo.me/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({ url: longUrl }),
    });
    const data = await res.json();
    if (data && data.short_url) return data.short_url;
  } catch {}

  return longUrl;
}

let currentLongShareUrl = '';

async function openShareModal() {
  const div = getDivision();
  const modal = document.getElementById('share-modal');
  document.getElementById('share-div-name').textContent = div.name;
  const input = document.getElementById('share-url-input');
  input.value = 'กำลังสร้างลิงก์สั้น...';
  document.getElementById('share-file-warning').style.display =
    window.location.protocol === 'file:' ? 'block' : 'none';
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');

  const longUrl = await buildShareUrl();
  currentLongShareUrl = longUrl;
  if (longUrl.startsWith('http')) {
    input.value = await shortenUrlAuto(longUrl);
  } else {
    input.value = longUrl;
  }
}

let sharedData = null;
let pubDivisionId = null;
let pubRoundIndex = 0;
let pubFilterQuery = '';

function getPubDivision() {
  if (!sharedData) return null;
  return sharedData.divisions.find((d) => d.id === pubDivisionId) || sharedData.divisions[0];
}

async function checkPublicViewerHash() {
  const hash = window.location.hash || '';
  const prefix = hash.startsWith('#v=') ? '#v=' : hash.startsWith('#view=') ? '#view=' : null;
  if (!prefix) {
    document.querySelector('.app-shell').style.display = 'block';
    document.getElementById('public-viewer').style.display = 'none';
    sharedData = null;
    return false;
  }

  const decoded = await decodeSharePayload(prefix, hash.slice(prefix.length));
  if (!decoded) {
    showToast('ลิงก์ดูคะแนนไม่ถูกต้อง');
    return false;
  }

  sharedData = decoded;
  pubDivisionId = decoded.activeDivisionId || decoded.divisions[0]?.id;
  const div = getPubDivision();
  pubRoundIndex = Math.max(0, (div?.rounds.length || 1) - 1);
  pubFilterQuery = '';
  document.getElementById('pub-global-search').value = '';

  document.querySelector('.app-shell').style.display = 'none';
  document.getElementById('public-viewer').style.display = 'block';
  renderPublicDivisionView();
  return true;
}

function showPublicHome() {
  if (!sharedData) return;
  document.getElementById('pub-btn-home').style.display = 'none';
  document.getElementById('pub-home-view').style.display = 'block';
  document.getElementById('pub-division-view').style.display = 'none';
  document.getElementById('pub-title').textContent = sharedData.title;
  document.getElementById('pub-subtitle').textContent = 'Tournament Control • ระบบรายงานผลคะแนน';
  document.getElementById('pub-home-timestamp').textContent = sharedData.timestamp
    ? `เผยแพร่ ${sharedData.timestamp} น.`
    : '';

  const grid = document.getElementById('pub-divisions-grid');
  grid.innerHTML = sharedData.divisions
    .map(
      (d) => `
      <div class="ct-div-card" onclick="openPubDivision('${d.id}')">
        <h3>${escapeHtml(d.name)}</h3>
        <div class="ct-muted">ผู้เข้าแข่งขัน ${d.players.length} คน • แข่งแล้ว ${d.rounds.length} เกม</div>
        <div style="margin-top:10px;"><span class="ct-status-pill">● ดูตารางคะแนน</span></div>
      </div>`
    )
    .join('');
}

window.openPubDivision = function (divId) {
  pubDivisionId = divId;
  const div = getPubDivision();
  pubRoundIndex = Math.max(0, (div?.rounds.length || 1) - 1);
  renderPublicDivisionView();
};

function renderPublicDivisionView() {
  if (!sharedData) return;
  const div = getPubDivision();
  if (!div) return;

  document.getElementById('pub-home-view').style.display = 'none';
  document.getElementById('pub-division-view').style.display = 'block';
  document.getElementById('pub-btn-home').style.display =
    sharedData.divisions.length > 1 ? 'inline-flex' : 'none';

  document.getElementById('pub-title').textContent = sharedData.title;
  document.getElementById('pub-subtitle').textContent = `Crossword · ${div.name}`;

  const timeText = sharedData.timestamp ? `เผยแพร่ ${sharedData.timestamp} น.` : '';
  document.getElementById('pub-status-pill').textContent = `● ${timeText || 'อัปเดตล่าสุด'}`;

  const roundSelect = document.getElementById('pub-round-select');
  if (div.rounds.length === 0) {
    roundSelect.innerHTML = `<option value="0">ยังไม่มีเกม</option>`;
  } else {
    if (pubRoundIndex >= div.rounds.length) pubRoundIndex = div.rounds.length - 1;
    roundSelect.innerHTML = div.rounds
      .map((r, idx) => `<option value="${idx}" ${idx === pubRoundIndex ? 'selected' : ''}>เกม ${r.number}</option>`)
      .join('');
  }

  const chip = document.getElementById('pub-filter-chip');
  if (pubFilterQuery) {
    chip.style.display = 'inline-flex';
    document.getElementById('pub-filter-label').textContent = `"${pubFilterQuery}"`;
  } else {
    chip.style.display = 'none';
  }

  const slicedDiv = { ...div, rounds: div.rounds.slice(0, pubRoundIndex + 1) };
  const rows = computeStandings(slicedDiv);
  const q = pubFilterQuery.trim().toLowerCase();
  const isMatch = (p) =>
    q && (p.name.toLowerCase().includes(q) || (p.org || '').toLowerCase().includes(q));

  // Panel 1: Standings
  const roundNum = div.rounds[pubRoundIndex]?.number || 0;
  document.getElementById('pub-standings-title').textContent = roundNum
    ? `อันดับ · หลังเกม ${roundNum}`
    : 'อันดับผู้เข้าแข่งขัน';
  document.getElementById('pub-standings-time').textContent = timeText;

  const standingsBody = document.getElementById('pub-standings-tbody');
  const displayRows = q
    ? rows.map((r, i) => ({ r, rank: i + 1 })).filter(({ r }) => isMatch(r.player))
    : rows.map((r, i) => ({ r, rank: i + 1 }));

  if (!displayRows.length) {
    standingsBody.innerHTML = `<tr><td colspan="4" class="empty-state">ไม่พบข้อมูล</td></tr>`;
  } else {
    standingsBody.innerHTML = displayRows
      .map(({ r, rank }) => {
        const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : rank;
        const spreadCls = r.spread > 0 ? 'spread-pos' : r.spread < 0 ? 'spread-neg' : 'spread-zero';
        return `
        <tr class="${q ? 'ct-highlight' : ''}">
          <td class="rank-cell">${medal}</td>
          <td>
            <button class="ct-player-btn" onclick="openPublicPlayerModal('${r.player.id}')">${escapeHtml(r.player.name)}</button>
            ${r.player.org ? `<span class="ct-school-sub" onclick="setPubFilter('${escapeHtml(r.player.org).replace(/'/g, "\\'")}')">${escapeHtml(r.player.org)}</span>` : ''}
          </td>
          <td class="num"><strong>${r.points}</strong></td>
          <td class="num ${spreadCls}"><strong>${formatSpread(r.spread)}</strong></td>
        </tr>`;
      })
      .join('');
  }

  // Panel 2 & 3: Pairings & Results
  const round = div.rounds[pubRoundIndex];
  const pairingsBody = document.getElementById('pub-pairings-tbody');
  const resultsBody = document.getElementById('pub-results-tbody');

  document.getElementById('pub-pairings-title').textContent = round ? `คู่แข่งขัน · เกม ${round.number}` : 'คู่แข่งขัน';
  document.getElementById('pub-pairings-meta').textContent = round ? `${round.matches.length} โต๊ะ` : '';
  document.getElementById('pub-results-title').textContent = round ? `ผลการแข่งขัน · เกม ${round.number}` : 'ผลการแข่งขัน';
  document.getElementById('pub-results-time').textContent = timeText;

  if (!round || !round.matches.length) {
    pairingsBody.innerHTML = `<tr><td colspan="3" class="empty-state">ยังไม่มีคู่แข่งขัน</td></tr>`;
    resultsBody.innerHTML = `<tr><td colspan="4" class="empty-state">ยังไม่มีผลการแข่งขัน</td></tr>`;
    return;
  }

  const playerMap = new Map(div.players.map((p) => [p.id, p]));
  const visibleMatches = round.matches.filter((m) => {
    if (!q) return true;
    const p1 = playerMap.get(m.p1Id);
    const p2 = playerMap.get(m.p2Id);
    return (p1 && isMatch(p1)) || (p2 && isMatch(p2)) || String(m.table) === q;
  });

  if (!visibleMatches.length) {
    pairingsBody.innerHTML = `<tr><td colspan="3" class="empty-state">ไม่พบคู่แข่งขันที่ค้นหา</td></tr>`;
    resultsBody.innerHTML = `<tr><td colspan="4" class="empty-state">ไม่พบผลการแข่งขันที่ค้นหา</td></tr>`;
    return;
  }

  pairingsBody.innerHTML = visibleMatches
    .map((m, idx) => {
      const p1 = playerMap.get(m.p1Id) || { id: '', name: '-', org: '' };
      const p2 = m.isBye ? null : playerMap.get(m.p2Id) || { id: '', name: '-', org: '' };
      const rowCls = q ? 'ct-highlight' : idx % 2 === 1 ? 'ct-pair-alt' : '';
      return `
      <tr class="${rowCls}">
        <td class="rank-cell">${m.table}</td>
        <td>
          <button class="ct-player-btn" onclick="openPublicPlayerModal('${p1.id}')">${escapeHtml(p1.name)}</button>
          ${p1.org ? `<span class="ct-school-sub" onclick="setPubFilter('${escapeHtml(p1.org).replace(/'/g, "\\'")}')">${escapeHtml(p1.org)}</span>` : ''}
        </td>
        <td>
          ${
            m.isBye
              ? `<span class="chip chip-b">BYE (+50)</span>`
              : `<button class="ct-player-btn" onclick="openPublicPlayerModal('${p2.id}')">${escapeHtml(p2.name)}</button>
                 ${p2.org ? `<span class="ct-school-sub" onclick="setPubFilter('${escapeHtml(p2.org).replace(/'/g, "\\'")}')">${escapeHtml(p2.org)}</span>` : ''}`
          }
        </td>
      </tr>`;
    })
    .join('');

  resultsBody.innerHTML = visibleMatches
    .map((m, idx) => {
      const p1 = playerMap.get(m.p1Id) || { id: '', name: '-', org: '' };
      const alt = q ? 'ct-highlight' : idx % 2 === 1 ? 'ct-pair-alt' : '';
      if (m.isBye) {
        return `
        <tr class="${alt} ct-match-sep">
          <td class="rank-cell">${m.table}</td>
          <td>
            <button class="ct-player-btn ct-win-name" onclick="openPublicPlayerModal('${p1.id}')">${escapeHtml(p1.name)}</button>
            <span class="ct-school-sub">BYE</span>
          </td>
          <td class="num ct-score-win">50</td>
          <td class="num spread-pos"><strong>+50</strong></td>
        </tr>`;
      }
      const p2 = playerMap.get(m.p2Id) || { id: '', name: '-', org: '' };
      const hasScores = m.s1 !== null && m.s1 !== '' && m.s2 !== null && m.s2 !== '';
      const s1 = hasScores ? Number(m.s1) : null;
      const s2 = hasScores ? Number(m.s2) : null;
      const absDiff = hasScores ? Math.abs(s1 - s2) : null;
      const p1Win = hasScores && s1 > s2;
      const p2Win = hasScores && s2 > s1;

      return `
      <tr class="${alt}">
        <td class="rank-cell" rowspan="2">${m.table}</td>
        <td>
          <button class="ct-player-btn ${p1Win ? 'ct-win-name' : ''}" onclick="openPublicPlayerModal('${p1.id}')">${escapeHtml(p1.name)}</button>
        </td>
        <td class="num ${p1Win ? 'ct-score-win' : ''}">${hasScores ? s1 : '-'}</td>
        <td class="num" rowspan="2">${hasScores ? `±${absDiff}` : '-'}</td>
      </tr>
      <tr class="${alt} ct-match-sep">
        <td>
          <button class="ct-player-btn ${p2Win ? 'ct-win-name' : ''}" onclick="openPublicPlayerModal('${p2.id}')">${escapeHtml(p2.name)}</button>
        </td>
        <td class="num ${p2Win ? 'ct-score-win' : ''}">${hasScores ? s2 : '-'}</td>
      </tr>`;
    })
    .join('');
}

window.setPubFilter = function (text) {
  pubFilterQuery = text || '';
  document.getElementById('pub-global-search').value = pubFilterQuery;
  closePublicPlayerModal();
  renderPublicDivisionView();
};

window.openPublicPlayerModal = function (playerId) {
  const div = getPubDivision();
  if (!div || !playerId) return;
  const standings = computeStandings(div);
  const idx = standings.findIndex((s) => s.player.id === playerId);
  if (idx === -1) return;
  const st = standings[idx];
  const playerMap = new Map(div.players.map((p) => [p.id, p]));

  document.getElementById('pm-division').textContent = `Crossword · ${div.name}`;
  document.getElementById('pm-name').textContent = st.player.name;
  const schoolBtn = document.getElementById('pm-school');
  schoolBtn.textContent = st.player.org || 'ไม่ระบุสังกัด';
  schoolBtn.onclick = () => st.player.org && setPubFilter(st.player.org);

  document.getElementById('pm-rank').textContent = `#${idx + 1}`;
  document.getElementById('pm-wins').textContent = String(st.points);
  const spreadEl = document.getElementById('pm-spread');
  spreadEl.textContent = formatSpread(st.spread);
  spreadEl.className = `ct-metric-val ${st.spread > 0 ? 'spread-pos' : st.spread < 0 ? 'spread-neg' : ''}`;

  const histRows = [];
  div.rounds.forEach((r) => {
    const m = r.matches.find((x) => x.p1Id === playerId || x.p2Id === playerId);
    if (!m) return;
    if (m.isBye) {
      histRows.push(`
        <tr>
          <td class="rank-cell">${r.number}</td>
          <td class="ct-muted">BYE (ชนะบาย)</td>
          <td class="num">50 - 0</td>
          <td style="text-align:center;"><span class="chip chip-b">BYE</span></td>
        </tr>`);
      return;
    }
    const isP1 = m.p1Id === playerId;
    const opp = playerMap.get(isP1 ? m.p2Id : m.p1Id) || { id: '', name: '-' };
    const myS = isP1 ? m.s1 : m.s2;
    const opS = isP1 ? m.s2 : m.s1;
    const hasScores = myS !== null && myS !== '' && opS !== null && opS !== '';
    let badge = '<span class="ct-muted">รอผล</span>';
    if (hasScores) {
      if (Number(myS) > Number(opS)) badge = '<span class="chip chip-w">ชนะ</span>';
      else if (Number(myS) < Number(opS)) badge = '<span class="chip chip-l">แพ้</span>';
      else badge = '<span class="chip chip-d">เสมอ</span>';
    }
    histRows.push(`
      <tr>
        <td class="rank-cell">${r.number}</td>
        <td><button class="ct-player-btn" onclick="openPublicPlayerModal('${opp.id}')">${escapeHtml(opp.name)}</button></td>
        <td class="num">${hasScores ? `${myS} - ${opS}` : '-'}</td>
        <td style="text-align:center;">${badge}</td>
      </tr>`);
  });

  document.getElementById('pm-history-tbody').innerHTML =
    histRows.join('') || `<tr><td colspan="4" class="empty-state">ยังไม่มีประวัติการแข่งขัน</td></tr>`;

  const modal = document.getElementById('pub-player-modal');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
};

function closePublicPlayerModal() {
  const modal = document.getElementById('pub-player-modal');
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

// ---- Event Listeners ----
document.addEventListener('DOMContentLoaded', () => {
  // Tabs
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === btn));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${activeTab}`));
    });
  });

  // Editable tournament title
  document.getElementById('tournament-title-display').addEventListener('blur', (e) => {
    const text = e.target.textContent.trim();
    state.title = text || DEFAULT_STATE.title;
    saveState();
  });

  // Division picker
  document.getElementById('division-select').addEventListener('change', (e) => {
    state.activeDivisionId = e.target.value;
    activeRoundIndex = Math.max(0, getDivision().rounds.length - 1);
    saveState();
    renderAll();
  });

  document.getElementById('btn-add-division').addEventListener('click', () => {
    const name = prompt('ระบุชื่อรุ่นการแข่งขันใหม่ (เช่น รุ่นประถมศึกษา):');
    if (!name || !name.trim()) return;
    const newDiv = { id: uid('div'), name: name.trim(), players: [], rounds: [] };
    state.divisions.push(newDiv);
    state.activeDivisionId = newDiv.id;
    activeRoundIndex = 0;
    saveState();
    renderAll();
    showToast(`เพิ่มรุ่น "${newDiv.name}" แล้ว`);
  });

  // Add single player
  document.getElementById('add-player-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const nameInput = document.getElementById('player-name');
    const orgInput = document.getElementById('player-org');
    const name = nameInput.value.trim();
    if (!name) return;

    getDivision().players.push({ id: uid('p'), name, org: orgInput.value.trim() });
    nameInput.value = '';
    orgInput.value = '';
    nameInput.focus();
    saveState();
    renderAll();
    showToast(`เพิ่ม "${name}" แล้ว`);
  });

  // Bulk add players
  document.getElementById('btn-bulk-add').addEventListener('click', () => {
    const textarea = document.getElementById('bulk-players');
    const lines = textarea.value
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return;

    const div = getDivision();
    lines.forEach((line) => {
      const [name, ...rest] = line.split(',');
      if (name && name.trim()) {
        div.players.push({ id: uid('p'), name: name.trim(), org: rest.join(',').trim() });
      }
    });
    textarea.value = '';
    saveState();
    renderAll();
    showToast(`นำเข้าผู้เข้าแข่งขัน ${lines.length} คนเรียบร้อย`);
  });

  // Demo data
  document.getElementById('btn-load-demo').addEventListener('click', () => {
    const div = getDivision();
    if (div.players.length > 0 && !confirm('ต้องการเพิ่มรายชื่อตัวอย่าง 8 คนลงในรุ่นนี้หรือไม่?')) return;
    const demo = [
      ['กิตติพงศ์ ใจดี', 'ร.ร.สวนกุหลาบวิทยาลัย'],
      ['พิมพ์ชนก รักเรียน', 'ร.ร.เตรียมอุดมศึกษา'],
      ['ณัฐพล เก่งคำ', 'ร.ร.บดินทรเดชา'],
      ['ธนกฤต ศรีสุข', 'ร.ร.สาธิตจุฬาฯ'],
      ['ปภาวรินทร์ มีชัย', 'ร.ร.สตรีวิทยา'],
      ['ศุภกร ว่องไว', 'ร.ร.เทพศิรินทร์'],
      ['อภิสิทธิ์ ฉลาดล้ำ', 'ร.ร.หอวัง'],
      ['นภัสสร แสงทอง', 'ร.ร.สามเสนวิทยาลัย'],
    ];
    demo.forEach(([name, org]) => div.players.push({ id: uid('p'), name, org }));
    saveState();
    renderAll();
    showToast('โหลดรายชื่อตัวอย่าง 8 คนแล้ว');
  });

  // Clear players
  document.getElementById('btn-clear-players').addEventListener('click', () => {
    const div = getDivision();
    if (!div.players.length) return;
    if (!confirm(`ยืนยันล้างรายชื่อและรอบแข่งทั้งหมดใน "${div.name}"?`)) return;
    div.players = [];
    div.rounds = [];
    activeRoundIndex = 0;
    saveState();
    renderAll();
    showToast('ล้างข้อมูลรุ่นนี้เรียบร้อย');
  });

  // Search filters
  document.getElementById('player-search').addEventListener('input', renderPlayers);
  document.getElementById('pairing-search').addEventListener('input', renderPairings);

  // Pairing generation
  document.getElementById('btn-generate-round').addEventListener('click', () => {
    const method = document.getElementById('pairing-method').value;
    generateRound(method);
  });

  // Delete round
  document.getElementById('btn-delete-round').addEventListener('click', () => {
    const div = getDivision();
    if (!div.rounds.length) return;
    const round = div.rounds[activeRoundIndex];
    if (!confirm(`ยืนยันลบรอบที่ ${round.number}? คะแนนในรอบนี้จะหายไป`)) return;
    div.rounds.splice(activeRoundIndex, 1);
    div.rounds.forEach((r, i) => (r.number = i + 1));
    activeRoundIndex = Math.max(0, div.rounds.length - 1);
    saveState();
    renderAll();
    showToast('ลบรอบการแข่งขันแล้ว');
  });

  // Print buttons
  document.getElementById('btn-print-pairings').addEventListener('click', () => window.print());
  document.getElementById('btn-print-standings').addEventListener('click', () => window.print());
  document.getElementById('btn-export-csv').addEventListener('click', exportCSV);

  // Projector controls
  document.getElementById('btn-projector').addEventListener('click', () => openProjector('standings'));
  document.getElementById('btn-open-projector-standings').addEventListener('click', () => openProjector('standings'));
  document.getElementById('proj-close').addEventListener('click', closeProjector);
  document.getElementById('proj-mode-standings').addEventListener('click', () => {
    projectorMode = 'standings';
    renderProjector();
  });
  document.getElementById('proj-mode-pairings').addEventListener('click', () => {
    projectorMode = 'pairings';
    renderProjector();
  });
  document.getElementById('proj-round-select').addEventListener('change', (e) => {
    activeRoundIndex = Number(e.target.value);
    renderProjector();
  });
  document.getElementById('proj-fullscreen').addEventListener('click', () => {
    const el = document.getElementById('projector-modal');
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  // Backup modal
  const backupModal = document.getElementById('backup-modal');
  document.getElementById('btn-export-menu').addEventListener('click', () => {
    backupModal.classList.add('open');
    backupModal.setAttribute('aria-hidden', 'false');
  });
  document.getElementById('backup-close').addEventListener('click', () => {
    backupModal.classList.remove('open');
    backupModal.setAttribute('aria-hidden', 'true');
  });
  backupModal.addEventListener('click', (e) => {
    if (e.target === backupModal) {
      backupModal.classList.remove('open');
      backupModal.setAttribute('aria-hidden', 'true');
    }
  });

  document.getElementById('btn-download-json').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `crossword-backup-${new Date().toISOString().slice(0, 10)}.json`);
    showToast('ดาวน์โหลดไฟล์สำรองแล้ว');
  });

  document.getElementById('input-import-json').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!parsed.divisions || !Array.isArray(parsed.divisions)) throw new Error('invalid');
        state = parsed;
        activeRoundIndex = 0;
        saveState();
        renderAll();
        backupModal.classList.remove('open');
        showToast('นำเข้าข้อมูลสำรองสำเร็จ');
      } catch {
        showToast('ไฟล์สำรองไม่ถูกต้อง');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  document.getElementById('btn-modal-csv').addEventListener('click', exportCSV);

  // Share link modal
  const shareModal = document.getElementById('share-modal');
  document.getElementById('btn-share-link').addEventListener('click', openShareModal);
  document.getElementById('btn-share-from-standings').addEventListener('click', openShareModal);
  document.getElementById('share-close').addEventListener('click', () => {
    shareModal.classList.remove('open');
    shareModal.setAttribute('aria-hidden', 'true');
  });
  shareModal.addEventListener('click', (e) => {
    if (e.target === shareModal) {
      shareModal.classList.remove('open');
      shareModal.setAttribute('aria-hidden', 'true');
    }
  });
  document.getElementById('btn-copy-share-url').addEventListener('click', async () => {
    const input = document.getElementById('share-url-input');
    try {
      await navigator.clipboard.writeText(input.value);
    } catch {
      input.select();
      document.execCommand('copy');
    }
    showToast('คัดลอกลิงก์ดูคะแนนแล้ว');
  });
  document.getElementById('btn-preview-share').addEventListener('click', () => {
    const val = document.getElementById('share-url-input').value;
    const url = val.startsWith('http') || val.startsWith('file:') ? val : currentLongShareUrl;
    if (url) window.open(url, '_blank', 'noopener');
  });

  // Public viewer controls (ct-we.com style)
  document.getElementById('pub-btn-home').addEventListener('click', showPublicHome);
  document.getElementById('pub-round-select').addEventListener('change', (e) => {
    pubRoundIndex = Number(e.target.value);
    renderPublicDivisionView();
  });
  document.getElementById('pub-global-search').addEventListener('input', (e) => {
    pubFilterQuery = e.target.value;
    if (document.getElementById('pub-division-view').style.display !== 'none') {
      renderPublicDivisionView();
    }
  });
  document.getElementById('pub-clear-filter').addEventListener('click', () => setPubFilter(''));
  document.getElementById('pm-close').addEventListener('click', closePublicPlayerModal);
  document.getElementById('pub-player-modal').addEventListener('click', (e) => {
    if (e.target.id === 'pub-player-modal') closePublicPlayerModal();
  });

  window.addEventListener('hashchange', checkPublicViewerHash);

  renderAll();
  checkPublicViewerHash();
});

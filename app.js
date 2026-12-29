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

// ---- Shareable Read-Only Link ----
function encodeSharePayload(title, div) {
  const payload = {
    t: title,
    d: div.name,
    p: div.players.map((p) => [p.id, p.name, p.org || '']),
    r: div.rounds.map((r) => [
      r.number,
      r.matches.map((m) => [m.table, m.p1Id, m.p2Id, m.s1, m.s2, m.isBye ? 1 : 0]),
    ]),
  };
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeSharePayload(encoded) {
  try {
    let b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const binary = atob(b64);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    const raw = JSON.parse(json);
    return {
      title: raw.t || 'ผลการแข่งขันครอสเวิร์ด',
      div: {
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
    };
  } catch {
    return null;
  }
}

function buildShareUrl() {
  const div = getDivision();
  const encoded = encodeSharePayload(state.title, div);
  const base = window.location.href.split('#')[0];
  return `${base}#view=${encoded}`;
}

function openShareModal() {
  const div = getDivision();
  const modal = document.getElementById('share-modal');
  document.getElementById('share-div-name').textContent = div.name;
  document.getElementById('share-url-input').value = buildShareUrl();
  document.getElementById('share-file-warning').style.display =
    window.location.protocol === 'file:' ? 'block' : 'none';
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
}

let sharedData = null;
let pubRoundIndex = 0;

function checkPublicViewerHash() {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#view=')) {
    document.querySelector('.app-shell').style.display = 'block';
    document.getElementById('public-viewer').style.display = 'none';
    sharedData = null;
    return false;
  }

  const decoded = decodeSharePayload(hash.slice(6));
  if (!decoded) {
    showToast('ลิงก์ดูคะแนนไม่ถูกต้อง');
    return false;
  }

  sharedData = decoded;
  pubRoundIndex = Math.max(0, decoded.div.rounds.length - 1);
  document.querySelector('.app-shell').style.display = 'none';
  document.getElementById('public-viewer').style.display = 'block';
  renderPublicViewer();
  return true;
}

function renderPublicViewer() {
  if (!sharedData) return;
  const { title, div } = sharedData;
  document.getElementById('pub-title').textContent = title;
  document.getElementById('pub-subtitle').textContent = `${div.name} • ผู้เข้าแข่งขัน ${div.players.length} คน • แข่งแล้ว ${div.rounds.length} รอบ`;

  renderPublicStandings();
  renderPublicPairings();
}

function renderPublicStandings() {
  if (!sharedData) return;
  const rows = computeStandings(sharedData.div);
  const query = (document.getElementById('pub-standings-search').value || '').trim().toLowerCase();
  const podiumEl = document.getElementById('pub-podium');
  const tbody = document.getElementById('pub-standings-tbody');

  const hasPlayed = rows.some((r) => r.played > 0);
  if (hasPlayed && rows.length >= 1) {
    const medals = ['🥇', '🥈', '🥉'];
    podiumEl.style.display = 'grid';
    podiumEl.innerHTML = rows
      .slice(0, 3)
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

  const filtered = rows
    .map((r, idx) => ({ r, rank: idx + 1 }))
    .filter(({ r }) => !query || r.player.name.toLowerCase().includes(query) || (r.player.org || '').toLowerCase().includes(query));

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="10" class="empty-state">ไม่พบข้อมูล</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map(({ r, rank }) => {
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
        <td><div class="history-chips">${chips || '<span class="muted-sm">-</span>'}</div></td>
      </tr>`;
    })
    .join('');
}

function renderPublicPairings() {
  if (!sharedData) return;
  const { div } = sharedData;
  const pillsEl = document.getElementById('pub-round-pills');
  const container = document.getElementById('pub-pairings-container');

  if (!div.rounds.length) {
    pillsEl.innerHTML = '';
    container.innerHTML = `<div class="card empty-card"><p class="muted-sm">ยังไม่มีรอบการประกบคู่</p></div>`;
    return;
  }

  pillsEl.innerHTML = div.rounds
    .map(
      (r, idx) =>
        `<button class="round-pill ${idx === pubRoundIndex ? 'active' : ''}" onclick="selectPubRound(${idx})">รอบที่ ${r.number}</button>`
    )
    .join('');

  const round = div.rounds[pubRoundIndex] || div.rounds[div.rounds.length - 1];
  const playerMap = new Map(div.players.map((p) => [p.id, p]));
  const query = (document.getElementById('pub-pairing-search').value || '').trim().toLowerCase();

  const matches = round.matches.filter((m) => {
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

  if (!matches.length) {
    container.innerHTML = `<div class="card empty-card"><p class="muted-sm">ไม่พบโต๊ะหรือผู้เล่นที่ค้นหา</p></div>`;
    return;
  }

  container.innerHTML = matches
    .map((m) => {
      const p1 = playerMap.get(m.p1Id) || { name: '-', org: '' };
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
      const p2 = playerMap.get(m.p2Id) || { name: '-', org: '' };
      const hasScores = m.s1 !== null && m.s1 !== '' && m.s2 !== null && m.s2 !== '';
      const s1Num = hasScores ? Number(m.s1) : null;
      const s2Num = hasScores ? Number(m.s2) : null;
      const diff = hasScores ? s1Num - s2Num : null;
      return `
      <div class="match-card ${hasScores ? 'scored' : ''}">
        <div class="match-top">
          <span class="table-tag">โต๊ะ ${m.table}</span>
          <span class="status-tag ${hasScores ? 'done' : 'pending'}">${hasScores ? 'จบเกม' : 'กำลังแข่ง'}</span>
        </div>
        <div class="match-row">
          <div class="player-info">
            <div class="player-name ${hasScores && s1Num > s2Num ? 'winner' : ''}">
              ${escapeHtml(p1.name)} <span class="first-badge">เริ่มก่อน</span>
            </div>
            <div class="player-org">${escapeHtml(p1.org || '-')}</div>
          </div>
          <div class="num"><strong>${m.s1 ?? '-'}</strong></div>
          <div class="spread-pill ${diff === null ? 'spread-zero' : diff > 0 ? 'spread-pos' : diff < 0 ? 'spread-neg' : 'spread-zero'}">
            ${diff === null ? '-' : diff > 0 ? `+${diff}` : diff}
          </div>
        </div>
        <div class="match-row">
          <div class="player-info">
            <div class="player-name ${hasScores && s2Num > s1Num ? 'winner' : ''}">${escapeHtml(p2.name)}</div>
            <div class="player-org">${escapeHtml(p2.org || '-')}</div>
          </div>
          <div class="num"><strong>${m.s2 ?? '-'}</strong></div>
          <div class="spread-pill ${diff === null ? 'spread-zero' : -diff > 0 ? 'spread-pos' : -diff < 0 ? 'spread-neg' : 'spread-zero'}">
            ${diff === null ? '-' : -diff > 0 ? `+${-diff}` : -diff}
          </div>
        </div>
      </div>`;
    })
    .join('');
}

window.selectPubRound = function (idx) {
  pubRoundIndex = idx;
  renderPublicPairings();
};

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
    const url = document.getElementById('share-url-input').value;
    shareModal.classList.remove('open');
    window.location.hash = url.split('#')[1];
  });

  // Public viewer controls
  document.getElementById('pub-tab-standings').addEventListener('click', () => {
    document.getElementById('pub-tab-standings').classList.add('active');
    document.getElementById('pub-tab-pairings').classList.remove('active');
    document.getElementById('pub-panel-standings').style.display = 'block';
    document.getElementById('pub-panel-pairings').style.display = 'none';
  });
  document.getElementById('pub-tab-pairings').addEventListener('click', () => {
    document.getElementById('pub-tab-pairings').classList.add('active');
    document.getElementById('pub-tab-standings').classList.remove('active');
    document.getElementById('pub-panel-pairings').style.display = 'block';
    document.getElementById('pub-panel-standings').style.display = 'none';
  });
  document.getElementById('pub-standings-search').addEventListener('input', renderPublicStandings);
  document.getElementById('pub-pairing-search').addEventListener('input', renderPublicPairings);
  document.getElementById('btn-exit-public').addEventListener('click', () => {
    history.replaceState(null, '', window.location.pathname + window.location.search);
    checkPublicViewerHash();
  });

  window.addEventListener('hashchange', checkPublicViewerHash);

  renderAll();
  checkPublicViewerHash();
});

// Local-only: prepare 20 pairs and stop exactly where the operator UI should switch to the grand final.
const fs = require('node:fs');
const { parseEnv } = require('node:util');
const { randomUUID } = require('node:crypto');
const root = `http://127.0.0.1:${process.env.PORT ?? 5174}`;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(root)) throw new Error('This preview can only write to localhost.');
const secrets = parseEnv(fs.readFileSync('cloudflare/local/.dev.vars', 'utf8'));
let cookie = '';

async function request(path, { method = 'GET', body, run } = {}) {
  const url = `${root}${path}${run ? `${path.includes('?') ? '&' : '?'}run=${encodeURIComponent(run)}` : ''}`;
  const headers = { Origin: root, Cookie: cookie };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(json)}`);
  return json;
}

async function main() {
  const login = await fetch(`${root}/api/session`, {
    method: 'POST', headers: { Origin: root, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: secrets.REHEARSAL_ACCESS_CODE }),
  });
  if (!login.ok) throw new Error(`Local login failed: ${login.status}`);
  cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  if (!cookie) throw new Error('Local session cookie was not returned.');

  const created = await request('/api/rehearsal/prepare-progression', {
    method: 'POST',
    body: { requestId: randomUUID(), format: 'double_elimination', title: '決勝切替確認・20ペア', teams: 20, courts: 2 },
  });
  const run = created.eventId;
  let state = created;
  for (let count = 0; count < 1200; count += 1) {
    if (state.flow?.canTransitionToFinal) {
      console.log(JSON.stringify({
        run, completedMatches: state.flow.completedMatches, scene: state.scene,
        transitionReady: state.flow.canTransitionToFinal,
        operator: `${root}/admin?run=${encodeURIComponent(run)}`,
        display: `${root}/display?run=${encodeURIComponent(run)}`,
      }, null, 2));
      return;
    }
    const boards = state.flow?.courts?.boards ?? [];
    const call = boards.find(board => board.stage === 'call');
    const live = boards.find(board => board.stage === 'live');
    const result = boards.find(board => board.stage === 'result');
    const empty = boards.find(board => board.stage === 'idle' && board.matchId == null);
    let action;
    if (call) action = ['court-start', { board: call.board }];
    else if (live) action = ['court-winner', { board: live.board, winnerSlot: 0 }];
    else if (result) action = ['court-next', { board: result.board }];
    else if (empty) action = ['court-next', { board: empty.board }];
    else throw new Error(`No controllable court at ${state.scene}; completed=${state.flow?.completedMatches}`);
    await request(`/api/tournament/${action[0]}`, {
      method: 'POST', run, body: { requestId: randomUUID(), expectedVersion: state.version, ...action[1] },
    });
    state = await request('/api/rehearsal/status', { run });
  }
  throw new Error('Preview setup exceeded its 1200-step guard.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });

import { Status } from 'brackets-model';
import type { BMMatch, StageData } from '../bracket/layout';
import { getMatchBracketKind, getMatchRoundLabel } from './tiers';

export type TwentyPhase = 'A' | 'B' | 'C';

export const TWENTY_WAIT = {
  opponent: '対戦相手の確定待ち',
  held: '出場チームが別の台で試合中、または確保済み',
  phase: '今の段階では出さない',
  finished: '大会終了',
} as const;

export const TWENTY_REASON = {
  first: '初戦同士',
  balance: '試合数の偏りを抑える',
  avoidBack: '連戦を避けた',
  rest: '休憩が長いほう',
  order: '同じ条件なので下の回戦',
  backToBack: '他に候補がなく、連戦になる',
} as const;

export type TwentyWait = (typeof TWENTY_WAIT)[keyof typeof TWENTY_WAIT];
export type TwentyReason = (typeof TWENTY_REASON)[keyof typeof TWENTY_REASON];

export interface TwentyCandidate {
  match: BMMatch;
  teamA: string;
  teamB: string;
  playedA: number;
  playedB: number;
  restA: number;
  restB: number;
  reason: TwentyReason | null;
}

export interface TwentyView {
  phase: TwentyPhase;
  candidates: TwentyCandidate[];
  priority: TwentyCandidate | null;
  wait: TwentyWait | null;
  manual: boolean;
  canSwitch: boolean;
  promptSwitch: boolean;
}

export interface TwentyInput {
  data: StageData;
  storedPhase: TwentyPhase;
  reservedMatchIds: ReadonlySet<number>;
  endedAt: ReadonlyMap<number, number>;
  openedAt: number;
  now: number;
}

/** 32枠 DE 大会の2台並行進行（従来は20チーム固定だったが、BYE ありの17〜32も同じ） */
const PARALLEL_DE_MIN_TEAMS = 17;

export function isTwentyDe(data: StageData): boolean {
  return (
    data.group.some((group) => group.number === 2) && data.participant.length >= PARALLEL_DE_MIN_TEAMS
  );
}

/** 無敗4チームの準決勝へ入る前まで進めるウィナーズの回。 */
export function winnersFieldRound(data: StageData): number {
  // BYE が多い大会では1回戦の実試合数が少なくなる。
  // 実試合数から枠数を逆算すると、21組の32枠表を1回戦だけと誤認してしまう。
  // ブラケットに定義されたウィナーズ回戦数から準決勝の2回前までを許可する。
  const lastRound = Math.max(
    1,
    ...data.match
      .filter((match) => getMatchBracketKind(data, match) === 'winner')
      .map((match) => getMatchRoundLabel(data, match)),
  );
  return Math.max(1, lastRound - 2);
}

function teamId(data: StageData, match: BMMatch, slot: 0 | 1): string | null {
  const opponent = slot === 0 ? match.opponent1 : match.opponent2;
  if (opponent?.id == null) return null;
  return data.participant.find((row) => row.id === opponent.id)?.name ?? null;
}

function bothTeams(data: StageData, match: BMMatch): [string, string] | null {
  const a = teamId(data, match, 0);
  const b = teamId(data, match, 1);
  return a && b ? [a, b] : null;
}

function real(match: BMMatch): boolean {
  return match.opponent1?.id != null && match.opponent2?.id != null;
}

function playedCounts(data: StageData): Map<string, number> {
  const counts = new Map<string, number>();
  for (const match of data.match) {
    if (match.status < Status.Completed || !real(match)) continue;
    for (const slot of [0, 1] as const) {
      const id = teamId(data, match, slot);
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

function lastEnds(data: StageData, endedAt: ReadonlyMap<number, number>): Map<string, number> {
  const last = new Map<string, number>();
  for (const match of data.match) {
    const at = endedAt.get(match.id);
    if (at == null || !real(match)) continue;
    for (const slot of [0, 1] as const) {
      const id = teamId(data, match, slot);
      if (id) last.set(id, Math.max(last.get(id) ?? 0, at));
    }
  }
  return last;
}

/** 全チームが不戦勝を除く実試合を1以上終えているか。手動解禁と同じ条件。 */
export function allTeamsPlayedOnce(data: StageData): boolean {
  const counts = playedCounts(data);
  const teamIds = data.participant.map((row) => String(row.name)).filter((id) => id.length > 0);
  return teamIds.length > 0 && teamIds.every((id) => (counts.get(id) ?? 0) >= 1);
}

export function effectivePhase(data: StageData, stored: TwentyPhase): TwentyPhase {
  if (stored === 'C') return 'C';
  if (allTeamsPlayedOnce(data)) return 'C';
  if (stored === 'B') return 'B';
  return 'A';
}

function allowed(data: StageData, match: BMMatch, phase: TwentyPhase): boolean {
  const kind = getMatchBracketKind(data, match);
  const round = getMatchRoundLabel(data, match);
  // 全チームの初戦を優先しつつ、成立した敗者戦は勝者側の全体ラウンド完了を待たず並行候補にする。
  if (phase === 'A') return kind === 'loser' || (kind === 'winner' && round <= winnersFieldRound(data));
  if (phase === 'B') return kind === 'loser';
  return kind === 'winner' || kind === 'loser' || kind === 'grand_final';
}

interface Ranked {
  match: BMMatch;
  teams: [string, string];
  playedA: number;
  playedB: number;
  restA: number;
  restB: number;
  fresh: number;
  back: number;
  minRest: number;
  sideWait: number;
  kind: ReturnType<typeof getMatchBracketKind>;
  round: number;
}

function compare(phase: TwentyPhase, a: Ranked, b: Ranked): number {
  if (a.fresh !== b.fresh) return a.fresh - b.fresh;
  if (a.back !== b.back) return a.back - b.back;
  const maxGamesA = Math.max(a.playedA, a.playedB);
  const maxGamesB = Math.max(b.playedA, b.playedB);
  if (maxGamesA !== maxGamesB) return maxGamesA - maxGamesB;
  const totalGamesA = a.playedA + a.playedB;
  const totalGamesB = b.playedA + b.playedB;
  if (totalGamesA !== totalGamesB) return totalGamesA - totalGamesB;
  if (a.minRest !== b.minRest) return b.minRest - a.minRest;
  if (phase === 'C' && a.kind !== b.kind && a.sideWait !== b.sideWait) return b.sideWait - a.sideWait;
  if (a.kind === b.kind && a.round !== b.round) return a.round - b.round;
  if (a.match.number !== b.match.number) return a.match.number - b.match.number;
  return a.match.id - b.match.id;
}

function reasonFor(top: Ranked, rest: Ranked[]): TwentyReason {
  if (top.fresh === 0) return TWENTY_REASON.first;
  if (top.back === 1) return TWENTY_REASON.backToBack;
  if (rest.some((row) => row.back === 1)) return TWENTY_REASON.avoidBack;
  if (rest.some((row) => Math.max(row.playedA, row.playedB) !== Math.max(top.playedA, top.playedB))) {
    return TWENTY_REASON.balance;
  }
  if (rest.some((row) => row.playedA + row.playedB !== top.playedA + top.playedB)) {
    return TWENTY_REASON.balance;
  }
  if (rest.some((row) => row.minRest !== top.minRest)) return TWENTY_REASON.rest;
  return TWENTY_REASON.order;
}

export function selectTwenty(input: TwentyInput): TwentyView {
  const phase = effectivePhase(input.data, input.storedPhase);
  const counts = playedCounts(input.data);
  const ends = lastEnds(input.data, input.endedAt);
  const manual = allTeamsPlayedOnce(input.data);
  const latest = Math.max(0, ...input.endedAt.values());
  const justFinished = new Set<string>();
  if (latest > 0) {
    for (const match of input.data.match) {
      if (input.endedAt.get(match.id) !== latest) continue;
      const teams = bothTeams(input.data, match);
      if (teams) teams.forEach((id) => justFinished.add(id));
    }
  }
  const reservedTeams = new Set<string>();
  for (const match of input.data.match) {
    if (!input.reservedMatchIds.has(match.id)) continue;
    const teams = bothTeams(input.data, match);
    if (teams) teams.forEach((id) => reservedTeams.add(id));
  }
  const sideLast = new Map<string, number>();
  for (const match of input.data.match) {
    const at = input.endedAt.get(match.id);
    if (at == null) continue;
    const kind = getMatchBracketKind(input.data, match);
    sideLast.set(kind, Math.max(sideLast.get(kind) ?? 0, at));
  }
  const heldReady: BMMatch[] = [];
  const phaseReady: BMMatch[] = [];
  let pending = false;
  const ranked: Ranked[] = [];
  for (const match of input.data.match) {
    const teams = bothTeams(input.data, match);
    const courtMatch = getMatchBracketKind(input.data, match) !== 'grand_final';
    if (!teams) {
      if (courtMatch && match.status < Status.Completed && match.opponent1?.id == null && match.opponent2?.id == null) pending = true;
      continue;
    }
    if (match.status >= Status.Completed) continue;
    const startable = match.status === Status.Ready;
    const blocked = !allowed(input.data, match, phase);
    const reserved = input.reservedMatchIds.has(match.id) || teams.some((id) => reservedTeams.has(id));
    if (!startable) {
      if (courtMatch) pending = true;
      continue;
    }
    if (blocked) {
      phaseReady.push(match);
      continue;
    }
    if (reserved) {
      heldReady.push(match);
      continue;
    }
    const restA = input.now - (ends.get(teams[0]) ?? input.openedAt);
    const restB = input.now - (ends.get(teams[1]) ?? input.openedAt);
    const kind = getMatchBracketKind(input.data, match);
    ranked.push({
      match,
      teams,
      playedA: counts.get(teams[0]) ?? 0,
      playedB: counts.get(teams[1]) ?? 0,
      restA,
      restB,
      // 未出場チームが2組いるカードを最優先し、片方だけ未出場も次点にする。
      fresh: Number((counts.get(teams[0]) ?? 0) > 0) + Number((counts.get(teams[1]) ?? 0) > 0),
      back: teams.some((id) => justFinished.has(id)) ? 1 : 0,
      minRest: Math.min(restA, restB),
      sideWait: input.now - (sideLast.get(kind) ?? input.openedAt),
      kind,
      round: getMatchRoundLabel(input.data, match),
    });
  }
  ranked.sort((a, b) => compare(phase, a, b));
  const why = ranked.length ? reasonFor(ranked[0], ranked.slice(1)) : null;
  const candidates = ranked.map((row, index) => ({
    match: row.match,
    teamA: row.teams[0],
    teamB: row.teams[1],
    playedA: row.playedA,
    playedB: row.playedB,
    restA: row.restA,
    restB: row.restB,
    reason: index === 0 ? why : null,
  }));
  const loserReady = input.data.match.some(
    (match) =>
      getMatchBracketKind(input.data, match) === 'loser' &&
      match.status === Status.Ready &&
      bothTeams(input.data, match) != null &&
      !input.reservedMatchIds.has(match.id) &&
      !(bothTeams(input.data, match)?.some((id) => reservedTeams.has(id))),
  );
  const wait: TwentyWait | null = candidates.length
    ? null
    : heldReady.length
      ? TWENTY_WAIT.held
      : phaseReady.length
        ? TWENTY_WAIT.phase
        : pending
          ? TWENTY_WAIT.opponent
          : TWENTY_WAIT.finished;
  return {
    phase,
    candidates,
    priority: candidates[0] ?? null,
    wait,
    manual,
    canSwitch: phase === 'B',
    promptSwitch: phase === 'B' && !loserReady,
  };
}

/** 呼出の入替。条件を満たさないときは null を返し、呼び出し元は元の試合を維持する。 */
export function reassignCall(input: TwentyInput, boardMatchId: number | null, matchId: number): number | null {
  const reserved = new Set(input.reservedMatchIds);
  if (boardMatchId != null) reserved.delete(boardMatchId);
  const view = selectTwenty({ ...input, reservedMatchIds: reserved });
  if (
    !view.manual ||
    !view.candidates.some((row) => row.match.id === matchId && getMatchBracketKind(input.data, row.match) !== 'grand_final')
  ) return null;
  return matchId;
}

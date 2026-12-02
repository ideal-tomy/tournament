import { Status } from 'brackets-model';
import {
  buildOrthogonalConnectorPath,
  computeBracketLayout,
  findParentMatch,
  fullBoardFocus,
  getLoserParticipantId,
  getWinnerParticipantId,
  isConnectorHighlighted,
  resolveTeamId,
  type BMMatch,
  type BracketBoardSide,
  type StageData,
} from './layout';
import { getMatchBracketKind, getMatchRoundLabel } from '../progression/tiers';

function boardSideForMatch(data: StageData, matchId: number): BracketBoardSide {
  const match = data.match.find((row) => row.id === matchId);
  if (!match) return 'winners';
  const kind = getMatchBracketKind(data, match);
  if (kind === 'loser') return 'losers';
  if (kind === 'grand_final') return 'grand_final';
  return 'winners';
}

function layoutFocusForAdvance(data: StageData, boardSide: BracketBoardSide, matchId: number) {
  const attachGrandFinal =
    (boardSide === 'winners' || boardSide === 'losers') && findParentMatch(data, matchId) == null;
  return fullBoardFocus(attachGrandFinal);
}

export type AdvancePlacement = { targetMatchId: number; targetSlot: 0 | 1 };

function forwardPlacements(data: StageData, source: BMMatch, participantId: number, loser: boolean): AdvancePlacement[] {
  const sourceKind = getMatchBracketKind(data, source);
  if (loser && sourceKind === 'loser') return [];
  const drop = loser && sourceKind === 'winner';
  const round = getMatchRoundLabel(data, source);
  // 正本の同じチームを進行先の表・回戦順でたどり、次の実試合までをこの結果の進出枠とする。
  const candidates = data.match.flatMap(match => {
    const kind = getMatchBracketKind(data, match);
    const targetRound = getMatchRoundLabel(data, match);
    const forward = drop
      ? kind === 'loser'
      : (kind === sourceKind && targetRound > round) || (sourceKind !== 'grand_final' && kind === 'grand_final');
    if (!forward) return [];
    const slot: 0 | 1 | null = match.opponent1?.id === participantId ? 0 : match.opponent2?.id === participantId ? 1 : null;
    return slot == null ? [] : [{ match, slot, targetRound, final: kind === 'grand_final' }];
  }).sort((a, b) => Number(a.final) - Number(b.final) || a.targetRound - b.targetRound);

  const placements: AdvancePlacement[] = [];
  for (const { match, slot } of candidates) {
    placements.push({ targetMatchId: match.id, targetSlot: slot });
    // BYE は反対枠自体が null。相手待ちの枠は { id: null } なのでここで止まる。
    if ((slot === 0 ? match.opponent2 : match.opponent1) !== null) break;
  }
  return placements;
}

/**
 * 演出が終わっていない試合の勝者・敗者を、次の枠から外す。
 * 元の試合枠の勝敗はそのまま。進行データの勝敗は変えない。
 */
export function maskUnrevealedAdvances(data: StageData, revealMatchIds: ReadonlySet<number>): StageData {
  const hidden = new Map<number, Set<0 | 1>>();
  for (const match of data.match) {
    if (match.status < Status.Completed || revealMatchIds.has(match.id)) continue;
    if (match.opponent1?.id == null || match.opponent2?.id == null) continue;
    const winner = getWinnerParticipantId(match);
    const loser = getLoserParticipantId(match);
    const placements = [
      ...(winner == null ? [] : forwardPlacements(data, match, winner, false)),
      ...(loser == null ? [] : forwardPlacements(data, match, loser, true)),
    ];
    for (const { targetMatchId, targetSlot } of placements) {
      if (revealMatchIds.has(targetMatchId)) continue;
      const slots = hidden.get(targetMatchId) ?? new Set();
      slots.add(targetSlot);
      hidden.set(targetMatchId, slots);
    }
  }
  if (!hidden.size) return data;
  return {
    ...data,
    match: data.match.map(match => {
      const slots = hidden.get(match.id);
      if (!slots) return match;
      return {
        ...match,
        opponent1: slots.has(0) ? { id: null, position: match.opponent1?.position } : match.opponent1,
        opponent2: slots.has(1) ? { id: null, position: match.opponent2?.position } : match.opponent2,
      };
    }),
  };
}

/** Locate a committed winner's actual source and destination. No bracket decisions are made here. */
export function resolveResultAdvance(before: StageData, after: StageData, matchId: number, winnerTeamId: string) {
  const original = before.match.find((m) => m.id === matchId);
  const completed = after.match.find((m) => m.id === matchId);
  if (!original || !completed || completed.status < 4) return null;
  const winner =
    completed.opponent1?.result === 'win'
      ? completed.opponent1
      : completed.opponent2?.result === 'win'
        ? completed.opponent2
        : null;
  if (!winner || resolveTeamId(winner.id, after.participant) !== winnerTeamId) return null;
  const boardSide = boardSideForMatch(after, matchId);
  const layout = computeBracketLayout(after, undefined, boardSide, layoutFocusForAdvance(after, boardSide, matchId));
  const source = layout.byId[matchId];
  if (!source) return null;
  const connector = layout.connectors.find(
    (c) => c.kind === 'advance' && c.fromMatchId === matchId && isConnectorHighlighted(c, after),
  );
  if (!connector) return null;
  const destination = layout.byId[connector.toMatchId];
  const sourceSlot = source.slots.find((s) => s.teamRef === winner.id);
  const targetSlot = destination?.slots.find((s) => s.teamRef === winner.id);
  if (!sourceSlot || !targetSlot) return null;
  return {
    layout,
    boardSide,
    sourceMatchId: matchId,
    targetMatchId: connector.toMatchId,
    sourceSlot: sourceSlot.slot,
    targetSlot: targetSlot.slot,
    source: connector.from,
    target: connector.to,
    path: buildOrthogonalConnectorPath(connector.from, connector.to),
    sourceRound: source.round,
    attachGrandFinal: Boolean(layoutFocusForAdvance(after, boardSide, matchId)?.attachGrandFinal),
  };
}

/**
 * ウィナーズ敗者がルーザーズ枠へ入った先だけを返す。
 * 送り元からの線は描かないので、試合とスロットだけを渡す。
 */
export function resolveLoserDropPlacement(
  before: StageData | null,
  after: StageData,
  matchId: number,
  loserTeamId: string,
): AdvancePlacement | null {
  const completed = after.match.find((m) => m.id === matchId);
  if (!completed || completed.status < 4) return null;
  if (getMatchBracketKind(after, completed) !== 'winner') return null;
  const loserParticipant =
    completed.opponent1?.result === 'loss'
      ? completed.opponent1
      : completed.opponent2?.result === 'loss'
        ? completed.opponent2
        : null;
  if (loserParticipant?.id == null) return null;
  if (resolveTeamId(loserParticipant.id, after.participant) !== loserTeamId) return null;

  return forwardPlacements(after, completed, loserParticipant.id, true).filter(({ targetMatchId, targetSlot }) => {
    const previous = before?.match.find(row => row.id === targetMatchId);
    return (targetSlot === 0 ? previous?.opponent1 : previous?.opponent2)?.id !== loserParticipant.id;
  }).at(-1) ?? null;
}

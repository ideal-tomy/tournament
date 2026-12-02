import { Status } from 'brackets-model';
import type { BracketSnapshot } from '../../bracket/manager';
import { toStageData } from '../../bracket/stageData';
import { getMatchBracketKind, getMatchRoundLabel } from '../../progression/tiers';
import { calloutForRound, type VsCallout } from '../vsBoard/callout';

export type VenueLateGame = 'semifinal' | 'final';

type FlowMatchRef = { callout?: VsCallout | null; roundName?: string } | null | undefined;

export interface VenueLateGameFlow {
  currentMatch?: FlowMatchRef;
  phase?: string;
  canAdvance?: boolean;
  lastMatchId?: number | null;
  revealedMatchIds?: number[];
  courts?: {
    spotlight?: { match?: FlowMatchRef } | null;
    boards?: Array<{ match?: FlowMatchRef }>;
  } | null;
}

function matchBed(match: FlowMatchRef): VenueLateGame | null {
  if (match?.callout === 'final' || match?.callout === 'final-again') return 'final';
  if (match?.callout === 'semifinal' || match?.callout === 'losers-semifinal'
      || match?.roundName === 'Semi Final') return 'semifinal';
  return null;
}

/** 勝利結果が会場画面に出し終わるまではセミファイナル曲を使う。 */
export function resolveVenueLateGame(input: {
  flow?: VenueLateGameFlow | null;
  bracket?: BracketSnapshot | null;
  singleElimination?: boolean;
}): VenueLateGame | null {
  const flow = input.flow;
  const activeBeds = [
    matchBed(flow?.currentMatch),
    matchBed(flow?.courts?.spotlight?.match),
    ...(flow?.courts?.boards ?? []).map((board) => matchBed(board.match)),
  ];
  if (activeBeds.includes('final')) return 'final';
  let bed: VenueLateGame | null = activeBeds.includes('semifinal') ? 'semifinal' : null;
  if (!input.bracket) return bed;
  const single = Boolean(input.singleElimination);
  const data = toStageData(input.bracket);
  const maxRound = new Map<string, number>();
  const revealed = new Set(flow?.revealedMatchIds);
  if (flow?.lastMatchId != null
      && (flow.phase === 'bracket_update' || (flow.phase === 'result' && flow.canAdvance))) {
    revealed.add(flow.lastMatchId);
  }
  for (const match of data.match) {
    const kind = getMatchBracketKind(data, match);
    const round = getMatchRoundLabel(data, match);
    maxRound.set(kind, Math.max(maxRound.get(kind) ?? 0, round));
  }
  let semifinalRevealed = false;
  let semifinalPending = false;
  for (const match of data.match) {
    const kind = getMatchBracketKind(data, match);
    const round = getMatchRoundLabel(data, match);
    const callout = calloutForRound({
      single,
      kind,
      round,
      maxRoundOfKind: maxRound.get(kind) ?? round,
    });
    const matchTrack = matchBed({ callout });
    const completed = match.status >= Status.Completed;
    if (matchTrack === 'final' && completed) return 'final';
    if (matchTrack !== 'semifinal') continue;
    if (completed && revealed.has(match.id)) semifinalRevealed = true;
    else if (!completed || (match.opponent1?.id != null && match.opponent2?.id != null)) {
      semifinalPending = true;
    }
    if (completed) bed = 'semifinal';
  }
  return semifinalRevealed && !semifinalPending ? 'final' : bed;
}

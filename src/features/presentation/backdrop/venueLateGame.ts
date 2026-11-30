import { Status } from 'brackets-model';
import type { BracketSnapshot } from '../../bracket/manager';
import { toStageData } from '../../bracket/stageData';
import { getMatchBracketKind, getMatchRoundLabel } from '../../progression/tiers';
import { calloutForRound, type VsCallout } from '../vsBoard/callout';

const LATE_CALLOUTS = new Set<VsCallout>(['semifinal', 'losers-semifinal', 'final', 'final-again']);

type FlowMatchRef = { callout?: VsCallout | null; roundName?: string } | null | undefined;

export interface VenueLateGameFlow {
  currentMatch?: FlowMatchRef;
  courts?: {
    spotlight?: { match?: FlowMatchRef } | null;
    boards?: Array<{ match?: FlowMatchRef }>;
  } | null;
}

function flowMatchLate(match: FlowMatchRef): boolean {
  if (!match) return false;
  if (match.callout && LATE_CALLOUTS.has(match.callout)) return true;
  return match.roundName === 'Semi Final';
}

/** セミファイナルが始まったあとは、その大会の途中で通常曲へ戻さない。 */
export function venueHasLateGame(input: {
  flow?: VenueLateGameFlow | null;
  bracket?: BracketSnapshot | null;
  singleElimination?: boolean;
}): boolean {
  const flow = input.flow;
  if (flow) {
    if (flowMatchLate(flow.currentMatch)) return true;
    if (flowMatchLate(flow.courts?.spotlight?.match)) return true;
    for (const board of flow.courts?.boards ?? []) {
      if (flowMatchLate(board.match)) return true;
    }
  }
  if (!input.bracket) return false;
  const single = Boolean(input.singleElimination);
  const data = toStageData(input.bracket);
  const maxRound = new Map<string, number>();
  for (const match of data.match) {
    const kind = getMatchBracketKind(data, match);
    const round = getMatchRoundLabel(data, match);
    maxRound.set(kind, Math.max(maxRound.get(kind) ?? 0, round));
  }
  for (const match of data.match) {
    if (match.status < Status.Completed) continue;
    const kind = getMatchBracketKind(data, match);
    const round = getMatchRoundLabel(data, match);
    const callout = calloutForRound({
      single,
      kind,
      round,
      maxRoundOfKind: maxRound.get(kind) ?? round,
    });
    if (callout && LATE_CALLOUTS.has(callout)) return true;
  }
  return false;
}
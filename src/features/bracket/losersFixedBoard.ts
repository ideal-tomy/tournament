import type { StageData } from './layout';
import { losersColumns, type LosersBoardLayout, type LosersPlacedMatch } from './losersBoard';
import { computeLosersFixedLayout, LOSERS_FIXED_CARD } from './losersFixedLayout';
import type { LosersSkeleton } from './losersSkeleton';

/** 固定骨格に現在の表示情報を重ねる。大会データの書き換えはしない。 */
export function makeFixedLosersBoard(data: StageData, skeleton: LosersSkeleton): LosersBoardLayout | null {
  try {
    const layout = computeLosersFixedLayout(skeleton);
    const source = new Map(losersColumns(data).flatMap(round => round.matches).map(match => [match.id, match]));
    const byId: Record<number, LosersPlacedMatch> = {};
    for (const node of skeleton.matches) {
      const match = source.get(node.id), point = layout.positions.get(node.id);
      if (!match || !point || match.round !== node.round) return null;
      const nextId = skeleton.links.find(link => link.from === node.id)?.to ?? null;
      byId[node.id] = { ...match, nextId, x: point.x, y: point.y, w: LOSERS_FIXED_CARD.width, h: LOSERS_FIXED_CARD.height, advanceSlot: null };
    }
    const rounds = [...new Set(skeleton.matches.map(match => match.round))].sort((a, b) => a - b).map(round => ({
      round, kind: 'survivor_merge' as const, label: '', y: 0,
      matches: skeleton.matches.filter(node => node.round === round).map(node => byId[node.id]),
    }));
    const final = byId[skeleton.finalMatchId];
    if (!final) return null;
    const grandFinal = { x: final.x, y: layout.height - 75, w: final.w, h: 48, fromMatchId: final.id };
    const from = { x: final.x + final.w / 2, y: final.y + final.h };
    const to = { x: grandFinal.x + grandFinal.w / 2, y: grandFinal.y };
    const connectors = layout.connectors.map(link => ({ fromMatchId: link.from, toMatchId: link.to, from: link.fromPoint, to: link.toPoint, path: link.path }));
    connectors.push({ fromMatchId: final.id, toMatchId: -1, from, to, path: `M ${from.x} ${from.y} V ${to.y}` });
    return { rounds, byId, connectors, grandFinal, width: layout.width, height: layout.height };
  } catch {
    return null;
  }
}

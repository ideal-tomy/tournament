import { describe, expect, it } from 'vitest';
import { buildVenueAdvancesToEnd } from '../../checkin/venueAdvance';
import { buildDoubleElimination, createManagerFromSnapshot, exportSnapshot } from './manager';
import { deriveLosersSkeleton } from './losersSkeleton';
import { computeLosersFixedLayout, LOSERS_FIXED_CARD } from './losersFixedLayout';
import { existsSync, readFileSync } from 'node:fs';
import type { BracketSnapshot } from './manager';
import { resolveFixedLoserDrop } from './losersDrop';
import { makeFixedLosersBoard } from './losersFixedBoard';
import { toStageData } from './stageData';
import { Status } from 'brackets-model';

describe('ルーザーズの試合骨格', () => {
  for (const count of [8, 12, ...Array.from({ length: 16 }, (_, index) => index + 17)]) {
    it(`${count}組の仮進行中も骨格と接続が同じ`, async () => {
      const ids = Array.from({ length: count }, (_, index) => `team-${index + 1}`);
      const steps = await buildVenueAdvancesToEnd(ids);
      const snapshots = [steps[0].before, steps[Math.floor(steps.length / 2)].after, steps[steps.length - 1].after];
      const initial = await deriveLosersSkeleton(snapshots[0]);
      expect(initial.ok).toBe(true);
      if (!initial.ok) throw new Error(initial.reason);
      for (const snapshot of snapshots) {
        const before = structuredClone(snapshot);
        expect(await deriveLosersSkeleton(snapshot, 0)).toEqual(initial);
        expect(await deriveLosersSkeleton(snapshot, 1)).toEqual(initial);
        expect(snapshot).toEqual(before);
        const board = makeFixedLosersBoard(toStageData(snapshot), initial.skeleton);
        expect(board).not.toBeNull();
        expect(board?.connectors).toHaveLength(initial.skeleton.links.length + 1);
        if (board) for (const node of initial.skeleton.matches) {
          expect({ x: board.byId[node.id].x, y: board.byId[node.id].y }).toEqual(computeLosersFixedLayout(initial.skeleton).positions.get(node.id));
        }
      }
      const loserMatches = steps.filter(step => step.kind === 'loser');
      expect(initial.skeleton.matches.map(match => match.id).sort((a, b) => a - b)).toEqual(loserMatches.map(step => step.matchId).sort((a, b) => a - b));
      for (const source of loserMatches) {
        const later = steps.slice(steps.indexOf(source) + 1).find(step => step.kind !== 'winner' && (step.teamA === source.winnerTeamId || step.teamB === source.winnerTeamId));
        const target = initial.skeleton.links.find(link => link.from === source.matchId);
        expect(target?.to ?? null).toBe(later?.kind === 'loser' ? later.matchId : null);
      }
      const layout = computeLosersFixedLayout(initial.skeleton);
      const positions = [...layout.positions.entries()];
      for (let i = 0; i < positions.length; i += 1) for (let j = i + 1; j < positions.length; j += 1) {
        const a = positions[i][1], b = positions[j][1];
        const overlaps = a.x < b.x + LOSERS_FIXED_CARD.width && b.x < a.x + LOSERS_FIXED_CARD.width && a.y < b.y + LOSERS_FIXED_CARD.height && b.y < a.y + LOSERS_FIXED_CARD.height;
        expect(overlaps, `試合 ${positions[i][0]} と ${positions[j][0]} の重なり`).toBe(false);
      }
      for (const edge of layout.connectors) {
        const source = layout.positions.get(edge.from)!, target = layout.positions.get(edge.to)!;
        expect(edge.fromPoint).toEqual({ x: source.x + LOSERS_FIXED_CARD.width / 2, y: source.y + LOSERS_FIXED_CARD.height });
        expect(edge.toPoint).toEqual({ x: target.x + LOSERS_FIXED_CARD.width / 2, y: target.y });
        const mid = (edge.fromPoint.y + edge.toPoint.y) / 2;
        for (const [id, card] of layout.positions) {
          if (id === edge.from || id === edge.to) continue;
          const vertical = (x: number, y1: number, y2: number) => x > card.x && x < card.x + LOSERS_FIXED_CARD.width && Math.max(y1, y2) > card.y && Math.min(y1, y2) < card.y + LOSERS_FIXED_CARD.height;
          const horizontal = mid > card.y && mid < card.y + LOSERS_FIXED_CARD.height && Math.max(edge.fromPoint.x, edge.toPoint.x) > card.x && Math.min(edge.fromPoint.x, edge.toPoint.x) < card.x + LOSERS_FIXED_CARD.width;
          expect(vertical(edge.fromPoint.x, edge.fromPoint.y, mid) || horizontal || vertical(edge.toPoint.x, mid, edge.toPoint.y), `線 ${edge.from}→${edge.to} が試合 ${id} を横切る`).toBe(false);
        }
      }
    }, 30000);
  }

  it('不戦勝の配置が変わっても勝者の選び方で骨格が変わらない', async () => {
    const slots = Array.from({ length: 16 }, (_, index) => [2, 7, 10, 14].includes(index) ? null : `team-${index}`);
    const snapshot = await buildDoubleElimination(slots, { balanceByes: false });
    const a = await deriveLosersSkeleton(snapshot, 0);
    const b = await deriveLosersSkeleton(snapshot, 1);
    expect(a.ok).toBe(true);
    expect(b).toEqual(a);
  });

  it('参加組数が異なっても勝者の選び方で骨格が変わらない', async () => {
    for (const count of [4, 5, 6, 7, 9, 10, 16, 24, 32]) {
      const snapshot = await buildDoubleElimination(Array.from({ length: count }, (_, i) => `team-${i}`));
      const a = await deriveLosersSkeleton(snapshot, 0);
      const b = await deriveLosersSkeleton(snapshot, 1);
      expect(a.ok, `${count}組`).toBe(true);
      expect(b, `${count}組`).toEqual(a);
    }
  }, 30000);

  it.each([20, 21])('%i組のW試合でどちらが負けてもエンジンが示すLの枠に入る', async (count) => {
    const ids = Array.from({ length: count }, (_, index) => `team-${index + 1}`);
    const steps = await buildVenueAdvancesToEnd(ids);
    const derived = await deriveLosersSkeleton(steps[0].before);
    if (!derived.ok) throw new Error(derived.reason);
    let checked = 0;
    for (const step of steps.filter(item => item.kind === 'winner')) {
      for (const winner of [0, 1] as const) {
        const manager = createManagerFromSnapshot(structuredClone(step.before));
        const current = step.before.match.find(match => match.id === step.matchId)!;
        const loserId = winner === 0 ? current.opponent2?.id : current.opponent1?.id;
        const next = await manager.find.nextMatches(step.matchId);
        const loserGroup = step.before.group.find(group => group.number === 2)!;
        const target = next.find(match => match.group_id === loserGroup.id);
        if (!target || loserId == null) continue;
        await manager.update.match({ id: step.matchId, opponent1: { result: winner === 0 ? 'win' : 'loss' }, opponent2: { result: winner === 1 ? 'win' : 'loss' } });
        const after = await exportSnapshot(manager);
        const entered = after.match.find(match => match.id === target.id)!;
        expect([entered.opponent1?.id, entered.opponent2?.id]).toContain(loserId);
        const placement = await resolveFixedLoserDrop(step.before, after, step.matchId, derived.skeleton);
        expect(placement, `W試合 ${step.matchId} 勝者枠 ${winner}、L仮枠 ${target.id}`).not.toBeNull();
        if (!placement) throw new Error('進出先を取得できません');
        const placedMatch = after.match.find(match => match.id === placement.matchId)!;
        expect((placement.slot === 0 ? placedMatch.opponent1 : placedMatch.opponent2)?.id).toBe(loserId);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it.skipIf(!existsSync('.wrangler/losers-local-sanitized.json'))('ローカル大会の匿名化した構造を復元する', async () => {
    const snapshot = JSON.parse(readFileSync('.wrangler/losers-local-sanitized.json', 'utf8')) as BracketSnapshot;
    const before = structuredClone(snapshot);
    const a = await deriveLosersSkeleton(snapshot, 0);
    const b = await deriveLosersSkeleton(snapshot, 1);
    expect(a.ok).toBe(true);
    expect(b).toEqual(a);
    expect(snapshot).toEqual(before);
    if (a.ok) {
      expect(() => computeLosersFixedLayout(a.skeleton)).not.toThrow();
      const winnerGroup = snapshot.group.find(group => group.number === 1)!;
      const ready = snapshot.match.filter(match => match.group_id === winnerGroup.id && (match.status === Status.Ready || match.status === Status.Running) && match.opponent1?.id != null && match.opponent2?.id != null);
      expect(ready.length).toBeGreaterThan(0);
      for (const match of ready) for (const winner of [0, 1] as const) {
        const manager = createManagerFromSnapshot(structuredClone(snapshot));
        await manager.update.match({ id: match.id, opponent1: { result: winner === 0 ? 'win' : 'loss' }, opponent2: { result: winner === 1 ? 'win' : 'loss' } });
        const after = await exportSnapshot(manager);
        const drop = await resolveFixedLoserDrop(snapshot, after, Number(match.id), a.skeleton);
        expect(drop).not.toBeNull();
        if (drop) {
          const destination = after.match.find(item => item.id === drop.matchId)!;
          const loser = winner === 0 ? match.opponent2?.id : match.opponent1?.id;
          expect((drop.slot === 0 ? destination.opponent1 : destination.opponent2)?.id).toBe(loser);
        }
      }
    }
  });
});

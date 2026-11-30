import { Status } from 'brackets-model';
import { createManagerFromSnapshot, exportSnapshot, isFullSnapshot, type BracketSnapshot } from './manager';
import { readLosersTopology } from './losersTopology';

export interface LosersSkeleton {
  matches: Array<{ id: number; round: number; number: number }>;
  links: Array<{ from: number; to: number }>;
  finalMatchId: number;
}

/**
 * コピー上の仮進行で、不戦勝枠を通過する経路を抽出する。
 * この結果はまだ本番表示には接続しない。進行結果そのものは利用しない。
 */
export async function deriveLosersSkeleton(snapshot: BracketSnapshot, winnerSlot: 0 | 1 = 0): Promise<
  { ok: true; skeleton: LosersSkeleton } | { ok: false; reason: string }
> {
  if (!isFullSnapshot(snapshot)) return { ok: false, reason: '完全な大会 snapshot が必要です' };
  try {
    const topology = await readLosersTopology(snapshot);
    if (!topology.ok) return topology;
    const manager = createManagerFromSnapshot(structuredClone(snapshot));
    let simulated = await exportSnapshot(manager);
    let count = 0;
    while (count < 256) {
      const ready = simulated.match.find(match =>
        (match.status === Status.Ready || match.status === Status.Running) &&
        match.opponent1?.id != null && match.opponent2?.id != null,
      );
      if (!ready) break;
      await manager.update.match({ id: ready.id, opponent1: { result: winnerSlot === 0 ? 'win' : 'loss' }, opponent2: { result: winnerSlot === 1 ? 'win' : 'loss' } });
      simulated = await exportSnapshot(manager);
      count += 1;
    }
    if (count === 256) return { ok: false, reason: '仮進行が上限を超えました' };
    const loserGroup = simulated.group.find(group => group.number === 2);
    if (!loserGroup) return { ok: false, reason: 'ルーザーズがありません' };
    const rounds = new Map(simulated.round.map(round => [round.id, round.number]));
    const losers = simulated.match.filter(match => match.group_id === loserGroup.id);
    const played = losers.filter(match => match.opponent1?.id != null && match.opponent2?.id != null);
    if (!played.length || played.some(match => match.status < Status.Completed)) {
      return { ok: false, reason: 'ルーザーズの全試合を仮進行で確定できません' };
    }
    const ids = new Set(played.map(match => match.id));
    const links: LosersSkeleton['links'] = [];
    for (const match of played) {
      let id = Number(match.id);
      const visited = new Set<number>();
      while (true) {
        if (visited.has(id)) return { ok: false, reason: 'ルーザーズ経路が循環しています' };
        visited.add(id);
        const next = topology.links.filter(link => link.from === id && (link.kind === 'loser-advance' || link.kind === 'grand-final'));
        if (next.length !== 1) return { ok: false, reason: `試合 ${id} の進出先を一意に確認できません` };
        if (next[0].kind === 'grand-final') break;
        id = next[0].to;
        if (ids.has(id)) { links.push({ from: Number(match.id), to: id }); break; }
      }
    }
    const ends = played.filter(match => !links.some(link => link.from === match.id));
    if (ends.length !== 1 || links.length !== played.length - 1) return { ok: false, reason: 'ルーザーズの合流構造を確認できません' };
    const matches = played.map(match => ({ id: Number(match.id), round: rounds.get(match.round_id) ?? 0, number: match.number })).sort((a, b) => a.round - b.round || a.number - b.number);
    if (matches.some(match => match.round === 0)) return { ok: false, reason: '回戦を確認できません' };
    return { ok: true, skeleton: { matches, links, finalMatchId: Number(ends[0].id) } };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : '大会構造を確認できません' };
  }
}

import type { BracketSnapshot } from './manager';
import { createManagerFromSnapshot, isFullSnapshot } from './manager';

/** 抽選時の完全な snapshot から、大会エンジン自身の接続を取得する。
 * 表示や進行データは変更しない。未完成の構造は推測せず失敗として返す。
 */
export async function readLosersTopology(snapshot: BracketSnapshot): Promise<
  | { ok: true; links: Array<{ from: number; to: number; kind: 'winner-drop' | 'loser-advance' | 'grand-final' }> }
  | { ok: false; reason: string }
> {
  if (!isFullSnapshot(snapshot)) return { ok: false, reason: '完全な大会 snapshot が必要です' };
  try {
    // manager は独立したコピーで開く。呼び出し元のデータを変更しない。
    const copy = structuredClone(snapshot);
    const manager = createManagerFromSnapshot(copy);
    const groups = new Map(copy.group.map(group => [group.id, group.number]));
    const matches = copy.match.filter(match => groups.get(match.group_id) === 1 || groups.get(match.group_id) === 2);
    if (!matches.length || !copy.group.some(group => group.number === 2)) {
      return { ok: false, reason: 'ダブルイリミネーションの構造を確認できません' };
    }
    const links: Array<{ from: number; to: number; kind: 'winner-drop' | 'loser-advance' | 'grand-final' }> = [];
    for (const match of matches) {
      const fromGroup = groups.get(match.group_id);
      const next = await manager.find.nextMatches(match.id);
      for (const target of next) {
        const toGroup = groups.get(target.group_id);
        if (fromGroup === 1 && toGroup === 2) links.push({ from: match.id as number, to: target.id as number, kind: 'winner-drop' });
        if (fromGroup === 2 && toGroup === 2) links.push({ from: match.id as number, to: target.id as number, kind: 'loser-advance' });
        if (fromGroup === 2 && toGroup === 3) links.push({ from: match.id as number, to: target.id as number, kind: 'grand-final' });
      }
    }
    return { ok: true, links };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : '大会構造を取得できません' };
  }
}

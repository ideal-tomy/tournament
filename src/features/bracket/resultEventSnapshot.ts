import { Status } from 'brackets-model';
import { createManagerFromSnapshot, exportSnapshot, isFullSnapshot, type BracketSnapshot } from './manager';

/** 結果イベントの直前状態から、そのイベントだけを反映した表示専用の状態を作る。 */
export async function snapshotAfterResultEvent(
  before: BracketSnapshot,
  matchId: number,
  winnerTeamId: string,
): Promise<{ ok: true; snapshot: BracketSnapshot } | { ok: false; reason: string }> {
  if (!isFullSnapshot(before)) return { ok: false, reason: '完全な大会データがありません' };
  try {
    const match = before.match.find(item => item.id === matchId);
    if (!match || (match.status !== Status.Ready && match.status !== Status.Running)) return { ok: false, reason: '結果確定前の試合を確認できません' };
    if (match.opponent1?.id == null || match.opponent2?.id == null) return { ok: false, reason: '対戦チームを確認できません' };
    const names = new Map(before.participant.map(participant => [participant.id, participant.name]));
    const first = names.get(match.opponent1.id), second = names.get(match.opponent2.id);
    if (!first || !second || first === second || (winnerTeamId !== first && winnerTeamId !== second)) return { ok: false, reason: '勝者が対象試合と一致しません' };
    const manager = createManagerFromSnapshot(structuredClone(before));
    await manager.update.match({ id: matchId, opponent1: { result: winnerTeamId === first ? 'win' : 'loss' }, opponent2: { result: winnerTeamId === second ? 'win' : 'loss' } });
    return { ok: true, snapshot: await exportSnapshot(manager) };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : '結果表示を復元できません' };
  }
}

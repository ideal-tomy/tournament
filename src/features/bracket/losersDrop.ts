import type { BracketSnapshot } from './manager';
import type { LosersSkeleton } from './losersSkeleton';
import { readLosersTopology } from './losersTopology';

/** 確定したW敗者を、実際に入ったL実試合の左右枠へ対応付ける。 */
export async function resolveFixedLoserDrop(
  before: BracketSnapshot,
  after: BracketSnapshot,
  sourceId: number,
  skeleton: LosersSkeleton,
): Promise<{ matchId: number; slot: 0 | 1 } | null> {
  const source = after.match.find(match => match.id === sourceId);
  const sourceBefore = before.match.find(match => match.id === sourceId);
  if (!source || !sourceBefore || sourceBefore.opponent1?.id !== source.opponent1?.id || sourceBefore.opponent2?.id !== source.opponent2?.id) return null;
  const loser = source.opponent1?.result === 'loss' ? source.opponent1.id : source.opponent2?.result === 'loss' ? source.opponent2.id : null;
  if (loser == null) return null;
  const topology = await readLosersTopology(before);
  if (!topology.ok) return null;
  const drops = topology.links.filter(link => link.from === sourceId && link.kind === 'winner-drop');
  if (drops.length !== 1) return null;
  const visible = new Set(skeleton.matches.map(match => match.id));
  const seen = new Set<number>();
  let matchId = drops[0].to;
  while (!visible.has(matchId)) {
    if (seen.has(matchId)) return null;
    seen.add(matchId);
    const next = topology.links.filter(link => link.from === matchId && link.kind === 'loser-advance');
    if (next.length !== 1) return null;
    matchId = next[0].to;
  }
  const destination = after.match.find(match => match.id === matchId);
  const previous = before.match.find(match => match.id === matchId);
  if (!destination || !previous) return null;
  const slots = [destination.opponent1, destination.opponent2];
  const found = slots.flatMap((opponent, slot) => opponent?.id === loser ? [slot] : []);
  if (found.length !== 1) return null;
  const slot = found[0] as 0 | 1;
  const old = slot === 0 ? previous.opponent1 : previous.opponent2;
  if (old?.id === loser) return null;
  return { matchId, slot };
}

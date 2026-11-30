import type { LosersSkeleton } from './losersSkeleton';

export const LOSERS_FIXED_CARD = { width: 220, height: 112, gapX: 30, stepY: 170, top: 45, padding: 30 } as const;

/** 確定済みの骨格のみから座標と線を計算する。試合結果には依存しない。 */
export function computeLosersFixedLayout(skeleton: LosersSkeleton) {
  const { matches, links } = skeleton;
  const { width: cardW, height: cardH, gapX, stepY, top, padding } = LOSERS_FIXED_CARD;
  const roots = matches.filter(match => !links.some(link => link.to === match.id)).sort((a, b) => a.id - b.id);
  const rootX = new Map(roots.map((match, index) => [match.id, padding + index * (cardW + gapX)]));
  const positions = new Map<number, { x: number; y: number }>();
  const rounds = [...new Set(matches.map(match => match.round))].sort((a, b) => a - b);
  for (const [index, round] of rounds.entries()) {
    const row = matches.filter(match => match.round === round).map(match => {
      const parents = links.filter(link => link.to === match.id).map(link => positions.get(link.from)).filter((p): p is { x: number; y: number } => !!p);
      return { match, root: rootX.has(match.id), x: parents.length ? parents.reduce((sum, p) => sum + p.x, 0) / parents.length : rootX.get(match.id) ?? padding };
    }).sort((a, b) => a.x - b.x || a.match.id - b.match.id);
    let cursor = padding;
    for (const item of row) {
      const x = item.root ? item.x : Math.max(cursor, item.x);
      if (!item.root) cursor = x + cardW + gapX;
      positions.set(item.match.id, { x, y: item.root ? top : top + index * stepY });
    }
  }
  const width = Math.max(600, ...Array.from(positions.values(), p => p.x + cardW + padding));
  const height = top + rounds.length * stepY + 90;
  const connectors = links.map(link => {
    const a = positions.get(link.from), b = positions.get(link.to);
    if (!a || !b) throw new Error('接続先の座標がありません');
    const x = a.x + cardW / 2, y = a.y + cardH, tx = b.x + cardW / 2, mid = (y + b.y) / 2;
    if (b.y <= y) throw new Error('進出先が送り元の下にありません');
    return { ...link, fromPoint: { x, y }, toPoint: { x: tx, y: b.y }, path: `M ${x} ${y} V ${mid} H ${tx} V ${b.y}` };
  });
  return { positions, connectors, width, height };
}

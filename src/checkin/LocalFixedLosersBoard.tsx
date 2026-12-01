import { useEffect, useState, type ComponentProps } from 'react';
import LosersColumnBoard from '../features/bracket/LosersColumnBoard';
import { deriveLosersSkeleton, type LosersSkeleton } from '../features/bracket/losersSkeleton';
import { makeFixedLosersBoard } from '../features/bracket/losersFixedBoard';
import type { BracketSnapshot } from '../features/bracket/manager';

type Props = ComponentProps<typeof LosersColumnBoard> & { snapshot: BracketSnapshot; eventId: string };

/** 各大会の抽選構造が同一の間だけ試作の骨格を保持する。 */
function structureKey(snapshot: BracketSnapshot, eventId: string): string {
  const wb = snapshot.group.find(group => group.number === 1);
  const first = snapshot.round.filter(round => round.group_id === wb?.id).sort((a, b) => a.number - b.number)[0];
  return JSON.stringify({ eventId, stage: snapshot.stage, groups: snapshot.group, rounds: snapshot.round,
    matches: snapshot.match.map(match => [match.id, match.group_id, match.round_id, match.number]),
    seeds: snapshot.match.filter(match => match.round_id === first?.id).map(match => [match.id, match.opponent1?.id, match.opponent2?.id]) });
}

export default function LocalFixedLosersBoard({ snapshot, eventId, ...boardProps }: Props) {
  const key = structureKey(snapshot, eventId);
  const [verified, setVerified] = useState<{ key: string; skeleton: LosersSkeleton } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setError('');
    Promise.all([deriveLosersSkeleton(snapshot, 0), deriveLosersSkeleton(snapshot, 1)]).then(([a, b]) => {
      if (cancelled) return;
      if (!a.ok || !b.ok || JSON.stringify(a.skeleton) !== JSON.stringify(b.skeleton)) {
        setVerified(null);
        setError('試合の接続を確認できないため、試作表示を停止しました。');
        return;
      }
      setVerified({ key, skeleton: a.skeleton });
    }).catch(() => { if (!cancelled) setError('試合の接続を確認できませんでした。'); });
    return () => { cancelled = true; };
    // snapshot の進行更新では再計算せず、抽選構造の変更時だけ再計算する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (error) return <p className="bracket-layout-pending" role="status">ルーザーズ表を準備しています</p>;
  if (!verified || verified.key !== key) return <p className="bracket-layout-pending" role="status">ルーザーズ表を準備しています</p>;
  const layout = makeFixedLosersBoard(boardProps.data, verified.skeleton);
  if (!layout) return <p className="bracket-layout-pending" role="status">試合結果を反映しています</p>;
  return <LosersColumnBoard {...boardProps} layoutOverride={layout} />;
}

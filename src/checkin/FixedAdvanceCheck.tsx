import { useEffect, useMemo, useState } from 'react';
import { buildVenueAdvancesToEnd, type VenueAdvance } from './venueAdvance';
import { deriveLosersSkeleton, type LosersSkeleton } from '../features/bracket/losersSkeleton';
import { makeFixedLosersBoard } from '../features/bracket/losersFixedBoard';
import { snapshotAfterResultEvent } from '../features/bracket/resultEventSnapshot';
import { toStageData } from '../features/bracket/stageData';
import LosersColumnBoard from '../features/bracket/LosersColumnBoard';

type Team = { id: string; name: string; faces: string[] };
type Model = { steps: VenueAdvance[]; skeleton: LosersSkeleton };

export default function FixedAdvanceCheck({ teams }: { teams: Team[] }) {
  const [model, setModel] = useState<Model | null>(null);
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const [replay, setReplay] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const all = await buildVenueAdvancesToEnd(teams.map(team => team.id));
      if (!all.length) throw new Error('仮大会を作成できません');
      const skeleton = await deriveLosersSkeleton(all[0].before);
      if (!skeleton.ok) throw new Error(skeleton.reason);
      const steps = all.filter(step => step.kind === 'loser' && skeleton.skeleton.links.some(link => link.from === step.matchId));
      for (const step of steps) {
        const reconstructed = await snapshotAfterResultEvent(step.before, step.matchId, step.winnerTeamId);
        if (!reconstructed.ok || JSON.stringify(reconstructed.snapshot) !== JSON.stringify(step.after)) throw new Error('試合の前後状態を確認できません');
      }
      if (!steps.length) throw new Error('確認できる勝ち上がりがありません');
      if (!cancelled) setModel({ steps, skeleton: skeleton.skeleton });
    })().catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : '確認データを作成できません'); });
    return () => { cancelled = true; };
  }, [teams]);
  useEffect(() => {
    if (!model) return;
    setElapsed(0);
    const start = performance.now();
    let frame = 0;
    const tick = () => {
      const seconds = Math.min(6, (performance.now() - start) / 1000);
      setElapsed(seconds);
      if (seconds < 6) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [model, index, replay]);
  const current = useMemo(() => {
    if (!model) return null;
    const step = model.steps[index];
    if (!step) return null;
    const data = toStageData(step.after);
    const board = makeFixedLosersBoard(data, model.skeleton);
    const edge = model.skeleton.links.find(link => link.from === step.matchId);
    const target = edge ? data.match.find(match => match.id === edge.to) : null;
    const winner = data.participant.find(participant => participant.name === step.winnerTeamId)?.id;
    const slot: 0 | 1 | null = target?.opponent1?.id === winner ? 0 : target?.opponent2?.id === winner ? 1 : null;
    return { step, data, board, edge, slot };
  }, [model, index]);
  if (error) return <p role="alert">{error}</p>;
  if (!model || !current) return <p role="status">{teams.length * 2}人・{teams.length}ペアの試合を準備しています…</p>;
  const { step, data, board, edge, slot } = current;
  if (!board || !edge || slot == null) return <p role="alert">この試合の進出先を確認できません。別の試合を選んでください。</p>;
  return <div className="fixed-advance-check">
    <div className="fixed-advance-controls">
      <strong>新ルーザーズ表・勝ち上がり試作</strong>
      <label>試合 <select value={index} onChange={event => setIndex(Number(event.target.value))}>{model.steps.map((item, i) => <option key={item.matchId} value={i}>L{item.round}回戦・試合 {item.matchId + 1}</option>)}</select></label>
      <button type="button" onClick={() => setReplay(value => value + 1)}>この試合をもう一度</button>
      <span>仮の{teams.length}ペア／本番未反映／勝利画面の後から再生</span>
    </div>
    <div className="fixed-advance-board"><LosersColumnBoard data={data} layoutOverride={board} faceUrlByTeamId={Object.fromEntries(teams.map(team => [team.id, team.faces]))} labelByTeamId={Object.fromEntries(teams.map(team => [team.id, team.name]))} frameMatchId={step.matchId} pulseMatchIds={elapsed >= 2 ? [edge.to] : []} previewAdvance={{ fromMatchId: step.matchId, targetMatchId: edge.to, targetSlot: slot, elapsed }} /></div>
  </div>;
}

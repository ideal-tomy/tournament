import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { deriveLosersSkeleton } from '../features/bracket/losersSkeleton';
import { makeFixedLosersBoard } from '../features/bracket/losersFixedBoard';
import { snapshotAfterResultEvent } from '../features/bracket/resultEventSnapshot';
import { maskUnrevealedAdvances } from '../features/bracket/resultAdvance';
import { toStageData } from '../features/bracket/stageData';
import type { LosersBoardLayout } from '../features/bracket/losersBoard';
import type { StageData } from '../features/bracket/layout';
import LosersColumnBoard from '../features/bracket/LosersColumnBoard';
import type { DrawState } from './DrawControl';
import { portraitUrlFor } from './portraitCache';

type Prepared = { data: StageData; layout: LosersBoardLayout; source: number; target: number; slot: 0 | 1 | null };

export async function prepareFixedLosersAdvance(presentation: NonNullable<NonNullable<DrawState['flow']>['resultPresentation']>, revealedMatchIds?: number[]): Promise<Prepared | null> {
  const before = presentation.beforeBracket;
  const [a, b, result] = await Promise.all([deriveLosersSkeleton(before, 0), deriveLosersSkeleton(before, 1), snapshotAfterResultEvent(before, presentation.match.id, presentation.winnerTeamId)]);
  if (!a.ok || !b.ok || !result.ok || JSON.stringify(a.skeleton) !== JSON.stringify(b.skeleton)) return null;
  const after = toStageData(result.snapshot);
  const data = maskUnrevealedAdvances(after, new Set([
    ...(revealedMatchIds ?? toStageData(before).match.map(match => match.id)),
    presentation.match.id,
  ]));
  const layout = makeFixedLosersBoard(data, a.skeleton);
  const link = layout?.connectors.find(item => item.fromMatchId === presentation.match.id);
  if (!layout || !link) return null;
  let slot: 0 | 1 | null = null;
  if (link.toMatchId !== -1) {
    const target = data.match.find(match => match.id === link.toMatchId);
    const winner = data.participant.find(person => person.name === presentation.winnerTeamId)?.id;
    if (winner == null || !target) return null;
    slot = target.opponent1?.id === winner ? 0 : target.opponent2?.id === winner ? 1 : null;
    if (slot == null) return null;
  }
  return { data, layout, source: presentation.match.id, target: link.toMatchId, slot };
}

/** イベント直後の表示データから同じ固定経路を再生する。 */
export default function FixedLosersAdvance({ state, winnerOverlay, controlledTime, resultEventId }: { state: DrawState; winnerOverlay: ReactNode; controlledTime?: number; resultEventId?: string }) {
  const presentation = state.flow?.resultPresentation;
  const key = `${state.eventId}:${resultEventId ?? state.sceneSeq}`;
  const [prepared, setPrepared] = useState<{ key: string; value: Prepared } | null>(null);
  const [failed, setFailed] = useState(false);
  const [elapsed, setElapsed] = useState(state.elapsedSeconds);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    if (!presentation) { setFailed(true); return; }
    prepareFixedLosersAdvance(presentation, state.flow?.revealedMatchIds ?? []).then(value => {
      if (cancelled) return;
      if (!value) { setFailed(true); return; }
      setPrepared({ key, value });
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
    // イベントの識別子が変わったときだけ、その時点のデータを復元する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    if (controlledTime != null) return;
    const start = performance.now(), initial = state.elapsedSeconds;
    let frame = 0;
    const tick = () => { const seconds = Math.min(6, initial + (performance.now() - start) / 1000); setElapsed(seconds); if (seconds < 6) frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // elapsedSeconds の定期更新による再開を防ぐ。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, controlledTime]);
  const faces = useMemo(() => Object.fromEntries(state.teams.map(team => [team.id, team.memberIds.map(id => { const person = state.participants.find(item => item.id === id); return person ? portraitUrlFor(person) : ''; })])), [state.teams, state.participants]);
  const labels = useMemo(() => Object.fromEntries(state.teams.map(team => [team.id, team.name])), [state.teams]);
  if (failed) return <div className="audience-advance" data-testid="fixed-losers-advance-fallback">{winnerOverlay}</div>;
  if (!prepared || prepared.key !== key) return <div className="audience-advance">{winnerOverlay}</div>;
  const { data, layout, source, target, slot } = prepared.value;
  const time = controlledTime ?? elapsed;
  return <div className="audience-advance" data-advance-from={source} data-advance-to={target}>
    <h2 className="advance-caption">ルーザーズ</h2>
    <div className="advance-full" style={{ opacity: 1 }}><div className="advance-board">
      <LosersColumnBoard data={data} layoutOverride={layout} faceUrlByTeamId={faces} labelByTeamId={labels} frameMatchId={source} pulseMatchIds={time >= 2 && target !== -1 ? [target] : []} previewAdvance={{ fromMatchId: source, targetMatchId: target, targetSlot: slot, elapsed: time }} />
    </div></div>
  </div>;
}

import { useEffect, useMemo, useState } from 'react';
import { buildVenueAdvancesToEnd, type VenueAdvance } from './venueAdvance';
import { deriveLosersSkeleton } from '../features/bracket/losersSkeleton';
import { computeLosersFixedLayout, LOSERS_FIXED_CARD } from '../features/bracket/losersFixedLayout';
import type { LosersSkeleton } from '../features/bracket/losersSkeleton';
import { makeFixedLosersBoard } from '../features/bracket/losersFixedBoard';
import LosersColumnBoard from '../features/bracket/LosersColumnBoard';
import { toStageData } from '../features/bracket/stageData';
import './losersLayoutPreview.css';

type Team = { id: string; name: string; faces: string[] };
type Link = { from: number; to: number };
type Model = { steps: VenueAdvance[]; matches: VenueAdvance[]; links: Link[]; skeleton: LosersSkeleton };

/** 仮大会の全結果と大会エンジンの接続を照合して作る、ローカル専用の試作。 */
export async function sampleModel(teams: Team[]): Promise<Model> {
  const steps = await buildVenueAdvancesToEnd(teams.map(team => team.id));
  if (!steps.length) throw new Error('仮大会を作成できませんでした');
  const skeleton = await deriveLosersSkeleton(steps[0].before);
  if (!skeleton.ok) throw new Error(skeleton.reason);
  const matches = steps.filter(step => step.kind === 'loser');
  const links: Link[] = skeleton.skeleton.links;
  for (const source of matches) {
    const sourceIndex = steps.indexOf(source);
    const target = steps.slice(sourceIndex + 1).find(step => step.kind !== 'winner' && (step.teamA === source.winnerTeamId || step.teamB === source.winnerTeamId));
    const expected = links.find(link => link.from === source.matchId)?.to;
    if (target?.kind === 'loser' && target.matchId !== expected) throw new Error(`試合 ${source.matchId + 1} の進出先を照合できません`);
    if ((!target || target.kind === 'grand_final') && expected != null) throw new Error(`試合 ${source.matchId + 1} の終点を照合できません`);
  }
  return { steps, matches, links, skeleton: skeleton.skeleton };
}

const CARD_W = LOSERS_FIXED_CARD.width, CARD_H = LOSERS_FIXED_CARD.height;

export default function LosersLayoutPreview({ teams }: { teams: Team[] }) {
  const [model, setModel] = useState<Model | null>(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const [venueCards, setVenueCards] = useState(() => new URLSearchParams(location.search).get('cards') === '1');
  useEffect(() => {
    let cancelled = false;
    sampleModel(teams).then(value => { if (!cancelled) setModel(value); }).catch(reason => { if (!cancelled) setError(String(reason)); });
    return () => { cancelled = true; };
  }, [teams]);
  const layout = useMemo(() => model ? computeLosersFixedLayout(model.skeleton) : null, [model]);
  if (error) return <p role="alert">{error}</p>;
  if (!model || !layout) return <p role="status">仮大会の経路を照合しています…</p>;
  const snapshot = index === 0 ? model.steps[0].before : model.steps[index - 1].after;
  const data = toStageData(snapshot);
  const names = new Map(data.participant.map(person => [person.id, person.name]));
  const teamsById = new Map(teams.map(team => [team.id, team]));
  const fixedBoard = venueCards ? makeFixedLosersBoard(data, model.skeleton) : null;
  const finalMatch = model.matches.find(match => !model.links.some(link => link.from === match.matchId));
  const finalPos = finalMatch ? layout.positions.get(finalMatch.matchId) : null;
  const finalY = layout.height - 75;
  return <section className="losers-preview">
    <div className="losers-preview-controls">
      <strong>ルーザーズ表・配置試作（仮大会）</strong>
      <label>進行状態 <input aria-label="進行状態" type="range" min={0} max={model.steps.length} value={index} onChange={event => setIndex(Number(event.target.value))} /> {index} / {model.steps.length} 試合</label>
      <button type="button" disabled={!index} onClick={() => setIndex(index - 1)}>前の状態</button>
      <button type="button" disabled={index === model.steps.length} onClick={() => setIndex(index + 1)}>次の状態</button>
      <button type="button" onClick={() => setVenueCards(value => !value)}>{venueCards ? '配置試作に戻す' : '会場カードで表示'}</button>
      <span>仮の{teams.length}組。全結果を使って骨格を確定しています。実大会や演出への適用前の確認用です。</span>
    </div>
    {venueCards ? <div className="losers-preview-venue">{fixedBoard ? <LosersColumnBoard data={data} layoutOverride={fixedBoard} faceUrlByTeamId={Object.fromEntries(teams.map(team => [team.id, team.faces]))} labelByTeamId={Object.fromEntries(teams.map(team => [team.id, team.name]))} /> : <p role="alert">固定配置と試合情報を一致させられません。</p>}</div> : <div className="losers-preview-scroll"><div className="losers-preview-board" style={{ width: layout.width, height: layout.height }}>
      <svg width={layout.width} height={layout.height} aria-hidden="true">{layout.connectors.map(link => {
        return <path key={`${link.from}-${link.to}`} d={link.path} data-from={link.from} data-to={link.to} />;
      })}{finalPos && <path d={`M ${finalPos.x + CARD_W / 2} ${finalPos.y + CARD_H} V ${finalY}`} />}</svg>
      {model.matches.map(step => {
        const pos = layout.positions.get(step.matchId)!;
        const match = data.match.find(item => item.id === step.matchId);
        return <article className="losers-preview-match" data-match-id={step.matchId} key={step.matchId} style={{ left: pos.x, top: pos.y, width: CARD_W, height: CARD_H }}>
          <header>試合 {step.matchId + 1}<span>L {step.round}回戦</span></header>
          <div className="losers-preview-sides">{[match?.opponent1, match?.opponent2].map((opponent, slot) => {
            const teamId = opponent?.id == null ? null : names.get(opponent.id);
            const team = teamId ? teamsById.get(teamId) : null;
            return <div className={`losers-preview-slot${opponent?.result === 'loss' ? ' is-lost' : ''}`} key={slot}>
              <div className="losers-preview-faces">{[0, 1].map(i => team?.faces[i] ? <img src={team.faces[i]} alt="" key={i} /> : <span key={i} />)}</div>
              <small>{team?.name ?? '未定'}</small>
            </div>;
          })}</div>
        </article>;
      })}
      {finalPos && <div className="losers-preview-final" style={{ left: finalPos.x, top: finalY, width: CARD_W }}>グランドファイナルへ ↓</div>}
    </div></div>}
  </section>;
}

import { expect, it } from 'vitest';
import { buildVenueAdvancesToEnd } from '../../checkin/venueAdvance';
import { snapshotAfterResultEvent } from './resultEventSnapshot';

it('各結果をその試合だけ適用し、後続結果と入力の変化を混ぜない', async () => {
  const steps = await buildVenueAdvancesToEnd(Array.from({ length: 20 }, (_, i) => `team-${i + 1}`));
  for (const step of steps.filter(item => item.kind !== 'grand_final')) {
    const original = structuredClone(step.before);
    const result = await snapshotAfterResultEvent(step.before, step.matchId, step.winnerTeamId);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.snapshot).toEqual(step.after);
    expect(step.before).toEqual(original);
  }
});

it('勝者や試合が一致しない結果は表示用に再構成しない', async () => {
  const [step] = await buildVenueAdvancesToEnd(Array.from({ length: 8 }, (_, i) => `team-${i}`));
  expect((await snapshotAfterResultEvent(step.before, step.matchId, 'not-a-team')).ok).toBe(false);
  expect((await snapshotAfterResultEvent(step.before, -999, step.winnerTeamId)).ok).toBe(false);
  expect((await snapshotAfterResultEvent(step.after, step.matchId, step.winnerTeamId)).ok).toBe(false);
});

it('後続試合が確定しても先のイベントの表示状態は後続結果を含まない', async () => {
  const steps = await buildVenueAdvancesToEnd(Array.from({ length: 20 }, (_, i) => `team-${i + 1}`));
  const first = steps[0], later = steps[1];
  const result = await snapshotAfterResultEvent(first.before, first.matchId, first.winnerTeamId);
  if (!result.ok) throw new Error(result.reason);
  const shown = result.snapshot.match.find(match => match.id === later.matchId)!;
  const latest = later.after.match.find(match => match.id === later.matchId)!;
  expect(shown.opponent1?.result).toBeUndefined();
  expect(latest.opponent1?.result).toBe('win');
  expect(result.snapshot).toEqual(first.after);
});

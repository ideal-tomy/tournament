import { expect, it } from 'vitest';
import { buildVenueAdvancesToEnd } from './venueAdvance';
import { prepareFixedLosersAdvance } from './FixedLosersAdvance';

it.each([20, 21])('%i組の各ルーザーズ戦で進出先の線とスロットを特定し、最後はGFへつなぐ', async (count) => {
  const steps = await buildVenueAdvancesToEnd(Array.from({ length: count }, (_, i) => `team-${i + 1}`));
  const losers = steps.filter(step => step.kind === 'loser');
  for (const step of losers) {
    const prepared = await prepareFixedLosersAdvance({ beforeBracket: step.before, winnerTeamId: step.winnerTeamId, match: { id: step.matchId, teamA: step.teamA, teamB: step.teamB, round: step.round, kind: step.kind, final: false } });
    expect(prepared, `L戦 ${step.matchId}`).not.toBeNull();
    if (!prepared) throw new Error('進出先を取得できません');
    const edge = prepared.layout.connectors.find(link => link.fromMatchId === step.matchId);
    expect(edge?.toMatchId).toBe(prepared.target);
    if (prepared.target === -1) expect(prepared.slot).toBeNull();
    else {
      const target = prepared.data.match.find(match => match.id === prepared.target)!;
      const team = prepared.data.participant.find(item => item.name === step.winnerTeamId)!;
      expect((prepared.slot === 0 ? target.opponent1 : target.opponent2)?.id).toBe(team.id);
    }
  }
  const last = losers[losers.length - 1];
  const final = await prepareFixedLosersAdvance({ beforeBracket: last.before, winnerTeamId: last.winnerTeamId, match: { id: last.matchId, teamA: last.teamA, teamB: last.teamB, round: last.round, kind: last.kind, final: false } });
  expect(final?.target).toBe(-1);
}, 30000);

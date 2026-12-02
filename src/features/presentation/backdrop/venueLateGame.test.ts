import { describe, expect, it } from 'vitest';
import { Status } from 'brackets-model';
import { buildSingleElimination } from '../../bracket/manager';
import { resolveVenueLateGame } from './venueLateGame';

describe('resolveVenueLateGame', () => {
  it('detects a live semifinal callout', () => {
    expect(resolveVenueLateGame({
      flow: { currentMatch: { callout: 'semifinal', roundName: 'Semi Final' } },
    })).toBe('semifinal');
  });

  it('detects losers semifinal and grand-final callouts', () => {
    expect(resolveVenueLateGame({
      flow: { currentMatch: { callout: 'losers-semifinal' } },
    })).toBe('semifinal');
    expect(resolveVenueLateGame({
      flow: { currentMatch: { callout: 'final-again' } },
    })).toBe('final');
  });

  it('stays false on ordinary rounds', () => {
    expect(resolveVenueLateGame({
      flow: { currentMatch: { callout: null, roundName: 'ウィナーズ 2回戦' } },
    })).toBeNull();
  });

  it('waits for the last semifinal victory presentation on single and multiple courts', async () => {
    const bracket = await buildSingleElimination(['a', 'b', 'c', 'd']);
    const [first, last] = bracket.match;
    first.status = last.status = Status.Completed;
    const input = { bracket, singleElimination: true };
    const revealedMatchIds = [Number(first.id)];
    const lastMatchId = Number(last.id);
    expect(resolveVenueLateGame({ ...input, flow: { phase: 'interval', revealedMatchIds } })).toBe('semifinal');
    expect(resolveVenueLateGame({
      ...input, flow: { phase: 'interval', revealedMatchIds: [...revealedMatchIds, lastMatchId] },
    })).toBe('final');

    const result = { phase: 'result', lastMatchId, revealedMatchIds };
    expect(resolveVenueLateGame({ ...input, flow: { ...result, canAdvance: false } })).toBe('semifinal');
    expect(resolveVenueLateGame({ ...input, flow: { ...result, canAdvance: true } })).toBe('final');
  });
});

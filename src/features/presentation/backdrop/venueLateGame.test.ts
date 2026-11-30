import { describe, expect, it } from 'vitest';
import { venueHasLateGame } from './venueLateGame';

describe('venueHasLateGame', () => {
  it('detects a live semifinal callout', () => {
    expect(venueHasLateGame({
      flow: { currentMatch: { callout: 'semifinal', roundName: 'Semi Final' } },
    })).toBe(true);
  });

  it('detects losers semifinal and grand-final callouts', () => {
    expect(venueHasLateGame({
      flow: { currentMatch: { callout: 'losers-semifinal' } },
    })).toBe(true);
    expect(venueHasLateGame({
      flow: { currentMatch: { callout: 'final-again' } },
    })).toBe(true);
  });

  it('stays false on ordinary rounds', () => {
    expect(venueHasLateGame({
      flow: { currentMatch: { callout: null, roundName: 'ウィナーズ 2回戦' } },
    })).toBe(false);
  });
});
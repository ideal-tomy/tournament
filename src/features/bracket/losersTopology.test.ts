import { describe, expect, it } from 'vitest';
import { buildSnapshotForTeamCount } from './manager';
import { readLosersTopology } from './losersTopology';
import { buildVenueAdvancesToEnd } from '../../checkin/venueAdvance';

describe('readLosersTopology', () => {
  it('大会進行前後で接続を固定し、入力を書き換えない', async () => {
    const initial = await buildSnapshotForTeamCount(20);
    const original = structuredClone(initial);
    const steps = await buildVenueAdvancesToEnd(Array.from({ length: 20 }, (_, i) => `team-${i}`));
    const before = await readLosersTopology(initial);
    const after = await readLosersTopology(steps[steps.length - 1].after);
    expect(before.ok).toBe(true);
    expect(after).toEqual(before);
    expect(initial).toEqual(original);
    if (!before.ok) return;
    expect(before.links.some(link => link.kind === 'winner-drop')).toBe(true);
    expect(before.links.some(link => link.kind === 'loser-advance')).toBe(true);
    expect(before.links.some(link => link.kind === 'grand-final')).toBe(true);
  });

  it('不完全な形式は推測せず拒否する', async () => {
    const result = await readLosersTopology({} as never);
    expect(result.ok).toBe(false);
  });
});

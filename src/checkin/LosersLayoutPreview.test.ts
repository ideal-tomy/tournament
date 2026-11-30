import { expect, it } from 'vitest';
import { sampleModel } from './LosersLayoutPreview';

it('仮の20組で経路を照合し、全てのルーザーズ試合を含む', async () => {
  const teams = Array.from({ length: 20 }, (_, i) => ({ id: `team-${i + 1}`, name: `チーム${i + 1}`, faces: [] }));
  const model = await sampleModel(teams);
  expect(model.matches).toHaveLength(18);
  expect(model.links).toHaveLength(17);
  expect(new Set(model.matches.map(match => match.matchId)).size).toBe(18);
});

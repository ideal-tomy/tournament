import { describe, expect, it } from 'vitest';
import { Status } from 'brackets-model';
import { buildSnapshotForTeamCount, createManagerFromSnapshot, exportSnapshot, toStageData } from '../bracket/manager';
import {
  applyResult,
  explainCourtFillWait,
  getChapterMatches,
  getCourtFillMatches,
  getMatchRoundLabel,
  isTwentyDe,
  selectTwenty,
  COURT_WAIT,
} from './progression';

describe('21チーム 2台', () => {
  it('32枠 DE の2台並行対象になる', async () => {
    const data = toStageData(await buildSnapshotForTeamCount(21));
    expect(isTwentyDe(data)).toBe(true);
    expect(isTwentyDe(toStageData(await buildSnapshotForTeamCount(8)))).toBe(false);
  });

  it('1回戦が最後1試だけのとき、旧ルートは止まるが Twenty は候補を返す', async () => {
    let snapshot = await buildSnapshotForTeamCount(21);
    let data = toStageData(snapshot);
    const chapter = getChapterMatches(data);
    for (let i = 0; i < chapter.length - 1; i++) {
      const manager = createManagerFromSnapshot(snapshot);
      await applyResult(manager, data, chapter[i].id, 0, chapter[i].id);
      snapshot = await exportSnapshot(manager);
      data = toStageData(snapshot);
    }
    const last = getChapterMatches(data)[0];
    const manager = createManagerFromSnapshot(snapshot);
    await manager.update.match({ id: last.id, status: Status.Running });
    snapshot = await exportSnapshot(manager);
    data = toStageData(snapshot);
    const exclude = new Set([last.id]);
    expect(getCourtFillMatches(data, exclude).matches).toEqual([]);
    expect(explainCourtFillWait(data, exclude)).toBe(COURT_WAIT.round);
    const pick = selectTwenty({
      data,
      storedPhase: 'A',
      reservedMatchIds: exclude,
      endedAt: new Map(),
      openedAt: 0,
      now: 60_000,
    });
    expect(pick.candidates.length).toBeGreaterThan(0);
    expect(pick.candidates.some((row) => getMatchRoundLabel(data, row.match) >= 2)).toBe(true);
  });
});

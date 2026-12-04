import { afterEach, describe, expect, it, vi } from 'vitest';
import { bedOverlapSec, BED_LOOP_CROSSFADE_SEC, BED_PAIR_LOOP_CROSSFADE_SEC, resolveVenueBed, setPresentationBed } from './presentationBed';

const idle = { review: null, scene: 'idle', hasSession: true, photoError: false } as const;

describe('resolveVenueBed', () => {
  it('uses the pre-pair bed only before draw and the opening bed once the show is on', () => {
    expect(resolveVenueBed({ ...idle, hasSession: false, scene: undefined })).toBe('prePair');
    expect(resolveVenueBed(idle)).toBe('prePair');
    expect(resolveVenueBed({ ...idle, scene: 'draw' })).toBe('pair');
    expect(resolveVenueBed({ ...idle, scene: 'interval', gameProgress: true })).toBe('gameProgress');
    for (const scene of ['bracket', 'vs_card', 'interval', 'match_live', 'result', 'award', 'finished'] as const) {
      expect(resolveVenueBed({ ...idle, scene })).toBe('opening');
    }
  });

  it('uses the semifinal and final tracks ahead of the game progress bed', () => {
    const interval = { ...idle, scene: 'interval', gameProgress: true };
    expect(resolveVenueBed({ ...interval, lateGame: 'semifinal' })).toBe('semifinal');
    expect(resolveVenueBed({ ...interval, lateGame: 'final' })).toBe('final');
    expect(resolveVenueBed({ ...idle, scene: 'draw', lateGame: 'final' })).toBe('pair');
  });

  it('follows a read-only review only when that stage is on screen', () => {
    expect(resolveVenueBed({ ...idle, review: 'draw' })).toBe('pair');
    expect(resolveVenueBed({ ...idle, review: 'vs', scene: 'idle' })).toBe('opening');
    expect(resolveVenueBed({ ...idle, review: 'winner' })).toBe('opening');
    expect(resolveVenueBed({ ...idle, review: 'champion' })).toBe('opening');
    expect(resolveVenueBed({ ...idle, review: 'draw', hasSession: false })).toBe('opening');
    expect(resolveVenueBed({ ...idle, scene: 'draw', photoError: true })).toBe('opening');
  });
});

describe('bedOverlapSec', () => {
  it('crossfades three seconds on a long track and shortens the overlap on a short one', () => {
    expect(bedOverlapSec(180)).toBe(BED_LOOP_CROSSFADE_SEC);
    expect(bedOverlapSec(180, BED_PAIR_LOOP_CROSSFADE_SEC)).toBe(BED_PAIR_LOOP_CROSSFADE_SEC);
    expect(BED_PAIR_LOOP_CROSSFADE_SEC - BED_LOOP_CROSSFADE_SEC).toBe(5);
    expect(bedOverlapSec(6)).toBe(2);
    expect(bedOverlapSec(1.2)).toBeCloseTo(0.45);
    expect(bedOverlapSec(Number.NaN)).toBe(BED_LOOP_CROSSFADE_SEC);
  });
});

class FakeAudio {
  src = '';
  preload = '';
  loop = false;
  paused = true;
  currentTime = 0;
  duration = 10;
  private storedVolume = 1;
  get volume() {
    return this.storedVolume;
  }
  set volume(value: number) {
    if (value < 0 || value > 1 || Number.isNaN(value)) {
      throw new DOMException(`The volume provided (${value}) is outside the range [0, 1].`, 'IndexSizeError');
    }
    this.storedVolume = value;
  }
  private listeners = new Map<string, Set<(event: Event) => void>>();
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  finish() {
    this.currentTime = this.duration;
    this.paused = true;
    for (const listener of this.listeners.get('ended') ?? []) listener(new Event('ended'));
  }
  addEventListener(type: string, listener: (event: Event) => void) {
    const group = this.listeners.get(type) ?? new Set();
    group.add(listener);
    this.listeners.set(type, group);
  }
  removeEventListener(type: string, listener: (event: Event) => void) {
    this.listeners.get(type)?.delete(listener);
  }
}

describe('setPresentationBed', () => {
  const audios: FakeAudio[] = [];
  let watch: (() => void) | null = null;
  let now = 0;

  afterEach(() => {
    setPresentationBed(null);
    audios.length = 0;
    watch = null;
    now = 0;
    vi.unstubAllGlobals();
  });

  function installAudio() {
    vi.stubGlobal('Audio', class {
      constructor() {
        const audio = new FakeAudio();
        audios.push(audio);
        return audio;
      }
    });
    vi.stubGlobal('performance', { now: () => now });
    vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => {
      now += 400;
      callback(now);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.stubGlobal('window', {
      setInterval: (callback: () => void) => {
        watch = callback;
        return 1;
      },
      clearInterval: () => {
        watch = null;
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
  }

  it('fades in, crosses into a second voice near the end, and fades out when the stage ends', async () => {
    installAudio();
    setPresentationBed('prePair');
    await Promise.resolve();
    expect(audios).toHaveLength(1);
    expect(audios[0].loop).toBe(false);
    expect(audios[0].src).toContain(encodeURIComponent('待機.m4a'));
    expect(audios[0].paused).toBe(false);
    expect(audios[0].volume).toBeCloseTo(0.4);

    audios[0].currentTime = 5;
    watch?.();
    expect(audios).toHaveLength(1);

    audios[0].currentTime = 8;
    watch?.();
    await Promise.resolve();
    expect(audios).toHaveLength(2);
    expect(audios[1].src).toBe(audios[0].src);
    expect(audios[1].currentTime).toBe(0);
    expect(audios[1].paused).toBe(false);
    expect(audios[1].volume).toBeCloseTo(0.4);
    expect(audios[0].paused).toBe(true);

    audios[1].currentTime = 8;
    watch?.();
    await Promise.resolve();
    expect(audios).toHaveLength(2);
    expect(audios[0].paused).toBe(false);
    expect(audios[0].currentTime).toBe(0);
    expect(audios[1].paused).toBe(true);

    setPresentationBed('pair');
    await Promise.resolve();
    const pair = audios.filter((audio) => audio.src.includes(encodeURIComponent('セミファイナル.m4a')) && !audio.paused);
    expect(pair).toHaveLength(1);
    expect(pair[0].volume).toBeCloseTo(0.4);
    expect(audios.slice(0, 2).every((audio) => audio.paused)).toBe(true);

    setPresentationBed('semifinal');
    await Promise.resolve();
    const semifinal = audios.at(-1)!;
    expect(semifinal.src).toContain(encodeURIComponent('セミファイナル.m4a'));

    setPresentationBed('final');
    const final = audios.at(-1)!;
    expect(final.src).toContain('final.m4a');
    expect(final.volume).toBe(0);
    expect(semifinal.paused).toBe(false);
    await Promise.resolve();
    expect(semifinal.paused).toBe(true);
    expect(final.volume).toBeCloseTo(0.4);

    setPresentationBed(null);
    expect(audios.every((audio) => audio.paused)).toBe(true);
  });

  it('keeps the outgoing audio until playback is confirmed and repeats it after a rejection', async () => {
    installAudio();
    let rejectNext!: (reason: Error) => void;
    const alternate = new Promise<void>((_resolve, reject) => { rejectNext = reject; });
    vi.spyOn(FakeAudio.prototype, 'play').mockImplementationOnce(function (this: FakeAudio) {
      this.paused = false;
      return Promise.resolve();
    }).mockImplementationOnce(() => alternate);
    setPresentationBed('prePair');
    await Promise.resolve();
    const first = audios[0];
    first.currentTime = 8;
    watch?.();
    expect(first.volume).toBeCloseTo(0.4);
    expect(audios[1].volume).toBe(0);

    rejectNext(new Error('playback rejected'));
    await Promise.resolve();
    for (let lap = 0; lap < 2; lap++) {
      first.finish();
      await Promise.resolve();
      expect(first.currentTime).toBe(0);
      expect(first.paused).toBe(false);
      expect(audios[1].paused).toBe(true);
    }
    vi.restoreAllMocks();
  });

  it('cancels a pending wait-track restart when the pair scene is selected', async () => {
    installAudio();
    setPresentationBed('prePair');
    await Promise.resolve();
    const first = audios[0];
    let resume!: () => void;
    vi.spyOn(FakeAudio.prototype, 'play')
      .mockRejectedValueOnce(new Error('alternate rejected'))
      .mockImplementationOnce(function (this: FakeAudio) {
        return new Promise<void>((resolve) => {
          resume = () => { this.paused = false; resolve(); };
        });
      });
    first.currentTime = 8;
    watch?.();
    await Promise.resolve();
    first.finish();
    expect(first.currentTime).toBe(0);

    setPresentationBed('pair');
    expect(first.volume).toBe(0);
    resume();
    await Promise.resolve();
    expect(first.paused).toBe(true);
    expect(audios[1].paused).toBe(true);
    expect(audios[2].paused).toBe(false);
    expect(audios[2].volume).toBeCloseTo(0.4);
    vi.restoreAllMocks();
  });

  it('starts the next pair loop five seconds before the waiting track would', async () => {
    vi.stubGlobal('Audio', class {
      constructor() {
        const audio = new FakeAudio();
        audio.duration = 152;
        audios.push(audio);
        return audio;
      }
    });
    vi.stubGlobal('performance', { now: () => now });
    vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => {
      now += 400;
      callback(now);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.stubGlobal('window', {
      setInterval: (callback: () => void) => {
        watch = callback;
        return 1;
      },
      clearInterval: () => {
        watch = null;
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });

    setPresentationBed('pair');
    await Promise.resolve();
    audios[0].currentTime = 152 - BED_PAIR_LOOP_CROSSFADE_SEC - 1;
    watch?.();
    expect(audios).toHaveLength(1);

    audios[0].currentTime = 152 - BED_PAIR_LOOP_CROSSFADE_SEC;
    watch?.();
    await Promise.resolve();
    expect(audios).toHaveLength(2);
    expect(audios[1].currentTime).toBe(0);
    expect(audios[1].paused).toBe(false);
    expect(audios[0].paused).toBe(true);
  });

  it('keeps fading in when the first frame is timestamped before the fade starts', async () => {
    let clock = 5000;
    let frames = 0;
    vi.stubGlobal('Audio', class {
      constructor() {
        const audio = new FakeAudio();
        audios.push(audio);
        return audio;
      }
    });
    vi.stubGlobal('performance', { now: () => clock });
    vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => {
      frames += 1;
      if (frames === 1) callback(clock - 8);
      else {
        clock += 500;
        callback(clock);
      }
      return frames;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.stubGlobal('window', {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });

    setPresentationBed('prePair');
    await Promise.resolve();
    const playing = audios.find((audio) => !audio.paused);
    expect(playing?.loop).toBe(false);
    expect(playing?.volume).toBeCloseTo(0.4);
    expect(playing?.volume).toBeGreaterThanOrEqual(0);
  });
});

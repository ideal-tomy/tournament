import { useEffect, useMemo, useRef } from 'react';
import gsap from 'gsap';
import type { PresentationMode } from '../../../types';
import type { DrawPresentationData } from '../../draw/presentationTypes';
import { TOURNAMENT_EFFECTS as FX } from '../../../lib/tournamentEffects';
import { groupDrawParticipants, shouldShowBackOnlyEffect } from '../drawVisualState';
import type { RehearsalTimingPreset } from '../../../lib/rehearsalTiming';
import { drawResumeSeconds, drawSeconds, estimateTeamSummaryMs, type DrawAnimationTimingKey } from '../drawAnimationTiming';
import RatedName from '../ceremony/RatedName';
import VenueTeamNameplate from '../ceremony/VenueTeamNameplate';
import PairConfirmed from './PairConfirmed';
import PresentationBackdrop from '../backdrop/PresentationBackdrop';
import { appendPairCelebration, pairCardsMeetOffset, startBackdropLoops } from '../backdrop/appendPresentationBackdrop';
import { cueCatchUpOffset, playPresentationAudio, syncedCueAt, type PresentationCue } from '../backdrop/playPresentationAudio';
import { whenCardRevealReady } from './cardRevealReady';
export interface DrawStageProps { timingPreset?:RehearsalTimingPreset; eventId:string; sceneSeq:number; presentationMode:PresentationMode; audioEnabled:boolean; forceComplete?:boolean; restoreCompleted?:boolean; data:DrawPresentationData; startAtSeconds?:number; onComplete?():Promise<void>|void }

export default function DrawStage({
  eventId,
  sceneSeq,
  presentationMode,
  audioEnabled,
  forceComplete,
  restoreCompleted,
  onComplete,
  startAtSeconds = 0,
  timingPreset = 'show',
  data,
}: DrawStageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const finishedRef = useRef(false);
  // 一度再生を開始した演出は、サーバーの定期更新で途中へ再シークしない。
  // 新しい発表は親の key により別のコンポーネントとして始まる。
  const initialStartAtSeconds = useRef(startAtSeconds);
  const teams = useMemo(
    () => groupDrawParticipants(data.participants, data.teamSize),
    [data],
  );

  useEffect(() => {
    finishedRef.current = false;
    let cancelled = false;

    async function finish() {
      if (finishedRef.current) return;
      finishedRef.current = true;
      try {
        if (!cancelled) await onComplete?.();
      } catch (reason) {
        console.warn('[DrawScene] transition to bracket failed', reason);
        finishedRef.current = false;
      }
    }

    if (forceComplete || restoreCompleted || data.participants.length === 0) {
      void finish();
      return () => {
        cancelled = true;
      };
    }

    const root = rootRef.current;
    if (!root) return;
    const ctx = gsap.context(() => {
      const cards = gsap.utils.toArray<HTMLElement>('.draw-reveal-card');
      const pairStages = gsap.utils.toArray<HTMLElement>('.draw-pair-stage');
      const summary = root.querySelector<HTMLElement>('.draw-team-summary');
      const shortGrid = root.querySelector<HTMLElement>('.draw-short-grid');
      const intro = root.querySelector<HTMLElement>('.draw-intro');
      const seconds=(key:DrawAnimationTimingKey)=>drawSeconds(key,timingPreset);
      const resumeAt = drawResumeSeconds(initialStartAtSeconds.current, timingPreset);
      const tl = gsap.timeline({ onComplete: () => void finish() });
      // seek() with events replays every passed callback at once; keep restores silent.
      let restoring = false;
      const armed: { name: PresentationCue; at: number }[] = [];
      const cue = (name: PresentationCue) => () => { if (!restoring) playPresentationAudio(name, audioEnabled); };
      const schedule = (name: PresentationCue, visualAt: number) => {
        armed.push({ name, at: visualAt });
        return syncedCueAt(visualAt, name);
      };

      gsap.set(cards, { autoAlpha: 0 });
      gsap.set(pairStages, { autoAlpha: 0, scale: 1 });
      gsap.set(summary, { autoAlpha: 0, scale: 0.92 });
      gsap.set(shortGrid, { autoAlpha: 0 });
      let marquee: gsap.core.Tween | null = null;
      let marqueeStart = Number.POSITIVE_INFINITY;

      if (presentationMode === 'full') {
        tl.fromTo(
          intro,
          { autoAlpha: 0, scale: 0.85 },
          { autoAlpha: 1, scale: 1, duration: seconds('introEnter') },
        )
          .to({}, { duration: seconds('introHold') })
          .to(intro, { autoAlpha: 0, duration: seconds('introExit') });
        tl.call(cue('challenger'), [], schedule('challenger', seconds('introEnter')));
        const cardsAt = tl.duration();
        const cardGate = { open: cardsAt <= 0 || resumeAt >= cardsAt, holding: false };
        if (!cardGate.open) {
          tl.call(() => {
            if (cardGate.open || cancelled) return;
            cardGate.holding = true;
            tl.pause();
          }, [], cardsAt);
          void whenCardRevealReady(Math.max(seconds('introHold') * 1000, 1200), root).then(() => {
            if (cancelled) return;
            cardGate.open = true;
            if (cardGate.holding) tl.resume();
          });
        }

        let cardIndex = 0;
        teams.forEach((members, teamIndex) => {
          members.forEach((_, memberIndex) => {
            const card = cards[cardIndex];
            cardIndex += 1;
            if (!card) return;
            const lastParticipant = teamIndex === teams.length - 1 && memberIndex === members.length - 1;

            const shell = card.querySelector<HTMLElement>('.draw-card-shell');
            const back = card.querySelector<HTMLElement>('[data-card-face="back"]');
            const front = card.querySelector<HTMLElement>('[data-card-face="front"]');
            const dart = card.querySelector<HTMLElement>('.draw-dart');
            const streak = card.querySelector<HTMLElement>('.draw-dart-streak');
            const flash = card.querySelector<HTMLElement>('.draw-impact-flash');
            const ring = card.querySelector<HTMLElement>('.draw-impact-ring');
            const impactMark = card.querySelector<HTMLElement>('.draw-impact-mark');
            const playerReveal = card.querySelectorAll<HTMLElement>('.draw-player-reveal');

            // Each beat ends on a still: land → dart sticks → edge-on switch → face holds.
            const start = tl.duration();
            const fly = start + seconds('cardEnter') + seconds('cardSettle');
            const hit = fly + seconds('dartFlight');
            const flip = hit + seconds('impactBurst') + seconds('impactHold');
            const flipMidpoint = flip + seconds('cardFlip') / 2;
            const leave = flip + seconds('cardFlip') + seconds('playerReveal') + seconds('revealHold');
            tl.set([dart, streak, flash, ring, impactMark], { autoAlpha: 0 }, start)
              .set(back, { opacity: 1 }, start)
              .set(front, { opacity: 0 }, start)
              .set(playerReveal, { autoAlpha: 0 }, start)
              .set(shell, { rotationY: 0, x: 0 }, start)
              .set(card, { autoAlpha: 1, scale: 1 }, start)
              .fromTo(
                shell,
                { autoAlpha: 0, y: -160, scale: 1.2 },
                { autoAlpha: 1, y: 0, scale: 1, duration: seconds('cardEnter'), ease: 'power3.out', immediateRender: false },
                start,
              )
              .fromTo(
                [dart, streak],
                { autoAlpha: 0, x: '65vw', y: '-24vh', scale: 0.72, transformOrigin: '0% 0%' },
                { autoAlpha: 1, x: 0, y: 0, scale: 1, duration: seconds('dartFlight'), ease: 'power4.in', immediateRender: false },
                fly,
              )
              .call(cue('impact'), [], schedule('impact', hit))
              .set(streak, { autoAlpha: 0 }, hit + 0.04)
              .set(impactMark, { autoAlpha: shouldShowBackOnlyEffect('back', 'impact') ? 1 : 0 }, hit)
              .fromTo(shell, { x: 0 }, { x: 12, duration: 0.04, yoyo: true, repeat: 5, ease: 'none', immediateRender: false }, hit)
              .fromTo(flash, { autoAlpha: 1, scale: 0.3 }, { autoAlpha: 0, scale: 1.5, duration: seconds('impactBurst'), ease: 'expo.out', immediateRender: false }, hit)
              .fromTo(ring, { autoAlpha: 0.9, scale: 0.3 }, { autoAlpha: 0, scale: 1.9, duration: seconds('impactBurst') + 0.3, ease: 'expo.out', immediateRender: false }, hit)
              .call(cue('cardOpen'), [], schedule('cardOpen', flip + seconds('cardFlip')))
              .to(shell, { rotationY: 180, duration: seconds('cardFlip'), ease: 'power2.inOut' }, flip)
              // The symmetric easing reaches 90° halfway through. Hide the whole back,
              // including its composited descendants, before the face is shown.
              .set(back, { opacity: 0 }, flipMidpoint)
              .set(front, { opacity: 1 }, flipMidpoint)
              .to(playerReveal, { autoAlpha: 1, duration: seconds('playerReveal'), ease: 'power2.out' }, flip + seconds('cardFlip'))
              .to(card, { autoAlpha: 0, scale: 0.96, duration: seconds('memberExit'), ease: 'power2.inOut' }, leave);
            // 最後の紹介が終わったら、裏面とダーツを残さない。
            if (lastParticipant) tl.set('.draw-reveal-layer', { autoAlpha: 0 }, leave);
          });

          const pairStage = pairStages[teamIndex];
          if (pairStage) {
            const pairAt = tl.duration();
            const hold = seconds('pairReveal') + seconds('pairConfirmHold');
            const meet = pairAt + pairCardsMeetOffset(members.length);
            tl.call(cue('pairImpact'), [], schedule('pairImpact', meet))
              .fromTo(pairStage, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.25, ease: 'power2.out', immediateRender: false }, pairAt)
              .to(pairStage, { autoAlpha: 0, scale: 1.04, duration: seconds('transitionToNext'), ease: 'power2.inOut' }, pairAt + hold);
            appendPairCelebration(tl, root, pairStage, { at: pairAt, hold, exit: seconds('transitionToNext') });
          }
        });

        const summaryAt = tl.duration();
        const track = summary?.querySelector<HTMLElement>('.draw-team-marquee-track');
        const cycle = track?.querySelector<HTMLElement>('.draw-team-cycle');
        const gateSec = estimateTeamSummaryMs(teams.length, timingPreset) / 1000 - seconds('summaryEnter');
        const pageSec = seconds('summaryPageTravel');
        marqueeStart = summaryAt + seconds('summaryEnter');
        tl.call(cue('cardOpen'), [], schedule('cardOpen', summaryAt))
          .to(summary, {
            autoAlpha: 1,
            scale: 1,
            duration: seconds('summaryEnter'),
            ease: 'back.out(1.4)',
          }, summaryAt);
        tl.set('.draw-reveal-layer', { autoAlpha: 0 }, summaryAt);
        if (track && cycle && pageSec > 0) {
          const cycleWidth = () => cycle.offsetWidth;
          const screenWidth = () => summary?.clientWidth || window.innerWidth || 1920;
          gsap.set(track, { x: 0 });
          marquee = gsap.fromTo(track, { x: 0 }, {
            x: () => -cycleWidth(),
            duration: Math.max(pageSec * cycleWidth() / screenWidth(), 0.1),
            ease: 'none',
            repeat: -1,
            paused: true,
            immediateRender: false,
          });
          tl.call(() => { marquee?.play(0); }, [], marqueeStart);
        }
        tl.to({}, { duration: Math.max(0, gateSec) }, marqueeStart);
      } else if (presentationMode === 'short') {
        tl.set(intro, { autoAlpha: 0 })
          .fromTo(
            shortGrid,
            { autoAlpha: 0, y: 50 },
            { autoAlpha: 1, y: 0, duration: seconds('shortGridEnter') },
          )
          .to({}, { duration: seconds('shortGridHold') })
          .to(shortGrid, { autoAlpha: 0, duration: seconds('shortGridExit') })
          .call(cue('cardOpen'), [], schedule('cardOpen', tl.duration()))
          .to(summary, { autoAlpha: 1, scale: 1, duration: seconds('summaryEnter') })
          .to({}, { duration: estimateTeamSummaryMs(teams.length, timingPreset) / 1000 - seconds('summaryEnter') });
      } else {
        tl.set([intro, cards, shortGrid], { autoAlpha: 0 })
          .set(summary, { autoAlpha: 1, scale: 1 })
          .call(cue('cardOpen'))
          .to({}, { duration: seconds('liteHold') });
      }
      startBackdropLoops(root, presentationMode);
      if (resumeAt > 0) {
        const elapsed = Math.min(resumeAt, tl.duration());
        restoring = true;
        tl.seek(elapsed, false);
        restoring = false;
        if (audioEnabled) {
          for (const item of armed) {
            const offset = cueCatchUpOffset(item.at, elapsed, item.name);
            if (offset != null) playPresentationAudio(item.name, true, offset);
          }
        }
        if (marquee && elapsed >= marqueeStart) {
          const into = elapsed - marqueeStart;
          const lap = marquee.duration();
          marquee.play(0);
          if (lap > 0) marquee.seek(into % lap);
        }
      }
    }, root);

    return () => {
      cancelled = true;
      ctx.revert();
    };
  }, [
    eventId,
    sceneSeq,
    presentationMode,
    timingPreset,
    audioEnabled,
    forceComplete,
    restoreCompleted,
    data,
    onComplete,
  ]);

  return (
    <div
      ref={rootRef}
      className="relative h-full min-h-[60vh] overflow-hidden"
    >
      <DartNebula />
      <div className="draw-intro absolute inset-0 z-10 flex flex-col items-center justify-center">
        <p className="text-sm font-black tracking-[0.55em] text-cyan-300">TEAM DRAW</p>
        <h2 className="mt-4 text-5xl font-black text-white drop-shadow-[0_0_32px_rgba(34,211,238,0.8)]">
          チーム編成
        </h2>
      </div>

      <div className="draw-reveal-layer absolute inset-0 z-20 flex items-center justify-center">
        {data.participants.map((participant) => (
          <RevealCard key={participant.id} participant={participant} compact={presentationMode !== 'full'} />
        ))}
      </div>

      <div className="draw-short-grid invisible absolute inset-0 z-20 flex items-center justify-center px-8">
        <div className="grid w-full max-w-6xl grid-cols-4 gap-3 lg:grid-cols-6 xl:grid-cols-8">
          {data.participants.map((participant) => (
            <div key={participant.id} className="rounded-xl border border-cyan-300/40 bg-black/65 p-3 text-center">
              <ParticipantFace participant={participant} className="mx-auto aspect-square w-full max-w-24 rounded-lg" />
              <p className="mt-2 text-sm font-bold leading-tight text-white"><RatedName text={participant.displayName} /></p>
            </div>
          ))}
        </div>
      </div>

      <PresentationBackdrop variant="pair" />
      {teams.map((members, index) => (
        <PairConfirmed
          key={`pair-${members.map((member) => member.id).join('-')}`}
          teamNumber={index + 1}
          teamLabel={data.teamLabels?.[index]}
          members={members}
        />
      ))}

      <div className="draw-team-summary invisible absolute inset-0 z-30">
        <p className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 text-sm font-black tracking-[0.45em] text-amber-300">TEAMS CONFIRMED</p>
        <div className="draw-team-marquee">
          <div className="draw-team-marquee-track">
            {[0, 1].map((copy) => (
              <div className="draw-team-cycle" key={`cycle-${copy}`} aria-hidden={copy === 1 || undefined}>
                {Array.from({ length: Math.ceil(teams.length / 2) }, (_, column) => (
                  <div className="draw-team-column" key={`column-${copy}-${column}`}>
                    {[0, 1].map((rowIndex) => {
                      const teamIndex = column * 2 + rowIndex;
                      const members = teams[teamIndex];
                      return <div className="draw-team-row" key={rowIndex}>
                        {members && (() => {
                          return (
                            <div key={`${copy}-${members.map((member) => member.id).join('-')}`} className="draw-team-card">
                              <div className="names relative">
                                {members.map((member) => (
                                  <div key={member.id} className="min-w-0 text-center">
                                    <ParticipantFace participant={member} className="face mx-auto" />
                                    <p className="mt-2 text-[clamp(14px,1.4vw,22px)] font-bold leading-tight text-white"><RatedName text={member.displayName} /></p>
                                  </div>
                                ))}
                              </div>
                              <VenueTeamNameplate
                                className="draw-team-nameplate"
                                width={360}
                                name={data.teamLabels?.[teamIndex]?.trim() || members.map((m) => m.displayName.replace(/（Rt\.[^）]*）$/u, '').trim()).join(' & ')}
                              />
                            </div>
                          );
                        })()}
                      </div>;
                    })}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function RevealCard({
  participant,
  compact,
}: {
  participant: DrawPresentationData['participants'][number];
  compact: boolean;
}) {
  return (
    <div className={`draw-reveal-card invisible absolute ${compact ? 'scale-75' : ''}`}>
      <div className="draw-card-shell relative h-[min(66vh,620px)] aspect-[2/3] [transform-style:preserve-3d]">
        <div data-card-face="back" className="absolute inset-0 [backface-visibility:hidden]">
          <img src={FX.cards.back} alt="カード裏面" className="h-full w-full object-contain drop-shadow-[0_18px_40px_rgba(0,0,0,.65)]" />
          <img src={FX.cards.impactMark} alt="" className="draw-impact-mark invisible pointer-events-none absolute left-1/2 top-1/2 z-20 h-[30%] w-[30%] -translate-x-1/2 -translate-y-1/2 object-contain opacity-80" />
          <div className="draw-dart invisible pointer-events-none">
            <img src={FX.darts.main} alt="" />
          </div>
        </div>
        <div data-card-face="front" className="absolute inset-0 overflow-hidden rounded-2xl border border-amber-200/40 bg-slate-950 shadow-[0_18px_40px_rgba(0,0,0,.65)] [backface-visibility:hidden] [transform:rotateY(180deg)]">
          <div className="draw-player-reveal absolute inset-0">
            <ParticipantFace participant={participant} className="h-full w-full" />
            <p className="absolute inset-x-3 bottom-4 z-[1] m-0 text-center text-[clamp(18px,2vw,28px)] font-black leading-tight text-white [text-shadow:0_2px_0_#000,0_0_12px_#000]">
              <RatedName text={participant.displayName} />
            </p>
          </div>
        </div>
      </div>

      <img src={FX.darts.motionStreak} alt="" className="draw-dart-streak invisible pointer-events-none absolute left-1/2 top-1/2 z-30 h-[75%] w-[75%] -translate-x-1/2 -translate-y-1/2 object-contain" />
      <img src={FX.effects.impactFlash} alt="" className="draw-impact-flash invisible pointer-events-none absolute left-1/2 top-1/2 z-50 h-[95%] w-[95%] -translate-x-1/2 -translate-y-1/2 object-contain mix-blend-screen" />
      <img src={FX.effects.blueRing} alt="" className="draw-impact-ring invisible pointer-events-none absolute left-1/2 top-1/2 z-50 h-[95%] w-[95%] -translate-x-1/2 -translate-y-1/2 object-contain mix-blend-screen [filter:hue-rotate(185deg)_saturate(1.3)]" />

    </div>
  );
}

function ParticipantFace({ participant, className }: { participant: DrawRevealParticipant; className: string }) {
  if (!participant.faceUrl) {
    return <div className={`${className} flex items-center justify-center bg-slate-800 text-4xl text-slate-400`}>?</div>;
  }
  return <img src={participant.faceUrl} alt={participant.displayName} className={`${className} object-cover`} />;
}

type DrawRevealParticipant = DrawPresentationData['participants'][number];

/** Distorts the nebula in place so the fire and smoke churn, instead of sliding the still. */
function DartNebula() {
  const noise = useRef<SVGFETurbulenceElement>(null);
  useEffect(() => {
    const node = noise.current;
    if (!node || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      const x = 0.008 + Math.sin(t * 1.05) * 0.003;
      const y = 0.011 + Math.cos(t * 0.82) * 0.0034;
      node.setAttribute('baseFrequency', `${x.toFixed(4)} ${y.toFixed(4)}`);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  const picture = { backgroundImage: `url(${FX.backgrounds.dartNebula})` };
  return <>
    <svg className="draw-nebula-filter" aria-hidden="true">
      <filter id="draw-writhe" x="-20%" y="-20%" width="140%" height="140%">
        <feTurbulence ref={noise} type="fractalNoise" baseFrequency="0.008 0.011" numOctaves="2" seed="4" result="noise" />
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="42" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
    <div className="draw-nebula" aria-hidden="true">
      <div className="draw-nebula-base" style={picture} />
      <div className="draw-nebula-haze" style={picture} />
    </div>
  </>;
}

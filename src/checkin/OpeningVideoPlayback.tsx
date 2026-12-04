import { useEffect, useRef, useState } from 'react';

const fadeMs = 5_000;

export default function OpeningVideoPlayback({ finish }: { finish(outcome: 'ended' | 'failed'): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [needsTap, setNeedsTap] = useState(false);
  const [returning, setReturning] = useState(false);
  const timer = useRef<number>();
  const mounted = useRef(false);
  const completed = useRef(false);
  const ending = useRef(false);

  function complete(outcome: 'ended' | 'failed') {
    if (!mounted.current || completed.current) return;
    completed.current = true;
    video.current?.pause();
    window.clearTimeout(timer.current);
    finish(outcome);
  }

  function watch() {
    if (ending.current || completed.current) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => complete('failed'), 20_000);
  }

  function beginReturn() {
    if (!mounted.current || ending.current || completed.current) return;
    ending.current = true;
    window.clearTimeout(timer.current);
    setReturning(true);
    timer.current = window.setTimeout(() => complete('ended'), fadeMs * 2 + 500);
  }

  function play() {
    watch();
    void video.current?.play().then(() => {
      if (mounted.current) setNeedsTap(false);
    }).catch((error: unknown) => {
      if (!mounted.current) return;
      if (error instanceof DOMException && error.name === 'NotAllowedError') setNeedsTap(true);
      else if (!(error instanceof DOMException && error.name === 'AbortError')) complete('failed');
    });
  }

  useEffect(() => {
    mounted.current = true;
    const media = video.current;
    play();
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
      media?.pause();
    };
  }, []);

  return <div className={`venue-opening-video${returning ? ' is-returning' : ''}`} aria-label="オープニング動画"
    style={{ animationDuration: `${fadeMs}ms`, animationDelay: `${fadeMs}ms` }}
    onAnimationEnd={event => { if (returning && event.target === event.currentTarget) complete('ended'); }}>
    <video ref={video} className="venue-opening-media" src="/api/opening-video/v1.mp4" playsInline preload="auto"
      style={{ animationDuration: `${fadeMs}ms` }}
      onEnded={beginReturn} onError={() => { if (!ending.current) complete('failed'); }} onWaiting={watch}
      onPlaying={() => { if (!ending.current) window.clearTimeout(timer.current); }} />
    {needsTap && !returning && <button className="bed-unlock primary" onClick={play}>動画を再生する</button>}
  </div>;
}

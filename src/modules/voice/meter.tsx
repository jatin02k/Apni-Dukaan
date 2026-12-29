import { useEffect, useRef, useState } from "react";
import { seconds } from "./audio";

export function Meter({ stream }: { stream: MediaStream }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const started = performance.now();
    const timer = window.setInterval(
      () => setElapsed(Math.min(seconds, Math.floor((performance.now() - started) / 1000))),
      250,
    );
    const surface = canvas.current;
    const ctx = surface?.getContext("2d");
    let context: AudioContext | undefined;
    let frame = 0;
    if (surface && ctx && window.AudioContext) {
      try {
        context = new AudioContext();
        void context.resume().catch(() => {});
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        context.createMediaStreamSource(stream).connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        const peaks = new Float32Array(52);
        ctx.strokeStyle = getComputedStyle(surface).color;
        ctx.lineWidth = 6;
        ctx.lineCap = "round";
        const interval = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 250 : 60;
        let last = 0;
        const draw = (now: number) => {
          frame = requestAnimationFrame(draw);
          if (now - last < interval) return;
          last = now;
          analyser.getFloatTimeDomainData(samples);
          let power = 0;
          for (const v of samples) power += v * v;
          peaks.copyWithin(0, 1);
          peaks[peaks.length - 1] = Math.min(1, Math.sqrt(power / samples.length) * 7);
          ctx.clearRect(0, 0, 520, 96);
          ctx.beginPath();
          peaks.forEach((level, index) => {
            const half = 2 + level * 42;
            ctx.moveTo(5 + index * 10, 48 - half);
            ctx.lineTo(5 + index * 10, 48 + half);
          });
          ctx.stroke();
        };
        frame = requestAnimationFrame(draw);
      } catch {
        /* The timer and recording still work without Web Audio. */
      }
    }
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(frame);
      void context?.close().catch(() => {});
    };
  }, [stream]);

  return (
    <div className="rounded-2xl bg-secondary px-4 py-3 text-primary">
      <div className="flex items-center justify-between text-sm font-semibold">
        <span className="flex items-center gap-2" role="status">
          <span className="size-2.5 rounded-full bg-primary motion-safe:animate-pulse" aria-hidden />
          Listening
        </span>
        <span className="tabular-nums" role="timer" aria-label="Recording time">
          0:{String(elapsed).padStart(2, "0")} <span className="font-normal">/ 0:{seconds}</span>
        </span>
      </div>
      <canvas className="mt-2 block h-12 w-full" aria-hidden ref={canvas} width={520} height={96} />
    </div>
  );
}

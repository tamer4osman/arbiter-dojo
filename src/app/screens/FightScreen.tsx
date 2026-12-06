'use client';

/* Fight screen: canvas, gamepad badge, pause / match-end overlays, F1 trace. */

import { RefObject } from 'react';
import { CHAR_INFO } from '@/game/moves';
import { FighterId } from '@/game/types';
import { KernelCall } from '@/game/kernelClient';

interface Props {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  pad: string | null;
  paused: boolean;
  endResult: { won: boolean; score: [number, number] } | null;
  oppId: FighterId;
  traceOpen: boolean;
  trace: KernelCall[];
  callCount: number;
  onResume: () => void;
  onLeave: (to: 'title' | 'select') => void;
  onRematch: () => void;
}

export default function FightScreen(props: Props) {
  const { canvasRef, pad, paused, endResult, oppId, traceOpen, trace, callCount,
    onResume, onLeave, onRematch } = props;
  return (
    <main className="fixed inset-0 bg-black overflow-hidden select-none">
      <div className="absolute inset-0 flex items-center justify-center">
        <canvas
          ref={canvasRef}
          width={1920}
          height={1080}
          tabIndex={0}
          className="outline-none"
          style={{ width: 'min(100vw, 177.78vh)', height: 'min(56.25vw, 100vh)' }}
        />
      </div>

      {/* gamepad badge */}
      {pad && (
        <div className="absolute bottom-4 left-4 px-3 py-1.5 rounded bg-black/70 border border-emerald-500/50 font-mono text-xs text-emerald-300">
          GAMEPAD CONNECTED - {pad}
        </div>
      )}

      {paused && <PauseOverlay onResume={onResume} onLeave={onLeave} />}
      {endResult && <EndOverlay endResult={endResult} oppId={oppId} onLeave={onLeave} onRematch={onRematch} />}
      {traceOpen && <TracePanel trace={trace} callCount={callCount} />}
    </main>
  );
}

function PauseOverlay({ onResume, onLeave }: { onResume: () => void; onLeave: Props['onLeave'] }) {
  return (
    <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-6">
      <h2 className="text-5xl font-black italic tracking-widest text-cyan-300">PAUSED</h2>
      <div className="flex flex-col gap-3 w-72">
        <button className="py-3 font-black tracking-wider bg-orange-600 hover:bg-orange-500 rounded"
          onClick={onResume}>RESUME</button>
        <button className="py-3 font-black tracking-wider bg-neutral-800 hover:bg-neutral-700 rounded"
          onClick={() => onLeave('select')}>CHARACTER SELECT</button>
        <button className="py-3 font-black tracking-wider bg-neutral-800 hover:bg-neutral-700 rounded"
          onClick={() => onLeave('title')}>QUIT TO TITLE</button>
      </div>
      <p className="text-neutral-400 font-mono text-sm">ESC or START resume - F1 kernel trace - . mute</p>
    </div>
  );
}

function EndOverlay({ endResult, oppId, onLeave, onRematch }: {
  endResult: { won: boolean; score: [number, number] };
  oppId: FighterId;
  onLeave: Props['onLeave'];
  onRematch: () => void;
}) {
  return (
    <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-6">
      <img src="/game/assets/ui/ko_banner.webp" alt="KO" className="w-[520px] max-w-[80vw] rounded-lg" />
      <h2 className={`text-6xl font-black italic tracking-widest ${endResult.won ? 'text-orange-400' : 'text-cyan-300'}`}>
        {endResult.won ? 'YOU WIN' : `${CHAR_INFO[oppId].name} WINS`}
      </h2>
      <p className="font-mono text-neutral-300">
        final score {endResult.score[0]} - {endResult.score[1]}
      </p>
      <div className="flex gap-4">
        <button className="px-10 py-3 font-black tracking-wider bg-orange-600 hover:bg-orange-500 rounded"
          onClick={onRematch}>REMATCH</button>
        <button className="px-10 py-3 font-black tracking-wider bg-neutral-800 hover:bg-neutral-700 rounded"
          onClick={() => onLeave('select')}>CHARACTER SELECT</button>
      </div>
    </div>
  );
}

function TracePanel({ trace, callCount }: { trace: KernelCall[]; callCount: number }) {
  return (
    <div className="absolute top-4 right-4 w-[420px] max-h-[80vh] overflow-y-auto rounded-lg bg-black/85 border border-cyan-500/40 p-3 font-mono text-xs"
      style={{ scrollbarWidth: 'thin' }}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-cyan-300 font-bold">KERNEL TRACE (F1 to close)</span>
        <span className="text-neutral-500">
          {callCount} calls
        </span>
      </div>
      <p className="text-neutral-500 mb-2">
        Every decision below ran inside WebAssembly: evaluateChoice(instruction, options, context).
      </p>
      {trace.length === 0 && <div className="text-neutral-500">waiting for decisions...</div>}
      {trace.map((c) => <TraceEntry key={c.n} c={c} />)}
    </div>
  );
}

function TraceEntry({ c }: { c: KernelCall }) {
  return (
    <div className="border-t border-neutral-800 py-2">
      <div className="flex justify-between text-neutral-400">
        <span>#{c.n} f{c.frame} {c.kind}</span>
        <span>{c.ms.toFixed(1)}ms {c.ok ? '' : 'FAILED'}</span>
      </div>
      <div className="text-cyan-200">
        &gt; {c.chosen} ({(c.confidence * 100).toFixed(0)}%)
      </div>
      <div className="mt-1 space-y-0.5">
        {c.top.map(([opt, v]) => (
          <div key={opt} className="flex items-center gap-2">
            <span className="w-40 truncate text-neutral-400">{opt}</span>
            <div className="flex-1 h-1.5 bg-neutral-800 rounded">
              <div className="h-full bg-cyan-500 rounded" style={{ width: `${Math.min(100, v * 100)}%` }} />
            </div>
            <span className="w-8 text-right text-neutral-500">{(v * 100).toFixed(0)}</span>
          </div>
        ))}
      </div>
      {c.err && <div className="text-red-400">{c.err}</div>}
    </div>
  );
}

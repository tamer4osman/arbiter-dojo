'use client';

/* Title screen: emblem, PRESS START, credits, gamepad status. */

interface Props {
  kernelState: 'loading' | 'ready' | 'error';
  kernelVersion: string | null;
  pad: string | null;
  onStart: () => void;
}

export default function TitleScreen({ kernelState, kernelVersion, pad, onStart }: Props) {
  return (
    <main className="fixed inset-0 flex flex-col items-center justify-center gap-4 bg-black overflow-hidden select-none">
      <div className="absolute inset-0 opacity-40">
        <img src="/game/assets/stages/stage_umbra.jpg" alt="" className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/40 to-black" />
      </div>
      <div className="relative z-10 flex flex-col items-center gap-2">
        <img src="/game/assets/ui/title_emblem.webp" alt="emblem" className="w-40 h-44 object-contain"
          style={{ filter: 'drop-shadow(0 0 26px rgba(55,230,255,.55))' }} />
        <h1 className="text-6xl sm:text-7xl font-black italic tracking-wider"
          style={{ textShadow: '0 0 30px rgba(55,230,255,.8), 0 0 8px rgba(255,138,42,.9)' }}>
          ARBITER DOJO
        </h1>
        <p className="text-neutral-300 font-mono text-sm sm:text-base">
          a 2.5D fighter whose opponent is the OmniDecide WASM kernel
        </p>
      </div>

      <button
        className="relative z-10 px-12 py-4 text-2xl font-black italic tracking-widest bg-orange-600 hover:bg-orange-500 active:scale-95 transition rounded-lg border-2 border-orange-300/60 mt-4 animate-pulse"
        onClick={onStart}>
        PRESS START
      </button>
      <p className="relative z-10 font-mono text-xs text-neutral-400">
        or press any key
      </p>

      {/* credits */}
      <div className="relative z-10 mt-6 rounded-lg bg-black/70 border border-neutral-700 px-8 py-4 font-mono text-xs text-neutral-300 text-center leading-5">
        <div className="text-cyan-300 font-bold tracking-widest mb-1">CREDITS</div>
        <div>GAME &amp; CHARACTERS - <span className="text-white">ARBITER DOJO</span></div>
        <div>OPPONENT MIND - <span className="text-cyan-300">OMNIDECIDE DECISION KERNEL</span> (WebAssembly)</div>
        <div>EXPERIENCE MEMORY - <span className="text-cyan-300">ODK-BRAIN STYLE REWARD BLEND</span></div>
        <div className="text-neutral-500 mt-1">kernel {kernelState === 'ready' && kernelVersion ? `v${kernelVersion}` : kernelState} - &copy; 2026 Tamer Osman, Apache-2.0</div>
      </div>

      <p className={`relative z-10 font-mono text-xs ${pad ? 'text-emerald-300' : 'text-neutral-500'}`}>
        {pad ? `GAMEPAD CONNECTED - ${pad}` : 'keyboard ready - connect an Xbox controller anytime'}
      </p>
    </main>
  );
}

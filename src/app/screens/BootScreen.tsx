'use client';

/* Boot screen: kernel + asset loading with progress. */

interface Props {
  bootMsg: string;
  assetProg: number;
  kernelState: 'loading' | 'ready' | 'error';
  kernelInfo: string;
}

export default function BootScreen({ bootMsg, assetProg, kernelState, kernelInfo }: Props) {
  return (
    <main className="fixed inset-0 flex flex-col items-center justify-center gap-6 bg-black">
      <img src="/game/assets/ui/title_emblem.webp" alt="Arbiter Dojo emblem"
        className="w-44 h-48 object-contain animate-pulse" />
      <div className="text-cyan-300 font-mono text-lg">{bootMsg}</div>
      <div className="w-80 h-2 bg-neutral-800 rounded-full overflow-hidden">
        <div className="h-full bg-cyan-400 transition-all"
          style={{ width: `${Math.round(assetProg * 100)}%` }} />
      </div>
      <div className={`font-mono text-sm ${kernelState === 'error' ? 'text-red-400' : 'text-neutral-400'}`}>
        {kernelInfo}
      </div>
    </main>
  );
}

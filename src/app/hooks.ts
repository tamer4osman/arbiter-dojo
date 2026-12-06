'use client';

/* Client hooks behind the arcade boot flow: kernel/asset loading, the
 * experience-brain trainer, input plumbing and polling effects.
 * Shared mutable refs (bridge/assets/brain/trainer) are owned by the page
 * and passed in, so hook order never creates circular dependencies. */
import { Dispatch, RefObject, SetStateAction, useCallback, useEffect, useRef, useState } from 'react';
import { loadAllAssets, Assets } from '@/game/assets';
import { loadKernel, KernelBridge, KernelCall } from '@/game/kernelClient';
import { ExperienceBrain, brainStorage } from '@/game/brain';
import { Game } from '@/game/game';
import { Trainer, TrainState } from '@/game/trainer';
import { DIFFICULTIES, PERSONAS } from '@/game/ai';
import { MatchConfig } from '@/game/types';

type Screen = 'boot' | 'title' | 'select' | 'fight';

interface BootVisuals {
  kernelState: 'loading' | 'ready' | 'error';
  kernelInfo: string;
  kernelVersion: string | null;
  assetProg: number;
  bootMsg: string;
}

interface BrainInfo {
  entries: number;
  visits: number;
}

/** Shared page state: screen flow, match config, mutable engine refs and the
 * navigation callbacks every screen needs. Effects stay in the page/hooks. */
export function useArcadeState() {
  const [screen, setScreen] = useState<Screen>('boot');
  const [cfg, setCfg] = useState<MatchConfig>({
    playerChar: 'kaito', difficulty: 'veteran', persona: 'rushdown', stage: 'stage_finale', rounds: 2,
  });
  const [paused, setPaused] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [endResult, setEndResult] = useState<{ won: boolean; score: [number, number] } | null>(null);
  const [brainInfo, setBrainInfo] = useState<BrainInfo>({ entries: 0, visits: 0 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gameRef = useRef<Game | null>(null);
  const bridgeRef = useRef<KernelBridge | null>(null);
  const assetsRef = useRef<Assets | null>(null);
  const brainRef = useRef<ExperienceBrain | null>(null);

  const refreshBrainInfo = useCallback(() => {
    const b = brainRef.current;
    if (b) setBrainInfo({ entries: b.size, visits: b.totalVisits() });
  }, []);

  const advanceFromTitle = useCallback(() => {
    setEndResult(null);
    setScreen('select');
  }, []);

  const onBootReady = useCallback(() => setScreen('title'), []);

  const leaveFight = useCallback((to: Screen) => {
    setEndResult(null);
    setPaused(false);
    refreshBrainInfo();
    setScreen(to);
  }, [refreshBrainInfo]);

  const patchCfg = useCallback((patch: Partial<MatchConfig>) => {
    setCfg((c) => ({ ...c, ...patch }));
  }, []);

  const resumeFight = useCallback(() => {
    setPaused(false);
    gameRef.current?.setPaused(false);
  }, []);

  const rematch = useCallback(() => {
    setEndResult(null);
    gameRef.current?.start();
  }, []);

  return {
    screen, setScreen, cfg, patchCfg, paused, setPaused,
    traceOpen, setTraceOpen, endResult, setEndResult, brainInfo, setBrainInfo,
    canvasRef, gameRef, bridgeRef, assetsRef, brainRef,
    refreshBrainInfo, advanceFromTitle, onBootReady, leaveFight, resumeFight, rematch,
  };
}

interface BootOptions {
  bridgeRef: RefObject<KernelBridge | null>;
  assetsRef: RefObject<Assets | null>;
  brainRef: RefObject<ExperienceBrain | null>;
  setBrainInfo: (info: BrainInfo) => void;
  startTraining: (n: number) => void;
  trainerRef: RefObject<Trainer | null>;
  onReady: () => void;
}

/** Load the WASM kernel, fight assets and the experience brain, then onReady. */
export function useBootSequence(opts: BootOptions): BootVisuals {
  const { bridgeRef, assetsRef, brainRef, setBrainInfo, startTraining, trainerRef, onReady } = opts;
  const [kernelState, setKernelState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [kernelInfo, setKernelInfo] = useState('loading WASM kernel...');
  const [kernelVersion, setKernelVersion] = useState<string | null>(null);
  const [assetProg, setAssetProg] = useState(0);
  const [bootMsg, setBootMsg] = useState('Initializing...');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        setBootMsg('Loading OmniDecide WASM kernel...');
        const kernel = await loadKernel();
        if (!alive) return;
        setKernelInfo(`kernel v${kernel.kernelVersion} ready (ascii/und)`);
        setKernelVersion(kernel.kernelVersion);
        setKernelState('ready');
        bridgeRef.current = new KernelBridge(kernel);
      } catch (err) {
        if (!alive) return;
        setKernelState('error');
        setKernelInfo(err instanceof Error ? err.message : String(err));
        bridgeRef.current = new KernelBridge(null);
      }
      try {
        setBootMsg('Loading fight assets...');
        const assets = await loadAllAssets((p, total) => {
          if (alive) setAssetProg(total > 0 ? p / total : 0);
        });
        if (!alive) return;
        assetsRef.current = assets;
        // experience brain: restore the user's own trained memory, or fall
        // back to the shipped 100-match training seed on first boot
        const brain = new ExperienceBrain();
        let loaded = 0;
        if (brainStorage.has()) {
          loaded = brainStorage.load(brain);
        } else {
          try {
            const seed = await fetch('/game/brain-seed.json');
            if (seed.ok) loaded = brain.load(await seed.text());
          } catch { /* seed is optional */ }
        }
        brainRef.current = brain;
        setBrainInfo({ entries: brain.size, visits: brain.totalVisits() });
        installDebugHooks(brain, bridgeRef, trainerRef, startTraining);
        onReady();
        void loaded;
      } catch (err) {
        if (alive) setBootMsg('asset load failed: ' + (err instanceof Error ? err.message : String(err)));
      }
    })();
    return () => { alive = false; };
    // runs once; refs and callbacks are stable identities
  }, []);

  return { kernelState, kernelInfo, kernelVersion, assetProg, bootMsg };
}

/** Browser-console hooks used by the E2E suite and for debugging. */
function installDebugHooks(
  brain: ExperienceBrain,
  bridgeRef: RefObject<KernelBridge | null>,
  trainerRef: RefObject<Trainer | null>,
  startTraining: (n: number) => void,
): void {
  const w = window as unknown as Record<string, unknown>;
  w.__brain = brain;
  w.__brainState = () => ({
    entries: brain.size, visits: brain.totalVisits(), weight: brain.weight,
    saved: brainStorage.has(), lessons: brain.lessons(3),
    training: trainerRef.current ? { ...trainerRef.current.state } : null,
  });
  w.__trainBrain = (n: number) => { startTraining(n); };
  w.__evalBrain = async (n: number, useBrain: boolean) => {
    const bridge = bridgeRef.current;
    if (!bridge) return { wins: 0, losses: 0, draws: 0, total: n };
    const t = new Trainer(bridge, brain);
    return t.evaluate(n, useBrain);
  };
}

/** Headless self-play trainer state plus its controls. */
export function useBrainTrainer(
  bridgeRef: RefObject<KernelBridge | null>,
  brainRef: RefObject<ExperienceBrain | null>,
  refreshBrainInfo: () => void,
) {
  const trainerRef = useRef<Trainer | null>(null);
  const [training, setTraining] = useState<TrainState | null>(null);

  const startTraining = useCallback((n: number) => {
    const bridge = bridgeRef.current;
    const brain = brainRef.current;
    if (!bridge || !brain) return;
    if (trainerRef.current) trainerRef.current.stop();
    const trainer = new Trainer(bridge, brain);
    trainerRef.current = trainer;
    trainer.start(n);
    setTraining({ ...trainer.state });
  }, [bridgeRef, brainRef]);

  const resetBrain = useCallback(() => {
    const b = brainRef.current;
    if (!b) return;
    if (!window.confirm('Erase the Arbiter\'s trained experience? This cannot be undone.')) return;
    b.reset();
    brainStorage.clear();
    refreshBrainInfo();
    setTraining(null);
  }, [brainRef, refreshBrainInfo]);

  /* trainer progress polling */
  useEffect(() => {
    if (!training?.running) return;
    const iv = setInterval(() => {
      const t = trainerRef.current;
      if (t) {
        setTraining({ ...t.state, log: [...t.state.log] });
        refreshBrainInfo();
      }
    }, 400);
    return () => clearInterval(iv);
  }, [training?.running, refreshBrainInfo]);

  return { trainerRef, training, setTraining, startTraining, resetBrain };
}

/** Release the WASM kernel when the page unloads. */
export function useKernelRelease(bridgeRef: RefObject<KernelBridge | null>): void {
  useEffect(() => {
    return () => {
      const bridge = bridgeRef.current;
      if (bridge?.kernel) bridge.kernel.free();
    };
    // runs once; the ref is a stable identity
  }, []);
}

/** Gamepad connect / disconnect badge text. */
export function useGamepadBadge(): string | null {
  const [pad, setPad] = useState<string | null>(null);
  useEffect(() => {
    const onConn = (e: Event) => {
      const id = (e as GamepadEvent).gamepad?.id ?? 'gamepad';
      setPad(id.length > 40 ? id.slice(0, 40) + '...' : id);
    };
    const onDisc = (e: Event) => {
      const gp = (e as GamepadEvent).gamepad;
      setPad((p) => (p && gp && p.startsWith(gp.id.slice(0, 40)) ? null : p));
    };
    window.addEventListener('gamepadconnected', onConn);
    window.addEventListener('gamepaddisconnected', onDisc);
    return () => {
      window.removeEventListener('gamepadconnected', onConn);
      window.removeEventListener('gamepaddisconnected', onDisc);
    };
  }, []);
  return pad;
}

/** Any key (or click) on the title screen opens character select. */
export function useTitleAdvance(active: boolean, onAdvance: () => void): void {
  useEffect(() => {
    if (!active) return;
    const kd = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'F1' || e.code === 'F5' || e.code === 'F12') return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      onAdvance();
    };
    window.addEventListener('keydown', kd);
    return () => window.removeEventListener('keydown', kd);
  }, [active, onAdvance]);
}

/** Global fight keyboard: F1 trace toggle, arrows to the game, keyup. */
export function useFightKeyboard(
  gameRef: RefObject<Game | null>,
  setTraceOpen: (update: (t: boolean) => boolean) => void,
): void {
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.code === 'F1') { e.preventDefault(); setTraceOpen((t) => !t); return; }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      gameRef.current?.keyDown(e.code);
    };
    const ku = (e: KeyboardEvent) => gameRef.current?.keyUp(e.code);
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => {
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
    };
    // runs once; refs and setters are stable identities
  }, []);
}

/** F1 kernel trace polling while the panel is open during a fight. */
export function useKernelTrace(active: boolean, bridgeRef: RefObject<KernelBridge | null>) {
  const [trace, setTrace] = useState<KernelCall[]>([]);
  const [callCount, setCallCount] = useState(0);
  useEffect(() => {
    if (!active) return;
    const iv = setInterval(() => {
      if (bridgeRef.current) {
        setTrace([...bridgeRef.current.calls].reverse());
        setCallCount(bridgeRef.current.totalCalls);
      }
    }, 250);
    return () => clearInterval(iv);
  }, [active, bridgeRef]);
  return { trace, callCount };
}

/** Create and tear down the Game instance for the fight screen. */
export function useFightLifecycle(opts: {
  active: boolean;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  gameRef: RefObject<Game | null>;
  bridgeRef: RefObject<KernelBridge | null>;
  assetsRef: RefObject<Assets | null>;
  brainRef: RefObject<ExperienceBrain | null>;
  trainerRef: RefObject<Trainer | null>;
  setTraining: (t: TrainState) => void;
  cfg: MatchConfig;
  refreshBrainInfo: () => void;
  setEndResult: (r: { won: boolean; score: [number, number] } | null) => void;
  setPaused: Dispatch<SetStateAction<boolean>>;
}): void {
  const { active, canvasRef, gameRef, bridgeRef, assetsRef, brainRef, trainerRef,
    setTraining, cfg, refreshBrainInfo, setEndResult, setPaused } = opts;
  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    const assets = assetsRef.current;
    const bridge = bridgeRef.current;
    if (!canvas || !assets || !bridge) return;
    // a running training session would contend with the fight - stop it
    if (trainerRef.current?.state.running) {
      trainerRef.current.stop();
      setTraining({ ...trainerRef.current.state });
    }
    const game = new Game(canvas, assets, bridge, cfg,
      DIFFICULTIES[cfg.difficulty], PERSONAS[cfg.persona],
      {
        onMatchEnd: (won, score) => {
          setEndResult({ won, score });
          refreshBrainInfo();   // the AI kept learning during the match
        },
        onPauseRequest: () => {
          setPaused((p) => {
            game.setPaused(!p);
            return !p;
          });
        },
      }, brainRef.current);
    gameRef.current = game;
    game.start();
    return () => {
      game.destroy();
      gameRef.current = null;
    };
    // cfg is read exactly once per fight, at the moment the screen switches
  }, [active, refreshBrainInfo]);
}

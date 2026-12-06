'use client';

import { FighterId } from '@/game/types';
import {
  useArcadeState, useBootSequence, useBrainTrainer, useFightKeyboard,
  useFightLifecycle, useGamepadBadge, useKernelRelease, useKernelTrace,
  useTitleAdvance,
} from './hooks';
import BootScreen from './screens/BootScreen';
import TitleScreen from './screens/TitleScreen';
import SelectScreen from './screens/SelectScreen';
import FightScreen from './screens/FightScreen';

/* Arcade flow: boot -> title (credits) -> character select -> fight.
 * The old project-overview home screen was removed per spec.
 * Shared state/refs live in useArcadeState; effects live in hooks. */

export default function Home() {
  const s = useArcadeState();
  const trainer = useBrainTrainer(s.bridgeRef, s.brainRef, s.refreshBrainInfo);

  const boot = useBootSequence({
    bridgeRef: s.bridgeRef, assetsRef: s.assetsRef, brainRef: s.brainRef,
    setBrainInfo: s.setBrainInfo, startTraining: trainer.startTraining,
    trainerRef: trainer.trainerRef, onReady: s.onBootReady,
  });
  useKernelRelease(s.bridgeRef);
  const pad = useGamepadBadge();
  useFightKeyboard(s.gameRef, s.setTraceOpen);
  const trace = useKernelTrace(s.traceOpen && s.screen === 'fight', s.bridgeRef);
  useTitleAdvance(s.screen === 'title', s.advanceFromTitle);
  useFightLifecycle({
    active: s.screen === 'fight',
    canvasRef: s.canvasRef, gameRef: s.gameRef,
    bridgeRef: s.bridgeRef, assetsRef: s.assetsRef, brainRef: s.brainRef,
    trainerRef: trainer.trainerRef, setTraining: trainer.setTraining,
    cfg: s.cfg, refreshBrainInfo: s.refreshBrainInfo,
    setEndResult: s.setEndResult, setPaused: s.setPaused,
  });

  /* ================= render ================= */

  if (s.screen === 'boot') {
    return (
      <BootScreen bootMsg={boot.bootMsg} assetProg={boot.assetProg}
        kernelState={boot.kernelState} kernelInfo={boot.kernelInfo} />
    );
  }
  if (s.screen === 'title') {
    return (
      <TitleScreen kernelState={boot.kernelState} kernelVersion={boot.kernelVersion}
        pad={pad} onStart={s.advanceFromTitle} />
    );
  }
  if (s.screen === 'select') {
    return (
      <SelectScreen cfg={s.cfg} onPatch={s.patchCfg} brainInfo={s.brainInfo}
        training={trainer.training} onStartTraining={trainer.startTraining}
        onStopTraining={() => trainer.trainerRef.current?.stop()}
        onResetBrain={trainer.resetBrain}
        onBack={() => s.setScreen('title')}
        onFight={() => { s.setEndResult(null); s.setScreen('fight'); }} />
    );
  }

  const oppId: FighterId = s.cfg.playerChar === 'kaito' ? 'vx9' : 'kaito';
  return (
    <FightScreen canvasRef={s.canvasRef} pad={pad} paused={s.paused} endResult={s.endResult}
      oppId={oppId} traceOpen={s.traceOpen} trace={trace.trace} callCount={trace.callCount}
      onResume={s.resumeFight} onLeave={s.leaveFight} onRematch={s.rematch} />
  );
}

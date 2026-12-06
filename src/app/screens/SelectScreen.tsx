'use client';

/* Character select: fighter, difficulty, persona, stage, brain training,
 * controls reference and the FIGHT button. */

import { DIFFICULTIES, PERSONAS, DiffKey, PersonaKey } from '@/game/ai';
import { Trainer, TrainState } from '@/game/trainer';
import { CHAR_INFO } from '@/game/moves';
import { FighterId, MatchConfig } from '@/game/types';

const ROSTER: FighterId[] = ['kaito', 'vx9'];

const STAGES: Array<{ id: string; name: string; thumb: string }> = [
  { id: 'stage_finale', name: 'NEON ROOFTOP', thumb: '/game/assets/stages/stage_finale.jpg' },
  { id: 'stage_umbra', name: 'MOONLIT PROMENADE', thumb: '/game/assets/stages/stage_umbra.jpg' },
  { id: 'stage_rooftop', name: 'SATELLITE DECK', thumb: '/game/assets/stages/stage_rooftop.jpg' },
  { id: 'stage_docks', name: 'HARBOR SIX', thumb: '/game/assets/stages/stage_docks.jpg' },
];

const KEY_ROWS: Array<[string, string]> = [
  ['MOVE', 'A / D or Arrow Keys (double-tap = dash)'],
  ['JUMP', 'W / Up'],
  ['CROUCH', 'S / Down'],
  ['LIGHT PUNCH (fast)', 'J'],
  ['MEDIUM PUNCH', 'K'],
  ['HEAVY PUNCH (heavy)', 'L - forward + L = launcher'],
  ['LIGHT KICK (fast)', 'U'],
  ['MEDIUM KICK', 'I'],
  ['HEAVY KICK (heavy)', 'O - knocks down'],
  ['CROUCH ATTACKS (lows)', 'S + J / K / L / U / I / O - S + O = sweep'],
  ['THROW / TECH', 'B (tech with B)'],
  ['DRIVE IMPACT (armored)', 'N (costs 25 drive)'],
  ['DRIVE PARRY', 'M (big reward on perfect timing)'],
  ['DRIVE RUSH', 'Forward + , (costs 25 drive)'],
  ['PAUSE / KERNEL TRACE', 'ESC / F1'],
  ['MUTE', '. (period)'],
];

const PAD_ROWS: Array<[string, string]> = [
  ['MOVE', 'Left Stick / D-Pad (double-tap = dash)'],
  ['JUMP / CROUCH', 'Stick Up / Stick Down'],
  ['LIGHT PUNCH / MEDIUM PUNCH', 'X / Y'],
  ['HEAVY PUNCH', 'RB'],
  ['LIGHT KICK / MEDIUM KICK', 'A / B'],
  ['HEAVY KICK', 'RT'],
  ['THROW / TECH', 'A + X (tech with A + X)'],
  ['LAUNCHER (combo starter)', 'Forward + RB'],
  ['DRIVE IMPACT (armored)', 'LB or RB + RT (costs 25 drive)'],
  ['DRIVE PARRY', 'LT (big reward on perfect timing)'],
  ['DRIVE RUSH', 'Forward + Y + B (costs 25 drive)'],
  ['PAUSE', 'Menu (Start) button'],
  ['RUMBLE', 'On hits and K.O.'],
];

interface BrainInfo {
  entries: number;
  visits: number;
}

interface Props {
  cfg: MatchConfig;
  onPatch: (patch: Partial<MatchConfig>) => void;
  brainInfo: BrainInfo;
  training: TrainState | null;
  onStartTraining: (n: number) => void;
  onStopTraining: () => void;
  onResetBrain: () => void;
  onBack: () => void;
  onFight: () => void;
}

export default function SelectScreen(props: Props) {
  const { cfg, onPatch, onBack, onFight } = props;
  const opp: FighterId = cfg.playerChar === 'kaito' ? 'vx9' : 'kaito';
  return (
    <main className="fixed inset-0 overflow-auto bg-neutral-950">
      <div className="max-w-5xl mx-auto px-6 py-8 flex flex-col gap-8">
        <div className="flex items-center justify-between">
          <h2 className="text-3xl font-black italic tracking-wider text-orange-400">SELECT YOUR FIGHTER</h2>
          <button className="text-neutral-400 hover:text-white font-mono"
            onClick={onBack}>back</button>
        </div>

        <CharacterSelect cfg={cfg} onPatch={onPatch} opp={opp} />
        <DifficultySelect cfg={cfg} onPatch={onPatch} />
        <PersonaSelect cfg={cfg} onPatch={onPatch} />
        <StageSelect cfg={cfg} onPatch={onPatch} />
        <BrainSection {...props} />
        <ControlsSection />

        <button
          className="mx-auto px-14 py-4 text-2xl font-black italic tracking-widest bg-orange-600 hover:bg-orange-500 active:scale-95 transition rounded-lg border-2 border-orange-300/60"
          onClick={onFight}>
          FIGHT
        </button>
      </div>
    </main>
  );
}

function CharacterSelect({ cfg, onPatch, opp }: {
  cfg: MatchConfig; onPatch: Props['onPatch']; opp: FighterId;
}) {
  return (
    <section>
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-stretch gap-4">
        {ROSTER.map((id, i) => (
          <div key={id} className={`contents`}>
            {i === 1 && (
              <div className="flex items-center justify-center">
                <img src="/game/assets/ui/vs_screen.webp" alt="VS" className="w-20 h-20 object-contain" />
              </div>
            )}
            <button
              onClick={() => onPatch({ playerChar: id })}
              className={`p-4 rounded-lg border text-left transition flex gap-4 items-center ${cfg.playerChar === id
                ? 'border-orange-400 bg-orange-950/40 ring-2 ring-orange-400/40'
                : 'border-neutral-700 bg-neutral-900 hover:border-neutral-500'}`}>
              <img
                src={`/game/assets/poses/${id}/${id}_A_idle.webp`}
                alt={CHAR_INFO[id].name}
                className="h-28 object-contain shrink-0"
                style={{ filter: cfg.playerChar === id ? 'drop-shadow(0 0 12px rgba(255,138,42,.5))' : 'none' }} />
              <span>
                <span className="block font-black tracking-wide text-lg" style={{ color: CHAR_INFO[id].color }}>
                  {CHAR_INFO[id].name}
                </span>
                <span className="block text-xs font-mono text-neutral-400 mt-0.5">{CHAR_INFO[id].tag}</span>
                <span className="block text-xs font-mono mt-1 text-neutral-500">
                  {cfg.playerChar === id ? 'YOU' : 'ARBITER (CPU)'}
                </span>
              </span>
            </button>
          </div>
        ))}
      </div>
      <p className="font-mono text-xs text-neutral-500 mt-2">
        your fighter: <span className="text-orange-300">{CHAR_INFO[cfg.playerChar].name}</span>
        {' '}- opponent: <span className="text-cyan-300">{CHAR_INFO[opp].name}</span> (kernel-driven, reads only what is on screen)
      </p>
    </section>
  );
}

function DifficultySelect({ cfg, onPatch }: { cfg: MatchConfig; onPatch: Props['onPatch'] }) {
  return (
    <section>
      <h3 className="font-mono text-cyan-300 mb-3">ARBITER DIFFICULTY (reaction + misread rate)</h3>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {(Object.keys(DIFFICULTIES) as DiffKey[]).map((k) => (
          <button key={k}
            onClick={() => onPatch({ difficulty: k })}
            className={`p-4 rounded-lg border text-left transition ${cfg.difficulty === k
              ? 'border-orange-400 bg-orange-950/40'
              : 'border-neutral-700 bg-neutral-900 hover:border-neutral-500'}`}>
            <div className="font-black tracking-wide">{DIFFICULTIES[k].label}</div>
            <div className="text-xs text-neutral-400 mt-1">{DIFFICULTIES[k].desc}</div>
          </button>
        ))}
      </div>
    </section>
  );
}

function PersonaSelect({ cfg, onPatch }: { cfg: MatchConfig; onPatch: Props['onPatch'] }) {
  return (
    <section>
      <h3 className="font-mono text-cyan-300 mb-3">ARBITER PERSONA (kernel doctrine)</h3>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {(Object.keys(PERSONAS) as PersonaKey[]).map((k) => (
          <button key={k}
            onClick={() => onPatch({ persona: k })}
            className={`p-4 rounded-lg border text-left transition ${cfg.persona === k
              ? 'border-cyan-400 bg-cyan-950/40'
              : 'border-neutral-700 bg-neutral-900 hover:border-neutral-500'}`}>
            <div className="font-black tracking-wide">{PERSONAS[k].label}</div>
            <div className="text-xs text-neutral-400 mt-1">{PERSONAS[k].desc}</div>
          </button>
        ))}
      </div>
    </section>
  );
}

function StageSelect({ cfg, onPatch }: { cfg: MatchConfig; onPatch: Props['onPatch'] }) {
  return (
    <section>
      <h3 className="font-mono text-cyan-300 mb-3">STAGE</h3>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {STAGES.map((s) => (
          <button key={s.id}
            onClick={() => onPatch({ stage: s.id })}
            className={`rounded-lg overflow-hidden border transition ${cfg.stage === s.id
              ? 'border-orange-400 ring-2 ring-orange-400/40'
              : 'border-neutral-700 hover:border-neutral-500'}`}>
            <img src={s.thumb} alt={s.name} className="w-full aspect-video object-cover" />
            <div className="py-2 text-center font-mono text-xs bg-black">{s.name}</div>
          </button>
        ))}
      </div>
    </section>
  );
}

function BrainSection(props: Props) {
  const { brainInfo, training, onStartTraining, onStopTraining, onResetBrain } = props;
  return (
    <section className="rounded-lg border border-neutral-800 bg-black/60 p-4">
      <h3 className="font-mono text-cyan-300 mb-1">ARBITER BRAIN (experience memory)</h3>
      <p className="text-neutral-400 text-xs font-mono mb-3">
        A reward memory layered on the OmniDecide kernel, exactly like the kernel&apos;s
        own odk_brain design: hits landed earn credit, whiffs / blocks / parries cost
        confidence, round results reinforce. Experience shifts the kernel&apos;s ranking
        by weight 0.35 - a nudge, never a takeover. Training runs 100 self-play
        matches headless in about a minute and saves after every match.
      </p>
      <div className="font-mono text-sm text-neutral-300 mb-3">
        <span className="text-cyan-300">{brainInfo.entries}</span> experiences |{" "}
        <span className="text-cyan-300">{brainInfo.visits}</span> recorded outcomes
      </div>
      {training?.running
        ? <TrainingProgress training={training} onStop={onStopTraining} />
        : <TrainingControls brainInfo={brainInfo} training={training}
          onStartTraining={onStartTraining} onResetBrain={onResetBrain} />}
    </section>
  );
}

function TrainingProgress({ training, onStop }: {
  training: TrainState; onStop: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-between font-mono text-sm">
        <span className="text-cyan-300">
          TRAINING MATCH {Math.min(training.match + 1, training.total)}/{training.total}
        </span>
        <span className="text-neutral-300">
          trainee {training.traineeWins} - {training.oppWins} sparring
          {training.draws > 0 ? ` (${training.draws} draws)` : ''}
        </span>
        <button className="text-red-300 hover:text-red-200"
          onClick={onStop}>stop</button>
      </div>
      <div className="h-2 bg-neutral-800 rounded-full overflow-hidden">
        <div className="h-full bg-cyan-500 transition-all"
          style={{ width: `${Math.min(100, ((training.done ? training.total : training.match) / Math.max(1, training.total)) * 100)}%` }} />
      </div>
      <div className="font-mono text-xs text-neutral-500">
        {training.log.slice(-3).join('  |  ') || 'sparring...'}
      </div>
    </div>
  );
}

function TrainingControls({ brainInfo, training, onStartTraining, onResetBrain }: {
  brainInfo: BrainInfo;
  training: TrainState | null;
  onStartTraining: (n: number) => void;
  onResetBrain: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        className="px-6 py-2.5 font-black tracking-wider bg-cyan-700 hover:bg-cyan-600 active:scale-95 transition rounded"
        onClick={() => onStartTraining(100)}>
        TRAIN 100 MATCHES
      </button>
      <button
        className="px-4 py-2 font-mono text-sm bg-neutral-800 hover:bg-neutral-700 rounded"
        onClick={() => onStartTraining(20)}>
        quick: 20
      </button>
      {brainInfo.entries > 0 && (
        <button
          className="px-4 py-2 font-mono text-sm text-red-300 bg-neutral-900 border border-red-900/60 hover:border-red-500 rounded"
          onClick={onResetBrain}>
          reset brain
        </button>
      )}
      {training?.done && (
        <span className="font-mono text-sm text-emerald-300">
          session {training.traineeWins}-{training.oppWins}
          {training.draws > 0 ? ` (${training.draws} draws)` : ''} - brain saved
        </span>
      )}
    </div>
  );
}

function ControlsSection() {
  return (
    <section className="rounded-lg border border-neutral-800 bg-black/60 p-4">
      <h3 className="font-mono text-cyan-300 mb-3">CONTROLS - KEYBOARD</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-1 font-mono text-sm">
        {KEY_ROWS.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 border-b border-neutral-800/60 py-1">
            <span className="text-orange-300">{k}</span>
            <span className="text-neutral-300 text-right">{v}</span>
          </div>
        ))}
      </div>
      <h3 className="font-mono text-cyan-300 mt-5 mb-3">CONTROLS - XBOX GAMEPAD (standard mapping)</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-1 font-mono text-sm">
        {PAD_ROWS.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 border-b border-neutral-800/60 py-1">
            <span className="text-emerald-300">{k}</span>
            <span className="text-neutral-300 text-right">{v}</span>
          </div>
        ))}
      </div>
      <p className="text-neutral-500 text-xs mt-3 font-mono">
        Six buttons, classic rules: punches (J K L) are fast chains, kicks (U I O) hit
        harder and reach further - light is quick, heavy is slow and hurts. The Drive
        gauge powers Impact (armor), Parry (reversal) and Rush (pressure). It regenerates when you are calm.
      </p>
    </section>
  );
}

/*
 * VX-9 "Arbiter" AI - driven by the OmniDecide WASM kernel.
 *
 * Iron rule: the AI NEVER reads the player's input buffer. It observes only
 * what is visible on screen: the game state snapshot and the stream of
 * visible events (attacks thrown, blocks, whiffs, techs, dashes, knockdowns).
 *
 * Pipeline every decision tick:
 *   1. PROFILE  - maintain a habit model from observed player actions
 *   2. DESCRIBE - serialize situation + habits into ASCII text
 *   3. DECIDE   - kernel.evaluateChoice(instruction, options, context)
 *   4. EXECUTE  - translate the chosen action into virtual controller input
 */
import { Cmd, emptyCmd, GameEvent, Who } from './types';
import { Snapshot } from './engine';
import { KernelBridge } from './kernelClient';
import { ExperienceBrain } from './brain';

export type DiffKey = 'rookie' | 'veteran' | 'master';
export type PersonaKey = 'rushdown' | 'counter' | 'adaptive';

export interface DifficultyCfg {
  label: string;
  desc: string;
  interval: number;      // frames between decisions = reaction time
  noise: number;         // chance of misreading the kernel's call
  combo: number;         // max combo follow-ups it will attempt
}

export const DIFFICULTIES: Record<DiffKey, DifficultyCfg> = {
  rookie: {
    label: 'ROOKIE PROTOCOL', interval: 30, noise: 0.35, combo: 1,
    desc: 'Slow reads, frequent mispredictions. 500ms reaction.',
  },
  veteran: {
    label: 'VETERAN PROTOCOL', interval: 20, noise: 0.15, combo: 2,
    desc: 'Solid reads, real punishes. 333ms reaction.',
  },
  master: {
    label: 'MASTER PROTOCOL', interval: 13, noise: 0.04, combo: 3,
    desc: 'Near-instant reads, brutal punishes. 217ms reaction.',
  },
};

export interface PersonaCfg {
  label: string;
  doctrine: string;
  desc: string;
}

export const PERSONAS: Record<PersonaKey, PersonaCfg> = {
  rushdown: {
    label: 'RELENTLESS RUSHDOWN',
    doctrine: 'Hunt the opponent down. Deny them space, close gaps fast, '+
      'apply constant pressure, throw when they turtle. Aggression is your armor.',
    desc: 'Hunts you down and never stops pressuring.',
  },
  counter: {
    label: 'COUNTER ZONER',
    doctrine: 'Hold your ground. Control space, block deliberately, '+
      'punish every whiff and every bad habit. Patience is your weapon; '+
      'never take reckless risks.',
    desc: 'Waits, reads you, and punishes every mistake.',
  },
  adaptive: {
    label: 'ADAPTIVE DUELIST',
    doctrine: 'Mirror and exploit. Match the opponent\'s energy: press when '+
      'they are passive, turtle when they are reckless, and always target '+
      'their most repeated habit.',
    desc: 'Evolves with you every round.',
  },
};

type Band = 'close' | 'mid' | 'far';
type AtkClass = 'light' | 'med' | 'heavy' | 'low' | 'throw' | 'air' | 'impact';

interface HabitModel {
  observed: number;
  openers: Record<Band, Record<AtkClass, number>>;
  lows: number;
  afterBlock: { attack: number; retreat: number; jump: number; none: number };
  onWake: { attack: number; throw: number; jump: number; wait: number };
  techs: number;
  thrownToThem: number;
  jumps: number[];
  attacks: number[];          // timestamps of player attacks (rolling window)
  landedOnAI: number[];
  recentTokens: string[];
}

function newHabits(): HabitModel {
  return {
    observed: 0,
    openers: {
      close: { light: 0, med: 0, heavy: 0, low: 0, throw: 0, air: 0, impact: 0 },
      mid: { light: 0, med: 0, heavy: 0, low: 0, throw: 0, air: 0, impact: 0 },
      far: { light: 0, med: 0, heavy: 0, low: 0, throw: 0, air: 0, impact: 0 },
    },
    lows: 0,
    afterBlock: { attack: 0, retreat: 0, jump: 0, none: 0 },
    onWake: { attack: 0, throw: 0, jump: 0, wait: 0 },
    techs: 0,
    thrownToThem: 0,
    jumps: [],
    attacks: [],
    landedOnAI: [],
    recentTokens: [],
  };
}

interface PlanStep {
  cmd?: Partial<Cmd>;
  frames?: number;
  until?: Band;
  timeout?: number;
}

export interface AIStatus {
  lastKind: string;
  lastChoice: string;
  confidence: number;
  decisions: number;
  kernelOk: boolean;
}

const bandOf = (d: number): Band => (d < 150 ? 'close' : d < 330 ? 'mid' : 'far');

/* move-id -> attack class (air_* ids resolve by prefix) */
const CLASS_BY_MOVE: Record<string, AtkClass> = {
  lp: 'light', lk: 'light',
  mp: 'med', mk: 'med', cr_mp: 'med',
  hp: 'heavy', hk: 'heavy', cr_hp: 'heavy', launcher: 'heavy',
  cr_lp: 'low', cr_lk: 'low', cr_mk: 'low', cr_hk: 'low',
  throw: 'throw',
};

function classOf(moveId: string): AtkClass {
  if (moveId.startsWith('air_')) return 'air';
  return CLASS_BY_MOVE[moveId] ?? 'impact';
}

interface DecisionCredit { kind: string; option: string; born: number; }

/* ---------------- EXECUTE: choice -> virtual input scripts ----------------
 *
 * Every kernel choice maps to a short scripted input sequence. Recipes are
 * grouped by decision kind; each receives the current spatial context.
 * Frames are exact - the E2E suite asserts several of these timings. */

interface PlanCtx {
  toward: 'left' | 'right';
  away: 'left' | 'right';
  fwd: Partial<Cmd>;            // hold toward the player
  back: Partial<Cmd>;           // hold away from the player
  block: Partial<Cmd>;          // hold away (guard)
  blockLow: Partial<Cmd>;       // hold away + down (low guard)
  S: (cmd: Partial<Cmd>, frames?: number, until?: Band, timeout?: number) => PlanStep;
}

type Recipe = (x: PlanCtx) => PlanStep[];

const NEUTRAL_PLANS: Record<string, Recipe> = {
  hold_ground_block: (x) => [x.S(x.block, 26)],
  hold_block_low: (x) => [x.S(x.blockLow, 26)],
  walk_approach: (x) => [x.S(x.fwd, undefined, 'close', 40)],
  walk_retreat: (x) => [x.S(x.back, 20)],
  dash_in: (x) => [x.S({ [x.toward]: true }, 1), x.S({}, 3), x.S(x.fwd, 1), x.S(x.fwd, 16)],
  poke_light: (x) => [x.S(x.fwd, undefined, 'close', 36), x.S({ ...x.fwd, lp: true }, 2), x.S(x.block, 14)],
  poke_low: (x) => [x.S(x.fwd, undefined, 'close', 36), x.S({ down: true, lk: true }, 2), x.S(x.blockLow, 16)],
  poke_mid: (x) => [x.S(x.fwd, undefined, 'close', 40), x.S({ ...x.fwd, mk: true }, 2), x.S(x.block, 16)],
  kick_chain: (x) => [x.S(x.fwd, undefined, 'close', 36), x.S({ ...x.fwd, lk: true }, 2), x.S({}, 5),
    x.S({ mk: true }, 2), x.S(x.block, 16)],
  heavy_swing: (x) => [x.S(x.fwd, undefined, 'close', 44), x.S({ ...x.fwd, hp: true }, 2), x.S(x.block, 20)],
  heavy_kick_swing: (x) => [x.S(x.fwd, undefined, 'close', 44), x.S({ ...x.fwd, hk: true }, 2), x.S(x.blockLow, 22)],
  sweep_knockdown: (x) => [x.S(x.fwd, undefined, 'close', 40), x.S({ down: true, hk: true }, 2), x.S(x.blockLow, 18)],
  bait_throw_walk: (x) => [x.S(x.back, 8), x.S(x.fwd, undefined, 'close', 14), x.S(x.block, 16)],
  jump_in: (x) => [x.S({ ...x.fwd, up: true }, 2), x.S(x.fwd, 12), x.S({ ...x.fwd, mp: true }, 3), x.S(x.block, 22)],
  drive_rush_in: (x) => [x.S({ ...x.fwd, rush: true }, 2), x.S(x.fwd, 22), x.S({ ...x.fwd, mp: true }, 2), x.S(x.block, 12)],
  drive_impact: (x) => [x.S({ impact: true }, 2), x.S(x.block, 34)],
};

const OFFENSE_PLANS: Record<string, Recipe> = {
  continue_light: (x) => [x.S({ lp: true }, 2), x.S({}, 5), x.S({ lp: true }, 2), x.S(x.block, 12)],
  continue_low: (x) => [x.S({ down: true, lk: true }, 2), x.S({}, 5), x.S({ down: true, lk: true }, 2), x.S(x.blockLow, 14)],
  continue_kick: (x) => [x.S({ mp: true }, 2), x.S({}, 5), x.S({ mk: true }, 2), x.S(x.block, 14)],
  throw_attempt: (x) => [x.S(x.fwd, undefined, 'close', 18), x.S({ throw: true }, 2), x.S(x.block, 12)],
  frame_trap_mid: (x) => [x.S({}, 8), x.S({ mp: true }, 2), x.S(x.block, 16)],
  drive_rush_pressure: (x) => [x.S({ ...x.fwd, rush: true }, 2), x.S(x.fwd, 22), x.S({ lp: true }, 2), x.S(x.block, 14)],
  backdash_reset: (x) => [x.S({ [x.away]: true }, 1), x.S({}, 3), x.S({ [x.away]: true }, 1), x.S(x.back, 10)],
  stop_and_block: (x) => [x.S(x.block, 24)],
};

const PUNISH_PLANS: Record<string, Recipe> = {
  punish_heavy: (x) => [x.S(x.fwd, undefined, 'close', 24), x.S({ hp: true }, 2), x.S({ ...x.fwd, mp: true }, 2), x.S(x.block, 18)],
  punish_hk: (x) => [x.S(x.fwd, undefined, 'close', 24), x.S({ hk: true }, 2), x.S(x.block, 22)],
  punish_sweep: (x) => [x.S(x.fwd, undefined, 'close', 22), x.S({ down: true, hk: true }, 2), x.S(x.blockLow, 20)],
  punish_launcher: (x) => [x.S(x.fwd, undefined, 'close', 22), x.S({ ...x.fwd, hp: true }, 2), x.S({}, 8),
    x.S({ mp: true }, 2), x.S({}, 6), x.S({ hp: true }, 2), x.S(x.block, 20)],
  punish_throw: (x) => [x.S(x.fwd, undefined, 'close', 14), x.S({ throw: true }, 2), x.S({}, 10)],
  punish_drive_impact: (x) => [x.S({ impact: true }, 2), x.S(x.block, 34)],
  safe_poke: (x) => [x.S({ ...x.fwd, lp: true }, 2), x.S(x.block, 18)],
};

const ANTIAIR_PLANS: Record<string, Recipe> = {
  anti_air_launcher: (x) => [x.S({ ...x.fwd, hp: true }, 2), x.S({}, 10), x.S({ mp: true }, 2), x.S(x.block, 20)],
  anti_air_heavy: (x) => [x.S({ hp: true }, 2), x.S(x.block, 20)],
  block_low: (x) => [x.S(x.blockLow, 28)],
  block_stand: (x) => [x.S(x.block, 28)],
  backdash_escape: (x) => [x.S({ [x.away]: true }, 1), x.S({}, 3), x.S({ [x.away]: true }, 1), x.S(x.back, 12)],
  drive_impact_aa: (x) => [x.S({ impact: true }, 2), x.S(x.block, 34)],
};

const WAKEUP_PLANS: Record<string, Recipe> = {
  wake_block_low: (x) => [x.S(x.blockLow, 30)],
  wake_block_high: (x) => [x.S(x.block, 30)],
  wake_throw_tech: (x) => [x.S({ throw: true }, 2), x.S({}, 6), x.S({ throw: true }, 2), x.S({}, 6), x.S(x.blockLow, 12)],
  wake_revenge_jab: (x) => [x.S({ lp: true }, 2), x.S({}, 6), x.S({ lp: true }, 2), x.S(x.block, 12)],
  wake_jump_escape: (x) => [x.S({ ...x.back, up: true }, 2), x.S(x.back, 28)],
  wake_backdash: (x) => [x.S({ [x.away]: true }, 1), x.S({}, 3), x.S({ [x.away]: true }, 1), x.S(x.back, 14)],
};

const JUGGLE_PLANS: Record<string, Recipe> = {
  juggle_medium: (x) => [x.S({}, 9), x.S({ mp: true }, 2), x.S({}, 7), x.S({ hp: true }, 2), x.S(x.block, 18)],
  juggle_heavy: (x) => [x.S({}, 11), x.S({ hp: true }, 2), x.S(x.block, 20)],
  drive_rush_extend: (x) => [x.S({ ...x.fwd, rush: true }, 2), x.S(x.fwd, 18), x.S({ mp: true }, 2), x.S({}, 6), x.S({ hp: true }, 2), x.S(x.block, 18)],
  reset_to_block: (x) => [x.S(x.block, 24)],
};

const PLAN_RECIPES: Record<string, Recipe> = {
  ...NEUTRAL_PLANS, ...OFFENSE_PLANS, ...PUNISH_PLANS,
  ...ANTIAIR_PLANS, ...WAKEUP_PLANS, ...JUGGLE_PLANS,
};

/** Damage-scaled reward magnitude for landing/taking a hit, in [0.3, 1]. */
function hitReward(dmg: number): number {
  return Math.max(0.3, Math.min(1.0, dmg / 120));
}

export class ArbiterAI {
  private bridge: KernelBridge;
  private diff: DifficultyCfg;
  private persona: PersonaCfg;
  private brain: ExperienceBrain | null;
  private selfIdx: Who;          // which fighter this AI drives (default 1)
  private oppIdx: Who;
  /** when false, outcomes are not recorded into the brain (A/B evaluation) */
  learning = true;
  private habits = newHabits();
  private plan: PlanStep[] = [];
  private planFrame = 0;
  private stepTimeout = 0;
  private nextDecision = 40;
  private prevOppState = 'idle';
  private watchAfterBlock = -1;   // frame until which we watch player after blockstun
  private watchAfterBlockSeen = false;
  private watchWake = -1;
  private watchWakeSeen = false;
  private wakeupDecided = false;
  private downedThisTime = false;
  private recentChoices: string[] = [];
  /** decision awaiting its outcome reward (single credit, expires) */
  private credit: DecisionCredit | null = null;
  /** every decision made this round, for win/loss credit at round end */
  private roundLog: DecisionCredit[] = [];
  status: AIStatus = { lastKind: '-', lastChoice: '-', confidence: 0, decisions: 0, kernelOk: false };

  constructor(bridge: KernelBridge, diff: DifficultyCfg, persona: PersonaCfg,
    brain: ExperienceBrain | null = null, selfIdx: Who = 1) {
    this.bridge = bridge;
    this.diff = diff;
    this.persona = persona;
    this.brain = brain;
    this.selfIdx = selfIdx;
    this.oppIdx = (selfIdx === 0 ? 1 : 0) as Who;
  }

  /* ---------------- 1. PROFILE ---------------- */

  observe(snap: Snapshot, events: GameEvent[]): void {
    this.frameAdvance(snap);
    const f = this.frame();

    this.profileOpenings(events, f);
    this.countThrowsLanded(events);
    this.outcomeRewards(events, f);
    this.watchWindows(snap, f);
    this.decayHabits(f);

    this.prevOppState = snap.opp.state;
  }

  /** habit profiling from visible opponent actions; token order = event order */
  private profileOpenings(events: GameEvent[], f: number): void {
    for (const ev of events) {
      switch (ev.t) {
        case 'attack_start': this.onOppOpening(ev, f); break;
        case 'blocked': this.onOppBlockedMe(ev, f); break;
        case 'hit': this.onOppHit(ev, f); break;
        case 'tech': this.onOppTech(ev, f); break;
        case 'jump': this.onOppJump(ev, f); break;
        case 'dash': this.onOppDash(ev, f); break;
        case 'wakeup': this.onOppWakeup(ev, f); break;
        case 'knockdown': this.onOppKnockdown(ev, f); break;
        case 'attack_whiff': this.onOppWhiff(ev, f); break;
      }
    }
  }

  private onOppOpening(ev: GameEvent & { t: 'attack_start' }, f: number): void {
    if (ev.who !== this.oppIdx) return;
    const band = bandOf(ev.dist);
    const cls = classOf(ev.move.id);
    this.habits.openers[band][cls]++;
    this.habits.observed++;
    if (cls === 'low') this.habits.lows++;
    this.habits.attacks.push(f);
    this.habits.recentTokens.push(`P:atk:${cls}:${band}:started`);
  }

  private onOppBlockedMe(ev: GameEvent & { t: 'blocked' }, f: number): void {
    if (ev.who !== this.oppIdx) return;
    // they blocked my attack - start watching what they do next
    this.watchAfterBlock = f + 14;
    this.watchAfterBlockSeen = false;
    this.habits.recentTokens.push('P:blocked');
  }

  private onOppHit(ev: GameEvent & { t: 'hit' }, f: number): void {
    if (ev.who === this.selfIdx) {
      this.habits.landedOnAI.push(f);
      this.habits.recentTokens.push(`P:hit:${ev.move.id}:${ev.dmg}`);
    } else if (ev.who === this.oppIdx) {
      this.habits.recentTokens.push('P:took_hit');
    }
  }

  private onOppTech(ev: GameEvent & { t: 'tech' }, f: number): void {
    if (ev.who !== this.oppIdx) return;
    this.habits.techs++;
    this.habits.recentTokens.push('P:throw_tech');
  }

  private onOppJump(ev: GameEvent & { t: 'jump' }, f: number): void {
    if (ev.who !== this.oppIdx) return;
    this.habits.jumps.push(f);
    this.habits.recentTokens.push('P:jump');
  }

  private onOppDash(ev: GameEvent & { t: 'dash' }, f: number): void {
    if (ev.who !== this.oppIdx) return;
    this.habits.recentTokens.push(ev.back ? 'P:backdash' : 'P:dash_fwd');
  }

  private onOppWakeup(ev: GameEvent & { t: 'wakeup' }, f: number): void {
    if (ev.who !== this.oppIdx) return;
    this.watchWake = f + 22;
    this.watchWakeSeen = false;
  }

  private onOppKnockdown(ev: GameEvent & { t: 'knockdown' }, f: number): void {
    if (ev.who !== this.oppIdx) return;
    this.habits.recentTokens.push('P:knocked_down');
  }

  private onOppWhiff(ev: GameEvent & { t: 'attack_whiff' }, f: number): void {
    if (ev.who !== this.oppIdx) return;
    this.habits.recentTokens.push(`P:whiff:${ev.move.id}`);
  }

  /** throws that actually landed on the opponent */
  private countThrowsLanded(events: GameEvent[]): void {
    for (const ev of events) {
      if (ev.t === 'hit' && ev.who === this.oppIdx && ev.move.id === 'throw') {
        this.habits.thrownToThem++;
      }
    }
  }

  /** visible consequences credit or punish the decision awaiting its outcome */
  private outcomeRewards(events: GameEvent[], f: number): void {
    for (const ev of events) {
      if (ev.t === 'blocked' && ev.who === this.oppIdx) {
        this.rewardDecision(-0.15, f);          // offense did not pay off
      } else if (ev.t === 'hit' && ev.who === this.selfIdx) {
        this.rewardDecision(-hitReward(ev.dmg), f);
      } else if (ev.t === 'hit' && ev.who === this.oppIdx) {
        this.rewardDecision(hitReward(ev.dmg), f);
      } else if (ev.t === 'tech' && ev.who === this.oppIdx) {
        this.rewardDecision(-0.5, f);           // throw was read
      } else if (ev.t === 'parried' && ev.who === this.oppIdx) {
        this.rewardDecision(-0.7, f);           // attack was parried - bad choice
      } else if (ev.t === 'attack_whiff' && ev.who === this.selfIdx) {
        this.rewardDecision(-0.35, f);          // whiffed - risky and fruitless
      }
    }
  }

  /** what does the player do after blocking me, and while I am on the floor */
  private watchWindows(snap: Snapshot, f: number): void {
    this.watchAfterMyBlock(snap, f);
    this.watchMyWakeup(snap, f);
  }

  private watchAfterMyBlock(snap: Snapshot, f: number): void {
    if (this.watchAfterBlock <= 0) return;
    const opp = snap.opp;
    if (f <= this.watchAfterBlock) {
      if (!this.watchAfterBlockSeen) {
        if (opp.state === 'attack') { this.habits.afterBlock.attack++; this.watchAfterBlockSeen = true; }
        else if (opp.state === 'walk' || opp.state === 'dash' || opp.state === 'backdash') {
          this.habits.afterBlock.retreat++; this.watchAfterBlockSeen = true;
        }
      }
    } else {
      if (!this.watchAfterBlockSeen) this.habits.afterBlock.none++;
      this.watchAfterBlock = -1;
    }
  }

  private watchMyWakeup(snap: Snapshot, f: number): void {
    if (this.watchWake <= 0) return;
    if (f <= this.watchWake) {
      if (!this.watchWakeSeen) {
        const opp = snap.opp;
        if (opp.state === 'attack') { this.habits.onWake.attack++; this.watchWakeSeen = true; }
        else if (opp.state === 'jump') { this.habits.onWake.jump++; this.watchWakeSeen = true; }
      }
    } else {
      if (!this.watchWakeSeen) this.habits.onWake.wait++;
      this.watchWake = -1;
    }
  }

  /** keep the rolling habit windows fresh */
  private decayHabits(f: number): void {
    while (this.habits.attacks.length && f - this.habits.attacks[0] > 600) this.habits.attacks.shift();
    while (this.habits.jumps.length && f - this.habits.jumps[0] > 600) this.habits.jumps.shift();
    while (this.habits.landedOnAI.length && f - this.habits.landedOnAI[0] > 600) this.habits.landedOnAI.shift();
    if (this.habits.recentTokens.length > 12) this.habits.recentTokens.splice(0, this.habits.recentTokens.length - 12);
  }

  private frameCounter = 0;
  private frame(): number { return this.frameCounter; }
  private frameAdvance(_s: Snapshot): void { this.frameCounter++; }

  /* ---------------- 2. DESCRIBE ---------------- */

  private describe(snap: Snapshot, kind: string): string {
    const h = this.habits;
    const pct = (n: number, total: number) =>
      total > 0 ? `${Math.round((n / total) * 100)}%` : 'n/a';
    const lines: string[] = [];
    lines.push('SITUATION');
    lines.push(`dist=${bandOf(snap.dist)}(${Math.round(snap.dist)}px) | round ${snap.round} (you ${snap.self.wins} - player ${snap.opp.wins}) | timer ${Math.ceil(snap.timer / 60)}s`);
    lines.push(`YOU ${snap.self.name.toUpperCase()}: hp ${snap.self.hp} drive ${Math.round(snap.self.drive)} | state ${snap.self.state}${snap.self.move ? ':' + snap.self.move + ':' + snap.self.movePhase : ''} | crouch ${snap.self.crouch ? 'yes' : 'no'} | air ${snap.self.airborne ? 'yes' : 'no'} | corner ${snap.selfWallBehind ? 'yes' : 'no'}`);
    lines.push(`PLAYER: hp ${snap.opp.hp} drive ${Math.round(snap.opp.drive)} | state ${snap.opp.state}${snap.opp.move ? ':' + snap.opp.move + ':' + snap.opp.movePhase + ' f' + snap.opp.moveFrame + '/' + snap.opp.moveTotal : ''} | crouch ${snap.opp.crouch ? 'yes' : 'no'} | air ${snap.opp.airborne ? 'yes' : 'no'} | corner ${snap.oppWallBehind ? 'yes' : 'no'}`);
    if (snap.opp.movePhase === 'recovery') {
      lines.push(`FRAME WINDOW: player is recovering for ${snap.opp.moveTotal - snap.opp.moveFrame} more frames (punishable)`);
    }
    lines.push('MOMENTUM');
    lines.push(`player attacks last 10s: ${h.attacks.length} | landed on you: ${h.landedOnAI.length} | player jump-ins: ${h.jumps.length}`);
    lines.push('HABITS (observed from visible actions only)');
    const oc = h.openers.close, om = h.openers.mid;
    const ocTotal = Object.values(oc).reduce((a, b) => a + b, 0);
    const omTotal = Object.values(om).reduce((a, b) => a + b, 0);
    lines.push(`close-range openers: light ${pct(oc.light, ocTotal)} med ${pct(oc.med, ocTotal)} heavy ${pct(oc.heavy, ocTotal)} low ${pct(oc.low, ocTotal)} throw ${pct(oc.throw, ocTotal)}`);
    lines.push(`mid-range openers: med ${pct(om.med, omTotal)} heavy ${pct(om.heavy, omTotal)} low ${pct(om.low, omTotal)}`);
    lines.push(`low attacks: ${pct(h.lows, h.observed)} of all | throw techs: ${h.techs}/${h.thrownToThem} | after being blocked: attack ${pct(h.afterBlock.attack, h.afterBlock.attack + h.afterBlock.retreat + h.afterBlock.none)} back-off ${pct(h.afterBlock.retreat, h.afterBlock.attack + h.afterBlock.retreat + h.afterBlock.none)}`);
    const wTotal = h.onWake.attack + h.onWake.throw + h.onWake.jump + h.onWake.wait;
    lines.push(`on your knockdown: attack ${pct(h.onWake.attack, wTotal)} throw ${pct(h.onWake.throw, wTotal)} jump ${pct(h.onWake.jump, wTotal)} wait ${pct(h.onWake.wait, wTotal)}`);
    lines.push(`RECENT: ${h.recentTokens.slice(-8).join(' | ') || 'none yet'}`);
    lines.push(`YOUR LAST CHOICES: ${this.recentChoices.slice(-5).join(', ') || 'none yet'}`);
    const last3 = this.recentChoices.slice(-3);
    if (last3.length === 3 && last3.every((c) => c === last3[0])) {
      lines.push(`NOTE: you have chosen ${last3[0]} three times in a row - vary your approach to stay unreadable.`);
    }
    lines.push(`DECISION TYPE: ${kind}`);
    return lines.join('\n');
  }

  private instruction(kind: string, snap: Snapshot): string {
    const base = `You are ${snap.self.name}, an adaptive combat android whose mind is the OmniDecide decision kernel. Persona: ${this.persona.label}. ${this.persona.doctrine} You know the frame data exactly: punches are the fastest buttons and chain well, kicks hit harder and reach further, heavies must be spaced or punished, lows must be blocked crouching, overheads standing, throws beat block and must be teched. `;
    const perKind: Record<string, string> = {
      neutral: 'NEUTRAL: no one has advantage. Choose the best immediate action: control space, respect the opponent\'s habits, do not repeat yourself. If you keep repeating one choice or the situation is static, pick a different option.',
      offense: 'OFFENSE: the player is in blockstun, you have frame advantage. Choose how to continue pressure: strikes, lows, throws or a reset.',
      punish: 'PUNISH: the player is stuck in attack recovery or stagger and reachable. Maximize damage with the best punishable option within the window.',
      antiair: 'ANTI-AIR: the player is airborne and approaching. Choose the best response to deny the jump-in.',
      wakeup: 'WAKEUP: you are knocked down about to rise. The player is waiting nearby. Choose the option that best escapes or counters their wake-up pressure based on their habits.',
      juggle: 'JUGGLE: you launched the player into the air. Choose the follow-up to extend the combo without dropping it.',
    };
    return base + (perKind[kind] ?? perKind.neutral) + ' Pick exactly one option.';
  }

  /* ---------------- 3. DECIDE ---------------- */

  private optionsFor(snap: Snapshot, kind: string): string[] {
    const drive = snap.self.drive;
    const dist = snap.dist;
    const close = dist < 190;
    const near = dist < 340;
    switch (kind) {
      case 'offense':
        return [
          'continue_light', 'continue_low', 'continue_kick', 'throw_attempt',
          ...(drive >= 25 ? ['drive_rush_pressure'] : []),
          ...(near ? ['frame_trap_mid'] : []),
          'backdash_reset', 'stop_and_block',
        ];
      case 'punish':
        return [
          'punish_heavy', 'punish_hk', 'punish_sweep', 'punish_launcher',
          ...(close ? ['punish_throw'] : []),
          ...(drive >= 25 ? ['punish_drive_impact'] : []),
          'safe_poke',
        ];
      case 'antiair':
        return [
          'anti_air_launcher', 'anti_air_heavy', 'block_low', 'block_stand',
          ...(drive >= 25 ? ['drive_impact_aa'] : []),
          'backdash_escape',
        ];
      case 'wakeup':
        return [
          'wake_block_low', 'wake_block_high', 'wake_throw_tech',
          'wake_revenge_jab', 'wake_jump_escape', 'wake_backdash',
        ];
      case 'juggle':
        return ['juggle_medium', 'juggle_heavy', ...(drive >= 25 ? ['drive_rush_extend'] : []), 'reset_to_block'];
      case 'neutral':
      default:
        return [
          'hold_ground_block', 'hold_block_low', 'walk_approach', 'walk_retreat',
          'dash_in', 'poke_light', 'poke_low', 'poke_mid', 'kick_chain',
          'heavy_swing', 'heavy_kick_swing',
          'sweep_knockdown', 'bait_throw_walk',
          ...(drive >= 25 ? ['drive_rush_in', 'drive_impact'] : []),
          ...(snap.opp.hp < 260 || snap.self.hp < 200 ? ['jump_in'] : []),
        ];
    }
  }

  private decideKind(snap: Snapshot): string {
    if (snap.self.state === 'knockdown' || snap.self.state === 'thrown') {
      return this.decideDownedKind(snap);
    }
    if (this.downedThisTime && snap.self.state !== 'knockdown') this.downedThisTime = false;
    return this.decideStandingKind(snap);
  }

  /** wake-up vs hold while downed: one wakeup call per knockdown */
  private decideDownedKind(snap: Snapshot): string {
    const self = snap.self;
    if (!this.wakeupDecided && self.stateT < 40) {
      this.downedThisTime = true;
      return 'wakeup';
    }
    return 'wait_down';
  }

  /** standing situations: antiair, punish, pressure offense, juggle, neutral */
  private decideStandingKind(snap: Snapshot): string {
    const self = snap.self, opp = snap.opp;
    if (opp.airborne && snap.dist < 430) return 'antiair';
    const oppRecovery = opp.movePhase === 'recovery' ? opp.moveTotal - opp.moveFrame : -1;
    if ((oppRecovery >= 4 && snap.dist < 380) || opp.state === 'stagger') return 'punish';
    if (opp.state === 'blockstun' && self.state !== 'attack') return 'offense';
    if (opp.airborne && self.move === 'Rising Fang') return 'antiair';
    if (opp.state === 'hitstun' && opp.airborne && opp.juggle > 0) return 'juggle';
    return 'neutral';
  }

  /* ---------------- 4. EXECUTE ---------------- */

  /** plan scripts for every kernel choice, grouped by decision kind */
  private planFor(choice: string, snap: Snapshot): PlanStep[] {
    const toward = snap.opp.x > snap.self.x ? 'right' : 'left';
    const x: PlanCtx = {
      toward,
      away: toward === 'right' ? 'left' : 'right',
      fwd: toward === 'right' ? { right: true } : { left: true },
      back: toward === 'right' ? { left: true } : { right: true },
      block: {}, blockLow: {},
      S: (cmd: Partial<Cmd>, frames?: number, until?: Band, timeout?: number): PlanStep =>
        ({ cmd, frames, until, timeout }),
    };
    x.block = x.back;
    x.blockLow = { ...x.back, down: true };
    const recipe = PLAN_RECIPES[choice];
    return recipe ? recipe(x) : [x.S(x.block, 20)];
  }

  /* ---------------- per-frame interface ---------------- */

  private frameNum = 0;

  command(snap: Snapshot, events: GameEvent[]): Cmd {
    this.observe(snap, events);
    this.frameNum = snap.frame;

    const held = this.advancePlan(snap);
    if (held) return held;
    this.stepTimeout = 0;

    // decision cadence
    if (this.frameNum < this.nextDecision) return emptyCmd();
    return this.decide(snap);
  }

  /** run the active plan step, if any; returns the held input */
  private advancePlan(snap: Snapshot): Cmd | null {
    if (this.plan.length === 0) return null;
    const step = this.plan[0];
    const held = Object.assign(emptyCmd(), step.cmd ?? {});
    // advance step
    if (step.frames !== undefined) {
      step.frames--;
      if (step.frames <= 0) this.plan.shift();
    } else if (step.until) {
      this.stepTimeout++;
      const band = bandOf(snap.dist);
      if (band === step.until || this.stepTimeout > (step.timeout ?? 40)) {
        this.plan.shift();
        this.stepTimeout = 0;
      }
    }
    return held;
  }

  /** one kernel decision: DESCRIBE -> DECIDE -> EXECUTE */
  private decide(snap: Snapshot): Cmd {
    const f = this.frameNum;
    this.nextDecision = f + this.diff.interval + ((f * 7) % 5);

    const kind = this.decideKind(snap);
    if (kind === 'wait_down') return emptyCmd();
    if (kind === 'wakeup') this.wakeupDecided = true;
    if (snap.self.state !== 'knockdown' && snap.self.state !== 'thrown') this.wakeupDecided = false;

    const options = this.optionsFor(snap, kind);
    // keep the decision fresh: the kernel must re-rank among actions it has
    // not just taken (orchestration stays ours, the ranking stays the kernel's)
    const recent = new Set(this.recentChoices.slice(-2));
    let live = options.filter((o) => !recent.has(o));
    if (live.length < 5) live = options;
    const context = this.describe(snap, kind);
    const instruction = this.instruction(kind, snap);
    const { choice, call } = this.bridge.choose(kind, instruction, live, context, f, this.brain);

    let executed = choice ?? this.heuristic(snap, kind, live);
    if (Math.random() < this.diff.noise) {
      executed = live[Math.floor(Math.random() * live.length)];
    }
    this.recentChoices.push(executed);
    if (this.recentChoices.length > 6) this.recentChoices.shift();

    // open an outcome credit for this decision; the reward lands when a
    // visible consequence (hit/block/whiff/tech/parry) resolves it
    if (this.brain) {
      this.credit = { kind, option: executed, born: f };
      this.roundLog.push({ kind, option: executed, born: f });
      if (this.roundLog.length > 60) this.roundLog.shift();
    }

    this.status.lastKind = kind;
    this.status.lastChoice = executed;
    this.status.confidence = call.confidence;
    this.status.decisions++;
    this.status.kernelOk = call.ok && choice !== null;

    this.plan = this.planFor(executed, snap);
    return emptyCmd();
  }

  /**
   * Credit (or punish) the decision currently awaiting its outcome. One
   * decision consumes one reward; stale credits expire after 150 frames.
   */
  private rewardDecision(reward: number, f: number): void {
    if (!this.brain || !this.learning || !this.credit) return;
    if (f - this.credit.born > 150) { this.credit = null; return; }
    this.brain.record(this.credit.kind, this.credit.option, reward);
    this.credit = null;
  }

  /** Round ended: credit every choice made this round with the outcome. */
  creditRound(won: boolean): void {
    if (this.brain && this.learning) {
      const r = won ? 0.3 : -0.3;
      for (const c of this.roundLog) this.brain.record(c.kind, c.option, r);
    }
    this.roundLog = [];
    this.credit = null;
  }

  /* fallback when the kernel is unavailable: habit-driven heuristic */
  private heuristic(snap: Snapshot, kind: string, options: string[]): string {
    const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)];
    switch (kind) {
      case 'antiair': return 'anti_air_heavy';
      case 'punish': return 'punish_heavy';
      case 'offense': return 'continue_low';
      case 'wakeup': return 'wake_block_low';
      case 'juggle': return 'juggle_medium';
      default:
        return pick(options.filter((o) => o.startsWith('poke') || o === 'walk_approach'
          || o === 'hold_block_low' || o === 'sweep_knockdown'));
    }
  }

  resetMatch(): void {
    this.habits = newHabits();
    this.plan = [];
    this.nextDecision = 40;
    this.wakeupDecided = false;
    this.downedThisTime = false;
    this.recentChoices = [];
    this.credit = null;
    this.roundLog = [];
  }

  habitSummary(): string {
    const h = this.habits;
    const oc = h.openers.close;
    const total = Object.values(oc).reduce((a, b) => a + b, 0);
    return `observed ${h.observed} actions | close openers: L${oc.light} M${oc.med} H${oc.heavy} LOW${oc.low} T${oc.throw}` +
      ` (n=${total}) | lows ${h.lows} | techs ${h.techs} | jumps10s ${h.jumps.length}`;
  }
}


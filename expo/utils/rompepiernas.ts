import { FitnessLevel, WorkoutInterval } from '@/types/workout';

/**
 * Modo "Rompepiernas": sesiones de contraste maximo.
 *
 * A diferencia del resto de generadores, aqui NO se aplica:
 *  - el suavizado ERG (saltos de +-20% FTP y tramos de >= 90 s),
 *  - las bandas por objetivo (GOAL_BANDS), que obligan a quedarse en una zona.
 *
 * La parte principal mezcla zonas en la misma sesion (Z2 flotante, umbral,
 * VO2, anaerobico y sprint) y cambia la profundidad y la duracion de las
 * recuperaciones: a veces casi no hay descanso (20 s al 40%), a veces se
 * "recupera" en Z2 (60-65%) y a veces hay un pozo largo de 2-3 min.
 *
 * Es determinista para una misma semana y estilo (se puede testear y repetir),
 * pero cambia de una semana a otra.
 */

export type RompepiernasStyle = 'Mixto' | 'Surges' | 'Sprints' | 'Over/Under';

export const ROMPEPIERNAS_STYLES: RompepiernasStyle[] = ['Mixto', 'Surges', 'Sprints', 'Over/Under'];

/** Duracion minima de un tramo: lo bastante corto para sprints de 15 s. */
export const ROMPEPIERNAS_MIN_SECONDS = 15;
const MAX_POWER = 175;
const MIN_POWER = 40;

type BlockKind = 'surge' | 'sprint' | 'cliff' | 'overunder' | 'vo2' | 'tempoKicks' | 'threshold';
type RecoveryKind = 'flush' | 'float' | 'standard' | 'deep';

/** PRNG pequeno y determinista (mulberry32). */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length) % items.length];
}

function styleSeed(style: RompepiernasStyle): number {
  return ROMPEPIERNAS_STYLES.indexOf(style) + 1;
}

/** Desplazamiento de potencia de trabajo segun nivel (las recuperaciones no cambian). */
function levelShift(level: FitnessLevel): number {
  if (level === 'Beginner') return -10;
  if (level === 'Advanced') return 5;
  return 0;
}

function work(seconds: number, power: number, shift: number, extra?: Partial<WorkoutInterval>): WorkoutInterval {
  return {
    type: 'interval',
    duration_seconds: seconds,
    power_percent_ftp: Math.max(MIN_POWER, Math.min(MAX_POWER, Math.round(power + shift))),
    ...extra,
  };
}

function rest(seconds: number, power: number): WorkoutInterval {
  return {
    type: 'recovery',
    duration_seconds: seconds,
    power_percent_ftp: Math.max(MIN_POWER, Math.round(power)),
    cadence_rpm_target: 85,
    posture_cue: 'seated',
  };
}

function buildRecovery(kind: RecoveryKind, rng: () => number): WorkoutInterval {
  if (kind === 'flush') {
    // Casi sin descanso: caida brutal y vuelta a empezar.
    return rest(20 + Math.round(rng() * 2) * 5, 40);
  }
  if (kind === 'float') {
    // "Recuperar" en Z2: las piernas no descansan del todo.
    return rest(45 + Math.round(rng() * 3) * 5, 60 + Math.round(rng() * 5));
  }
  if (kind === 'deep') {
    return rest(120 + Math.round(rng() * 4) * 15, 40 + Math.round(rng() * 5));
  }
  return rest(75 + Math.round(rng() * 3) * 15, 48 + Math.round(rng() * 6));
}

/** Bloques de trabajo. Ningun par de tramos de trabajo seguidos dura >= 120 s,
 *  para que la normalizacion posterior no meta pausas dentro del bloque. */
function buildBlock(kind: BlockKind, shift: number, rng: () => number): WorkoutInterval[] {
  switch (kind) {
    case 'surge': {
      // Arreon a 150% y caida directa al 45%.
      const reps = 2 + Math.floor(rng() * 2);
      const out: WorkoutInterval[] = [];
      for (let i = 0; i < reps; i += 1) {
        out.push(work(30 + Math.round(rng() * 3) * 5, 150, shift, { cadence_rpm_target: 100, posture_cue: 'standing' }));
        if (i < reps - 1) out.push(rest(40 + Math.round(rng() * 2) * 10, 45));
      }
      return out;
    }
    case 'sprint':
      // Sprint de 15 s de pie.
      return [work(15, 170, shift, { cadence_rpm_target: 110, posture_cue: 'standing' })];
    case 'cliff': {
      // 4 x (20 s a 160% / 40 s a 45%): el corazon no tiene tiempo de bajar.
      const out: WorkoutInterval[] = [];
      for (let i = 0; i < 4; i += 1) {
        out.push(work(20, 160, shift, { cadence_rpm_target: 105, posture_cue: 'standing' }));
        if (i < 3) out.push(rest(40, 45));
      }
      return out;
    }
    case 'overunder': {
      // Over/unders: bajo umbral 95% / por encima 115%, con remate a 135%.
      const reps = 3 + Math.floor(rng() * 2);
      const out: WorkoutInterval[] = [];
      for (let i = 0; i < reps; i += 1) {
        out.push(work(75, 95, shift, { cadence_rpm_target: 88, posture_cue: 'seated' }));
        out.push(work(30, 115, shift, { cadence_rpm_target: 95, posture_cue: 'seated' }));
      }
      out.push(work(15, 135, shift, { cadence_rpm_target: 105, posture_cue: 'standing' }));
      return out;
    }
    case 'vo2':
      return [work(90 + Math.round(rng() * 2) * 15, 118, shift, { cadence_rpm_target: 98, posture_cue: 'seated' })];
    case 'tempoKicks': {
      // Tempo con sprints dentro: 85% -> 165% -> 85%.
      const out: WorkoutInterval[] = [];
      for (let i = 0; i < 3; i += 1) {
        out.push(work(60, 85, shift, { cadence_rpm_target: 90, posture_cue: 'seated' }));
        out.push(work(15, 165, shift, { cadence_rpm_target: 110, posture_cue: 'standing' }));
      }
      out.push(work(45, 85, shift, { cadence_rpm_target: 90, posture_cue: 'seated' }));
      return out;
    }
    case 'threshold':
    default:
      return [work(180 + Math.round(rng() * 4) * 15, 102, shift, { cadence_rpm_target: 90, posture_cue: 'seated' })];
  }
}

const STYLE_BLOCKS: Record<RompepiernasStyle, readonly BlockKind[]> = {
  Mixto: ['surge', 'sprint', 'overunder', 'vo2', 'tempoKicks', 'cliff', 'threshold'],
  Surges: ['surge', 'surge', 'cliff', 'vo2'],
  Sprints: ['sprint', 'sprint', 'tempoKicks', 'cliff'],
  'Over/Under': ['overunder', 'overunder', 'tempoKicks', 'threshold'],
};

/** Que recuperacion toca despues de cada bloque: se fuerza variedad. */
function recoveryFor(kind: BlockKind, rng: () => number, last: RecoveryKind | null): RecoveryKind {
  const options: RecoveryKind[] = kind === 'sprint'
    ? ['flush', 'float', 'standard']
    : kind === 'overunder' || kind === 'threshold' || kind === 'cliff'
      ? ['standard', 'deep', 'float']
      : ['flush', 'float', 'standard', 'deep'];
  const filtered = options.filter((o) => o !== last);
  return pick(rng, filtered.length > 0 ? filtered : options);
}

function sum(intervals: WorkoutInterval[]): number {
  return intervals.reduce((acc, item) => acc + item.duration_seconds, 0);
}

/**
 * Construye la parte principal (sin calentamiento ni vuelta a la calma)
 * con la duracion exacta `mainSeconds`.
 */
export function buildRompepiernasMain(
  mainSeconds: number,
  style: RompepiernasStyle,
  level: FitnessLevel,
  week: number = 1
): WorkoutInterval[] {
  const target = Math.max(60, Math.round(mainSeconds));
  const rng = createRng(Math.max(1, Math.round(week)) * 7919 + styleSeed(style) * 104729);
  const shift = levelShift(level);
  const blocks = STYLE_BLOCKS[style] ?? STYLE_BLOCKS.Mixto;

  const out: WorkoutInterval[] = [];
  let lastBlock: BlockKind | null = null;
  let lastRecovery: RecoveryKind | null = null;
  let guard = 0;
  // Ciclamos por los bloques del estilo empezando en una posicion que depende
  // de la semana; asi un "Mixto" siempre toca todas las zonas.
  let cursor = Math.floor(rng() * blocks.length);

  while (guard < 200) {
    guard += 1;
    let kind = blocks[cursor % blocks.length];
    cursor += 1;
    if (kind === lastBlock && blocks.length > 1 && kind !== 'sprint') {
      kind = blocks[cursor % blocks.length];
      cursor += 1;
    }

    const block = buildBlock(kind, shift, rng);
    const recoveryKind = recoveryFor(kind, rng, lastRecovery);
    const recovery = buildRecovery(recoveryKind, rng);
    const blockSeconds = sum(block) + recovery.duration_seconds;

    if (sum(out) + blockSeconds > target) {
      // No cabe el bloque grande: rellenamos con sprints cortos mientras quepan,
      // en vez de dejar una recuperacion final enorme.
      const filler = [
        work(15, 170, shift, { cadence_rpm_target: 110, posture_cue: 'standing' }),
        rest(45, 50),
      ];
      if (sum(out) + sum(filler) > target) {
        break;
      }
      out.push(...filler);
      lastBlock = 'sprint';
      lastRecovery = 'float';
      continue;
    }

    out.push(...block, recovery);
    lastBlock = kind;
    lastRecovery = recoveryKind;
  }

  if (out.length === 0) {
    // Sesion minima: un unico golpe y descanso.
    const sprint = work(15, 170, shift, { cadence_rpm_target: 110, posture_cue: 'standing' });
    return [sprint, rest(Math.max(ROMPEPIERNAS_MIN_SECONDS, target - 15), 45)];
  }

  // El tiempo sobrante se da como recuperacion final (siempre acabamos en una).
  const leftover = target - sum(out);
  const lastItem = out[out.length - 1];
  if (leftover > 0) {
    if (leftover < 45) {
      lastItem.duration_seconds += leftover;
    } else {
      out.push(rest(leftover, 58));
    }
  }

  return out;
}

/** Resumen corto del contraste de la sesion (pico vs valle). */
export function describeRompepiernas(intervals: WorkoutInterval[]): string {
  const main = intervals.filter((i) => i.type === 'interval' || i.type === 'recovery');
  if (main.length === 0) return '';
  const peak = Math.max(...main.map((i) => i.power_percent_ftp));
  const valley = Math.min(...main.map((i) => i.power_percent_ftp));
  const shortest = Math.min(...main.filter((i) => i.type === 'interval').map((i) => i.duration_seconds));
  return `${peak}% -> ${valley}% FTP, tramos desde ${shortest}s`;
}

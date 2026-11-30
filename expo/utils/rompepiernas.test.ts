import { describe, expect, it } from 'bun:test';
import { WorkoutInterval, WorkoutDuration } from '@/types/workout';
import { applyAdvancedTrainingMode } from './advanced-modes';
import { ROMPEPIERNAS_STYLES, buildRompepiernasMain } from './rompepiernas';
import { generateWorkoutLocally } from './workout-generator';

const total = (items: WorkoutInterval[]) => items.reduce((s, i) => s + i.duration_seconds, 0);
const maxJump = (items: WorkoutInterval[]) => {
  let jump = 0;
  for (let i = 1; i < items.length; i += 1) {
    jump = Math.max(jump, Math.abs(items[i].power_percent_ftp - items[i - 1].power_percent_ftp));
  }
  return jump;
};

const BASE: WorkoutInterval[] = [
  { type: 'warmup', duration_seconds: 300, power_percent_ftp: 55 },
  { type: 'interval', duration_seconds: 1200, power_percent_ftp: 90 },
  { type: 'cooldown', duration_seconds: 360, power_percent_ftp: 45 },
];

function run(style: (typeof ROMPEPIERNAS_STYLES)[number], duration: WorkoutDuration = 60, week = 1) {
  return applyAdvancedTrainingMode({
    mode: 'Rompepiernas',
    rompepiernasStyle: style,
    duration,
    week,
    level: 'Intermediate',
    spinStyle: 'Rhythm',
    baseIntervals: BASE,
    raceProfile: 'TT',
    blockFocus: 'VO2',
    signals: { previousRpe: 6, hrDriftPercent: 3, cadenceStability: 0.85 },
  });
}

describe('modo Rompepiernas', () => {
  it('cuadra la duracion exacta en todos los estilos y duraciones', () => {
    for (const style of ROMPEPIERNAS_STYLES) {
      for (const duration of [30, 45, 60, 75, 90] as WorkoutDuration[]) {
        const result = run(style, duration);
        expect(total(result.intervals)).toBe(duration * 60);
        expect(result.intervals[0].type).toBe('warmup');
        expect(result.intervals[result.intervals.length - 1].type).toBe('cooldown');
        expect(result.intervals.every((i) => i.duration_seconds >= 15)).toBe(true);
      }
    }
  });

  it('salta mucho mas de 20% FTP entre tramos (sin suavizado ERG)', () => {
    for (const style of ROMPEPIERNAS_STYLES) {
      expect(maxJump(run(style).intervals)).toBeGreaterThanOrEqual(50);
    }
  });

  it('Surges llega a 150% y cae a 45% justo despues', () => {
    const items = run('Surges').intervals;
    const idx = items.findIndex((i) => i.power_percent_ftp >= 150);
    expect(idx).toBeGreaterThan(0);
    expect(items[idx + 1].power_percent_ftp).toBeLessThanOrEqual(45);
  });

  it('Sprints mantiene sprints de 15 s', () => {
    const sprints = run('Sprints').intervals.filter((i) => i.type === 'interval' && i.duration_seconds === 15);
    expect(sprints.length).toBeGreaterThanOrEqual(3);
    expect(sprints.every((i) => i.power_percent_ftp >= 160)).toBe(true);
  });

  it('Over/Under alterna por debajo y por encima del umbral', () => {
    const work = run('Over/Under').intervals.filter((i) => i.type === 'interval');
    expect(work.some((i) => i.power_percent_ftp >= 93 && i.power_percent_ftp <= 97)).toBe(true);
    expect(work.some((i) => i.power_percent_ftp >= 112 && i.power_percent_ftp <= 118)).toBe(true);
  });

  it('Mixto mezcla varias zonas en la misma sesion', () => {
    const work = buildRompepiernasMain(45 * 60, 'Mixto', 'Intermediate', 1).filter((i) => i.type === 'interval');
    const zones = new Set(work.map((i) => (i.power_percent_ftp < 91 ? 'z3' : i.power_percent_ftp < 106 ? 'z4' : i.power_percent_ftp < 121 ? 'z5' : 'z6')));
    expect(zones.size).toBeGreaterThanOrEqual(3);
  });

  it('varia profundidad y duracion de las recuperaciones', () => {
    const recoveries = buildRompepiernasMain(60 * 60, 'Mixto', 'Intermediate', 2).filter((i) => i.type === 'recovery');
    const lengths = recoveries.map((i) => i.duration_seconds);
    const powers = recoveries.map((i) => i.power_percent_ftp);
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeGreaterThanOrEqual(60);
    expect(Math.max(...powers) - Math.min(...powers)).toBeGreaterThanOrEqual(12);
  });

  it('es determinista por semana y cambia entre semanas', () => {
    const a = buildRompepiernasMain(40 * 60, 'Mixto', 'Advanced', 3);
    const b = buildRompepiernasMain(40 * 60, 'Mixto', 'Advanced', 3);
    const c = buildRompepiernasMain(40 * 60, 'Mixto', 'Advanced', 4);
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(c));
  });

  it('el nivel principiante baja los picos', () => {
    const peak = (level: 'Beginner' | 'Advanced') =>
      Math.max(...buildRompepiernasMain(40 * 60, 'Sprints', level, 1).map((i) => i.power_percent_ftp));
    expect(peak('Beginner')).toBeLessThan(peak('Advanced'));
  });
});

describe('suavizado ERG en el generador local', () => {
  it('con ERG smooth activado los saltos quedan en 20% y sin activarlo no', () => {
    const params = {
      ftp: 250,
      duration: 45 as WorkoutDuration,
      goal: 'Sprint Power' as const,
      level: 'Advanced' as const,
      style: 'Intervals' as const,
      warmupMinutes: 5,
      cooldownMinutes: 6,
      warmupPowerPercent: 55,
      cooldownPowerPercent: 45,
    };
    const smooth = generateWorkoutLocally({ ...params, ergSmoothMode: true }).intervals;
    const raw = generateWorkoutLocally({ ...params, ergSmoothMode: false }).intervals;
    const mainJump = (items: WorkoutInterval[]) => maxJump(items.filter((i) => i.type === 'interval' || i.type === 'recovery'));
    expect(mainJump(smooth)).toBeLessThanOrEqual(20);
    expect(mainJump(raw)).toBeGreaterThan(20);
  });
});

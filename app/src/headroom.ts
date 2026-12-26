// How far the mix goes over full scale and whether the EQ is why, from the engine's meters (`Dsp::levels`).

import { toDb } from "./micsetup.ts";

export type LevelsNow = Record<string, number>;

/** The engine's meters start over when they are read, so two readers would split the peaks. This gives each reader every peak. */
export function shareLevels(read: () => Promise<LevelsNow>, readers: number): (() => Promise<LevelsNow>)[] {
  const waiting: LevelsNow[] = Array.from({ length: readers }, () => ({}));
  return waiting.map((_, mine) => async () => {
    const now = await read();
    for (const held of waiting) for (const key in now) held[key] = Math.max(held[key] ?? 0, now[key]);
    const levels = waiting[mine];
    waiting[mine] = {};
    return levels;
  });
}

/** `held` after one more reading 50 ms later. It falls slowly: a peak enters its channel's meter up to a few readings before the mix's. */
export const holdLevels = (held: LevelsNow, now: LevelsNow): LevelsNow => Object.fromEntries(Object.entries(now).map(([key, level]) => [key, Math.max(level, (held[key] ?? 0) * 0.98)]));

/** Whether the channel's EQ (with the output's correction) is most of why the mix is over full scale: without it, it would be over by less than half as many dB. */
export function eqIsWhy(levels: LevelsNow, channel: string): boolean {
  const without = levels.mixed - levels[channel] + levels[`${channel}:before-eq`];
  return toDb(without) < toDb(levels.unlimited) / 2;
}

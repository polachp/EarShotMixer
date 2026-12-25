const DAY_MS = 24 * 60 * 60 * 1000;

/** "0.4.0" of a release tag like "v0.4.0". Throws when it isn't one. */
export function versionOf(tag: unknown): string {
  const version = /^v?(\d+\.\d+\.\d+)$/.exec(String(tag))?.[1];
  if (!version) throw new Error(`not a version: ${tag}`);
  return version;
}

/** Whether version `a` is newer than `b`, both like "0.4.0". */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  const at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 && x[at] > y[at];
}

/** Whether a check at `checked` still counts. One in the future doesn't: the clock was wrong then. */
export const checkedToday = (checked: number, now: number) => checked <= now && now - checked < DAY_MS;

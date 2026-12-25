export type ConcurrencyLimit = <T>(task: () => Promise<T>, turn?: number) => Promise<T>;

type Waiter = { turn: number; start: () => void };

export function createConcurrencyLimit(max: number): ConcurrencyLimit {
  let active = 0;
  const waiting: Waiter[] = [];

  const enqueue = (turn: number) =>
    new Promise<void>((start) => {
      const later = waiting.findIndex((waiter) => waiter.turn > turn);
      waiting.splice(later === -1 ? waiting.length : later, 0, { turn, start });
    });

  return async (task, turn = 0) => {
    if (active >= max) await enqueue(turn);
    else active += 1;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next.start();
      else active -= 1;
    }
  };
}

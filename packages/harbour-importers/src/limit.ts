/**
 * Minimal zero-dependency concurrency limiter (replaces p-limit).
 */
export function createLimit(concurrency: number) {
  const max = Math.max(1, Math.floor(concurrency));
  let active = 0;
  const queue: Array<() => void> = [];

  const next = () => {
    active--;
    const run = queue.shift();
    if (run) run();
  };

  return function limit<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        active++;
        fn().then(
          (value) => {
            next();
            resolve(value);
          },
          (error) => {
            next();
            reject(error);
          },
        );
      };
      if (active < max) start();
      else queue.push(start);
    });
  };
}

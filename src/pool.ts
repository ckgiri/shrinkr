/**
 * Runs `task` over `items` with at most `concurrency` running at once. Results come back in
 * input order. `onSettled` is called as each item finishes, in finishing order. A failed
 * item doesn't stop the others unless `stopOnError` is set; then the first error rejects.
 */
export async function runPool<T, R>(
  items: readonly T[],
  task: (item: T, index: number) => Promise<R>,
  options: {
    concurrency?: number;
    stopOnError?: boolean;
    signal?: AbortSignal;
    onSettled?: (index: number, outcome: { ok: true; value: R } | { ok: false; error: unknown }) => void;
  } = {},
): Promise<({ ok: true; value: R } | { ok: false; error: unknown })[]> {
  const limit = Math.max(1, Math.floor(options.concurrency ?? 2));
  const outcomes: ({ ok: true; value: R } | { ok: false; error: unknown })[] = new Array(items.length);
  let next = 0;
  let failed: { error: unknown } | undefined;
  const { signal } = options;

  const abortReason = () => signal?.reason ?? new DOMException("The operation was aborted.", "AbortError");

  const lane = async (): Promise<void> => {
    while (next < items.length) {
      if (failed) return;
      if (signal?.aborted) throw abortReason();
      const index = next++;
      let outcome: { ok: true; value: R } | { ok: false; error: unknown };
      try {
        outcome = { ok: true, value: await task(items[index]!, index) };
      } catch (error) {
        if (signal?.aborted) throw abortReason();
        outcome = { ok: false, error };
        if (options.stopOnError) failed ??= { error };
      }
      outcomes[index] = outcome;
      options.onSettled?.(index, outcome);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  if (signal?.aborted) throw abortReason();
  if (failed) throw failed.error;
  return outcomes;
}

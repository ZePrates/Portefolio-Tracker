/** Limite de linhas por pedido da Data API. */
const PAGE_SIZE = 1000;
const PARALLEL_PAGES = 4;

/** Inclusive Data API ranges; stop only after a short page, never at its row cap. */
export async function readExposurePages<T>(
  query: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  // A primeira página sozinha (quase sempre chega); as seguintes, 4 de cada vez.
  for (let from = 0, batch = 1; ; from += batch * PAGE_SIZE, batch = PARALLEL_PAGES) {
    const pages = await Promise.all(
      Array.from({ length: batch }, (_, i) => {
        const start = from + i * PAGE_SIZE;
        return query(start, start + PAGE_SIZE - 1);
      }),
    );
    for (const { data, error } of pages) {
      if (error) throw new Error(error.message);
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE_SIZE) return rows;
    }
  }
}

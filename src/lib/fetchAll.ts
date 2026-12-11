// PostgREST returns at most 1000 rows per request; page through so dashboards never silently truncate.
const PAGE = 1000;
type Res = { data: unknown[] | null; error: { message: string } | null };
export async function fetchAll<T>(q: (from: number, to: number) => PromiseLike<Res>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await q(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[]; out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

// The one way to bind a list. D1 allows 100 bound values per statement (node:sqlite does not, so the test database
// refuses more than 100 too). Every `where x in (...)` goes through here: the list is cut in parts of CHUNK, the
// query runs once per part, and the rows come back joined. Leave room under 100 for the query's own values.
export const CHUNK = 90;

export const unique = <T>(list: T[]): T[] => [...new Set(list)];

export function chunks<T>(list: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Run `query` for each part of `list`; `marks` is "?,?,?" sized to that part. Rows of all parts, in part order. */
export async function inChunks<V, R>(
  list: V[],
  query: (part: V[], marks: string) => Promise<R[]>,
  size = CHUNK,
): Promise<R[]> {
  const out: R[] = [];
  for (const part of chunks(list, size))
    out.push(...(await query(part, part.map(() => "?").join(","))));
  return out;
}

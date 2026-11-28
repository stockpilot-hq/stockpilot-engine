// pnpm tsx tools/switch-estimate/index.ts --sql              print the read-only count statements to run on v2's database
// pnpm tsx tools/switch-estimate/index.ts counts.json [N]    estimate from {"table": rows}; N = a normal day's rows (default: the datasets' day budgets)
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { countSql, estimate, indexCounts } from "./lib";

const root = join(import.meta.dirname, "../..");
const sql = readdirSync(join(root, "api/src"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => {
    try {
      return readdirSync(join(root, "api/src", d.name, "migrations"))
        .filter((f) => f.endsWith(".sql"))
        .map((f) => readFileSync(join(root, "api/src", d.name, "migrations", f), "utf8"));
    } catch {
      return [];
    }
  });

const [arg, normal] = process.argv.slice(2);
if (!arg || arg === "--sql") {
  console.log(countSql());
} else {
  const counts = JSON.parse(readFileSync(arg, "utf8")) as Record<string, number>;
  const e = estimate(counts, indexCounts(sql), normal ? Number(normal) : undefined);
  console.table(e.tables);
  console.log(
    `copy ${e.copy} + normal day ${e.normalDay} = ${e.total} of ${e.limit} (guard at ${e.guardAt}): ${e.verdict}\n${e.advice}`,
  );
}

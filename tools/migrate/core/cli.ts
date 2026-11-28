// `tsx tools/migrate/core/cli.ts --from <export dir> --to <https://v3 address>`; INGEST_HMAC_KEY in the environment.
// Prints the report (counts and checksums, never rows) and exits 1 on any problem. Rerunning changes nothing.
import { datasets } from "../../../contract/src/datasets";
import { migrationDatasets } from "../../../contract/src/migrate/migrate";
import { discoverMaps } from "./discover";
import { ingestSink, jsonDirSource } from "./io";
import { migrate } from "./run";

const arg = (n: string) => process.argv[process.argv.indexOf(`--${n}`) + 1];
const from = arg("from");
const to = arg("to");
const key = process.env.INGEST_HMAC_KEY;
if (!from || !to || !key) {
  console.error("usage: INGEST_HMAC_KEY=... tsx tools/migrate/core/cli.ts --from <dir> --to <url>");
  process.exit(2);
}
type Parsed = { success: boolean; error?: { issues: { path: PropertyKey[] }[] } };
const schemas = { ...datasets, ...migrationDatasets } as Record<
  string,
  { row: { safeParse(v: unknown): Parsed } }
>;
// Field paths only, never values (zod messages can quote a value).
const check = (dataset: string, row: Record<string, unknown>) => {
  const r = schemas[dataset]?.row.safeParse(row);
  return r && !r.success
    ? (r.error?.issues ?? []).map((i) => i.path.map(String).join(".") || "(row)")
    : [];
};
const report = await migrate({
  check,
  source: jsonDirSource(from),
  sink: ingestSink({
    baseUrl: to.replace(/\/$/, ""),
    hmacKey: key,
    datasets: { ...datasets, ...migrationDatasets },
  }),
  maps: await discoverMaps(),
});
console.log(JSON.stringify(report, null, 1));
process.exit(report.ok ? 0 : 1);

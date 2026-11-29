// Steps `verify.yml` runs after `promote` for a merge commit (R24): read the `Checks:` trailer, run those Jobs one by
// one, count a Worker refusal as not run, post one commit status `verify`. Pure functions are exported for tests.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { sign } from "../src/app";
import { prNumbers } from "./promote";

export type State = "success" | "failure" | "pending";
export type Verdict = { state: State; description: string };
export type JobResult = { job: string; conclusion: string; log: string };

/** Workflows that are not Jobs and must never be dispatched from a trailer. */
const NOT_JOBS = new Set(["ci", "promote", "verify", "_job", "move"]);

/** Job names from every `Checks: a b, c` line, in the order written, each once. */
export function parseChecks(messages: string[]): string[] {
  const out: string[] = [];
  for (const m of messages)
    for (const line of m.split("\n")) {
      const hit = /^\s*checks\s*:\s*(.+?)\s*$/i.exec(line);
      if (!hit) continue;
      for (const j of (hit[1] as string).split(/[\s,]+/).filter(Boolean))
        if (!out.includes(j.toLowerCase())) out.push(j.toLowerCase());
    }
  return out;
}

/** Split a trailer's names into Jobs that have a workflow and names that do not. */
export function resolveJobs(names: string[], workflowFiles: string[]) {
  const have = new Set(workflowFiles.map((f) => f.replace(/\.yml$/, "")));
  return {
    jobs: names.filter((n) => have.has(n) && !NOT_JOBS.has(n)),
    unknown: names.filter((n) => !have.has(n) || NOT_JOBS.has(n)),
  };
}

/** The Worker's refusal: the runtime prints `refused: ...` and exits 0. */
export function refusal(log: string): string | null {
  const m = /(?:^|\s)refused:\s*(.+)$/im.exec(log);
  return m ? `refused: ${(m[1] as string).trim()}` : null;
}

const ERR = /(error|traceback|exception|failed|fatal)/i;
const STAMP = /^(?:[^\t]*\t[^\t]*\t)?(?:\d{4}-\d\d-\d\dT[\d:.]+Z\s?)?/;
/** The first few error lines of a log, timestamps stripped. */
export function firstErrors(log: string, n = 3): string {
  return log
    .split("\n")
    .map((l) => l.replace(STAMP, "").trim())
    .filter((l) => l && ERR.test(l))
    .slice(0, n)
    .join(" | ");
}

/** One status from what ran. Descriptions stay under GitHub's 140 characters. */
export function verdict(opts: {
  jobs: string[];
  unknown: string[];
  results: JobResult[];
  writesClosed?: boolean;
}): Verdict {
  const cut = (s: string): string => (s.length > 140 ? `${s.slice(0, 137)}...` : s);
  if (opts.unknown.length)
    return { state: "failure", description: cut(`no workflow for: ${opts.unknown.join(", ")}`) };
  if (opts.jobs.length === 0)
    return { state: "success", description: "no Checks: trailer, nothing to run" };
  if (opts.writesClosed)
    return {
      state: "pending",
      description: cut(
        `skipped ${opts.jobs.join(", ")}: database refuses writes until 5:30 am IST`,
      ),
    };
  // A real failure wins over a skip: look at every result before reporting a skip (spec 194 D16).
  let skipped: Verdict | null = null;
  for (const r of opts.results) {
    const why = refusal(r.log);
    if (why) {
      skipped ??= { state: "pending", description: cut(`skipped ${r.job}, ${why}`) };
      continue;
    }
    if (r.conclusion !== "success")
      return {
        state: "failure",
        description: cut(`${r.job} ${r.conclusion}: ${firstErrors(r.log) || "see its run"}`),
      };
  }
  if (skipped) return skipped;
  return { state: "success", description: cut(`ran ${opts.jobs.join(", ")}`) };
}

// ---- CLI ----
const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};
const gh = (...a: string[]) => execFileSync("gh", a, { maxBuffer: 1 << 28 }).toString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const base = () => env("API_URL").replace(/\/$/, "");

async function post(sha: string, v: Verdict) {
  gh(
    "api",
    `repos/${env("REPO")}/statuses/${sha}`,
    "-f",
    `state=${v.state}`,
    "-f",
    "context=verify",
    "-f",
    `description=${v.description}`,
    "-f",
    `target_url=${process.env.RUN_URL ?? ""}`,
  );
  console.log(`verify ${v.state}: ${v.description}`);
}

/** Commit messages of the merge commit and, for a squash or queue merge, of its PR's commits. */
function messages(sha: string): string[] {
  const head = execFileSync("git", ["log", "-1", "--format=%B", sha]).toString();
  const out = [head];
  for (const n of prNumbers([head.split("\n")[0] as string]))
    out.push(
      ...gh(
        "api",
        `repos/${env("REPO")}/pulls/${n}/commits`,
        "--paginate",
        "--jq",
        ".[].commit.message",
      )
        .split("\n\n")
        .filter(Boolean),
      gh("api", `repos/${env("REPO")}/pulls/${n}`, "--jq", '.body // ""'),
    );
  return out;
}

/** A signed write to production; a refusal (5xx or 429) means the database takes no writes now. */
async function writesClosed(): Promise<boolean> {
  const raw = "";
  const res = await fetch(`${base()}/api/checks/run`, {
    method: "POST",
    headers: { "x-signature": await sign(env("INGEST_HMAC_KEY"), raw) },
  }).catch(() => null);
  return !res || res.status >= 500 || res.status === 429;
}

async function runJob(job: string): Promise<JobResult> {
  const repo = env("REPO");
  const since = Date.now() - 10_000;
  gh("workflow", "run", `${job}.yml`, "--repo", repo, "--ref", "main");
  let id = 0;
  for (let i = 0; i < 30 && !id; i++) {
    await sleep(5000);
    const runs = JSON.parse(
      gh(
        "run",
        "list",
        "--repo",
        repo,
        "--workflow",
        `${job}.yml`,
        "--event",
        "workflow_dispatch",
        "--limit",
        "5",
        "--json",
        "databaseId,createdAt",
      ),
    ) as { databaseId: number; createdAt: string }[];
    id = runs.find((r) => Date.parse(r.createdAt) >= since)?.databaseId ?? 0;
  }
  if (!id) return { job, conclusion: "not started", log: "" };
  for (let i = 0; i < 240; i++) {
    const r = JSON.parse(
      gh("run", "view", String(id), "--repo", repo, "--json", "status,conclusion"),
    ) as {
      status: string;
      conclusion: string;
    };
    if (r.status === "completed") {
      let log = "";
      try {
        log = gh("run", "view", String(id), "--repo", repo, "--log");
      } catch {
        log = gh("run", "view", String(id), "--repo", repo, "--log-failed");
      }
      return { job, conclusion: r.conclusion, log };
    }
    await sleep(15000);
  }
  return { job, conclusion: "timed out", log: "" };
}

async function main(cmd: string, args: string[]) {
  if (cmd !== "run") throw new Error("usage: verify.ts run <sha> [promote-conclusion]");
  const [sha = "", promoted = "success"] = args;
  const names = parseChecks(messages(sha));
  const { jobs, unknown } = resolveJobs(
    names,
    readdirSync(join(process.cwd(), "../.github/workflows")),
  );
  if (promoted !== "success")
    return post(sha, { state: "failure", description: `promote ${promoted}; checks not run` });
  const s = (await (await fetch(`${base()}/api/status`)).json()) as {
    paused?: boolean;
    version?: string;
  };
  if (s.paused && jobs.length)
    return post(sha, {
      state: "pending",
      description: "releases are paused; Jobs would run old code",
    });
  await post(sha, {
    state: "pending",
    description: jobs.length ? `running ${jobs.join(", ")}` : "reading trailer",
  });
  if (jobs.length && !unknown.length && (await writesClosed()))
    return post(sha, verdict({ jobs, unknown, results: [], writesClosed: true }));
  const results: JobResult[] = [];
  for (const j of unknown.length ? [] : jobs) {
    results.push(await runJob(j));
    const last = results[results.length - 1] as JobResult;
    if (last.conclusion !== "success" || refusal(last.log)) break; // later Jobs may depend on this one
  }
  return post(sha, verdict({ jobs, unknown, results }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv[2] ?? "", process.argv.slice(3)).catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}

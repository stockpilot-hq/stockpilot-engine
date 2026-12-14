// `pnpm run build`: write the generated registry and migrations, then build the web.
import { execFileSync } from "node:child_process";
import { repoRoot, writeGenerated } from "./discover";

if (import.meta.url === `file://${process.argv[1]}`) {
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot }).toString().trim();
  writeGenerated(repoRoot, sha);
  execFileSync("pnpm", ["gen"], { cwd: repoRoot, stdio: "inherit" });
  execFileSync("pnpm", ["--filter", "@stockpilot/web", "build"], {
    cwd: repoRoot,
    stdio: "inherit",
  });
}

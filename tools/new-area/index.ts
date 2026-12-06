import { repoRoot } from "../../api/migrate/discover";
import { scaffold } from "./scaffold";

const [name] = process.argv.slice(2);
if (!name) {
  console.error("usage: pnpm new-area <name>");
  process.exit(1);
}
for (const f of scaffold(repoRoot, name)) console.log(`created ${f}`);

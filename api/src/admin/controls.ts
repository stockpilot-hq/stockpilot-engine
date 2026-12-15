// Controls live in KV (ADR 0011): flags only. A database outage can then still show a banner. Job health is database rows (healthtable.ts).
import { CONTROL_KEYS } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { writeDoor } from "../screenstore/door";
import type { KvNamespace } from "../screenstore/store";

type Where = Pick<Ctx, "env">;
export const kvOf = (c: Pick<Ctx, "env">): KvNamespace | undefined =>
  (c.env as { CONTROLS?: KvNamespace }).CONTROLS;

const FLAGS_KEY = `${CONTROL_KEYS.flagPrefix}all`;

type FlagMap = Record<string, boolean>;
const parseFlags = (raw: string | null): FlagMap => {
  if (raw === null) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as FlagMap) : {};
  } catch {
    return {};
  }
};

/** Every flag, from KV. No store bound (Node without one) or a KV failure reads as no flag set. */
export async function getFlags(c: Where): Promise<FlagMap> {
  try {
    const kv = kvOf(c);
    return kv ? parseFlags(await kv.get(FLAGS_KEY)) : {};
  } catch {
    return {};
  }
}

/** Set a flag in KV (through the write door), the only place flags live. Throws when KV is not bound or refuses the write. */
export async function setFlag(
  c: Pick<Ctx, "env" | "d1" | "now">,
  key: string,
  enabled: boolean,
): Promise<void> {
  const kv = kvOf(c);
  if (!kv) throw new Error("controls store (KV) is not bound");
  const current = parseFlags(await kv.get(FLAGS_KEY));
  await writeDoor(c).put(FLAGS_KEY, JSON.stringify({ ...current, [key]: enabled }));
}

import { HealthResponse, PARTS } from "@stockpilot/contract";
import type { ProductionCheck } from "../app";

const checks: ProductionCheck[] = [
  {
    id: "C-121-1",
    async run(ctx) {
      const refused = await ctx.call("/api/health");
      if (refused.status !== 401)
        return { ok: false, detail: `health answered ${refused.status} without the header` };
      const res = await ctx.call("/api/health", {
        headers: { "x-health-secret": ctx.env.HEALTH_SECRET ?? "" },
      });
      if (res.status !== 200)
        return { ok: false, detail: `health answered ${res.status} with the header` };
      const body = HealthResponse.safeParse(await res.json());
      if (!body.success) return { ok: false, detail: "health body breaks the contract" };
      const missing = PARTS.filter((p) => !body.data.parts.some((x) => x.part === p));
      return missing.length
        ? { ok: false, detail: `health lacks ${missing.join(", ")}` }
        : { ok: true, detail: `${body.data.parts.length} parts, refused without the header` };
    },
  },
];
export default checks;

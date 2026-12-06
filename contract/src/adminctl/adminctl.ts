import { z } from "zod";

/** Admin's switches and the layout row, in one read. */
const Id = z.string().min(1).max(40);
export const PaneLayout = z.object({
  /** Pane ids in the order drawn; panes not listed follow in folder order. */
  order: z.array(Id).max(60).default([]),
  hidden: z.array(Id).max(60).default([]),
});
export const AdminLayout = z.object({
  rail: z.array(Id).max(40),
  hidden: z.array(Id).max(40).default([]),
  /** Per screen id: its panes' order and visibility. */
  panes: z.record(Id, PaneLayout).default({}),
});
export type AdminLayout = z.infer<typeof AdminLayout>;

export const AdminState = z.object({
  flags: z.record(z.string(), z.boolean()),
  layout: AdminLayout.nullable(),
});
export type AdminState = z.infer<typeof AdminState>;

/** Routes the Admin screen uses. All need a signed-in person. */
export const ADMIN_ROUTES = {
  state: "GET /api/admin/state",
  flag: "PUT /api/admin/flags",
  layout: "PUT /api/admin/layout",
} as const;

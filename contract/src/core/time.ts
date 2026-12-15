import { z } from "zod";
import { IST_OFFSET } from "./clock";

/** An instant as IST ISO text, e.g. 2026-11-25T09:15:00 and the IST offset. */
export const IstTime = z
  .string()
  .regex(
    new RegExp(`^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}${IST_OFFSET.replace("+", "\\+")}$`),
    "IST time",
  );
/** A calendar date, e.g. 2026-11-25. */
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "ISO date");

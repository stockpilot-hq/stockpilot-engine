export type Hold = { kind: "manual" | "limit"; until: string; why: string };
export type KV = {
  get(key: string, type: "json"): Promise<unknown>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
};
export type Env = { APP_ORIGIN?: string; HOLD?: KV; HOLD_KEY?: string };
export const DEFAULT_APP_ORIGIN: string;
export const HOLD_KEY: string;
export const MAX_HOLD_MINUTES: number;
export const MOVE_KEY: string;
export function appUrl(request: Request, appOrigin?: string): URL;
export function passOn(request: Request, env?: Env, fetcher?: typeof fetch): Promise<Response>;
export function nextReset(now?: Date): Date;
export function currentHold(env: Env, now?: Date): Promise<Hold | null>;
export function holdStatus(
  hold: Hold | null,
  now?: Date,
): { on: boolean; kind: string | null; until: string | null; minutes: number };
export function bannerText(hold: Hold, now?: Date): string;
export function withBanner(res: Response, hold: Hold | null, now?: Date): Promise<Response>;
export function isLimitAnswer(res: Response): boolean;
export function handle(
  request: Request,
  env?: Env,
  fetcher?: typeof fetch,
  now?: Date,
): Promise<Response>;
declare const door: { fetch(request: Request, env?: Env): Promise<Response> };
export default door;

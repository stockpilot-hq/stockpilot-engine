// Static files skip the Worker (wrangler `run_worker_first`), and the service worker can serve the shell from its cache,
// so the Worker's sign-in redirect never sees a page visit. The page asks once at start and goes to sign-in itself.

type Check = () => Promise<Response>;

/** True when the Worker says nobody is signed in; then `go` gets the sign-in address that comes back to `here`.
 *  Any other answer, or no answer (offline), leaves the page as it is. */
export async function sendSignedOutToSignIn(
  check: Check = () => fetch("/api/me", { credentials: "same-origin", cache: "no-store" }),
  here: string = location.pathname + location.search,
  go: (to: string) => void = (to) => location.replace(to),
): Promise<boolean> {
  const res = await check().catch(() => null);
  if (res?.status !== 401) return false;
  go(here === "/" ? "/login" : `/login?next=${encodeURIComponent(here)}`);
  return true;
}

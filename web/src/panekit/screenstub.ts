// Test helper: a fetch that answers as the Worker does for stored screens (ADR 0020): the run pointer, each given screen at that run's
// address, the owner-data call when an owner is given, and each given overlay at its pointer. Anything else is a 404, so a pane that asks
// for another route fails its test (an overlay not given reads as not written yet).
export const screenAnswers =
  (screens: Record<string, unknown>, owner?: unknown, overlays: Record<string, unknown> = {}) =>
  async (url: string) => {
    const path = String(url);
    if (path === "/api/pointer/run") return Response.json({ run: "r1" });
    const overlay = /^\/api\/pointer\/overlay\/(.+)$/.exec(path)?.[1];
    if (overlay !== undefined && overlay in overlays) return Response.json(overlays[overlay]);
    // Today, Watchlist and the marks are read narrowed to the owner (`/api/my/screen/:name`); the stub answers the screen it was given as it is.
    const name = /^\/api\/(?:screen\/r1|my\/screen)\/(.+)$/.exec(path)?.[1];
    if (name !== undefined && name in screens) return Response.json(screens[name]);
    if (path === "/api/owner-data" && owner !== undefined) return Response.json(owner);
    if (path.includes("/api/flags")) return Response.json({ flags: {} });
    return Response.json({ error: "not found" }, { status: 404 });
  };

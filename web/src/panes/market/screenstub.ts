// Test helper: a fetch that answers as the Worker does for a stored screen (ADR 0020): the run pointer, and the Market screen at
// that run's address. Anything else is a 404, so a pane that asks for another route fails its test.
export const screenAnswers = (market: unknown) => async (url: string) => {
  const path = String(url);
  if (path === "/api/pointer/run") return Response.json({ run: "r1" });
  if (path === "/api/screen/r1/market") return Response.json(market);
  if (path.includes("/api/flags")) return Response.json({ flags: {} });
  return Response.json({ error: "not found" }, { status: 404 });
};

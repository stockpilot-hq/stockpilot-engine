// Ideas for this owner (GLOSSARY, spec #641): the Forecast Job publishes the night's top candidates for everyone (SME and surveillance-listed
// stocks already out), because public Jobs never see what the owner holds. The browser takes the held stocks out and shows the first `IDEAS_MAX`
// that are left; a watchlist stock stays, marked.
import type { IdeaCandidate } from "../screens/ideas";
import type { OwnerData } from "../screens/screens";
import { ownerLens } from "../today/view";

export const IDEAS_MAX = 25;

/** An Idea: the candidate, and whether the owner already watches it. */
export type Idea = IdeaCandidate & { watched: boolean };

export function ideasFor(top: readonly IdeaCandidate[], owner: OwnerData): Idea[] {
  const lens = ownerLens(owner);
  return top
    .filter((c) => lens.heldQuantity(c) === null)
    .slice(0, IDEAS_MAX)
    .map((c) => ({ ...c, watched: lens.isWatched(c) }));
}

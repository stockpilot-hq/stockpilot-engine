// Ideas for this owner (spec #426): the rank Job publishes the night's top candidates for everyone, because public Jobs never see what the
// owner holds. The browser takes the held stocks out and shows the first `IDEAS_MAX` that are left, so a list of 60 still shows 30 when the owner holds many of them.
import type { IdeaCandidate } from "../payload/payload";
import type { OwnerData } from "../screens/screens";
import { ownerLens } from "../today/view";

export const IDEAS_MAX = 30;

export function ideasFor(top: readonly IdeaCandidate[], owner: OwnerData): IdeaCandidate[] {
  const lens = ownerLens(owner);
  return top.filter((c) => lens.heldQuantity(c) === null).slice(0, IDEAS_MAX);
}

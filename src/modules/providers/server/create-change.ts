import type { Change } from "@/modules/providers/@types"

export function createChange(change: Omit<Change, "id">): Change {
  return { id: `${change.provider}:${change.action}:${change.resource}`, ...change }
}

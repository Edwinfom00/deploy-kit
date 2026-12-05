import type { ApprovalGate } from "@/modules/deployment/@types"
import { DEPLOY_COPY } from "@/modules/deployment/constants"

export function createApprovalGate(options: {
  preApproved: boolean
  isInteractive: boolean
  confirm(question: string): Promise<boolean>
}): ApprovalGate {
  return async (destructiveChanges) => {
    if (options.preApproved) {
      return true
    }
    if (!options.isInteractive) {
      return false
    }
    return options.confirm(DEPLOY_COPY.confirmDestructive(destructiveChanges.length))
  }
}

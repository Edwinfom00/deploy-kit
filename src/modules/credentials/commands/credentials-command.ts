import type { Command } from "commander"
import type { CliContext } from "@/lib/cli-context"
import { EXIT_CODES } from "@/lib/exit-codes"
import { reportFailure } from "@/lib/report"
import { errorMessage, fail } from "@/lib/result"
import {
  CREDENTIAL_KEYS,
  CREDENTIALS_COPY,
  CREDENTIALS_ERROR_MESSAGES,
} from "@/modules/credentials/constants"
import { createCredentials } from "@/modules/credentials/server/create-credentials"

export function registerCredentialsCommand(program: Command, context: CliContext): void {
  const credentials = program
    .command("credentials")
    .description("Manage provider credentials stored outside the repository")

  credentials
    .command("set")
    .description("Store a credential, read from a hidden prompt or from stdin")
    .argument("<key>", CREDENTIAL_KEYS.join(" | "))
    .action(async (key: string) => {
      const { store } = createCredentials(context.env)
      let value: string
      try {
        value = await context.readSecret(CREDENTIALS_COPY.prompt(key))
      } catch (error) {
        reportFailure(context, fail(CREDENTIALS_ERROR_MESSAGES.inputFailed(errorMessage(error))))
        return
      }
      const saved = await store.set(key, value)
      if (!saved.ok) {
        reportFailure(context, saved, EXIT_CODES.invalidInput)
        return
      }
      context.output.info(CREDENTIALS_COPY.saved(saved.data, store.path))
    })

  credentials
    .command("list")
    .description("Show which credentials are available and where they come from")
    .action(async () => {
      const { store, resolver } = createCredentials(context.env)
      const statuses = await resolver.status()
      if (!statuses.ok) {
        reportFailure(context, statuses)
        return
      }
      context.output.info(CREDENTIALS_COPY.listHeader)
      for (const status of statuses.data) {
        context.output.info(CREDENTIALS_COPY.listRow(status.key, status.envVar, status.source))
      }
      context.output.info(CREDENTIALS_COPY.storeLocation(store.path))
    })

  credentials
    .command("remove")
    .description("Delete a credential from the local store")
    .argument("<key>", CREDENTIAL_KEYS.join(" | "))
    .action(async (key: string) => {
      const { store } = createCredentials(context.env)
      const removed = await store.remove(key)
      if (!removed.ok) {
        reportFailure(context, removed, EXIT_CODES.invalidInput)
        return
      }
      context.output.info(
        removed.data ? CREDENTIALS_COPY.removed(key) : CREDENTIALS_COPY.notStored(key),
      )
    })
}

import { fail, succeed, type Result } from "@/lib/result"
import { toFieldErrors } from "@/lib/zod-errors"
import type { Secret } from "@/modules/credentials"
import type {
  Change,
  DnsLookup,
  DokployDesiredState,
  DokployPolicy,
  HttpTransport,
  ImageRegistry,
  Provider,
  ProviderContext,
  Sleep,
} from "@/modules/providers/@types"
import {
  DEFAULT_DOKPLOY_POLICY,
  DOKPLOY_CREDENTIAL_KEY,
  DOKPLOY_ERROR_MESSAGES,
  REGISTRY_CREDENTIAL_KEY,
} from "@/modules/providers/constants/dokploy"
import { applyDokployChange } from "@/modules/providers/server/dokploy-apply"
import { createDokployClient, type DokployClient } from "@/modules/providers/server/dokploy-client"
import { discoverState } from "@/modules/providers/server/dokploy-discovery"
import { planDokployChanges, toTarget } from "@/modules/providers/server/dokploy-plan"
import { redactSecrets } from "@/modules/providers/server/http-retry"
import { dokployChangeSchema } from "@/modules/providers/validators/dokploy-change-schemas"

export type DokployProviderOptions = {
  transport: HttpTransport
  lookup: DnsLookup
  registry: ImageRegistry
  sleep: Sleep
  policy?: DokployPolicy
}

type Connection = {
  client: DokployClient
  token: Secret
  registryCredential: Secret | undefined
  redact(text: string): string
}

export function createDokployProvider(
  options: DokployProviderOptions,
): Provider<DokployDesiredState> {
  const policy = options.policy ?? DEFAULT_DOKPLOY_POLICY

  async function connect(
    context: ProviderContext,
    url: string,
    secretNames: readonly string[],
  ): Promise<Result<Connection>> {
    const token = await context.credentials.resolve(DOKPLOY_CREDENTIAL_KEY)
    if (!token.ok) {
      return token
    }
    const registry = await context.credentials.resolve(REGISTRY_CREDENTIAL_KEY)
    const registryCredential = registry.ok ? registry.data : undefined
    const appSecrets = secretNames.flatMap((name) => context.appSecrets.get(name) ?? [])
    const redact = [
      ...(registryCredential === undefined ? [] : [registryCredential]),
      ...appSecrets,
    ]
    return succeed({
      client: createDokployClient({
        transport: options.transport,
        baseUrl: url,
        token: token.data,
        redact,
        sleep: options.sleep,
        retry: policy.retry,
        signal: context.signal,
      }),
      token: token.data,
      registryCredential,
      redact: (text) => redactSecrets(text, [token.data, ...redact]),
    })
  }

  async function plan(
    desired: DokployDesiredState,
    context: ProviderContext,
  ): Promise<Result<Change[]>> {
    const connection = await connect(context, desired.url, desired.secretNames)
    if (!connection.ok) {
      return connection
    }
    const state = await discoverState(connection.data.client, toTarget(desired))
    if (!state.ok) {
      return state
    }
    return planDokployChanges({
      desired,
      state: state.data,
      token: connection.data.token,
      registryCredential: connection.data.registryCredential,
      appSecrets: context.appSecrets,
    })
  }

  async function apply(change: Change, context: ProviderContext): Promise<Result> {
    const parsed = dokployChangeSchema.safeParse(change)
    if (!parsed.success) {
      return fail(DOKPLOY_ERROR_MESSAGES.invalidChange(change.id), toFieldErrors(parsed.error))
    }
    const { payload } = parsed.data
    const connection = await connect(context, payload.target.url, payload.target.secretNames)
    if (!connection.ok) {
      return connection
    }
    return applyDokployChange(
      {
        client: connection.data.client,
        context,
        policy,
        sleep: options.sleep,
        registry: options.registry,
        lookup: options.lookup,
        registryCredential: connection.data.registryCredential,
        redact: connection.data.redact,
      },
      parsed.data,
    )
  }

  return { id: "dokploy", plan, apply }
}

import { errorMessage, fail, succeed, type Failure, type Result } from "@/lib/result"
import { Secret } from "@/modules/credentials"
import type {
  HttpRequest,
  HttpResponse,
  HttpTransport,
  ImageReference,
  ImageRegistry,
  RegistryCredential,
  RetryPolicy,
  Sleep,
} from "@/modules/providers/@types"
import {
  DOKPLOY_ERROR_MESSAGES,
  DOKPLOY_USER_AGENT,
  OCI_AUTHENTICATE_HEADER,
  OCI_BEARER_CHALLENGE,
  OCI_CHALLENGE_PARAMETER,
  OCI_MANIFEST_MEDIA_TYPES,
  OCI_SECURE_PROTOCOL,
} from "@/modules/providers/constants/dokploy"
import { HTTP_STATUS } from "@/modules/providers/constants/http"
import {
  exchangeWithRetry,
  isSuccessStatus,
  redactSecrets,
  type FinalExchange,
} from "@/modules/providers/server/http-retry"
import { formatImage } from "@/modules/providers/server/image-reference"
import { registryTokenSchema } from "@/modules/providers/validators/registry-schemas"

export type OciRegistryOptions = {
  transport: HttpTransport
  sleep: Sleep
  retry: RetryPolicy
}

type Challenge = { realm: string; service?: string; scope?: string }

export function createOciRegistry(options: OciRegistryOptions): ImageRegistry {
  async function send(
    request: Omit<HttpRequest, "headers"> & { authorization?: Secret },
    secrets: readonly Secret[],
  ): Promise<FinalExchange> {
    return exchangeWithRetry(
      async () => {
        try {
          const response = await options.transport({
            method: request.method,
            url: request.url,
            signal: request.signal,
            headers: {
              Accept: OCI_MANIFEST_MEDIA_TYPES.join(", "),
              "User-Agent": DOKPLOY_USER_AGENT,
              ...(request.authorization === undefined
                ? {}
                : { Authorization: request.authorization.reveal() }),
            },
          })
          return { kind: "response", response }
        } catch (error) {
          return { kind: "error", reason: redactSecrets(errorMessage(error), secrets) }
        }
      },
      { retry: options.retry, sleep: options.sleep, idempotent: true },
    )
  }

  async function imageExists(
    image: ImageReference,
    credential: RegistryCredential | undefined,
    signal?: AbortSignal,
  ): Promise<Result<boolean>> {
    const reference = formatImage(image)
    const secrets = credential === undefined ? [] : [credential.password]
    const manifestUrl = `https://${image.registry}/v2/${image.repository}/manifests/${encodeURIComponent(image.tag)}`
    const anonymous = await send({ method: "HEAD", url: manifestUrl, signal }, secrets)
    if (anonymous.kind === "error") {
      return fail(
        DOKPLOY_ERROR_MESSAGES.registryUnreachable(reference, anonymous.reason, anonymous.attempts),
      )
    }
    if (anonymous.response.status !== HTTP_STATUS.unauthorized) {
      return manifestFound(reference, anonymous.response)
    }
    const challenge = parseChallenge(anonymous.response.headers[OCI_AUTHENTICATE_HEADER])
    if (challenge === undefined) {
      return fail(DOKPLOY_ERROR_MESSAGES.registryChallenge(reference))
    }
    const bearer = await fetchToken(challenge, credential, reference, secrets, signal)
    if (!bearer.ok) {
      return bearer
    }
    const authorized = await send(
      { method: "HEAD", url: manifestUrl, signal, authorization: bearer.data },
      [...secrets, bearer.data],
    )
    return authorized.kind === "error"
      ? fail(
          DOKPLOY_ERROR_MESSAGES.registryUnreachable(
            reference,
            authorized.reason,
            authorized.attempts,
          ),
        )
      : manifestFound(reference, authorized.response)
  }

  async function fetchToken(
    challenge: Challenge,
    credential: RegistryCredential | undefined,
    reference: string,
    secrets: readonly Secret[],
    signal: AbortSignal | undefined,
  ): Promise<Result<Secret>> {
    const url = new URL(challenge.realm)
    if (challenge.service !== undefined) {
      url.searchParams.set("service", challenge.service)
    }
    if (challenge.scope !== undefined) {
      url.searchParams.set("scope", challenge.scope)
    }
    const basic =
      credential === undefined
        ? undefined
        : new Secret(
            `Basic ${Buffer.from(`${credential.username}:${credential.password.reveal()}`).toString("base64")}`,
          )
    const outcome = await send(
      { method: "GET", url: url.toString(), signal, authorization: basic },
      basic === undefined ? secrets : [...secrets, basic],
    )
    if (outcome.kind === "error") {
      return fail(
        DOKPLOY_ERROR_MESSAGES.registryUnreachable(reference, outcome.reason, outcome.attempts),
      )
    }
    if (!isSuccessStatus(outcome.response.status)) {
      return deniedOrFailed(reference, outcome.response.status)
    }
    const parsed = registryTokenSchema.safeParse(outcome.response.body)
    const token = parsed.success ? (parsed.data.token ?? parsed.data.access_token) : undefined
    return token === undefined
      ? fail(DOKPLOY_ERROR_MESSAGES.registryChallenge(reference))
      : succeed(new Secret(`Bearer ${token}`))
  }

  return { imageExists }
}

function manifestFound(reference: string, response: HttpResponse): Result<boolean> {
  if (isSuccessStatus(response.status)) {
    return succeed(true)
  }
  return response.status === HTTP_STATUS.notFound
    ? succeed(false)
    : deniedOrFailed(reference, response.status)
}

function deniedOrFailed(reference: string, status: number): Failure {
  return status === HTTP_STATUS.unauthorized || status === HTTP_STATUS.forbidden
    ? fail(DOKPLOY_ERROR_MESSAGES.registryDenied(reference, status))
    : fail(DOKPLOY_ERROR_MESSAGES.registryFailed(reference, status))
}

function parseChallenge(header: string | undefined): Challenge | undefined {
  const match = OCI_BEARER_CHALLENGE.exec(header ?? "")
  if (!match?.[1]) {
    return undefined
  }
  const parameters = Object.fromEntries(
    [...match[1].matchAll(OCI_CHALLENGE_PARAMETER)].map((entry) => [
      entry[1]?.toLowerCase(),
      entry[2],
    ]),
  )
  const realm = parameters.realm
  if (realm === undefined || !URL.canParse(realm)) {
    return undefined
  }
  return new URL(realm).protocol === OCI_SECURE_PROTOCOL
    ? { realm, service: parameters.service, scope: parameters.scope }
    : undefined
}

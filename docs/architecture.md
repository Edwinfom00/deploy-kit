# deploy-kit architecture

## Goal

One declarative file, `deploy-kit.yaml`, describes an application and its environments. deploy-kit turns that file into the right state across four systems:

| Provider id | System | Responsibility |
| --- | --- | --- |
| `ghcr` | GitHub Container Registry | Image repository and its visibility |
| `github` | GitHub Actions | Deploy workflow and Actions secrets |
| `dokploy` | Dokploy | Project, application, env, secrets, domains, deployments |
| `dns` | Hostinger DNS | A, AAAA and CNAME records for each environment's domains |

M0 delivered the skeleton: configuration, credentials, provider contracts, the plan/apply engine with dry run, approval and resume, and every CLI command. M1 added the Hostinger DNS provider. M2 adds the Dokploy provider. `ghcr` and `github` are still stubs that fail with "not implemented", so a full `plan` or `deploy` from the CLI stops at `ghcr` until M3.

## Flow

```
deploy-kit.yaml ──parseConfig──► DeployKitConfig
                                     │ selectEnvironment
                                     ▼
                              buildDesiredState ──► DesiredState { ghcr, github, dokploy, dns }
                                     │
                     ┌───────────────┴───────────────┐
                     ▼                               │
           Provider.plan(desired)  × PROVIDER_IDS    │  read-only
                     │                               │
                     ▼                               │
   enforceDestructiveDnsPolicy ──► Plan { changes, fingerprint }
                     │
          dry run? ──┴── yes ──► formatPlan, exit 0
                     │ no
                     ▼
          ApprovalGate(destructive changes) ── declined ──► exit 3, nothing applied
                     │ approved
                     ▼
   for each pending change: Provider.apply(change)
      └─ RunState saved to .deploy-kit/runs/<env>.json after every step
```

## Source layout

```
src/
├── cli.ts                 Builds the real CliContext and runs the program
├── program.ts             Registers every module's commands on Commander
├── lib/                   Code shared across modules
│   ├── result.ts          Result<T>, succeed, fail, errorMessage
│   ├── zod-errors.ts      ZodError to fieldErrors
│   ├── files.ts           Atomic writes, reads that tolerate a missing file
│   ├── canonical-json.ts  Stable serialization and fingerprints
│   ├── cli-context.ts     Output, prompts, env, cwd, exit code
│   ├── output.ts, terminal.ts, report.ts, exit-codes.ts
└── modules/
    ├── config/            Schema, loading, environment selection, init and validate
    ├── credentials/       Secret, store, resolver, the credentials command
    ├── providers/         Provider contracts, change schema, DNS diff, the Hostinger
    │                      DNS provider, the Dokploy provider, the OCI registry check,
    │                      HTTP transport and retries, DNS lookup, remaining stubs
    └── deployment/        Desired state, planner, executor, run store, approval
                           gate, and the plan, deploy, resume and status commands
```

Modules depend on each other in one direction only, always through their `index.ts`:

```
deployment ──► providers ──► credentials
     └──────► config
```

## Configuration

`deploy-kit.yaml` is validated by `configSchema` in `src/modules/config/validators/config-schema.ts`. Every object is strict, so an unknown key such as `apiToken: ...` is rejected instead of being silently kept. This is the first line of defense against secrets being committed in the file.

```yaml
version: 1
project: shop
repository: acme/shop
registry:
  provider: ghcr
  image: ghcr.io/acme/shop
github:
  workflow: .github/workflows/deploy.yml
  branch: main
dokploy:
  url: https://dokploy.acme.dev
  project: shop
  serverId: optional-remote-server-id
dns:
  provider: hostinger
  ttl: 3600
environments:
  production:
    branch: main
    domains:
      - host: shop.acme.dev
        zone: acme.dev
        target: 203.0.113.10
    app:
      port: 3000
      tag: latest
      https: true
      env:
        NODE_ENV: production
      secrets:
        - DATABASE_URL
```

Validation rules beyond types:

- `host` must equal `zone` or be a subdomain of it.
- An apex host must target an IP address, because DNS does not allow a CNAME at the apex.
- A host appears only once per environment.
- A variable cannot appear both in `app.env` and in `app.secrets`. `secrets` lists names only, and values are supplied at deploy time.
- `app.tag` is the image tag to deploy and defaults to `latest`. `app.https` defaults to `true`. `dokploy.serverId` is needed only on Dokploy Cloud or when Dokploy only deploys to remote servers.

`buildDesiredState` maps a target to its DNS record type: IPv4 becomes `A`, IPv6 becomes `AAAA`, and a hostname becomes `CNAME`. Records are grouped by zone. Each environment's Dokploy application is named `<project>-<environment>` and lives in a Dokploy environment with the same name as the deploy-kit environment.

## Credentials

| Key | Environment variable |
| --- | --- |
| `dokploy` | `DOKPLOY_API_TOKEN` |
| `github` | `GITHUB_TOKEN` |
| `ghcr` | `GHCR_TOKEN` |
| `hostinger` | `HOSTINGER_API_TOKEN` |

- **Resolution order:** the environment variable first, then the local store. A missing credential returns a failure that names both ways to provide it.
- **Store location:** `$DEPLOY_KIT_HOME/credentials.json` when that variable is set. Otherwise `%APPDATA%\deploy-kit` on Windows and `$XDG_CONFIG_HOME/deploy-kit` or `~/.config/deploy-kit` elsewhere.
- **Store file:** written atomically (temporary file, then rename), with mode `0600` in a `0700` directory. The file is validated by a strict schema on every read, and a corrupt file produces a failure rather than an exception.
- **`Secret`:** holds the value in a private field. `toString`, `toJSON` and `util.inspect` all return `[redacted]`, and only `reveal()` returns the value.
- **Application secrets:** each name in `app.secrets` is read from the environment variable of the same name, for example `DATABASE_URL`, through `context.appSecrets`. Values are never read from the credential store, never written to a plan or run state, and stay wrapped in `Secret`.
- **`Secret.matches` and `Secret.hmac`** compare and digest a value without `reveal()`, so a provider can detect drift without unwrapping it.
- **CLI:** `credentials set <key>` reads the value from a hidden TTY prompt or from piped stdin, never from argv, so the value stays out of shell history. `credentials list` shows where each credential comes from, never its value.

## Provider contract

```ts
type Provider<TDesired> = {
  readonly id: ProviderId
  plan(desired: TDesired, context: ProviderContext): Promise<Result<Change[]>>
  apply(change: Change, context: ProviderContext): Promise<Result>
}

type ProviderSet = { [K in ProviderId]: Provider<DesiredState[K]> }

type ProviderContext = {
  environment: string
  credentials: CredentialResolver
  appSecrets: AppSecrets
  output?: { info(message: string): void; warn(message: string): void }
  signal?: AbortSignal
}

type Change = {
  id: string
  provider: ProviderId
  action: "create" | "update" | "delete"
  resource: string
  summary: string
  destructive: boolean
  stage?: "provision" | "finalize"
  payload: Record<string, JsonValue>
}
```

- `plan` is read-only. It compares desired state with the remote state and returns only what differs, which is what makes repeated deploys idempotent.
- `apply` performs one change and must tolerate being retried after a crash. For example, a create whose resource already exists counts as success.
- Payloads are plain JSON, so a plan can be saved and replayed later by `resume`.
- `stage` defaults to `provision`. The planner runs every provider's `provision` changes in `PROVIDER_IDS` order, then every `finalize` change in the same order. Dokploy uses it to enable HTTPS only after the DNS provider has switched the records.
- `context.output` lets a provider report progress, such as DNS propagation, while it applies. The deploy and resume commands wire it to the CLI output.
- `diffDnsZone` is the provider-agnostic DNS reconciler that the Hostinger provider uses:
  - It creates missing records.
  - It updates a record set whose values or TTL changed. Updates are destructive.
  - It deletes records that conflict with a CNAME at the same name, with one change per conflicting type: `{ zone, records }`. Deletes are destructive.
  - It never touches records at names deploy-kit does not manage.

## Hostinger DNS provider

`createHostingerDnsProvider` in `src/modules/providers/server/hostinger-dns-provider.ts` implements `Provider<DnsDesiredState>`. It talks to the Hostinger API at `https://developers.hostinger.com` and resolves its token with `context.credentials.resolve("hostinger")`. It never reads a token from anywhere else.

| File | Role |
| --- | --- |
| `hostinger-dns-provider.ts` | `plan` and `apply` |
| `hostinger-client.ts` | Authenticated requests, bounded retries, error mapping |
| `hostinger-zone.ts` | Normalization, mapping to `DnsRecord`, conflict detection, request bodies |
| `dns-propagation.ts` | Checks against the authoritative nameservers, Google and Cloudflare |
| `http-transport.ts`, `dns-lookup.ts` | The real `fetch` and `node:dns` adapters behind the `HttpTransport` and `DnsLookup` interfaces |
| `validators/hostinger-schemas.ts` | Zone responses, error bodies and update bodies |
| `validators/dns-change-schemas.ts` | DNS change payloads, re-validated before every apply |

### Hostinger API

All of these are under `/api/dns/v1/zones/{domain}`:

| Call | Use |
| --- | --- |
| `GET` | Read the zone as record sets: `{ name, type, ttl, records: [{ content, is_disabled }] }` |
| `POST .../validate` | Validate an update body before it is sent |
| `PUT` with `overwrite: false` | Create a record set that does not exist. Nothing existing is removed |
| `PUT` with `overwrite: true` | Replace the record set with the same name and type. Other record sets are untouched |
| `DELETE` with `filters: [{ name, type }]` | Delete exactly one record set |

The provider never calls `POST .../reset` and never sends a whole zone. Every mutation names exactly one record set.

### Plan

1. A desired state with no zones returns `[]` without asking for a credential.
2. For each zone, the provider reads the record sets and normalizes them. Names are made zone-relative and lowercase, with `@` for the apex. CNAME targets lose their case and trailing dot. IPv6 addresses take their canonical form. Desired records are normalized the same way, so a converged zone plans `[]`.
3. Conflict detection refuses the plan, with one line per problem, when a managed name has:
   - a disabled record of the same or a CNAME-related type,
   - a record type deploy-kit does not manage (MX, CAA, SRV, ALIAS and others) that cannot coexist with the desired record, for example an MX where a CNAME is wanted or an ALIAS where an A is wanted,
   - NS records at that name or at a parent name, which delegate it to other nameservers.
   deploy-kit only ever changes A, AAAA, CNAME and TXT records at the names it manages.
4. Otherwise, `diffDnsZone` produces the changes. Records at other names are never part of the plan.

### Apply

`apply` performs one change and is safe to repeat:

1. The change is re-validated with `dnsChangeSchema`. The zone and record names must be valid, A needs an IPv4 address, AAAA needs an IPv6 address, CNAME needs a hostname, and the TTL must be between 60 and 86400.
2. The zone is read again, so the remote state is revalidated just before any mutation.
3. If the record set already matches, nothing is sent. This is what makes resume after a crash safe.
4. If the remote record set is no longer what was approved, nothing is sent and the step fails. For a create, the set must still be absent. For an update, it must hold the approved `previous` values. For a delete, it must hold exactly the approved values. A conflicting record that appeared since the plan also fails the step. The message asks for a new `deploy`.
5. The update body goes to `validate`, and then to `PUT` or `DELETE`.
6. The zone is read again, up to `verify.attempts` times, until the record set equals the desired set. A delete is verified once the record set is absent.
7. For creates and updates, propagation is checked.

### Propagation

- **Authoritative:** the zone's NS records are resolved, and each nameserver is queried directly. Every nameserver must serve exactly the desired value within `authoritative.attempts`. Otherwise the step fails and names what each nameserver answered. This usually means the domain does not use Hostinger nameservers. `resume` checks again without mutating anything.
- **Public resolvers:** Google (`8.8.8.8`, `8.8.4.4`) and Cloudflare (`1.1.1.1`, `1.0.0.1`) are polled within `publicResolvers.attempts`. A resolver that still returns an old answer only produces a warning, because cached answers expire with the previous TTL and waiting for them would block every deploy for up to that TTL.
- Deletes are verified through the API only. They precede a create at the same name, and that create's propagation check covers the name.

### Retries and limits

The Hostinger API allows 90 requests per minute and returns `429` with `Retry-After` when that is exceeded.

- **Limits:** a request is attempted at most `retry.maxAttempts` times (4). The delay is `max(Retry-After, base × 2^(attempt-1))`, capped at `retry.maxDelayMs`.
- **What is retried:** `429` always. `500`, `502`, `503`, `504` and network errors only for idempotent calls: `GET`, `validate`, `PUT` with `overwrite: true`, and `DELETE`. A create, which is `PUT` with `overwrite: false`, is never repeated after a server error, so a value cannot be appended twice. The step fails instead, and `resume` re-reads the zone before trying again.
- **Never retried:** `401`, `404`, `409` and `422`.

| Policy (`DEFAULT_HOSTINGER_DNS_POLICY`) | Attempts | Interval |
| --- | --- | --- |
| `retry` | 4 | 1 s, doubling, max 30 s |
| `verify` | 5 | 2 s |
| `authoritative` | 10 | 6 s |
| `publicResolvers` | 3 | 5 s |

### Credentials and errors

- `Secret.reveal()` is called only while building the `Authorization: Bearer` header of each request.
- Any occurrence of the token in an error message or validation error from Hostinger is replaced with `[redacted]`.
- Failures carry Hostinger's `correlation_id` when there is one.
- A `401` points to `HOSTINGER_API_TOKEN` and `deploy-kit credentials set hostinger`.
- A `404` on the zone explains that the domain must be in the account and use Hostinger DNS.
- A `422` keeps Hostinger's field errors as `fieldErrors`.


## Dokploy provider

`createDokployProvider` in `src/modules/providers/server/dokploy-provider.ts` implements `Provider<DokployDesiredState>`. It resolves its API key with `context.credentials.resolve("dokploy")` and sends it in the `x-api-key` header to `<dokploy.url>/api/<procedure>`. If a `ghcr` credential is present it is also used, as registry credentials for Dokploy and for the image check.

| File | Role |
| --- | --- |
| `dokploy-provider.ts` | `plan` and `apply`, credential resolution |
| `dokploy-client.ts` | Authenticated requests, retries, error mapping, redaction, response validation |
| `dokploy-discovery.ts` | Finds the project, environment and application by name |
| `dokploy-plan.ts` | Pure diff from discovered state to changes, revision digest |
| `dokploy-apply.ts` | One function per change kind, verification, deployment tracking |
| `dokploy-env.ts` | Parses and merges Dokploy's dotenv text |
| `oci-registry.ts` | `ImageRegistry`: checks that `image:tag` exists through the OCI distribution API |
| `http-retry.ts` | Retry loop and redaction shared with the Hostinger client |
| `validators/dokploy-schemas.ts` | API responses |
| `validators/dokploy-change-schemas.ts` | Change payloads, re-validated before every apply |

### Dokploy API

| Procedure | Use |
| --- | --- |
| `GET project.all` | Discovery: projects, their environments and application ids |
| `GET application.one` | Application state, including `env`, Docker source, `domains` and `deployments` |
| `GET deployment.all` | Deployment status, newest first |
| `POST project.create` | Create the project. Dokploy also creates a `production` environment |
| `POST environment.create` | Create the environment |
| `POST application.create` | Create the application |
| `POST application.saveDockerProvider` | Image, registry URL, username and password |
| `POST application.saveEnvironment` | Env text. Build args, build secrets and `createEnvFile` are sent back unchanged |
| `POST domain.create`, `POST domain.update` | Routing and HTTPS |
| `POST application.deploy` | Queue a deployment with a deploy-kit title |

deploy-kit never calls a `delete`, `remove`, `stop` or `kill` procedure.

### Plan

Changes come out in this order, one per resource that differs:

| Change id | When |
| --- | --- |
| `dokploy:create:project/<project>` | The project is missing |
| `dokploy:create:environment/<project>/<env>` | The environment is missing |
| `dokploy:create:application/<app>` | The application is missing |
| `dokploy:update:image/<app>` | The image, or the registry credentials, differ |
| `dokploy:update:env/<app>` | A managed env key or secret differs |
| `dokploy:create\|update:domain/<host>` | The host is missing or routes to another port |
| `dokploy:update:https/<host>` | HTTPS must be turned on (`finalize`) or off (`provision`, destructive) |
| `dokploy:create:deployment/<app>` | The application is new, its image or env changed, or its last deployment did not finish with `done` |

Ownership and conflicts:

- Projects, environments and applications are matched by name. Several with the same name refuse the plan.
- An application that already has deployments from a non-Docker source, such as GitHub, is never taken over.
- Env keys and domains that are not in `deploy-kit.yaml` are never changed or removed. Comments and other lines in the env text are kept as they are.
- Registry credentials are only managed when a `ghcr` credential is available. Without one, existing credentials in Dokploy are kept, which fits public images.
- A secret with no value in the environment keeps its current Dokploy value. If Dokploy has no value either, the plan is refused.
- Payloads carry secret names, never values. A secret change is detected with `Secret.matches`.

The deployment change carries a `revision`: an HMAC, keyed with the Dokploy API key, of the image, port, HTTPS setting, env, domains and HMACs of the secret values. It is the deployment title, `deploy-kit <revision>`, so a resumed step can recognise its own deployment. A plan against a converged application returns `[]`.

### Apply

Every apply re-validates the change, reads the remote state again, and does nothing if it already matches:

1. Project, environment and application creates succeed when the resource already exists, and fail when its parent is missing.
2. Image and env changes fail with "changed after the plan was made" if the remote values are neither the approved previous values nor the desired ones.
3. Env changes merge managed keys into the existing env text, in place.
4. Domains are created over HTTP with `certificateType: none`.
5. HTTPS is enabled only once the domain's record is served by every authoritative nameserver, with the same check the DNS provider uses. Until then the step fails and `resume` retries it. Let's Encrypt is then requested through `certificateType: letsencrypt`.
6. A deployment:
   - fails if the application does not run the planned image yet,
   - succeeds without deploying if the newest deployment carries the same revision and is `done`,
   - keeps tracking it if it is still `running`,
   - otherwise checks that the image exists in the registry, and fails without deploying if it does not,
   - then calls `application.deploy` and polls `deployment.all` until the new deployment is `done`. `error` or `cancelled` fails the step with Dokploy's error message. A timeout fails the step, and `resume` keeps tracking the same deployment.
7. Every mutation is verified by reading the state again, up to `verify.attempts` times.

### Registry check

`createOciRegistry` sends `HEAD /v2/<repository>/manifests/<tag>`. On a `401` it follows the `Bearer` challenge: it asks the realm for a pull token, with Basic credentials when a `ghcr` credential is set, then repeats the request. `200` means the image exists, and `404` means it does not. `401` and `403` point to `GHCR_TOKEN`. A realm that is not HTTPS is refused, so credentials are never sent in clear text.

### Retries, limits and redaction

| Policy (`DEFAULT_DOKPLOY_POLICY`) | Attempts | Interval |
| --- | --- | --- |
| `retry` | 4 | 1 s, doubling, max 30 s |
| `verify` | 5 | 2 s |
| `deployment` | 120 | 5 s |
| `dnsReadiness.authoritative` | 10 | 6 s |
| `dnsReadiness.publicResolvers` | 3 | 5 s |

- `429` is always retried, honouring `Retry-After`. `5xx` and network errors are retried only for reads, `saveDockerProvider`, `saveEnvironment` and `domain.update`. Creates and `application.deploy` are never repeated after a server error, and `resume` re-reads the state before trying again.
- `401` points to `DOKPLOY_API_TOKEN`. `403` and `404` keep Dokploy's message. An HTML or otherwise unexpected response suggests checking `dokploy.url`.
- The API key, the GHCR token and every supplied secret value are replaced with `[redacted]` in error messages and in deployment errors. Secret values are revealed only while building a request body.

### Known limits

- A mutable tag such as `latest` is deployed again only when configuration changes or the last deployment failed. Use a new tag for each release to roll out a new image.
- An env key or domain removed from `deploy-kit.yaml` stays in Dokploy, because deploy-kit does not record ownership.

## Engine

### Planner

`createPlan` asks each provider for its changes in `PROVIDER_IDS` order:

1. `ghcr`: the image repository exists before the workflow pushes to it.
2. `github`: the workflow and its secrets exist before the first build.
3. `dokploy`: the application exists before its domains get traffic.
4. `dns`: records are switched last, once the target is ready.

A provider that throws or fails stops the plan, with a message naming that provider. Every DNS `update` or `delete` is then forced to `destructive: true`. Finally the changes are ordered by stage: every `provision` change, then every `finalize` change. The plan's `fingerprint` is the SHA-256 of the changes serialized as canonical JSON.

### Executor

`executePlan` takes the plan, the providers, a `RunStore`, an `ApprovalGate` and the previous run state, if any.

1. If the previous run is unfinished and has the same environment and fingerprint, the executor continues it and skips steps already marked `completed`. Otherwise it starts a new run with a fresh `runId`.
2. All pending destructive changes go to the approval gate in one batch, before anything runs. If approval is declined, the executor returns `approval-declined` without writing state.
3. Each pending change is applied in order. Run state is saved after every step. On the first failure, the step is marked `failed`, the run is marked `failed`, and the failure message points to `deploy-kit resume`.

### Run state

Run state lives in `.deploy-kit/runs/<environment>.json`, next to the configuration file, and is ignored by git:

```json
{
  "version": 1,
  "runId": "uuid",
  "environment": "production",
  "fingerprint": "sha256",
  "status": "running | failed | completed",
  "createdAt": "ISO",
  "updatedAt": "ISO",
  "changes": ["the full plan"],
  "steps": { "<changeId>": { "status": "pending | completed | failed", "finishedAt": "ISO", "error": "..." } }
}
```

There are two ways to continue an interrupted run:

- `deploy` plans again. If nothing changed, the fingerprint matches and the unfinished run continues. If something changed, a new run starts.
- `resume` replays the recorded plan exactly, without planning again. Use it when the remote state is mid-transition.

### Approval gate

| Situation | Result |
| --- | --- |
| `--approve-destructive` passed | approved |
| Interactive TTY | prompt, which must be answered with `yes` |
| Not interactive (CI or pipes) | declined |

## Commands

| Command | Purpose |
| --- | --- |
| `init [--force]` | Write a starter `deploy-kit.yaml` |
| `validate` | Validate the configuration offline |
| `plan [-e env]` | Show the changes. Never applies anything |
| `deploy [-e env] [--dry-run] [--approve-destructive]` | Plan, approve, apply, and resume a matching unfinished run |
| `resume [-e env] [--dry-run] [--approve-destructive]` | Continue the recorded plan of an interrupted run |
| `status [-e env]` | Show the last run and the status of each step |
| `credentials set\|list\|remove` | Manage the local credential store |

The global option `-c, --config <path>` sets the configuration file and defaults to `deploy-kit.yaml`. `-e` can be left out when only one environment is defined.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `1` | Operational failure: a provider, a step or the filesystem |
| `2` | Invalid input: the configuration or a credential key |
| `3` | Destructive changes were not approved |

## Testing

- Vitest runs the unit and CLI tests under `tests/`, mirroring the module layout.
- `tests/support/in-memory-providers.ts` implements `ProviderSet` in memory, with injectable failures and existing DNS records. It exercises the real planner, executor, approval gate and run store without network access.
- `tests/support/cli-harness.ts` runs the real Commander program against a captured `CliContext`.
- `tests/support/fake-hostinger.ts` is an in-memory Hostinger API behind `HttpTransport`. It implements the documented `GET`, `validate`, `PUT` overwrite semantics and `DELETE` filters, with scripted failures. It throws on any other host and on any `/reset` path. Its `createFakeDnsLookup` serves the fake zone as the authoritative nameservers and public resolvers, with overrides for stale or missing answers.
- `tests/support/fake-dokploy.ts` is an in-memory Dokploy behind `HttpTransport`, with the documented procedures, a queued deployment lifecycle, scripted failures, "applied, then 500" failures and a mode that ignores mutations. It throws on any other host and on any delete, remove, stop or kill procedure. `createFakeRegistry` implements the OCI Bearer challenge for public and private images.
- `tests/providers/dokploy-provider.test.ts` covers planning, conflicts, unmanaged resources, credentials, retries, redaction, drift, partial failures, resume of deployments and creates, the image gate, the DNS gate before HTTPS, and full runs through the real planner and executor with the Hostinger provider. `tests/providers/dokploy-env.test.ts` covers env parsing and merging.
- `tests/providers/hostinger-dns-provider.test.ts` covers planning, conflicts, credentials, retries, drift, validation, verification, propagation and a full run through the real planner and executor. No test reaches a real API or a real DNS server.

## Roadmap

1. **M1, DNS (done):** the Hostinger DNS provider described above.
2. **M2, Dokploy (done):** project, environment, application, registry, env, secrets, domains, HTTPS, deployments and their status.
3. **M3, Registry and CI:** GHCR repository visibility, plus GitHub Actions secrets (sealed-box encryption) and the workflow file.
4. **M4, Operations:** `--json` output, run history, rollback to the previous image, and locking against concurrent runs.

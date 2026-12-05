# deploy-kit architecture

## Goal

One declarative file, `deploy-kit.yaml`, describes an application and its environments. deploy-kit turns that file into the right state across four systems:

| Provider id | System | Responsibility |
| --- | --- | --- |
| `ghcr` | GitHub Container Registry | Image repository and its visibility |
| `github` | GitHub Actions | Deploy workflow and Actions secrets |
| `dokploy` | Dokploy | Project, application, env, secrets, domains, deployments |
| `dns` | Hostinger DNS | A, AAAA and CNAME records for each environment's domains |

M0 delivers the skeleton: configuration, credentials, provider contracts, the plan/apply engine with dry run, approval and resume, and every CLI command. The provider integrations themselves come in later milestones.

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
    ├── providers/         Provider contracts, change schema, DNS diff, M0 stubs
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

`buildDesiredState` maps a target to its DNS record type: IPv4 becomes `A`, IPv6 becomes `AAAA`, and a hostname becomes `CNAME`. Records are grouped by zone. Each environment's Dokploy application is named `<project>-<environment>`.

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
- **CLI:** `credentials set <key>` reads the value from a hidden TTY prompt or from piped stdin, never from argv, so the value stays out of shell history. `credentials list` shows where each credential comes from, never its value.

## Provider contract

```ts
type Provider<TDesired> = {
  readonly id: ProviderId
  plan(desired: TDesired, context: ProviderContext): Promise<Result<Change[]>>
  apply(change: Change, context: ProviderContext): Promise<Result>
}

type ProviderSet = { [K in ProviderId]: Provider<DesiredState[K]> }

type Change = {
  id: string
  provider: ProviderId
  action: "create" | "update" | "delete"
  resource: string
  summary: string
  destructive: boolean
  payload: Record<string, JsonValue>
}
```

- `plan` is read-only. It compares desired state with the remote state and returns only what differs, which is what makes repeated deploys idempotent.
- `apply` performs one change and must tolerate being retried after a crash. For example, a create whose resource already exists counts as success.
- Payloads are plain JSON, so a plan can be saved and replayed later by `resume`.
- `diffDnsZone` is the provider-agnostic DNS reconciler that the Hostinger adapter will use:
  - It creates missing records.
  - It updates a record whose value or TTL changed. Updates are destructive.
  - It deletes records that conflict with a CNAME at the same name. Deletes are destructive.
  - It never touches records at names deploy-kit does not manage.

## Engine

### Planner

`createPlan` asks each provider for its changes in `PROVIDER_IDS` order:

1. `ghcr`: the image repository exists before the workflow pushes to it.
2. `github`: the workflow and its secrets exist before the first build.
3. `dokploy`: the application exists before its domains get traffic.
4. `dns`: records are switched last, once the target is ready.

A provider that throws or fails stops the plan, with a message naming that provider. Every DNS `update` or `delete` is then forced to `destructive: true`. The plan's `fingerprint` is the SHA-256 of the changes serialized as canonical JSON.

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

## Roadmap after M0

1. **M1, DNS:** a Hostinger adapter using `diffDnsZone`, with record listing and upsert/delete.
2. **M2, Registry and CI:** GHCR repository visibility, plus GitHub Actions secrets (sealed-box encryption) and the workflow file.
3. **M3, Dokploy:** project, application, env, secrets, domains, triggering a deploy and polling its status.
4. **M4, Operations:** `--json` output, run history, rollback to the previous image, and locking against concurrent runs.

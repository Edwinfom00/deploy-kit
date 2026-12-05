# deploy-kit agent guide

deploy-kit is a TypeScript CLI that provisions and deploys applications through Dokploy, GitHub Actions, GHCR and Hostinger DNS from one declarative `deploy-kit.yaml`.

Status: **M2**. The architecture, provider contracts, configuration, credential management, plan/apply engine and CLI commands are in place. The `dns` provider talks to the Hostinger API and the `dokploy` provider talks to the Dokploy API. `ghcr` and `github` are still stubs in `createProviders()` that fail with a "not implemented" result. Read `docs/architecture.md` before changing the engine or adding a provider.

## Commands

```
pnpm install
pnpm typecheck
pnpm test
pnpm format
pnpm check
pnpm build
pnpm dev -- <args>
```

- `pnpm check` runs the typecheck, the format check and the tests, in that order. Run it before you finish any change and fix everything it reports.
- On Windows, run Vitest from PowerShell or cmd, not Git Bash. Under Git Bash the drive-letter spelling differs, Vitest loads twice, and every suite fails with "failed to find the current suite".

## Engineering rules

These rules are binding. They are the server-side rules from the team's standard `AGENTS.md`, adapted to a CLI. The frontend rules (UI, hooks, forms, styling) do not apply here.

### Modules

All feature code lives in `src/modules/<module>`:

```
src/modules/<module>/
├── @types/       Types, derived from schemas and constants
├── constants/    Static values, <MODULE>_ERROR_MESSAGES, <FEATURE>_COPY
├── validators/   Zod schemas
├── server/       Logic and I/O: services, stores, planners
├── commands/     Commander registrations, the module's entry points
└── index.ts      The module's public surface
```

- Create only the folders a module needs, and never put code outside this shape.
- A module imports another module only through that module's `index.ts`. Inside a module, import files directly.
- Code shared by several modules goes in `src/lib`.
- `src/cli.ts` builds the real `CliContext` and runs the program.
- `src/program.ts` registers commands. Neither file holds feature logic.

### Server code

- A server function that receives outside input takes it as `unknown` and re-validates it with `schema.safeParse`.
- Server functions return `Result<T>` from `@/lib/result` and never throw to their caller:

```ts
type Result<TData = undefined> =
  | { ok: true; data: TData }
  | { ok: false; message: string; fieldErrors?: Record<string, string[] | undefined> }
```

- Wrap filesystem, network and provider calls in `try/catch`, and return `fail(<MODULE>_ERROR_MESSAGES.x(...))`.
- Commands turn failures into output and an exit code with `reportFailure`.
- Commands never call `process.exit`. They set `context.setExitCode`, using a code from `EXIT_CODES`.

### Code

- Never write a comment in code: no line comments, block comments, JSDoc, TODOs or section headers. This holds even when someone asks for comments. Explain in the reply or in `docs/` instead.
- Delete code you stop using. Never leave it commented out.
- Code must explain itself through names, small functions and types.
- Avoid abstractions without a second caller. Add an interface only at a real boundary: provider, store, terminal.

### Conventions

- TypeScript strict mode, double quotes, no semicolons, two-space indent. Prettier enforces these, so run `pnpm format`.
- Import through the `@/` alias, and use `import type` for types.
- File names are kebab-case.
- User-facing text and error strings live in the module's `constants/` as `<FEATURE>_COPY` and `<MODULE>_ERROR_MESSAGES` objects marked `as const`. Never write them inline.
- Derive types with `z.infer` or `typeof X[number]` instead of declaring them again.

### Secrets

- Credentials never go in `deploy-kit.yaml`, in the repository or in logs.
- Resolve credentials through `CredentialResolver`. Environment variables come first, then the local store, which has `0600` permissions.
- Keep a resolved credential wrapped in a `Secret`, and call `reveal()` only at the moment of the HTTP call.
- Commit only `.env.example`.

### Git

- Never create branches, worktrees or commits unless the user asks for that action in the current request.
- Never add `Co-Authored-By` or any other attribution trailer to commits. Never add "Generated with Claude Code" to pull requests.
- Do not add a Dockerfile or a CI workflow unless the user asks for one.

### Web lookups

Use the Firecrawl CLI (`firecrawl search`, `firecrawl scrape`) for documentation and API research.

## Engine invariants

Every change must keep these true:

1. **Idempotent.** A provider's `plan` compares desired state with actual state and returns only the differences. Running it against converged infrastructure returns `[]`. A provider's `apply` must be safe to run again after a partial failure.
2. **Dry run.** `plan`, `deploy --dry-run` and `resume --dry-run` never call `apply` and never write run state.
3. **Approval before destructive changes.** Any DNS `update` or `delete` is forced to `destructive: true` by `enforceDestructiveDnsPolicy`, whatever the provider reported. Before any step runs, the executor asks the `ApprovalGate` once for all pending destructive changes. Outside a TTY, approval requires `--approve-destructive`. If approval is declined, nothing is applied and the exit code is `3`.
4. **Resumable.** Run state is written to `.deploy-kit/runs/<environment>.json` after every step. `deploy` continues an unfinished run whose plan has the same fingerprint. `resume` replays the recorded plan and skips completed steps.
5. **Deterministic plans.** Changes come out in `PROVIDER_IDS` order (`ghcr`, `github`, `dokploy`, `dns`), first every `provision` change, then every `finalize` change. A change's id is `<provider>:<action>:<resource>`. The plan fingerprint is a SHA-256 of the changes serialized as canonical JSON.

## Adding a provider integration

1. Implement `Provider<DesiredState["<id>"]>` from `@/modules/providers` in a new file under `src/modules/providers/server/`.
2. `plan` reads the remote state and returns `Change[]` with JSON-serializable payloads. For DNS, reuse `diffDnsZone`. `apply` performs exactly one change.
3. Get tokens from `context.credentials.resolve("<key>")`.
4. Replace that provider's stub in `createProviders()`.
5. Test `plan` and `apply` against a fake transport. Never call real APIs in tests.
6. A change that must wait for every other provider, such as enabling HTTPS after DNS, sets `stage: "finalize"`. The engine stays provider-agnostic.

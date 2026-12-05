import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { EXIT_CODES } from "@/lib/exit-codes"
import { useTemporaryDirectory, VALID_CONFIG_YAML } from "../support/fixtures"
import { createInMemoryProviders } from "../support/in-memory-providers"
import { runCli } from "../support/cli-harness"

const createDirectory = useTemporaryDirectory()

async function projectWithConfig(): Promise<string> {
  const cwd = await createDirectory()
  await writeFile(join(cwd, "deploy-kit.yaml"), VALID_CONFIG_YAML)
  return cwd
}

describe("cli", () => {
  it("init writes a template that validate accepts", async () => {
    const cwd = await createDirectory()
    const init = await runCli(["init"], { cwd })
    expect(init.exitCode).toBe(EXIT_CODES.success)
    const again = await runCli(["init"], { cwd })
    expect(again.exitCode).toBe(EXIT_CODES.failure)
    const validate = await runCli(["validate"], { cwd })
    expect(validate.exitCode).toBe(EXIT_CODES.success)
    expect(validate.stdout.join("\n")).toContain("production")
  })

  it("validate exits with invalid-input on a bad configuration", async () => {
    const cwd = await createDirectory()
    await writeFile(join(cwd, "deploy-kit.yaml"), "version: 2\n")
    const run = await runCli(["validate"], { cwd })
    expect(run.exitCode).toBe(EXIT_CODES.invalidInput)
    expect(run.stderr.join("\n")).toContain("version")
  })

  it("plan reports that M0 providers are not implemented", async () => {
    const run = await runCli(["plan"], { cwd: await projectWithConfig() })
    expect(run.exitCode).toBe(EXIT_CODES.failure)
    expect(run.stderr.join("\n")).toContain("not implemented")
  })

  it("deploy --dry-run prints the plan and applies nothing", async () => {
    const memory = createInMemoryProviders()
    const run = await runCli(["deploy", "--dry-run"], {
      cwd: await projectWithConfig(),
      providers: memory.providers,
    })
    expect(run.exitCode).toBe(EXIT_CODES.success)
    expect(run.stdout.join("\n")).toContain("Dry run")
    expect(memory.applied).toEqual([])
  })

  it("deploy refuses destructive DNS changes without approval when not interactive", async () => {
    const memory = createInMemoryProviders()
    memory.dnsRecords.set("acme.dev", [
      { type: "A", name: "shop", value: "198.51.100.7", ttl: 3600 },
    ])
    const cwd = await projectWithConfig()
    const refused = await runCli(["deploy"], { cwd, providers: memory.providers })
    expect(refused.exitCode).toBe(EXIT_CODES.approvalRequired)
    expect(memory.applied).toEqual([])

    const declined = await runCli(["deploy"], {
      cwd,
      providers: memory.providers,
      isInteractive: true,
      confirmAnswer: false,
    })
    expect(declined.exitCode).toBe(EXIT_CODES.approvalRequired)

    const approved = await runCli(["deploy", "--approve-destructive"], {
      cwd,
      providers: memory.providers,
    })
    expect(approved.exitCode).toBe(EXIT_CODES.success)
    expect(memory.applied.some((change) => change.action === "update")).toBe(true)
  })

  it("resume and status pick up an interrupted run", async () => {
    const memory = createInMemoryProviders()
    const cwd = await projectWithConfig()
    memory.failOn.add("dokploy:create:shop-production")

    const failed = await runCli(["deploy"], { cwd, providers: memory.providers })
    expect(failed.exitCode).toBe(EXIT_CODES.failure)
    expect(failed.stderr.join("\n")).toContain("deploy-kit resume")

    const status = await runCli(["status"], { cwd })
    expect(status.stdout.join("\n")).toMatch(/failed\s+dokploy:create:shop-production/)

    memory.failOn.clear()
    const resumed = await runCli(["resume"], { cwd, providers: memory.providers })
    expect(resumed.exitCode).toBe(EXIT_CODES.success)
    expect(resumed.stdout.join("\n")).toContain("skip ghcr:create:ghcr.io/acme/shop")

    const nothingLeft = await runCli(["resume"], { cwd, providers: memory.providers })
    expect(nothingLeft.exitCode).toBe(EXIT_CODES.failure)
  })

  it("credentials set stores a value that list reports without revealing it", async () => {
    const home = await createDirectory()
    const env = { DEPLOY_KIT_HOME: home }
    const cwd = await createDirectory()
    const set = await runCli(["credentials", "set", "hostinger"], { cwd, env, secret: "tok-123" })
    expect(set.exitCode).toBe(EXIT_CODES.success)
    const list = await runCli(["credentials", "list"], { cwd, env })
    expect(list.stdout.join("\n")).toMatch(/hostinger\s+HOSTINGER_API_TOKEN\s+store/)
    expect(list.stdout.join("\n")).not.toContain("tok-123")
    expect(await readFile(join(home, "credentials.json"), "utf8")).toContain("tok-123")

    const unknown = await runCli(["credentials", "set", "aws"], { cwd, env, secret: "x" })
    expect(unknown.exitCode).toBe(EXIT_CODES.invalidInput)
  })
})

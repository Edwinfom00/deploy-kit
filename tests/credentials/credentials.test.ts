import { readFile, stat } from "node:fs/promises"
import { inspect } from "node:util"
import { describe, expect, it } from "vitest"
import {
  createAppSecrets,
  createCredentialResolver,
  createCredentialStore,
  resolveCredentialsDirectory,
  Secret,
} from "@/modules/credentials"
import { useTemporaryDirectory } from "../support/fixtures"

const createDirectory = useTemporaryDirectory()

describe("credential store", () => {
  it("stores, lists and removes credentials", async () => {
    const store = createCredentialStore(await createDirectory())
    expect(await store.set("dokploy", "  token-1  ")).toEqual({ ok: true, data: "dokploy" })
    expect(await store.read()).toEqual({ ok: true, data: { dokploy: "token-1" } })
    expect(await store.remove("dokploy")).toEqual({ ok: true, data: true })
    expect(await store.remove("dokploy")).toEqual({ ok: true, data: false })
  })

  it("rejects unknown keys and empty values", async () => {
    const store = createCredentialStore(await createDirectory())
    expect((await store.set("aws", "x")).ok).toBe(false)
    expect((await store.set("github", "   ")).ok).toBe(false)
  })

  it.skipIf(process.platform === "win32")(
    "writes the store with owner-only permissions",
    async () => {
      const store = createCredentialStore(await createDirectory())
      await store.set("github", "ghp_example")
      expect((await stat(store.path)).mode & 0o777).toBe(0o600)
    },
  )

  it("reports a corrupt store instead of throwing", async () => {
    const directory = await createDirectory()
    const store = createCredentialStore(directory)
    await store.set("github", "ghp_example")
    const { writeFile } = await import("node:fs/promises")
    await writeFile(store.path, "{not json")
    expect((await store.read()).ok).toBe(false)
    expect(await readFile(store.path, "utf8")).toBe("{not json")
  })
})

describe("credential resolver", () => {
  it("prefers environment variables over the store", async () => {
    const store = createCredentialStore(await createDirectory())
    await store.set("hostinger", "from-store")
    await store.set("ghcr", "ghcr-from-store")
    const resolver = createCredentialResolver({ HOSTINGER_API_TOKEN: "from-env" }, store)

    const hostinger = await resolver.resolve("hostinger")
    expect(hostinger.ok && hostinger.data.reveal()).toBe("from-env")

    const statuses = await resolver.status()
    expect(statuses.ok && statuses.data.map((status) => status.source)).toEqual([
      "missing",
      "missing",
      "store",
      "env",
    ])
  })

  it("explains how to provide a missing credential", async () => {
    const resolver = createCredentialResolver({}, createCredentialStore(await createDirectory()))
    const resolved = await resolver.resolve("dokploy")
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    expect(resolved.message).toContain("DOKPLOY_API_TOKEN")
  })
})

describe("Secret", () => {
  it("never reveals its value through serialization", () => {
    const secret = new Secret("s3cr3t")
    expect(String(secret)).toBe("[redacted]")
    expect(JSON.stringify({ secret })).toBe('{"secret":"[redacted]"}')
    expect(inspect(secret)).toBe("[redacted]")
    expect(secret.reveal()).toBe("s3cr3t")
  })
})

describe("Secret comparisons", () => {
  it("compares and digests without revealing the value", () => {
    const secret = new Secret("s3cr3t")
    expect(secret.matches("s3cr3t")).toBe(true)
    expect(secret.matches("s3cr3")).toBe(false)
    expect(secret.matches(null)).toBe(false)
    expect(secret.hmac("message")).toBe(new Secret("s3cr3t").hmac("message"))
    expect(secret.hmac("message")).not.toBe(new Secret("other").hmac("message"))
    expect(secret.hmac("message")).not.toContain("s3cr3t")
  })
})

describe("createAppSecrets", () => {
  it("reads application secrets from same-named environment variables", () => {
    const secrets = createAppSecrets({ DATABASE_URL: "postgres://db", EMPTY: "" })
    expect(secrets.get("DATABASE_URL")?.matches("postgres://db")).toBe(true)
    expect(String(secrets.get("DATABASE_URL"))).toBe("[redacted]")
    expect(secrets.get("EMPTY")).toBeUndefined()
    expect(secrets.get("MISSING")).toBeUndefined()
  })
})

describe("resolveCredentialsDirectory", () => {
  it("honours DEPLOY_KIT_HOME, then platform conventions", () => {
    expect(resolveCredentialsDirectory({ DEPLOY_KIT_HOME: "/custom" }, "linux", "/home/u")).toBe(
      "/custom",
    )
    expect(resolveCredentialsDirectory({ XDG_CONFIG_HOME: "/xdg" }, "linux", "/home/u")).toMatch(
      /xdg.deploy-kit$/,
    )
    expect(resolveCredentialsDirectory({ APPDATA: "C:/AppData" }, "win32", "C:/Users/u")).toMatch(
      /AppData.deploy-kit$/,
    )
  })
})

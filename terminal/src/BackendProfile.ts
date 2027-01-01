import { parseSessionId } from "./LocalCommands";
import type { TerminalLanguage } from "./TerminalLanguage";
import { mkdir, readFile, writeFile, rename, chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

export interface TerminalDefaults {
  address: string;
  language?: TerminalLanguage;
}

export function backendOrigin(value: string): string {
  const address = value.trim();
  const loopback =
    /^(?:localhost|127\.(?:\d{1,3}\.){2}\d{1,3}|\[::1\])(?::\d+)?\/?$/i.test(
      address,
    );
  const url = new URL(
    address.includes("://")
      ? address
      : `${loopback ? "http" : "https"}://${address}`,
  );
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new Error(
      "Use a backend HTTP(S) origin without credentials, query or path.",
    );
  if (url.protocol !== "https:" && !localBackend(url.origin))
    throw new Error("Remote backends require HTTPS.");
  return url.origin;
}
export function localBackend(origin: string): boolean {
  const host = new URL(origin).hostname;
  return (
    ["localhost", "[::1]"].includes(host) ||
    /^127\.(\d{1,3}\.){2}\d{1,3}$/.test(host)
  );
}

/** User-level profile store. Windows token files use current-user DPAPI; Unix files use 0600. */
export class BackendProfiles {
  constructor(
    private directory = join(homedir(), ".veto", "terminal"),
    private signal?: AbortSignal,
  ) {}
  private async put(name: string, data: string) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const target = join(this.directory, name);
    const temporary = target + "." + randomUUID();
    await writeFile(temporary, data, { mode: 0o600 });
    await rename(temporary, target);
    if (process.platform !== "win32") await chmod(target, 0o600);
  }
  private async get(name: string): Promise<string | undefined> {
    try {
      return await readFile(join(this.directory, name), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }
  async defaults(): Promise<TerminalDefaults | undefined> {
    const stored = await this.get("settings.json");
    if (!stored) return undefined;
    const value = JSON.parse(stored);
    if (
      typeof value.address !== "string" ||
      (value.language !== undefined &&
        value.language !== "en" &&
        value.language !== "zh")
    )
      throw new Error("Invalid terminal settings in settings.json.");
    return {
      address: backendOrigin(value.address),
      ...(value.language ? { language: value.language } : {}),
    };
  }
  async saveDefaults(value: TerminalDefaults) {
    await this.put(
      "settings.json",
      JSON.stringify(
        { address: backendOrigin(value.address), language: value.language },
        null,
        2,
      ),
    );
  }
  private sessionKey(origin: string, workspace: string, userId: string) {
    return (
      this.key(origin) +
      "." +
      createHash("sha256")
        .update(JSON.stringify([workspace, userId]))
        .digest("hex") +
      ".session"
    );
  }
  async session(
    origin: string,
    workspace: string,
    userId: string,
  ): Promise<string | undefined> {
    const stored = await this.get(this.sessionKey(origin, workspace, userId));
    return stored ? parseSessionId(stored) : undefined;
  }
  async saveSession(
    origin: string,
    workspace: string,
    userId: string,
    sessionId?: string,
  ) {
    const id = sessionId === undefined ? "" : parseSessionId(sessionId);
    if (id === undefined) throw new Error("Invalid session ID.");
    await this.put(this.sessionKey(origin, workspace, userId), id);
  }
  private key(origin: string) {
    return (
      createHash("sha256").update(backendOrigin(origin)).digest("hex") +
      ".token"
    );
  }
  private async protect(value: string, decrypt: boolean): Promise<string> {
    if (process.platform !== "win32") return value;
    const operation = decrypt ? "Unprotect" : "Protect";
    const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $inputValue=[Console]::In.ReadToEnd(); $bytes=${decrypt ? "[Convert]::FromBase64String($inputValue)" : "[Text.Encoding]::UTF8.GetBytes($inputValue)"}; $result=[Security.Cryptography.ProtectedData]::${operation}($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write(${decrypt ? "[Text.Encoding]::UTF8.GetString($result)" : "[Convert]::ToBase64String($result)"});`;
    const child = Bun.spawn(
      ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
      {
        stdin: new Blob([value]),
        stdout: "pipe",
        stderr: "pipe",
        windowsHide: true,
        signal: this.signal,
        timeout: 30000,
      },
    );
    const output = await new Response(child.stdout).text();
    if ((await child.exited) !== 0)
      throw new Error("Cannot access protected terminal credentials.");
    return output;
  }
  async token(origin: string): Promise<string | undefined> {
    const stored = await this.get(this.key(origin));
    return stored ? this.protect(stored, true) : undefined;
  }
  async saveToken(origin: string, token?: string) {
    await this.put(
      this.key(origin),
      token ? await this.protect(token, false) : "",
    );
  }
}

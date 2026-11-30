import { isAbsolute } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

export interface Connection {
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
}

export interface Project {
  id: string;
  name: string;
  status: string;
  description: string | null;
  has_local_copy: boolean;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseConnection(configuration: string): Connection {
  let value: unknown;
  try {
    value = JSON.parse(configuration);
  } catch {
    throw new Error(
      "Paste the JSON configuration copied from Orbit Settings → Connections.",
    );
  }

  if (isObject(value) && "mcpServers" in value) {
    value = isObject(value.mcpServers) ? value.mcpServers.orbit : undefined;
  }

  if (
    !isObject(value) ||
    typeof value.command !== "string" ||
    !isAbsolute(value.command) ||
    !Array.isArray(value.args) ||
    !value.args.every(
      (argument): argument is string => typeof argument === "string",
    ) ||
    (value.env !== undefined &&
      (!isObject(value.env) ||
        !Object.values(value.env).every(
          (entry) => typeof entry === "string",
        ))) ||
    (value.cwd !== undefined &&
      (typeof value.cwd !== "string" || !isAbsolute(value.cwd)))
  ) {
    throw new Error(
      "The Orbit connection is invalid. Copy its configuration again from Orbit Settings → Connections.",
    );
  }

  return {
    command: value.command,
    args: value.args,
    env: value.env as Record<string, string> | undefined,
    cwd: value.cwd as string | undefined,
  };
}

export function parseProjects(value: unknown): Project[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (project) =>
        isObject(project) &&
        typeof project.id === "string" &&
        uuid.test(project.id) &&
        typeof project.name === "string" &&
        typeof project.status === "string" &&
        (project.description === null ||
          typeof project.description === "string") &&
        typeof project.has_local_copy === "boolean",
    )
  ) {
    throw new Error(
      "Orbit returned an unexpected project list. Update Orbit and try again.",
    );
  }

  return value;
}

export function projectDeepLink(projectId: string, scheme: string): string {
  if (!uuid.test(projectId) || !["orbit", "orbit-dev"].includes(scheme)) {
    throw new Error("The project link is invalid.");
  }

  return `${scheme}://projects/${projectId}`;
}

export async function readWorkspace(
  connection: Connection,
  signal?: AbortSignal,
): Promise<Project[]> {
  signal?.throwIfAborted();
  const client = new Client(
    { name: "orbit-raycast", version: "0.1.0" },
    { versionNegotiation: { mode: "legacy" } },
  );
  const transport = new StdioClientTransport({
    ...connection,
    stderr: "ignore",
  });
  // The SDK closes failed handshakes without awaiting process shutdown.
  const close = transport.close.bind(transport);
  let closing: Promise<void> | undefined;
  transport.close = () => (closing ??= close());
  const options = { signal, timeout: 10_000 };

  try {
    await client.connect(transport, options);
    const result = await client.request(
      {
        method: "tools/call",
        params: { name: "read-workspace-tool", arguments: {} },
      },
      options,
    );

    if (result.isError) {
      throw new Error("Orbit could not load the workspace.");
    }

    const text = result.content
      .filter((content) => content.type === "text")
      .map((content) => content.text)
      .join("\n");

    return parseProjects(JSON.parse(text));
  } catch {
    signal?.throwIfAborted();
    throw new Error(
      "Could not load Orbit projects. Check the MCP configuration in extension preferences and try again.",
    );
  } finally {
    await transport.close();
  }
}

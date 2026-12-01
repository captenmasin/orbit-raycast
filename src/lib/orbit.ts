import { isAbsolute } from "node:path";
import { Client, type RequestOptions } from "@modelcontextprotocol/client";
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
  icon?: string;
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

export function projectDeepLink(projectId: string): string {
  if (!uuid.test(projectId)) {
    throw new Error("The project link is invalid.");
  }

  return `orbit://projects/${projectId}`;
}

async function readTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
  options: RequestOptions,
): Promise<unknown> {
  const result = await client.request(
    { method: "tools/call", params: { name, arguments: args } },
    options,
  );
  if (result.isError)
    throw new Error("Orbit could not read the requested content.");
  return JSON.parse(
    result.content
      .filter((content) => content.type === "text")
      .map((content) => content.text)
      .join("\n"),
  );
}

async function readProjectIcon(
  client: Client,
  projectId: string,
  options: RequestOptions,
): Promise<string | undefined> {
  const details = await readTool(
    client,
    "read-project-tool",
    { project_id: projectId },
    options,
  );
  if (!isObject(details) || details.id !== projectId) return;
  if (details.icon_type === "emoji" && typeof details.icon_emoji === "string")
    return details.icon_emoji;
  if (details.icon_type !== "image") return;

  const chunks: Buffer[] = [];
  let offset = 0;
  let size: number | undefined;
  let mime: string | undefined;
  do {
    const chunk = await readTool(
      client,
      "read-asset-tool",
      { project_id: projectId, kind: "icon", offset, length: 65536 },
      options,
    );
    if (
      !isObject(chunk) ||
      !Number.isSafeInteger(chunk.size) ||
      typeof chunk.size !== "number" ||
      chunk.size < 1 ||
      chunk.size > 5 * 1024 * 1024 ||
      chunk.offset !== offset ||
      typeof chunk.mime_type !== "string" ||
      ![
        "image/png",
        "image/jpeg",
        "image/gif",
        "image/webp",
        "image/svg+xml",
      ].includes(chunk.mime_type) ||
      (size !== undefined &&
        (chunk.size !== size || chunk.mime_type !== mime)) ||
      typeof chunk.content !== "string" ||
      !["base64", "utf8"].includes(String(chunk.encoding))
    )
      throw new Error("Orbit returned an invalid icon chunk.");

    const bytes = Buffer.from(
      chunk.content,
      chunk.encoding === "base64" ? "base64" : "utf8",
    );
    size = chunk.size;
    mime = chunk.mime_type;
    if (
      bytes.length < 1 ||
      bytes.length > 65536 ||
      offset + bytes.length > size
    )
      throw new Error("Orbit returned an invalid icon length.");
    offset += bytes.length;
    if (chunk.next_offset !== (offset === size ? null : offset))
      throw new Error("Orbit returned an invalid icon offset.");
    chunks.push(bytes);
  } while (offset < size);

  return `data:${mime};base64,${Buffer.concat(chunks).toString("base64")}`;
}

export async function readWorkspace(
  connection: Connection,
  signal?: AbortSignal,
  onProjects?: (projects: Project[]) => void,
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
    const projects = parseProjects(
      await readTool(client, "read-workspace-tool", {}, options),
    );
    onProjects?.(projects);

    // Populate icons after the list appears, without overwhelming the local server.
    for (let index = 0; index < projects.length; index += 4) {
      signal?.throwIfAborted();
      await Promise.all(
        projects.slice(index, index + 4).map(async (project) => {
          try {
            project.icon = await readProjectIcon(client, project.id, options);
          } catch {
            signal?.throwIfAborted();
            // A missing or unreadable icon keeps the project's initials.
          }
        }),
      );
      onProjects?.([...projects]);
    }
    return projects;
  } catch {
    signal?.throwIfAborted();
    throw new Error(
      "Could not load Orbit projects. Check the MCP configuration in extension preferences and try again.",
    );
  } finally {
    await transport.close();
  }
}

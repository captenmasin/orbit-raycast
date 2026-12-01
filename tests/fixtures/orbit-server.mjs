import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";

const project = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Orbit",
  status: "In Progress",
  description: "A local workspace",
  has_local_copy: true,
  revision: 3,
};
const methods = [];
const tools = [];
const mode = process.env.FIXTURE_MODE;
const image = Buffer.concat([
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7h0AAAAASUVORK5CYII=",
    "base64",
  ),
  Buffer.alloc(70_000, 1),
]);
const projects =
  mode === "mixed-icons"
    ? [
        project,
        {
          ...project,
          id: "22222222-2222-4222-8222-222222222222",
          name: "Uploaded icon",
        },
        {
          ...project,
          id: "33333333-3333-4333-8333-333333333333",
          name: "Initials",
        },
      ]
    : [project];

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  methods.push(message.method);
  if (message.method === "tools/call") tools.push(message.params.name);
  writeFileSync(
    process.env.FIXTURE_STATE,
    JSON.stringify({ pid: process.pid, methods, tools }),
  );
  if (message.id === undefined) continue;

  let result;
  if (message.method === "initialize") {
    if (mode === "hang-initialize") continue;
    result = {
      protocolVersion: message.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "Orbit test server", version: "1.0.0" },
    };
  } else if (
    message.method === "tools/call" &&
    message.params.name === "read-workspace-tool"
  ) {
    if (mode === "hang") continue;
    result = {
      content: [
        {
          type: "text",
          text:
            mode === "invalid-json"
              ? "unexpected output"
              : JSON.stringify(
                  mode === "invalid-project"
                    ? [{ ...project, id: "../other" }]
                    : projects,
                ),
        },
      ],
      isError: mode === "tool-error",
    };
  } else if (
    message.method === "tools/call" &&
    message.params.name === "read-project-tool"
  ) {
    const id = message.params.arguments.project_id;
    const icon_type =
      mode === "mixed-icons"
        ? id === project.id
          ? "emoji"
          : id.startsWith("2")
            ? "image"
            : "initials"
        : mode.startsWith("icon-")
          ? "image"
          : "initials";
    result = {
      content: [
        {
          type: "text",
          text: JSON.stringify({ id, icon_type, icon_emoji: "🪐" }),
        },
      ],
    };
  } else if (
    message.method === "tools/call" &&
    message.params.name === "read-asset-tool"
  ) {
    const offset = message.params.arguments.offset;
    const bytes = image.subarray(offset, offset + 65536);
    result = {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            size: mode === "icon-oversize" ? 6 * 1024 * 1024 : image.length,
            mime_type: "image/png",
            offset,
            next_offset:
              mode === "icon-bad-offset"
                ? offset
                : offset + bytes.length < image.length
                  ? offset + bytes.length
                  : null,
            encoding: "base64",
            content: bytes.toString("base64"),
          }),
        },
      ],
      isError: mode === "icon-missing",
    };
  } else {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: "Unexpected method" },
      }) + "\n",
    );
    continue;
  }

  process.stdout.write(
    JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n",
  );
}

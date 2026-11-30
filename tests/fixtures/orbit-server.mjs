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
const mode = process.env.FIXTURE_MODE;

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  methods.push(message.method);
  writeFileSync(
    process.env.FIXTURE_STATE,
    JSON.stringify({ pid: process.pid, methods }),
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
                    : [project],
                ),
        },
      ],
      isError: mode === "tool-error",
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

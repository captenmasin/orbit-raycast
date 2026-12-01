import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import test, { type TestContext } from "node:test";
import {
  parseConnection,
  parseProjects,
  projectDeepLink,
  readWorkspace,
} from "../src/lib/orbit.ts";
import { projectInitials } from "../src/lib/project-icons.ts";

const projectId = "11111111-1111-4111-8111-111111111111";
const connection = {
  command: "/Applications/Orbit.app/Contents/Resources/build/php/php",
  args: [
    "/Applications/Orbit.app/Contents/Resources/build/app/artisan",
    "mcp:start",
    "orbit",
  ],
  env: {
    DB_DATABASE:
      "/Users/example/Library/Application Support/orbit/database/database.sqlite",
  },
};

test("accepts the exact copied Orbit configuration and the server object", () => {
  assert.deepEqual(
    parseConnection(JSON.stringify({ mcpServers: { orbit: connection } })),
    { ...connection, cwd: undefined },
  );
  assert.deepEqual(parseConnection(JSON.stringify(connection)), {
    ...connection,
    cwd: undefined,
  });
});

test("rejects missing servers, malformed JSON, and invalid process parameters", () => {
  for (const value of [
    "not json",
    "null",
    JSON.stringify({ mcpServers: { other: connection } }),
    JSON.stringify({ ...connection, command: "php" }),
    JSON.stringify({ ...connection, args: "artisan mcp:start orbit" }),
    JSON.stringify({ ...connection, args: [null] }),
    JSON.stringify({ ...connection, env: { DB_DATABASE: false } }),
    JSON.stringify({ ...connection, cwd: "relative" }),
  ]) {
    assert.throws(() => parseConnection(value), /configuration|connection/);
  }
});

test("opens projects in the installed Orbit app and rejects unsafe targets", () => {
  assert.equal(projectDeepLink(projectId), `orbit://projects/${projectId}`);
  assert.throws(() => projectDeepLink("../settings"));
});

test("accepts an empty workspace and rejects incompatible project data", () => {
  assert.deepEqual(parseProjects([]), []);
  assert.throws(() => parseProjects({ projects: [] }));
  assert.throws(() => parseProjects([{ id: projectId, name: "Orbit" }]));
});

function fixture(t: TestContext, mode = "success") {
  const directory = mkdtempSync(join(tmpdir(), "orbit-raycast-test-"));
  const stateFile = join(directory, "state.json");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return {
    connection: {
      command: process.execPath,
      args: [
        fileURLToPath(new URL("./fixtures/orbit-server.mjs", import.meta.url)),
      ],
      env: { FIXTURE_MODE: mode, FIXTURE_STATE: stateFile },
    },
    state: () =>
      JSON.parse(readFileSync(stateFile, "utf8")) as {
        pid: number;
        methods: string[];
        tools: string[];
      },
  };
}

function assertExited(pid: number) {
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
}

test("reads projects and icon metadata using read-only tools and closes the process", async (t) => {
  const server = fixture(t);
  const projects = await readWorkspace(server.connection);
  assert.equal(projects[0].name, "Orbit");
  assert.equal(projects[0].id, projectId);
  assert.equal(projects[0].has_local_copy, true);
  assert.deepEqual(server.state().methods, [
    "initialize",
    "notifications/initialized",
    "tools/call",
    "tools/call",
  ]);
  assert.deepEqual(server.state().tools, [
    "read-workspace-tool",
    "read-project-tool",
  ]);
  assertExited(server.state().pid);
});

test("shows the list before loading emoji and complete uploaded icons", async (t) => {
  const server = fixture(t, "mixed-icons");
  const updates: { name: string; icon?: string }[][] = [];
  const projects = await readWorkspace(
    server.connection,
    undefined,
    (projects) =>
      updates.push(projects.map(({ name, icon }) => ({ name, icon }))),
  );
  assert.equal(updates[0].length, 3);
  assert.equal(updates[0][0].icon, undefined);
  assert.equal(projects[0].icon, "🪐");
  assert.ok(projects[1].icon?.startsWith("data:image/png;base64,"));
  assert.equal(
    Buffer.from(projects[1].icon!.split(",")[1], "base64").length,
    70_068,
  );
  assert.equal(projects[2].icon, undefined);
  assert.equal(
    server.state().tools.filter((tool) => tool === "read-asset-tool").length,
    2,
  );
  assertExited(server.state().pid);
});

for (const mode of ["icon-missing", "icon-bad-offset", "icon-oversize"]) {
  test(`${mode} falls back to initials without losing the project`, async (t) => {
    const server = fixture(t, mode);
    const projects = await readWorkspace(server.connection);
    assert.equal(projects[0].name, "Orbit");
    assert.equal(projects[0].icon, undefined);
    assertExited(server.state().pid);
  });
}

test("matches Orbit's initials for Unicode names and escapes SVG text", () => {
  for (const [name, initial] of [
    ["🪐 Orbit", "O"],
    ["_-42 tasks", "4"],
    ["日本語", "日"],
    ["ßeta", "S"],
    ["&", "&amp;"],
    ["", "?"],
  ]) {
    const icons = projectInitials(name);
    const light = Buffer.from(icons.light.split(",")[1], "base64").toString();
    assert.ok(light.includes(`>${initial}</text>`));
    assert.notEqual(icons.light, icons.dark);
  }
});

for (const mode of ["tool-error", "invalid-json", "invalid-project"]) {
  test(`reports ${mode} without exposing server output and closes the process`, async (t) => {
    const server = fixture(t, mode);
    await assert.rejects(
      readWorkspace(server.connection),
      /Could not load Orbit projects/,
    );
    assertExited(server.state().pid);
  });
}

for (const mode of ["hang", "hang-initialize"]) {
  test(`cancels ${mode} when the command closes and cleans up`, async (t) => {
    const server = fixture(t, mode);
    const controller = new AbortController();
    const request = readWorkspace(server.connection, controller.signal);
    const rejected = assert.rejects(request, { name: "AbortError" });
    const expectedMethod = mode === "hang" ? "tools/call" : "initialize";
    let started = false;
    for (let attempt = 0; attempt < 200; attempt++) {
      try {
        started = server.state().methods.includes(expectedMethod);
      } catch {
        // The fixture has not written its state yet.
      }
      if (started) break;
      await setTimeout(10);
    }
    controller.abort();
    await rejected;
    assert.ok(
      started,
      "The server received the pending request before cancellation",
    );
    assertExited(server.state().pid);
  });
}

test("a missing executable produces a connection error", async () => {
  await assert.rejects(
    readWorkspace({ command: "/nonexistent/orbit-php", args: [] }),
    /Could not load Orbit projects/,
  );
});

test(
  "a server that never initializes times out and closes",
  { timeout: 15_000 },
  async (t) => {
    const server = fixture(t, "hang-initialize");
    await assert.rejects(
      readWorkspace(server.connection),
      /Could not load Orbit projects/,
    );
    assertExited(server.state().pid);
  },
);

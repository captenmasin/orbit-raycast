import { useEffect, useState } from "react";
import {
  Action,
  ActionPanel,
  Icon,
  Keyboard,
  List,
  getPreferenceValues,
  openExtensionPreferences,
} from "@raycast/api";
import {
  parseConnection,
  projectDeepLink,
  readWorkspace,
  type Project,
} from "./lib/orbit.ts";
import { projectInitials } from "./lib/project-icons.ts";

export default function SearchProjects() {
  const preferences = getPreferenceValues<Preferences>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    setProjects([]);

    async function load() {
      try {
        const connection = parseConnection(preferences.mcpConfiguration);
        await readWorkspace(connection, controller.signal, (workspace) => {
          if (!controller.signal.aborted) {
            setProjects([...workspace]);
            setLoading(false);
          }
        });
      } catch (error) {
        if (!controller.signal.aborted)
          setError(
            error instanceof Error
              ? error.message
              : "Could not load Orbit projects.",
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [preferences.mcpConfiguration, refresh]);

  const connectionActions = (
    <>
      <Action
        title="Refresh Projects"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={() => setRefresh((value) => value + 1)}
      />
      <Action
        title="Open Extension Preferences"
        icon={Icon.Gear}
        onAction={openExtensionPreferences}
      />
    </>
  );

  return (
    <List
      isLoading={loading}
      searchBarPlaceholder="Search projects by name, status, or description"
    >
      <List.EmptyView
        icon={error ? Icon.ExclamationMark : Icon.MagnifyingGlass}
        title={
          error
            ? "Could Not Load Projects"
            : loading
              ? "Loading Projects"
              : "No Projects Found"
        }
        description={error}
        actions={<ActionPanel>{connectionActions}</ActionPanel>}
      />
      {projects.map((project) => {
        const url = projectDeepLink(project.id);
        const initials = projectInitials(project.name);
        return (
          <List.Item
            key={project.id}
            id={project.id}
            title={project.name}
            subtitle={project.description ?? undefined}
            icon={{ source: project.icon ?? initials, fallback: initials }}
            keywords={[project.status, project.description ?? ""]}
            accessories={[
              ...(project.has_local_copy
                ? [
                    {
                      icon: Icon.Folder,
                      tooltip: "Has a local folder",
                    },
                  ]
                : []),
              { text: project.status },
            ]}
            actions={
              <ActionPanel>
                <Action.Open
                  title="Open in Orbit"
                  icon={Icon.AppWindow}
                  target={url}
                />
                <Action.CopyToClipboard
                  title="Copy Project Link"
                  content={url}
                />
                {connectionActions}
              </ActionPanel>
            }
          />
        );
      })}
    </List>
  );
}

import {
  Action,
  Icon,
  Keyboard,
  openExtensionPreferences,
  type Image,
} from "@raycast/api";
import type { Project } from "../lib/orbit.ts";
import { projectInitials } from "../lib/project-icons.ts";

export function projectIcon(project: Project): Image {
  const initials = projectInitials(project.name);
  return { source: project.icon ?? initials, fallback: initials };
}

export function ConnectionActions({ refresh }: { refresh: () => void }) {
  return (
    <>
      <Action
        title="Refresh"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={refresh}
      />
      <Action
        title="Open Extension Preferences"
        icon={Icon.Gear}
        onAction={openExtensionPreferences}
      />
    </>
  );
}

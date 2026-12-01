import { useEffect, useState } from "react";
import { getPreferenceValues } from "@raycast/api";
import { parseConnection, readWorkspace, type Project } from "../lib/orbit.ts";
import { readProject, type ProjectDetails } from "../lib/projects.ts";

export function connection() {
  return parseConnection(getPreferenceValues<Preferences>().mcpConfiguration);
}

export function useWorkspace() {
  const configuration = getPreferenceValues<Preferences>().mcpConfiguration;
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setProjects([]);
    setLoading(true);
    setError(undefined);
    async function load() {
      try {
        await readWorkspace(
          parseConnection(configuration),
          controller.signal,
          (projects) => {
            if (!controller.signal.aborted) setProjects([...projects]);
          },
        );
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
  }, [configuration, revision]);
  return {
    projects,
    loading,
    error,
    refresh: () => setRevision((value) => value + 1),
  };
}

export function useProject(projectId: string) {
  const configuration = getPreferenceValues<Preferences>().mcpConfiguration;
  const [details, setDetails] = useState<ProjectDetails>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setDetails(undefined);
    setError(undefined);
    setLoading(Boolean(projectId));
    async function load() {
      if (!projectId) return;
      try {
        const details = await readProject(
          parseConnection(configuration),
          projectId,
          controller.signal,
        );
        if (!controller.signal.aborted) setDetails(details);
      } catch (error) {
        if (!controller.signal.aborted)
          setError(
            error instanceof Error
              ? error.message
              : "Could not read this project.",
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [configuration, projectId, revision]);
  return {
    details: details?.id === projectId ? details : undefined,
    loading,
    error,
    refresh: () => setRevision((value) => value + 1),
  };
}

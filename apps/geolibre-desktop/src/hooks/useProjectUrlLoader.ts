import { useAppStore } from "@geolibre/core";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  fetchProjectFromUrl,
  fetchProjectFromFileUrl,
  isFileUrl,
  projectUrlFromLocation,
} from "../lib/project-url";
import { resolveProjectXyzLayers } from "../lib/xyz-url";

export type ProjectUrlLoadState =
  | { error: null; message: null; status: "idle" }
  | { error: null; message: string; status: "loading" | "loaded" }
  | { error: string; message: null; status: "error" };

export function useProjectUrlLoader(): ProjectUrlLoadState {
  const loadProject = useAppStore((state) => state.loadProject);
  const projectUrl = useMemo(() => projectUrlFromLocation(), []);
  const clearMessageTimeoutRef = useRef<number | null>(null);
  const [state, setState] = useState<ProjectUrlLoadState>({
    error: null,
    message: null,
    status: "idle",
  });

  useEffect(() => {
    if (!projectUrl) return;

    const abortController = new AbortController();
    setState({
      error: null,
      message: "Loading project from URL...",
      status: "loading",
    });

    // file:// URLs are handled differently: read via Tauri instead of fetch
    const loadPromise = isFileUrl(projectUrl)
      ? fetchProjectFromFileUrl(projectUrl)
          .catch(async (error) => {
            // file:// loads don't have xyz layers to resolve, so skip that step
            throw error;
          })
      : fetchProjectFromUrl(projectUrl, { signal: abortController.signal }).then(
          (project) => resolveProjectXyzLayers(project, abortController.signal),
        );

    void loadPromise
      .then((project) => {
        if (abortController.signal.aborted) return;
        // A `?url=` deep link is reloaded on every visit, so treat it as
        // transient rather than persisting it to the recent-projects list.
        // However, for file:// URLs, extract the actual file path for the source
        // so the project can be re-saved.
        const source = isFileUrl(projectUrl) ? projectUrl : projectUrl;
        loadProject(project, source, { rememberRecent: false });
        setState({
          error: null,
          message: `Loaded ${project.name}`,
          status: "loaded",
        });
        clearMessageTimeoutRef.current = window.setTimeout(() => {
          clearMessageTimeoutRef.current = null;
          setState({ error: null, message: null, status: "idle" });
        }, 4000);
      })
      .catch((error: unknown) => {
        if (abortController.signal.aborted) return;
        setState({
          error: error instanceof Error ? error.message : "Could not load the project URL.",
          message: null,
          status: "error",
        });
      });

    return () => {
      abortController.abort();
      if (clearMessageTimeoutRef.current !== null) {
        window.clearTimeout(clearMessageTimeoutRef.current);
        clearMessageTimeoutRef.current = null;
      }
    };
  }, [loadProject, projectUrl]);

  return state;
}

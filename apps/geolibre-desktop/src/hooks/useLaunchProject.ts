import { parseProject, useAppStore, type GeoLibreProject } from "@geolibre/core";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../lib/tauri-io";
import { useEffect, useRef, useState } from "react";

export type LaunchProjectState =
  | { error: null; message: null; status: "idle" }
  | { error: null; message: string; status: "loading" | "loaded" }
  | { error: string; message: null; status: "error" };

/**
 * Load a project that was passed as a command-line argument when the desktop
 * app was launched (e.g. `geolibre /path/to/project.geolibre.json`).
 *
 * This hook runs once at startup, calls `get_launch_project_path` to retrieve
 * the path (which is consumed/taken so subsequent calls return null), reads the
 * file via `read_project_file`, parses it, and loads it into the store.
 */
export function useLaunchProject(): LaunchProjectState {
  const loadProject = useAppStore((state) => state.loadProject);
  const clearMessageTimeoutRef = useRef<number | null>(null);
  const hasProcessedRef = useRef(false);
  const [state, setState] = useState<LaunchProjectState>({
    error: null,
    message: null,
    status: "idle",
  });

  useEffect(() => {
    // Only run in Tauri (desktop) builds
    if (!isTauri()) {
      console.debug("[useLaunchProject] Not in Tauri, skipping.");
      return;
    }

    // Guard against React strict mode double-invocation
    if (hasProcessedRef.current) {
      console.debug("[useLaunchProject] Already processed, skipping duplicate.");
      return;
    }
    hasProcessedRef.current = true;

    const load = async () => {
      try {
        console.debug("[useLaunchProject] Calling get_launch_project_path...");
        const path: string | null = await invoke("get_launch_project_path");
        console.debug("[useLaunchProject] get_launch_project_path returned:", path);
        if (!path) {
          console.debug("[useLaunchProject] No path returned, exiting.");
          return;
        }

        console.debug("[useLaunchProject] Setting loading state...");
        setState({
          error: null,
          message: `Loading project: ${path.split(/[/\\]/).pop() ?? path}`,
          status: "loading",
        });

        // Read the project file contents (Rust side validates the path)
        console.debug("[useLaunchProject] Reading project file:", path);
        const contents: string = await invoke("read_project_file", { path });

        // Parse into a GeoLibre project
        console.debug("[useLaunchProject] Parsing project...");
        const project: GeoLibreProject = parseProject(contents);

        // Load into the store
        console.debug("[useLaunchProject] Loading project into store:", project.name);
        loadProject(project, path, { rememberRecent: true });

        console.debug("[useLaunchProject] Project loaded successfully:", project.name);
        setState({
          error: null,
          message: `Loaded ${project.name}`,
          status: "loaded",
        });

        // Clear the success message after a delay
        clearMessageTimeoutRef.current = window.setTimeout(() => {
          clearMessageTimeoutRef.current = null;
          setState({ error: null, message: null, status: "idle" });
        }, 4000);
      } catch (error) {
        console.error("[useLaunchProject] Error loading project:", error);
        setState({
          error: error instanceof Error ? error.message : "Could not load the project file.",
          message: null,
          status: "error",
        });
      }
    };

    void load();

    // No cleanup needed - hasProcessedRef prevents re-runs,
    // and the project path is one-time (taken by Rust side).
  }, [loadProject]);

  return state;
}
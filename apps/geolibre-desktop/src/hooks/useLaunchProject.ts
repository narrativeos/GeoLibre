import { parseProject, useAppStore, type GeoLibreProject } from "@geolibre/core";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../lib/tauri-io";
import { useEffect, useRef, useState } from "react";

/**
 * Synchronously read the CLI launch project path injected by the Rust side
 * into `window.__TAURI_LAUNCH_PROJECT_PATH`. This is set during window
 * creation (before the first render) so both `useLaunchProject` and
 * `useStartupProject` can read it synchronously during render, avoiding
 * any race condition.
 */
export function getLaunchProjectPath(): string | null {
  if (typeof window === "undefined") return null;
  const val = (window as any).__TAURI_LAUNCH_PROJECT_PATH;
  return typeof val === "string" ? val : null;
}

export function hasLaunchProject(): boolean {
  return getLaunchProjectPath() !== null;
}

export type LaunchProjectState =
  | { error: null; message: null; status: "idle" }
  | { error: null; message: string; status: "loading" | "loaded" }
  | { error: string; message: null; status: "error" };

/**
 * Load a project that was passed as a command-line argument when the desktop
 * app was launched (e.g. `geolibre /path/to/project.geolibre.json`).
 *
 * The Rust side injects the path as `window.__TAURI_LAUNCH_PROJECT_PATH` during
 * window creation. This hook reads it synchronously, reads the file via
 * `read_project_file`, parses it, and loads it into the store.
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

  // No async probe needed: the Rust side injects the launch project path as
  // `window.__TAURI_LAUNCH_PROJECT_PATH` during window creation, so both
  // useLaunchProject and useStartupProject can read it synchronously during
  // the first render.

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

    // Read the CLI launch project path synchronously from the global variable
    // injected by the Rust side during window creation.
    const path = getLaunchProjectPath();
    if (!path) {
      console.debug("[useLaunchProject] No CLI launch project path, exiting.");
      return;
    }

    const load = async () => {
      try {
        console.debug("[useLaunchProject] Loading project from CLI path:", path);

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
    // and the project path is read from a global variable.
  }, [loadProject]);

  return state;
}
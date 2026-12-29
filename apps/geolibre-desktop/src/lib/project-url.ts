import { parseProject, type GeoLibreProject } from "@geolibre/core";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./tauri-io";
import type { ShareRole } from "./share-geolibre";
import { normalizeProjectUrl } from "./urls";
import { WHITEBOX_TOOL_PARAM } from "./whitebox-tool-param";

// Query parameters that carry a `.geolibre.json` project URL deep link. A bare
// `?https://...` query (no key) is also accepted by `projectUrlFromLocation`.
export const PROJECT_URL_PARAMS = ["url", "project", "projectUrl", "project_url"];

/**
 * Parses a share role string ("view", "comment", "edit") into a valid ShareRole or null.
 */
export function parseShareRole(value: unknown): ShareRole | null {
  if (value === "view" || value === "comment" || value === "edit") {
    return value;
  }
  return null;
}

/**
 * Reads a share access role from the current `window.location` query string if present (?role=view, ?role=comment, ?role=edit).
 */
export function shareRoleFromLocation(): ShareRole | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  return parseShareRole(params.get("role") || params.get("shareRole"));
}

/**
 * Check if a URL is a `file://` URL pointing to a GeoLibre project file.
 */
function isFileProjectUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.startsWith("file://") &&
    (lower.endsWith(".geolibre.json") || lower.endsWith(".geolibre"))
  );
}

/**
 * Extract a filesystem path from a `file://` URL.
 * Handles both POSIX (`file:///path/to/file`) and Windows (`file:///C:/path/to/file`)
 * formats.
 */
function filePathFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "file:") return null;
    // On Windows, parsed.pathname is `/C:/path/to/file`, we need `C:\path\to\file`
    // On POSIX, parsed.pathname is `/path/to/file` which is already correct
    let path = decodedURIComponent(parsed.pathname);
    // Normalize Windows paths: `/C:/path` -> `C:\path`
    if (/^\/[A-Za-z]:\//.test(path)) {
      path = path.slice(1).replace(/\//g, "\\");
    }
    return path;
  } catch {
    return null;
  }
}

function decodedURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Fetch a project from a `file://` URL by reading the local file through the
 * Tauri `read_project_file` command. Returns the parsed project, or throws
 * a descriptive error.
 */
export async function fetchProjectFromFileUrl(url: string): Promise<GeoLibreProject> {
  if (!isTauri()) {
    throw new Error(
      `Local file URLs are only supported in the desktop app: ${url}`,
    );
  }
  const path = filePathFromUrl(url);
  if (!path) {
    throw new Error(`Could not extract a file path from: ${url}`);
  }
  const contents = await invoke("read_project_file", { path });
  return parseProject(contents as string);
}

/**
 * Reads a `.geolibre.json` project URL from the current `window.location` query
 * string, if one is present.
 *
 * Accepts any of {@link PROJECT_URL_PARAMS} or a bare `?https://...` query, and
 * normalizes the value via `normalizeProjectUrl` (absolute http/https only).
 * Also accepts `file://` URLs on desktop (returned as-is, not normalized).
 *
 * @returns The project URL (http/https/file), or `null` when none is present or valid.
 */
export function projectUrlFromLocation(): string | null {
  if (typeof window === "undefined") return null;

  const search = window.location.search;
  const params = new URLSearchParams(search);
  // A `?tool=` deep link puts the app in Whitebox tool mode, where `url` names a
  // tool input (e.g. a COG to subset), not a project to load (see
  // `whitebox-tool-url.ts`). Suppress the project loader so the two features
  // don't both claim `url` — otherwise the loader would try to parse a raster as
  // a `.geolibre.json` project and surface an error.
  if (params.get(WHITEBOX_TOOL_PARAM)?.trim()) return null;
  for (const key of PROJECT_URL_PARAMS) {
    const value = params.get(key);
    if (!value) continue;
    // Check for file:// URLs first (desktop-only, returned as-is)
    if (isFileProjectUrl(value)) return value;
    // Fall back to http/https normalization
    const url = normalizeProjectUrl(value);
    if (url) return url;
  }

  const bareQuery = search.startsWith("?") ? safeDecodeURIComponent(search.slice(1)).trim() : "";
  // Also accept bare file:// URLs
  if (isFileProjectUrl(bareQuery)) return bareQuery;
  return /^https?:\/\//i.test(bareQuery) ? normalizeProjectUrl(bareQuery) : null;
}

/**
 * Check if the given URL string is a `file://` URL (case-insensitive scheme).
 */
export function isFileUrl(url: string): boolean {
  return url.toLowerCase().startsWith("file://");
}

/**
 * Fetches and parses a `.geolibre.json` project from a URL, turning every
 * failure mode into a message that names the URL and the likely cause.
 *
 * A bare `fetch` rejects with an unhelpful `TypeError` ("Failed to fetch" in
 * Chromium, "Load failed" in Safari) on a network or CORS failure, and
 * `parseProject` throws a raw `SyntaxError` on malformed JSON. Both would
 * otherwise reach the UI verbatim, leaving the user with no idea what went
 * wrong (see issue #734). This wrapper distinguishes the three failure modes
 * so the caller can surface actionable feedback.
 *
 * @param projectUrl - Absolute http(s) URL to a serialized project.
 * @param options - `signal` aborts the request; `fetchImpl` is injected for
 *   testing and defaults to the global `fetch`.
 * @returns The parsed project.
 * @throws {Error} With a descriptive message on a network/CORS failure, a
 *   non-2xx response, or an unparseable/invalid project body. A
 *   caller-initiated abort propagates as the original `AbortError`.
 */
export async function fetchProjectFromUrl(
  projectUrl: string,
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<GeoLibreProject> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const signal = options.signal;

  // Shared message for any rejection that means the bytes never arrived: the
  // initial request or the body stream. A bare browser TypeError ("Failed to
  // fetch" / "Load failed") is replaced with the URL and the likely causes,
  // while the original error is preserved as `cause` so the stack survives in
  // DevTools and error-monitoring tools.
  const networkError = (cause: unknown) =>
    new Error(
      `Could not fetch the project from ${projectUrl}. The host may be ` +
        "unreachable or offline, or it may be blocking cross-origin requests " +
        "(CORS). Check the URL and your connection, then try again.",
      { cause },
    );

  // A caller-initiated abort (dialog close / unmount) surfaces as an
  // `AbortError`; let it propagate untouched so the caller can ignore it,
  // matching the abort handling in `share-geolibre.ts`.
  const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

  let response: Response;
  try {
    response = await fetchImpl(projectUrl, {
      headers: { Accept: "application/json, text/plain;q=0.9, */*;q=0.8" },
      // Always revalidate. A share host may serve the project with a long
      // freshness lifetime (share.geolibre.app sends `max-age=3600`), and a
      // shared URL is a *mutable* document: re-sharing overwrites it in place.
      // With the default cache mode the browser answers from its own copy for
      // the rest of that window, so recipients keep loading a superseded
      // project with nothing in the UI to explain it -- and because the body
      // feeds the plugin trust prompt, a stale copy can keep prompting for a
      // plugin URL the current project no longer carries. `no-cache` (not
      // `no-store`) still uses the cache; it just forces a conditional request
      // first, so an unchanged project comes back as a 304 rather than a
      // re-download.
      cache: "no-cache",
      signal,
    });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw networkError(error);
  }

  if (!response.ok) {
    // HTTP/2 drops reason phrases, so `statusText` is often empty; only append
    // it when present to avoid a stray "HTTP 404 ." with a dangling period.
    const status = response.statusText
      ? `HTTP ${response.status} ${response.statusText}`
      : `HTTP ${response.status}`;
    throw new Error(
      `Could not fetch the project from ${projectUrl}: the server responded ` + `with ${status}.`,
    );
  }

  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    // The connection can still drop while the body is streaming, even after a
    // 200; that rejects with the same opaque TypeError, so treat it the same.
    if (isAbort(error)) throw error;
    throw networkError(error);
  }

  try {
    return parseProject(text);
  } catch (error) {
    // The fetch succeeded but the body is not a usable project: malformed JSON
    // or a file missing the required GeoLibre fields. Name the URL and the
    // underlying reason rather than leaking a bare JSON.parse SyntaxError. Strip
    // parseProject's own "Invalid GeoLibre project:" prefix so the wrapper does
    // not repeat the noun it already states, but fall back to the full message
    // if stripping would leave nothing (so the colon never dangles).
    const raw = error instanceof Error ? error.message : String(error);
    const detail = raw.replace(/^Invalid GeoLibre project:\s*/i, "") || raw;
    throw new Error(
      `The file at ${projectUrl} is not a valid GeoLibre project ` + `(.geolibre.json): ${detail}`,
      { cause: error },
    );
  }
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

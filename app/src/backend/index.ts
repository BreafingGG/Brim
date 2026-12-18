import { mockBackend } from "./mock";
import { tauriBackend } from "./tauri";
import type { Backend } from "./types";

export const backend: Backend = "__TAURI_INTERNALS__" in window ? tauriBackend() : mockBackend();
export * from "./types";

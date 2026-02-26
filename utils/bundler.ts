// utils/bundler.ts
// ------------------------------------------------
// Workaround for @rollup/browser WASM loading in a WXT extension.
// The Rollup package expects `dist/bindings_wasm_bg.wasm` to be served
// alongside the JS bundle. We copy that file into the extension's
// public folder and rewrite the URL request.

import { browser } from "wxt/browser";

if (typeof globalThis !== "undefined" && typeof URL !== "undefined") {
  const OriginalURL = URL;
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  const PatchedURL = class extends OriginalURL {
    constructor(input: string | URL, base?: string | URL) {
      // Detect the internal Rollup WASM request
      if (typeof input === "string" && input.endsWith("bindings_wasm_bg.wasm")) {
        // The file will be available at `/rollup-wasm/bindings_wasm_bg.wasm`
        const newPath = browser.runtime.getURL("/rollup-wasm/bindings_wasm_bg.wasm" as any);
        super(newPath, base);
        return;
      }
      super(input, base);
    }
  } as typeof URL;
  // @ts-ignore replace global URL constructor
  (globalThis as any).URL = PatchedURL;
}

import { rollup } from "@rollup/browser";

/**
 * Resolves a relative path against a base path.
 * Example: resolveVirtualPath('src/components/button.js', '../../utils.js') -> 'utils.js'
 */
function resolveVirtualPath(importerPath: string, importee: string): string {
  // If it's not a relative path, assume it's an absolute virtual path or external
  if (!importee.startsWith(".")) return importee;

  // Get the directory of the importing file
  const importerDir = importerPath.split("/").slice(0, -1);
  const importeeParts = importee.split("/");

  const resolvedParts = [...importerDir];

  for (const part of importeeParts) {
    if (part === ".") {
      continue; // './' means current directory, do nothing
    } else if (part === "..") {
      resolvedParts.pop(); // '../' means go up one directory
    } else {
      resolvedParts.push(part); // Normal folder or file name
    }
  }

  let finalPath = resolvedParts.join("/");

  // Auto-append .js if the user forgot it in their import statement
  if (!finalPath.endsWith(".js")) {
    finalPath += ".js";
  }

  return finalPath;
}

export async function bundleScripts(entryPoint: string, files: Record<string, string>) {
  const virtualFsPlugin = {
    name: "virtual-fs",

    resolveId(source: string, importer: string | undefined) {
      // 1. Entry point (no importer)
      if (!importer) return source;

      // 2. Resolve relative paths
      const resolvedPath = resolveVirtualPath(importer, source);

      // 3. Check if the file actually exists in our memory map
      if (files[resolvedPath]) {
        return resolvedPath;
      }

      // If we can't find it, throw an error to fail the build cleanly
      throw new Error(`Could not resolve import: '${source}' from '${importer}'. Evaluated as: '${resolvedPath}'`);
    },

    load(id: string) {
      if (files[id]) {
        return files[id];
      }
      return null; // Let Rollup handle the missing file error
    },
  };

  try {
    const bundle = await rollup({
      input: entryPoint,
      plugins: [virtualFsPlugin],
    });

    const { output } = await bundle.generate({
      format: "iife",
      name: "$maymuncuk",
    });

    return output[0].code;
  } catch (error: any) {
    console.error("Bundling failed:", error);
    throw new Error(`Bundling Error: ${error.message}`);
  }
}

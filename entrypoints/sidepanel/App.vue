<template>
    <div class="workspace-container">
        <h2>Maymuncuk</h2>

        <div v-if="needsPermission" class="restore-section">
            <p>Workspace found, but requires permission to read.</p>
            <button @click="handleRestoreWorkspace" class="action-btn restore-btn">
                🔓 Restore Previous Workspace
            </button>
            <span class="divider"> or </span>
        </div>

        <button @click="handleImportFolder" class="action-btn import-btn">📁 Select New Scripts Folder</button>

        <p v-if="error" class="error-msg">Error: {{ error }}</p>

        <hr />

        <p v-if="scripts.length === 0 && !needsPermission">No scripts loaded yet.</p>

        <ul v-else class="script-list">
            <li v-for="script in scripts" :key="script.name" class="script-item">
                <span>📄 {{ script.name }}</span>
                <button @click="handleRunScript(script)" class="run-btn">▶ Run</button>
            </li>
        </ul>
    </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from "vue";
import { browser } from "wxt/browser";
import localforage from "localforage";

import { bundleScripts } from "@/utils/bundler";

interface LocalScript {
    name: string;
    content: string;
}

const scripts = ref<LocalScript[]>([]);
const error = ref<string | null>(null);
const needsPermission = ref(false);
let savedDirHandle: FileSystemDirectoryHandle | null = null;

// Reusable function to read the directory handle
// Recursive directory reader
const readDirectory = async (dirHandle: FileSystemDirectoryHandle, path = ""): Promise<LocalScript[]> => {
    let results: LocalScript[] = [];

    for await (const entry of (dirHandle as any).values()) {
        const relativePath = path ? `${path}/${entry.name}` : entry.name;

        if (entry.kind === "file" && entry.name.endsWith(".js")) {
            const file = await entry.getFile();
            const content = await file.text();
            results.push({ name: relativePath, content });
        } else if (entry.kind === "directory") {
            // Recurse into subfolder
            const subDir = await dirHandle.getDirectoryHandle(entry.name);
            const subFiles = await readDirectory(subDir, relativePath);
            results = results.concat(subFiles);
        }
    }
    return results;
};

// Add this recursive function inside your <script setup>
const readDirectoryRecursive = async (
    dirHandle: FileSystemDirectoryHandle,
    currentPath = "",
): Promise<LocalScript[]> => {
    let results: LocalScript[] = [];

    // Cast to any because TS DOM lib sometimes misses async iterators on FileSystem API
    for await (const entry of (dirHandle as any).values()) {
        const fullPath = currentPath ? `${currentPath}/${entry.name}` : entry.name;

        if (entry.kind === "file" && entry.name.endsWith(".js")) {
            const file = await entry.getFile();
            const content = await file.text();
            results.push({ name: fullPath, content });
        } else if (entry.kind === "directory") {
            // It's a folder, recurse into it!
            const subDir = await dirHandle.getDirectoryHandle(entry.name);
            const subFiles = await readDirectoryRecursive(subDir, fullPath);
            results = results.concat(subFiles);
        }
    }

    return results;
};

// Then update your original handleImportFolder and loadFilesFromHandle
// to use this new recursive function:
const loadFilesFromHandle = async (dirHandle: FileSystemDirectoryHandle) => {
    try {
        const loadedScripts = await readDirectoryRecursive(dirHandle);
        scripts.value = loadedScripts;
    } catch (err: any) {
        error.value = `Failed to read files: ${err.message}`;
    }
};

// Check for existing workspace on load
onMounted(async () => {
    try {
        savedDirHandle = await localforage.getItem<FileSystemDirectoryHandle>("workspaceHandle");

        if (savedDirHandle) {
            // Check if we already have permission (rarely 'granted' on fresh load)
            const permission = await (savedDirHandle as any).queryPermission({ mode: "read" });

            if (permission === "granted") {
                await loadFilesFromHandle(savedDirHandle);
            } else {
                // We have the handle, but need the user to click a button to request permission
                needsPermission.value = true;
            }
        }
    } catch (err: any) {
        console.error("Error loading saved handle:", err);
    }
});

// User clicks to restore the saved workspace
const handleRestoreWorkspace = async () => {
    if (!savedDirHandle) return;
    try {
        error.value = null;
        // This MUST be triggered by a user click
        const permission = await (savedDirHandle as any).requestPermission({ mode: "read" });

        if (permission === "granted") {
            needsPermission.value = false;
            await loadFilesFromHandle(savedDirHandle);
        } else {
            error.value = "Permission denied to restore workspace.";
        }
    } catch (err: any) {
        error.value = err.message;
    }
};

// User selects a completely new folder
const handleImportFolder = async () => {
    try {
        error.value = null;
        const dirHandle = await window.showDirectoryPicker();

        // Save the new handle to IndexedDB
        await localforage.setItem("workspaceHandle", dirHandle);
        savedDirHandle = dirHandle;
        needsPermission.value = false;

        await loadFilesFromHandle(dirHandle);
    } catch (err: any) {
        if (err.name !== "AbortError") error.value = err.message;
    }
};

const handleRunScript = async (script: LocalScript) => {
    try {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id) return;

        // 1. Convert our array to a map for the bundler
        // From: [{ name: 'main.js', content: '...' }]
        // To:   { 'main.js': '...', 'utils.js': '...' }
        const fileMap: Record<string, string> = {};
        scripts.value.forEach((s) => {
            fileMap[s.name] = s.content;
        });

        console.log(`Bundling ${script.name}...`);

        // 2. Run Rollup
        const bundledCode = await bundleScripts(script.name, fileMap);

        console.log(`Bundle size: ${bundledCode.length} bytes`);

        // 3. Inject the clean, bundled code
        await browser.scripting.executeScript({
            target: { tabId: tab.id },
            world: "MAIN",
            func: (code: string) => {
                // Standard injection
                const scriptEl = document.createElement("script");
                scriptEl.textContent = code;
                document.documentElement.appendChild(scriptEl);
                scriptEl.remove();
                
                // Rollup generates an IIFE named "$maymuncuk" by default
                const exports = (window as any).$maymuncuk;
                if (exports && Object.keys(exports).length > 0) {
                    console.log("📦 Workspace script exported:", exports);
                } else {
                    console.log("✅ Workspace script executed.");
                }
            },
            args: [bundledCode],
        });
    } catch (err: any) {
        console.error("Execution failed:", err);
        if (err.message?.includes("WebAssembly")) {
            error.value = "Failed to load Rollup WASM runtime. Please try reloading the extension.";
        } else {
            error.value = err.message; // Display bundling errors in the UI
        }
    }
};
</script>

<style scoped>
.workspace-container {
    padding: 16px;
    font-family: system-ui, sans-serif;
    min-width: 320px;
}
.action-btn {
    padding: 8px 12px;
    cursor: pointer;
    margin-bottom: 16px;
    border-radius: 4px;
    border: 1px solid #ccc;
    background: #f9f9f9;
}
.action-btn:hover {
    background: #e9e9e9;
}
.restore-btn {
    background: #e3f2fd;
    border-color: #90caf9;
}
.divider {
    margin: 0 8px;
    color: #666;
}
.error-msg {
    color: #d32f2f;
    background: #ffebee;
    padding: 8px;
    border-radius: 4px;
}
.script-list {
    list-style: none;
    padding: 0;
}
.script-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px;
    border-bottom: 1px solid #eee;
}
.run-btn {
    cursor: pointer;
    padding: 4px 12px;
    background: #4caf50;
    color: white;
    border: none;
    border-radius: 4px;
}
.run-btn:hover {
    background: #45a049;
}
</style>

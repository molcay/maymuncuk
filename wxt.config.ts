import { defineConfig } from "wxt";

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ["@wxt-dev/module-vue"],
  manifest: {
    permissions: ["scripting", "activeTab", "tabs", "sidePanel"],
    host_permissions: ["<all_urls>"], // Allows scripts on any site
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
    action: {},
    name: "Maymuncuk",
    description: "A browser extension that enhances your browsing experience with your favorite scripts.",
    version: "1.0.0",
  },
  runner: {
    bin: "chrome",
  },
});

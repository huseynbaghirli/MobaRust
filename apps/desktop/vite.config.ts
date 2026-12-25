import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { translations } from "./translate.mjs";

declare const process: { env: Record<string, string | undefined> };

// GitHub Actions names the repository it builds, and its releases are the ones to look at.
const releases = process.env.MOBARUST_RELEASES ?? process.env.GITHUB_REPOSITORY ?? "";

export default defineConfig({
  plugins: [translations(), react()],
  define: { __RELEASES__: JSON.stringify(releases) },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          icons: ["lucide-react"],
          terminal: ["@xterm/addon-fit", "@xterm/xterm"],
        },
      },
    },
  },
});

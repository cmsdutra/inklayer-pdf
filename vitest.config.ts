import { defineConfig } from "vitest/config";

// O pacote npm do Obsidian contém apenas os tipos. O aplicativo fornece a API.
export default defineConfig({
  resolve: {
    alias: {
      obsidian: new URL("./tests/obsidian.ts", import.meta.url).pathname,
    },
  },
});

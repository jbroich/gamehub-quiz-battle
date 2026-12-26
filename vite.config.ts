import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const game = "http://localhost:8080";

export default defineConfig({
  root: "src/client",
  plugins: [react()],
  build: { outDir: "../../dist", emptyOutDir: true },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/join": game,
      "/start": game,
      "/answer": game,
      "/alive": game,
      "/events": game,
      "/lobby": game,
    },
  },
  test: { root: ".", include: ["test/**/*.test.ts"] },
});

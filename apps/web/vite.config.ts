import { defineConfig } from "vite";

export default defineConfig({
  envDir: "../..",
  esbuild: { jsx: "automatic" },
  optimizeDeps: {
    noDiscovery: true,
    include: ["react", "react-dom", "react-dom/client", "react/jsx-dev-runtime", "react/jsx-runtime", "convex/react"],
  },
});

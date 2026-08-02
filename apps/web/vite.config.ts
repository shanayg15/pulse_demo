import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "../..", "");
  return {
    envDir: "../..",
    define: {
      "import.meta.env.VITE_PULSE_INGEST_KEY": JSON.stringify(env.VITE_PULSE_INGEST_KEY || env.PULSE_INGEST_KEY || ""),
    },
    esbuild: { jsx: "automatic" },
    optimizeDeps: {
      noDiscovery: true,
      include: ["react", "react-dom", "react-dom/client", "react/jsx-dev-runtime", "react/jsx-runtime", "convex/react"],
    },
  };
});

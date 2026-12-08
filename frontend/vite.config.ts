import { defineConfig } from "vite";

export default defineConfig({
  server: {
    proxy: {
      "/socket.io": {
        target: "http://127.0.0.1:4001",
        changeOrigin: true,
        ws: true,
      },
      "/api": {
        target: "http://127.0.0.1:4001",
        changeOrigin: true,
      },
    },
  },
});

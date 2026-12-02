/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  // GitHub Pages serves the app under /hjkland/; the deploy workflow sets
  // BASE_PATH. Local dev and tests stay at /.
  base: process.env.BASE_PATH ?? "/",
  plugins: [
    react(),
    tailwindcss(),
    // Service-worker cache for instant revisit start (非機能要件: 起動サクサク)
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "hjkland",
        short_name: "hjkland",
        description:
          "vim のカーソルを乗りこなす遊園地 — 楽しく・飽きずに・継続的に vim 操作を鍛えるブラウザゲーム",
        theme_color: "#bfe6f7",
        background_color: "#bfe6f7",
        display: "standalone",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
        ],
      },
    }),
  ],
  test: {
    // core is pure TypeScript (ADR-0005), so the default node environment is
    // enough; engine and UI tests opt into jsdom per file
    // (`// @vitest-environment jsdom`).
    environment: "node",
    // e2e/*.spec.ts belongs to Playwright, not Vitest.
    include: ["src/**/*.test.{ts,tsx}"],
  },
});

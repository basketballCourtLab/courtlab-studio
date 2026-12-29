import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** Link previews need absolute image URLs, so put the site's address in front when it is known. */
function absoluteSocialUrls(publicUrl: string): Plugin {
  return {
    name: "absolute-social-urls",
    transformIndexHtml: (html) =>
      publicUrl ? html.replaceAll('content="/og.png"', `content="${publicUrl}/og.png"`) : html,
  };
}

export default defineConfig(({ mode }) => {
  const publicUrl = (loadEnv(mode, ".", "COURTLAB_").COURTLAB_PUBLIC_URL ?? "").replace(/\/+$/, "");
  return {
    plugins: [react(), tailwindcss(), absoluteSocialUrls(publicUrl)],
    server: {
      port: 5173,
      proxy: {
        "/api": {
          target: "http://127.0.0.1:8000",
          changeOrigin: true,
        },
      },
    },
  };
});

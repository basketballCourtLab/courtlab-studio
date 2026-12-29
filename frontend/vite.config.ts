import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** Rewrite public root URLs in index.html for subpath deployments and absolute social previews. */
function rewriteHtmlUrls(base: string, publicUrl: string): Plugin {
  return {
    name: "rewrite-html-urls",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => {
        let out = html;
        if (publicUrl) {
          out = out.replaceAll('content="/og.png"', `content="${publicUrl}/og.png"`);
        } else if (base !== "/") {
          out = out.replaceAll('content="/og.png"', `content="${base}og.png"`);
        }
        return out;
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const courtlabEnv = loadEnv(mode, ".", "COURTLAB_");
  const viteEnv = loadEnv(mode, ".", "VITE_");
  const publicUrl = (process.env.COURTLAB_PUBLIC_URL ?? courtlabEnv.COURTLAB_PUBLIC_URL ?? "").replace(/\/+$/, "");
  const rawBase = process.env.VITE_BASE_PATH ?? viteEnv.VITE_BASE_PATH ?? "/";
  const base = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;
  return {
    base,
    plugins: [react(), tailwindcss(), rewriteHtmlUrls(base, publicUrl)],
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

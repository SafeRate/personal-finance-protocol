import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
/** The files the site serves as they are: the JSON Schemas, the fonts, the kit, each page's markdown twin. */
const PUBLIC = ".generated/public";

/** What the content build reads, beside the documents at the repository's root. */
const SOURCES = [
  "site/pages",
  "site/videos",
  "site/brand",
  "site/badges",
  "site/theme.js",
  "scripts",
  "src",
  "conformance",
  "json-schema",
  "registry",
  "workers/api/README.md",
  "examples",
  "skills",
  "kit",
];
/** Among those, what the files served as they are come from. A change to anything else changes only the pages' data. */
const FILES = [
  "json-schema",
  "site/brand",
  "site/badges",
  "site/theme.js",
  "skills",
  "kit",
  "src/check",
  "scripts/browser",
  "registry/question-sets",
  "registry/guidelines",
];
const under = (rel: string, roots: string[]) => roots.some((r) => rel === r || rel.startsWith(`${r}/`));
/** The path of a source inside the repository, or nothing for a file the content build doesn't read. */
function source(file: string): string | undefined {
  const rel = relative(REPO, file).split(sep).join("/");
  if (rel.startsWith("..") || rel.startsWith("apps/")) return undefined;
  return (/^[^/]+\.md$/.test(rel) && rel !== "CLAUDE.md") || under(rel, SOURCES) ? rel : undefined;
}

/**
 * The content: scripts/site/build.ts turns the repository's own documents, schemas and reference code into the data
 * the pages render, and plays the demo stories. It runs once before the app starts or builds. While the dev server
 * runs, a change to a source runs it again and reloads the page. A change to a component or a stylesheet needs none
 * of this: Vite updates those itself.
 */
function content(): Plugin {
  const build = ["run", "scripts/site/build.ts"];
  return {
    name: "pfp-content",
    config(_config, env) {
      if (!env.isPreview) execFileSync("bun", [...build, "all"], { cwd: REPO, stdio: "inherit" });
    },
    configureServer(server) {
      let timer: ReturnType<typeof setTimeout> | undefined, running: ChildProcess | undefined;
      /** What the next run has to make: every page's data, or the files as well. */
      let next: "data" | "all" | undefined;
      const rebuild = () => {
        if (running || !next) return;
        const mode = next,
          started = Date.now();
        next = undefined;
        running = spawn("bun", [...build, mode], { cwd: REPO, stdio: ["ignore", "ignore", "inherit"] });
        running.on("exit", (code) => {
          running = undefined;
          if (code === 0) {
            server.config.logger.info(`content rebuilt in ${((Date.now() - started) / 1000).toFixed(1)} s`, {
              timestamp: true,
            });
            server.ws.send({ type: "full-reload" });
          } else
            server.config.logger.error(
              "the content build failed, so the pages are as they were. Its message is above.",
              { timestamp: true },
            );
          rebuild();
        });
      };
      server.watcher.add([
        ...SOURCES.map((s) => join(REPO, s)),
        ...readdirSync(REPO)
          .filter((f) => f.endsWith(".md"))
          .map((f) => join(REPO, f)),
      ]);
      server.watcher.on("all", (_event, file) => {
        const rel = source(file);
        if (!rel) return;
        if (next !== "all") next = under(rel, FILES) ? "all" : "data";
        clearTimeout(timer);
        timer = setTimeout(rebuild, 100);
      });
    },
  };
}

/**
 * The protocol's code imports node:crypto for digests and signatures. The server has it. In a browser that import is
 * src/edge/node-crypto.ts, which does the same with @noble/hashes and @noble/curves, as it is for the file
 * check's own bundle (scripts/build-check-bundle.ts). The explorer and the WebMCP tools run the protocol's code there.
 */
function cryptoForTheBrowser(): Plugin {
  return {
    name: "pfp-crypto-for-the-browser",
    enforce: "pre",
    resolveId(source) {
      return this.environment.name === "client" && /^(node:)?crypto$/.test(source)
        ? join(REPO, "src/edge/node-crypto.ts")
        : undefined;
    },
  };
}

export default defineConfig({
  publicDir: PUBLIC,
  resolve: { tsconfigPaths: true },
  // this machine only
  server: { host: "127.0.0.1", port: 4323, strictPort: true, watch: { ignored: ["**/.generated/**"] } },
  preview: { host: "127.0.0.1", port: 4323, strictPort: true },
  plugins: [
    content(),
    cryptoForTheBrowser(),
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
});

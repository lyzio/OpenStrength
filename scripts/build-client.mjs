import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";

mkdirSync("dist/client", { recursive: true });
await build({
  entryPoints: ["src/client/main.ts"],
  bundle: true,
  minify: true,
  target: "es2022",
  outfile: "dist/client/main.js",
});
cpSync("src/client/index.html", "dist/client/index.html");
cpSync("src/client/styles.css", "dist/client/styles.css");
cpSync("src/client/manifest.webmanifest", "dist/client/manifest.webmanifest");
cpSync("src/client/icon.svg", "dist/client/icon.svg");
cpSync("src/client/sw.js", "dist/client/sw.js");
for (const f of ["icon-192.png", "icon-512.png", "icon-maskable-512.png"]) cpSync(`src/client/${f}`, `dist/client/${f}`);
cpSync("src/client/fonts", "dist/client/fonts", { recursive: true });
console.log("client built");

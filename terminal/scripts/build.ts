import {
  mkdir,
  copyFile,
  readdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { resolve } from "node:path";

// Build on the target OS/architecture so the bundled OpenTUI native library matches Bun.
const directory = resolve(import.meta.dir, "../build");
await mkdir(directory, { recursive: true });
const result = await Bun.build({
  entrypoints: [resolve(import.meta.dir, "../src/main.tsx")],
  target: "bun",
  compile: {
    outfile: `${directory}/veto-terminal${process.platform === "win32" ? ".exe" : ""}`,
  },
  minify: true,
});
if (!result.success)
  throw new AggregateError(result.logs, "Terminal build failed");
await copyFile(resolve(import.meta.dir, "../LICENSE"), `${directory}/LICENSE`);
await copyFile(
  resolve(import.meta.dir, "../BUN-LICENSE.md"),
  `${directory}/BUN-LICENSE.md`,
);
await copyFile(
  resolve(import.meta.dir, "../README.md"),
  `${directory}/README.md`,
);
// Include installed package notices, including the native renderer's bundled libraries.
// Development-package notices are extra attribution; they are not loaded at runtime.
const modules = resolve(import.meta.dir, "../node_modules");
const packages: string[] = [];
for (const entry of await readdir(modules, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
  if (entry.name.startsWith("@")) {
    for (const child of await readdir(resolve(modules, entry.name)))
      packages.push(`${entry.name}/${child}`);
  } else packages.push(entry.name);
}
let notices =
  "Veto terminal third-party notices\nBun runtime and linked-library notices: see BUN-LICENSE.md.\n";
for (const name of packages.sort()) {
  const path = resolve(modules, name);
  for (const file of await readdir(path)) {
    if (/^(license|copying|notice)([.-]|$)/i.test(file))
      notices += `\n===== ${name}/${file} =====\n${await readFile(resolve(path, file), "utf8")}\n`;
  }
}
await writeFile(`${directory}/THIRD_PARTY_LICENSES.txt`, notices);
console.log(`Terminal distribution: ${directory}`);

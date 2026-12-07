#!/usr/bin/env node
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const version = process.argv[2];

if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("Usage: node scripts/bump-version.mjs <x.y.z>");
  process.exit(1);
}

const files = [join(root, "package.json")];
for (const group of ["apps", "packages"]) {
  for (const name of readdirSync(join(root, group))) {
    const file = join(root, group, name, "package.json");
    try {
      if (statSync(file).isFile()) files.push(file);
    } catch {
      // not a package directory
    }
  }
}

for (const file of files) {
  const packageJson = JSON.parse(readFileSync(file, "utf8"));
  packageJson.version = version;
  writeFileSync(file, `${JSON.stringify(packageJson, null, 2)}\n`);
  console.log(`${packageJson.name ?? file}: ${version}`);
}

console.log("\nNext steps:");
console.log("  1. Add a CHANGELOG.md entry");
console.log("  2. Commit the version bump");
console.log(`  3. Tag and push: git tag v${version} && git push origin v${version}`);

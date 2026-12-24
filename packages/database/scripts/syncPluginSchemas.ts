import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Prisma's schema-folder mode (see ../prisma.config.ts) recursively searches
 * ONE folder for *.prisma files — it can't merge multiple physically separate
 * workspace packages directly. Most plugins need no table of their own (the
 * core PluginState slot covers shared campaign state), but one that genuinely
 * needs a queryable table owns its own model file under its own prisma/
 * directory, so its schema stays contained in the plugin rather than in this
 * core package. This script copies those files into
 * prisma/schema/<plugin-dir-name>/ before generate/migrate run, so Prisma's
 * folder search picks them up. The copies are gitignored — a plugin's own file
 * is the only committed source of truth, this is regenerated every run.
 *
 * A copy (not a symlink) is deliberate: apps/api's Docker build runs
 * `turbo prune @campaignos/api --docker`, which copies pruned package source
 * through Turborepo's own mechanism rather than a raw filesystem copy —
 * symlink preservation through that step is a real risk for this repo's actual
 * deploy path, not just a theoretical portability concern.
 *
 * Plugin packages are discovered by scanning packages/ rather than listed by
 * hand, so shipping one takes no edit here. This is NOT the "runtime plugin
 * discovery" the architecture rules forbid: it is a build step resolving files
 * on disk before `prisma generate`, and it never loads or executes plugin
 * code. What plugins the *application* knows about is still the static list in
 * @campaignos/plugin-runtime.
 */
const PLUGIN_DIR_SUFFIX = "-plugin";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const packagesDir = join(scriptDir, "..", "..");
const schemaDir = join(scriptDir, "..", "prisma", "schema");

const pluginDirs = readdirSync(packagesDir, { withFileTypes: true })
  .filter(
    (entry) => entry.isDirectory() && entry.name.endsWith(PLUGIN_DIR_SUFFIX),
  )
  .map((entry) => entry.name);

// The per-plugin clear below only reaches plugins that still exist. A copy
// left by a plugin package that has since been renamed or deleted would keep
// feeding Prisma models whose source is gone, so sweep those first. Only
// `-plugin` directories are touched: every subdirectory here is a gitignored
// copy (see .gitignore), but nothing else is this script's to remove.
if (existsSync(schemaDir)) {
  for (const entry of readdirSync(schemaDir, { withFileTypes: true })) {
    if (
      entry.isDirectory() &&
      entry.name.endsWith(PLUGIN_DIR_SUFFIX) &&
      !pluginDirs.includes(entry.name)
    ) {
      rmSync(join(schemaDir, entry.name), { recursive: true, force: true });
    }
  }
}

for (const pluginDir of pluginDirs) {
  const sourceDir = join(packagesDir, pluginDir, "prisma");
  const destDir = join(schemaDir, pluginDir);

  // Always clear first, including when the plugin no longer ships a schema —
  // a copy left behind from a previous run would keep feeding Prisma a model
  // whose source is gone.
  rmSync(destDir, { recursive: true, force: true });

  if (!existsSync(sourceDir)) {
    continue;
  }

  mkdirSync(destDir, { recursive: true });

  for (const entry of readdirSync(sourceDir)) {
    if (entry.endsWith(".prisma")) {
      cpSync(join(sourceDir, entry), join(destDir, entry));
    }
  }
}

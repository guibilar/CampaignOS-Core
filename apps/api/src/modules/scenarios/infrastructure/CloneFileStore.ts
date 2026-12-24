import { copyFile, mkdir, unlink } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { UPLOADS_DIR } from "../../../config/env";
import type { FileCopy } from "./campaignClonePlan";

/**
 * Duplicates already-uploaded files between owner directories under
 * UPLOADS_DIR when a campaign is cloned. Both endpoints of every copy are
 * URLs of the `/uploads/<ownerId>/<file>` form produced by LocalImageStore,
 * and both are resolved with the same path-traversal guard its delete()
 * uses — a URL that escapes the uploads root is skipped, never followed.
 *
 * Copies are deliberately tolerant of a missing source (the DB row's URL
 * may already dangle if the disk lost the file); the clone proceeds and the
 * new row is exactly as broken as the old one was, no worse.
 */
export class CloneFileStore {
  private toDiskPath(url: string): string | null {
    const relative = url.replace(/^\/uploads\//, "");
    const root = resolve(UPLOADS_DIR);
    const diskPath = normalize(join(root, relative));

    if (diskPath === root || !diskPath.startsWith(root + sep)) {
      return null;
    }

    return diskPath;
  }

  /**
   * Executes the plan's copies, returning the target urls that now exist on
   * disk — the caller's compensation list if the DB write fails afterwards.
   */
  async copyMany(copies: readonly FileCopy[]): Promise<string[]> {
    const copied: string[] = [];

    for (const copy of copies) {
      const sourcePath = this.toDiskPath(copy.sourceUrl);
      const targetPath = this.toDiskPath(copy.targetUrl);

      if (sourcePath === null || targetPath === null) {
        continue;
      }

      try {
        await mkdir(dirname(targetPath), { recursive: true });
        await copyFile(sourcePath, targetPath);
        copied.push(copy.targetUrl);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          // The caller never learns which copies landed when this throws,
          // so it can't compensate them: remove them here before failing.
          await this.deleteMany(copied).catch(() => undefined);
          throw error;
        }
      }
    }

    return copied;
  }

  /** Best-effort removal of previously copied files (compensation path). */
  async deleteMany(urls: readonly string[]): Promise<void> {
    for (const url of urls) {
      const diskPath = this.toDiskPath(url);
      if (diskPath === null) {
        continue;
      }

      try {
        await unlink(diskPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw error;
        }
      }
    }
  }
}

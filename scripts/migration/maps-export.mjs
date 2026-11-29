import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export const MAX_RESOURCE_FILE_BYTES = 512 * 1024 * 1024;
export const MAX_PROJECT_ASSET_BYTES = 1024 * 1024 * 1024;

const HOSTED_ID_PATTERN = /^[0-9a-hjkmnp-tv-z]{12}$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const VALID_GAMES = new Set(["quake", "goldsrc", "gower"]);
const VALID_FORMATS = new Set(["valve-220", "quake"]);
const VALID_ROLES = new Set(["owner", "editor", "viewer"]);
const VALID_BUILD_QUALITIES = new Set(["preview", "final"]);
const VALID_BUILD_STATUSES = new Set([
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);
const SINGLE_PUT_MAX_BYTES = 100 * 1024 * 1024;

const DURABLE_TABLES = [
  "users",
  "projects",
  "project_members",
  "folders",
  "folder_projects",
  "maps",
  "resource_mounts",
  "builds",
];

const EPHEMERAL_TABLES = [
  "sessions",
  "automation_grants",
  "automation_sessions",
  "oauth_transactions",
];

async function hashAndStatFile(filePath) {
  const details = await stat(filePath);
  if (!details.isFile()) {
    throw new Error(`Expected regular blob file at ${filePath}`);
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return { sha256: hash.digest("hex"), size: details.size };
}

function getExistingTables(db) {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )
    .all();
  return new Set(rows.map((row) => String(row.name)));
}

function assertIntegrity(db, label) {
  const rows = db.prepare("PRAGMA integrity_check").all();
  if (rows.length !== 1 || rows[0].integrity_check !== "ok") {
    throw new Error(`${label} failed integrity_check: ${JSON.stringify(rows)}`);
  }
  const fkViolations = db.prepare("PRAGMA foreign_key_check").all();
  if (fkViolations.length > 0) {
    throw new Error(
      `${label} failed foreign_key_check: ${JSON.stringify(fkViolations[0])}`,
    );
  }
}

function compareFolders(a, b) {
  return a.created_at - b.created_at || a.id.localeCompare(b.id);
}

export function sortFoldersTopologically(folders) {
  const byId = new Map();
  for (const folder of folders) {
    if (byId.has(folder.id)) {
      throw new Error(`Duplicate folder id: ${String(folder.id)}`);
    }
    byId.set(folder.id, folder);
  }

  const childrenByParent = new Map();
  const roots = [];
  for (const folder of folders) {
    if (folder.parent_id === null || folder.parent_id === undefined) {
      roots.push(folder);
      continue;
    }
    if (!byId.has(folder.parent_id)) {
      throw new Error(
        `Folder ${String(folder.id)} references missing parent_id ${String(folder.parent_id)}`,
      );
    }
    const siblings = childrenByParent.get(folder.parent_id) ?? [];
    siblings.push(folder);
    childrenByParent.set(folder.parent_id, siblings);
  }

  roots.sort(compareFolders);

  const ordered = [];
  const visited = new Set();
  const queue = [...roots];

  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current.id)) {
      throw new Error(
        `Folder hierarchy cycle detected at ${String(current.id)}`,
      );
    }
    visited.add(current.id);
    ordered.push(current);
    const children = (childrenByParent.get(current.id) ?? []).toSorted(
      compareFolders,
    );
    queue.push(...children);
  }

  if (ordered.length !== folders.length) {
    const stuck = folders
      .filter((folder) => !visited.has(folder.id))
      .map((folder) => String(folder.id));
    throw new Error(
      `Folder hierarchy contains a cycle involving: ${stuck.join(", ")}`,
    );
  }

  return ordered;
}

function parseJsonSafe(raw, context) {
  try {
    return JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${context}: ${message}`, { cause: error });
  }
}

function addBlobReference(referencedBlobs, sha256, declaredSize, sourceLabel) {
  if (!SHA256_HEX_PATTERN.test(sha256)) {
    throw new Error(`Invalid SHA-256 '${sha256}' in ${sourceLabel}`);
  }
  if (
    declaredSize !== null &&
    (!Number.isSafeInteger(declaredSize) ||
      declaredSize < 0 ||
      declaredSize > MAX_RESOURCE_FILE_BYTES)
  ) {
    throw new Error(
      `Invalid blob size ${String(declaredSize)} for ${sha256} in ${sourceLabel}`,
    );
  }

  const existing = referencedBlobs.get(sha256);
  if (!existing) {
    referencedBlobs.set(sha256, {
      sha256,
      declaredSize,
      references: [sourceLabel],
    });
    return;
  }
  if (
    declaredSize !== null &&
    existing.declaredSize !== null &&
    existing.declaredSize !== declaredSize
  ) {
    throw new Error(
      `Conflicting declared sizes for blob ${sha256}: ${existing.declaredSize} vs ${declaredSize}`,
    );
  }
  if (existing.declaredSize === null && declaredSize !== null) {
    existing.declaredSize = declaredSize;
  }
  existing.references.push(sourceLabel);
}

async function scanBlobsDirectory(blobsDir) {
  const details = await stat(blobsDir).catch(() => null);
  if (!details || !details.isDirectory()) {
    throw new Error(`Blobs directory does not exist: ${blobsDir}`);
  }
  const diskBlobs = [];
  const unexpectedEntries = [];
  const topEntries = await readdir(blobsDir, { withFileTypes: true });
  for (const entry of topEntries) {
    if (!entry.isDirectory() || !/^[a-f0-9]{2}$/.test(entry.name)) {
      unexpectedEntries.push(entry.name);
      continue;
    }
    const prefixDir = join(blobsDir, entry.name);
    const subEntries = await readdir(prefixDir, { withFileTypes: true });
    for (const sub of subEntries) {
      if (!sub.isFile() || !/^[a-f0-9]{62}$/.test(sub.name)) {
        unexpectedEntries.push(`${entry.name}/${sub.name}`);
        continue;
      }
      diskBlobs.push(`${entry.name}${sub.name}`);
    }
  }
  diskBlobs.sort();
  unexpectedEntries.sort();
  return { diskBlobs, unexpectedEntries };
}

export async function exportMapsServiceBundle(options) {
  const { dbPath, blobsDir, outDir, copyBlobs = false } = options;
  if (!dbPath) throw new Error("dbPath is required");
  if (!blobsDir) throw new Error("blobsDir is required");

  const dbStat = await stat(dbPath).catch(() => null);
  if (!dbStat || !dbStat.isFile()) {
    throw new Error(`maps.db file does not exist: ${dbPath}`);
  }

  const db = new DatabaseSync(dbPath, { readOnly: true });
  let exportBundle;
  let droppedEphemeralCounts;
  const projectMountHashes = new Map();

  try {
    assertIntegrity(db, "maps.db");
    const existingTables = getExistingTables(db);
    for (const tableName of DURABLE_TABLES) {
      if (!existingTables.has(tableName)) {
        throw new Error(`Missing required table in maps.db: ${tableName}`);
      }
    }

    const userColumns = db.prepare("PRAGMA table_info(users)").all();
    if (!userColumns.some((column) => column.name === "auth_subject")) {
      throw new Error("Unsupported maps.db schema: users.auth_subject missing");
    }

    const users = db
      .prepare(
        "SELECT id, auth_subject, username, display_name, is_admin, created_at, updated_at FROM users ORDER BY created_at, id",
      )
      .all();
    const seenSubjects = new Set();
    const userIds = new Set();
    for (const user of users) {
      if (typeof user.id !== "string" || user.id.length === 0) {
        throw new Error("Invalid user.id in maps.db");
      }
      if (
        typeof user.auth_subject !== "string" ||
        user.auth_subject.length === 0
      ) {
        throw new Error(`User ${user.id} is missing auth_subject`);
      }
      if (seenSubjects.has(user.auth_subject)) {
        throw new Error(`Duplicate users.auth_subject: ${user.auth_subject}`);
      }
      seenSubjects.add(user.auth_subject);
      userIds.add(user.id);
    }

    const projects = db
      .prepare(
        "SELECT id, name, game, created_by, archived_at, created_at, updated_at FROM projects ORDER BY created_at, id",
      )
      .all();
    const projectIds = new Set();
    for (const project of projects) {
      const projectId = String(project.id);
      const game = String(project.game);
      const createdBy = String(project.created_by);
      if (
        typeof project.id !== "string" ||
        !HOSTED_ID_PATTERN.test(projectId)
      ) {
        throw new Error(`Invalid hosted project.id: ${projectId}`);
      }
      if (typeof project.game !== "string" || !VALID_GAMES.has(game)) {
        throw new Error(
          `Invalid project.game '${game}' for project ${projectId}`,
        );
      }
      if (!userIds.has(createdBy)) {
        throw new Error(
          `Project ${projectId} references unknown user ${createdBy}`,
        );
      }
      projectIds.add(projectId);
    }

    const projectMembers = db
      .prepare(
        "SELECT project_id, user_id, role FROM project_members ORDER BY project_id, user_id",
      )
      .all();
    for (const member of projectMembers) {
      const role = String(member.role);
      const memberProjectId = String(member.project_id);
      const memberUserId = String(member.user_id);
      if (typeof member.role !== "string" || !VALID_ROLES.has(role)) {
        throw new Error(
          `Invalid project_members.role '${role}' for ${memberProjectId}/${memberUserId}`,
        );
      }
    }

    const rawFolders = db
      .prepare(
        "SELECT id, user_id, parent_id, name, created_at FROM folders ORDER BY created_at, id",
      )
      .all();
    const folders = sortFoldersTopologically(rawFolders);

    const folderProjects = db
      .prepare(
        "SELECT folder_id, project_id FROM folder_projects ORDER BY folder_id, project_id",
      )
      .all();

    const maps = db
      .prepare(
        "SELECT id, project_id, name, format, created_by, created_at, updated_at FROM maps ORDER BY created_at, id",
      )
      .all();
    const mapIds = new Set();
    for (const map of maps) {
      const mapId = String(map.id);
      const format = String(map.format);
      const mapProjectId = String(map.project_id);
      if (typeof map.id !== "string" || !HOSTED_ID_PATTERN.test(mapId)) {
        throw new Error(`Invalid hosted map.id: ${mapId}`);
      }
      if (typeof map.format !== "string" || !VALID_FORMATS.has(format)) {
        throw new Error(`Invalid map.format '${format}' for map ${mapId}`);
      }
      if (!projectIds.has(mapProjectId)) {
        throw new Error(
          `Map ${mapId} references unknown project ${mapProjectId}`,
        );
      }
      mapIds.add(mapId);
    }

    const resourceMounts = db
      .prepare(
        "SELECT id, project_id, ordinal, provider, provider_asset_id, expected_sha256, kind, display_name, metadata_json, created_by, created_at FROM resource_mounts ORDER BY project_id, ordinal, id",
      )
      .all();

    const referencedBlobs = new Map();

    for (const mount of resourceMounts) {
      const mountId = String(mount.id);
      const mountProjectId = String(mount.project_id);
      const expectedSha256 = String(mount.expected_sha256);
      const metadata = parseJsonSafe(
        String(mount.metadata_json),
        `resource_mounts(${mountId}).metadata_json`,
      );
      const declaredSize =
        metadata &&
        typeof metadata === "object" &&
        "size" in metadata &&
        metadata.size !== undefined &&
        metadata.size !== null
          ? metadata.size
          : null;
      addBlobReference(
        referencedBlobs,
        expectedSha256,
        declaredSize,
        `resource_mount:${mountId}`,
      );

      let projectBlobs = projectMountHashes.get(mountProjectId);
      if (!projectBlobs) {
        projectBlobs = new Map();
        projectMountHashes.set(mountProjectId, projectBlobs);
      }
      const prevSize = projectBlobs.get(expectedSha256);
      if (
        declaredSize !== null &&
        prevSize !== undefined &&
        prevSize !== null &&
        prevSize !== declaredSize
      ) {
        throw new Error(
          `Conflicting declared sizes for blob ${expectedSha256} in project ${mountProjectId}: ${prevSize} vs ${declaredSize}`,
        );
      }
      if (!projectBlobs.has(expectedSha256) || prevSize === null) {
        projectBlobs.set(expectedSha256, declaredSize);
      }

      if (declaredSize !== null) {
        let knownBytes = 0;
        for (const size of projectBlobs.values()) {
          if (size !== null) {
            knownBytes += Number(size);
          }
        }
        if (knownBytes > MAX_PROJECT_ASSET_BYTES) {
          throw new Error(
            `Project ${mountProjectId} exceeds MAX_PROJECT_ASSET_BYTES (${MAX_PROJECT_ASSET_BYTES})`,
          );
        }
      }
    }

    const rawBuilds = db
      .prepare(
        "SELECT id, map_id, requested_by, map_version, profile_id, quality, status, source_sha256, result_json, created_at, updated_at FROM builds ORDER BY created_at, id",
      )
      .all();

    let normalizedBuildsCount = 0;
    const builds = rawBuilds.map((build) => {
      const buildId = String(build.id);
      const buildMapId = String(build.map_id);
      const buildQuality = String(build.quality);
      const buildStatus = String(build.status);
      if (!mapIds.has(buildMapId)) {
        throw new Error(
          `Build ${buildId} references unknown map ${buildMapId}`,
        );
      }
      if (
        typeof build.quality !== "string" ||
        !VALID_BUILD_QUALITIES.has(buildQuality)
      ) {
        throw new Error(`Invalid build.quality '${buildQuality}'`);
      }
      if (
        typeof build.status !== "string" ||
        !VALID_BUILD_STATUSES.has(buildStatus)
      ) {
        throw new Error(`Invalid build.status '${buildStatus}'`);
      }
      if (build.source_sha256 !== null) {
        const sourceSha = String(build.source_sha256);
        if (
          typeof build.source_sha256 !== "string" ||
          !SHA256_HEX_PATTERN.test(sourceSha)
        ) {
          throw new Error(
            `Invalid builds.source_sha256 '${sourceSha}' on build ${buildId}`,
          );
        }
      }

      if (buildStatus === "queued" || buildStatus === "running") {
        normalizedBuildsCount += 1;
        return {
          ...build,
          status: "failed",
          result_json: JSON.stringify({
            error: "Build interrupted by service migration",
          }),
        };
      }

      if (buildStatus === "succeeded" && build.result_json) {
        const result = parseJsonSafe(
          String(build.result_json),
          `builds(${buildId}).result_json`,
        );
        if (result && Array.isArray(result.artifacts)) {
          for (const artifact of result.artifacts) {
            if (artifact && typeof artifact.sha256 === "string") {
              const artifactSize =
                typeof artifact.size === "number" ? artifact.size : null;
              addBlobReference(
                referencedBlobs,
                artifact.sha256,
                artifactSize,
                `build_artifact:${buildId}`,
              );
            }
          }
        }
      }

      return build;
    });

    droppedEphemeralCounts = {};
    for (const tableName of EPHEMERAL_TABLES) {
      if (existingTables.has(tableName)) {
        const row = db
          .prepare(`SELECT COUNT(*) AS count FROM ${tableName}`)
          .get();
        droppedEphemeralCounts[tableName] = Number(row.count);
      } else {
        droppedEphemeralCounts[tableName] = 0;
      }
    }

    exportBundle = {
      schemaVersion: 1,
      targetDo: {
        binding: "MAPS_SERVICE",
        className: "MapsServiceCell",
        name: "main",
      },
      tables: {
        users,
        projects,
        project_members: projectMembers,
        folders,
        folder_projects: folderProjects,
        maps,
        resource_mounts: resourceMounts,
        builds,
      },
      droppedEphemeralCounts,
      normalizedBuildsCount,
      referencedBlobs,
    };
  } finally {
    db.close();
  }

  const { diskBlobs, unexpectedEntries } = await scanBlobsDirectory(blobsDir);
  const diskBlobSet = new Set(diskBlobs);

  const verifiedBlobs = [];
  const verifiedSizeByHash = new Map();
  const sortedHashes = [...exportBundle.referencedBlobs.keys()].toSorted(
    (a, b) => a.localeCompare(b),
  );
  for (const expectedHash of sortedHashes) {
    const refInfo = exportBundle.referencedBlobs.get(expectedHash);
    const prefix = expectedHash.slice(0, 2);
    const suffix = expectedHash.slice(2);
    const sourcePath = join(blobsDir, prefix, suffix);
    if (!diskBlobSet.has(expectedHash)) {
      throw new Error(
        `Missing referenced blob ${expectedHash} at ${sourcePath} (referenced by ${refInfo.references.join(", ")})`,
      );
    }

    const actual = await hashAndStatFile(sourcePath);
    if (actual.sha256 !== expectedHash) {
      throw new Error(
        `Blob SHA-256 mismatch at ${sourcePath}: expected ${expectedHash}, got ${actual.sha256}`,
      );
    }
    if (actual.size > MAX_RESOURCE_FILE_BYTES) {
      throw new Error(
        `Blob ${expectedHash} exceeds MAX_RESOURCE_FILE_BYTES (${actual.size} > ${MAX_RESOURCE_FILE_BYTES})`,
      );
    }
    if (refInfo.declaredSize !== null && actual.size !== refInfo.declaredSize) {
      throw new Error(
        `Blob size mismatch for ${expectedHash}: expected ${refInfo.declaredSize}, got ${actual.size}`,
      );
    }

    verifiedSizeByHash.set(expectedHash, actual.size);
    verifiedBlobs.push({
      sha256: expectedHash,
      size: actual.size,
      sourceRelativePath: `${prefix}/${suffix}`,
      targetBucket: "tea-maps-blobs",
      targetKey: `blobs/${expectedHash}`,
      uploadMode:
        actual.size <= SINGLE_PUT_MAX_BYTES ? "single-put" : "multipart",
      references: refInfo.references,
    });
  }

  for (const [projectId, projectBlobs] of projectMountHashes.entries()) {
    let projectActualBytes = 0;
    for (const expectedSha256 of projectBlobs.keys()) {
      const actualSize = verifiedSizeByHash.get(expectedSha256);
      if (actualSize === undefined) {
        throw new Error(
          `Missing verified size for blob ${expectedSha256} in project ${projectId}`,
        );
      }
      projectActualBytes += actualSize;
    }
    if (projectActualBytes > MAX_PROJECT_ASSET_BYTES) {
      throw new Error(
        `Project ${projectId} exceeds MAX_PROJECT_ASSET_BYTES (${projectActualBytes} > ${MAX_PROJECT_ASSET_BYTES})`,
      );
    }
  }

  const orphanBlobs = diskBlobs
    .filter((hash) => !exportBundle.referencedBlobs.has(hash))
    .map((hash) => ({
      sha256: hash,
      sourceRelativePath: `${hash.slice(0, 2)}/${hash.slice(2)}`,
    }));

  const finalExport = {
    schemaVersion: exportBundle.schemaVersion,
    targetDo: exportBundle.targetDo,
    tables: exportBundle.tables,
    droppedEphemeralCounts: exportBundle.droppedEphemeralCounts,
    normalizedBuildsCount: exportBundle.normalizedBuildsCount,
  };

  const blobsPlan = {
    schemaVersion: 1,
    targetBinding: "BLOBS",
    targetBucket: "tea-maps-blobs",
    objects: verifiedBlobs,
    orphanBlobs,
    unexpectedEntries,
  };

  if (outDir) {
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "maps-service-export.json"),
      `${JSON.stringify(finalExport, null, 2)}\n`,
      "utf8",
    );
    await writeFile(
      join(outDir, "r2-blobs-plan.json"),
      `${JSON.stringify(blobsPlan, null, 2)}\n`,
      "utf8",
    );
    if (copyBlobs) {
      const stagedBlobsDir = join(outDir, "blobs");
      await mkdir(stagedBlobsDir, { recursive: true });
      for (const blob of verifiedBlobs) {
        const src = join(blobsDir, blob.sourceRelativePath);
        const dest = join(stagedBlobsDir, blob.sha256);
        await copyFile(src, dest);
      }
    }
  }

  return {
    exportBundle: finalExport,
    blobsPlan,
    summary: {
      users: finalExport.tables.users.length,
      projects: finalExport.tables.projects.length,
      folders: finalExport.tables.folders.length,
      maps: finalExport.tables.maps.length,
      resourceMounts: finalExport.tables.resource_mounts.length,
      builds: finalExport.tables.builds.length,
      normalizedBuildsCount: finalExport.normalizedBuildsCount,
      verifiedBlobsCount: verifiedBlobs.length,
      orphanBlobsCount: orphanBlobs.length,
      droppedEphemeralCounts,
    },
  };
}

function readFlagValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value === "" || value.startsWith("--")) {
    throw new Error(`Flag ${flag} requires a value`);
  }
  return value;
}

export function parseCliArgs(argv) {
  const parsed = { copyBlobs: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--db") {
      parsed.dbPath = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--blobs") {
      parsed.blobsDir = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--out") {
      parsed.outDir = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--copy-blobs") {
      parsed.copyBlobs = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.dbPath || !args.blobsDir) {
    throw new Error(
      "Usage: node scripts/migration/maps-export.mjs --db <maps.db> --blobs <blobs-dir> [--out <out-dir>] [--copy-blobs]",
    );
  }
  const result = await exportMapsServiceBundle(args);
  console.log(JSON.stringify(result.summary, null, 2));
}

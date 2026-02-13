'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

/**
 * Extract EXIF metadata from an Apple Photos library SQLite database.
 * Strictly read-only — never writes to the .photoslibrary.
 *
 * Strategy: copy DB files to a temp directory, then query the copy
 * using the macOS built-in sqlite3 CLI.
 */

function isPhotosLibrary(targetPath) {
  if (targetPath.endsWith('.photoslibrary')) return true;
  const dbPath = path.join(targetPath, 'database', 'Photos.sqlite');
  return fs.existsSync(dbPath);
}

function findPhotosDb(libraryPath) {
  const dbPath = path.join(libraryPath, 'database', 'Photos.sqlite');
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Photos database not found at: ${dbPath}`);
  }
  return dbPath;
}

function copyFile(src, dest) {
  try {
    fs.copyFileSync(src, dest);
  } catch (e) {
    if (e.code === 'EPERM') {
      // Fall back to cp command (different TCC context on some macOS versions)
      try {
        execFileSync('cp', [src, dest], { stdio: 'pipe' });
        return;
      } catch (cpErr) {
        // cp also failed — throw the original with a helpful message
      }
      const terminal = process.env.TERM_PROGRAM || 'your terminal app';
      throw new Error(
        `Permission denied reading Photos library.\n\n` +
        `  macOS requires Full Disk Access to read the Photos database.\n` +
        `  Grant access to ${terminal}:\n\n` +
        `    System Settings > Privacy & Security > Full Disk Access\n\n` +
        `  Then restart your terminal and try again.`
      );
    }
    throw e;
  }
}

function copyDbToTemp(dbPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loupe-photos-'));
  const baseName = path.basename(dbPath);
  const destDb = path.join(tmpDir, baseName);

  copyFile(dbPath, destDb);

  // Copy WAL and SHM if they exist (needed for consistent reads)
  for (const suffix of ['-wal', '-shm']) {
    const src = dbPath + suffix;
    if (fs.existsSync(src)) {
      copyFile(src, path.join(tmpDir, baseName + suffix));
    }
  }

  return { tmpDir, dbFile: destDb };
}

function cleanupTemp(tmpDir) {
  try {
    const files = fs.readdirSync(tmpDir);
    for (const f of files) {
      fs.unlinkSync(path.join(tmpDir, f));
    }
    fs.rmdirSync(tmpDir);
  } catch (e) {
    // non-fatal
  }
}

function runQuery(dbFile, sql) {
  try {
    const result = execFileSync('sqlite3', ['-json', dbFile, sql], {
      encoding: 'utf-8',
      maxBuffer: 100 * 1024 * 1024,
      timeout: 30000,
    });
    const trimmed = result.trim();
    if (!trimmed) return [];
    return JSON.parse(trimmed);
  } catch (e) {
    if (e.stdout && e.stdout.trim().startsWith('[')) {
      return JSON.parse(e.stdout.trim());
    }
    return [];
  }
}

function discoverColumns(dbFile) {
  // Check which tables exist
  const tables = runQuery(dbFile, "SELECT name FROM sqlite_master WHERE type='table'");
  const tableNames = new Set(tables.map(t => t.name));

  // Determine the asset table name (varies by macOS version)
  let assetTable = null;
  if (tableNames.has('ZASSET')) assetTable = 'ZASSET';
  else if (tableNames.has('ZGENERICASSET')) assetTable = 'ZGENERICASSET';
  else throw new Error('Could not find asset table (ZASSET or ZGENERICASSET) in Photos database');

  // Discover columns in ZEXTENDEDATTRIBUTES
  const extCols = new Set();
  if (tableNames.has('ZEXTENDEDATTRIBUTES')) {
    const info = runQuery(dbFile, 'PRAGMA table_info(ZEXTENDEDATTRIBUTES)');
    for (const col of info) extCols.add(col.name);
  }

  // Discover columns in ZADDITIONALASSETATTRIBUTES
  const addCols = new Set();
  if (tableNames.has('ZADDITIONALASSETATTRIBUTES')) {
    const info = runQuery(dbFile, 'PRAGMA table_info(ZADDITIONALASSETATTRIBUTES)');
    for (const col of info) addCols.add(col.name);
  }

  // Discover columns in asset table
  const assetCols = new Set();
  {
    const info = runQuery(dbFile, `PRAGMA table_info(${assetTable})`);
    for (const col of info) assetCols.add(col.name);
  }

  // Map our desired fields to actual column names
  const mapping = {
    focalLength: null,
    aperture: null,
    lensModel: null,
    cameraMake: null,
    cameraModel: null,
  };

  // Focal length candidates
  for (const col of ['ZFOCALLENGTH', 'ZEXIFFOCALLENGTH']) {
    if (extCols.has(col)) { mapping.focalLength = { table: 'ext', col }; break; }
    if (addCols.has(col)) { mapping.focalLength = { table: 'add', col }; break; }
  }

  // Aperture candidates
  for (const col of ['ZFNUMBER', 'ZAPERTURE', 'ZEXIFAPERTURE']) {
    if (extCols.has(col)) { mapping.aperture = { table: 'ext', col }; break; }
    if (addCols.has(col)) { mapping.aperture = { table: 'add', col }; break; }
  }

  // Lens model candidates
  for (const col of ['ZLENSMODEL', 'ZEXIFLENSMODEL']) {
    if (extCols.has(col)) { mapping.lensModel = { table: 'ext', col }; break; }
    if (addCols.has(col)) { mapping.lensModel = { table: 'add', col }; break; }
  }

  // Camera make
  for (const col of ['ZCAMERAMAKE', 'ZEXIFMAKE']) {
    if (extCols.has(col)) { mapping.cameraMake = { table: 'ext', col }; break; }
    if (addCols.has(col)) { mapping.cameraMake = { table: 'add', col }; break; }
  }

  // Camera model
  for (const col of ['ZCAMERAMODEL', 'ZEXIFMODEL']) {
    if (extCols.has(col)) { mapping.cameraModel = { table: 'ext', col }; break; }
    if (addCols.has(col)) { mapping.cameraModel = { table: 'add', col }; break; }
  }

  return {
    assetTable,
    hasExtended: tableNames.has('ZEXTENDEDATTRIBUTES'),
    hasAdditional: tableNames.has('ZADDITIONALASSETATTRIBUTES'),
    mapping,
  };
}

function buildQuery(schema) {
  const selects = [];
  const joins = [];
  let needsExt = false;
  let needsAdd = false;

  const ref = (m) => {
    if (!m) return 'NULL';
    if (m.table === 'ext') { needsExt = true; return `ext.${m.col}`; }
    if (m.table === 'add') { needsAdd = true; return `add.${m.col}`; }
    return 'NULL';
  };

  selects.push(`${ref(schema.mapping.focalLength)} AS focalLength`);
  selects.push(`${ref(schema.mapping.aperture)} AS aperture`);
  selects.push(`${ref(schema.mapping.lensModel)} AS lensModel`);
  selects.push(`${ref(schema.mapping.cameraMake)} AS cameraMake`);
  selects.push(`${ref(schema.mapping.cameraModel)} AS cameraModel`);

  let from = schema.assetTable + ' AS asset';

  if (needsExt && schema.hasExtended) {
    joins.push('LEFT JOIN ZEXTENDEDATTRIBUTES AS ext ON asset.ZEXTENDEDATTRIBUTES = ext.Z_PK');
  }
  if (needsAdd && schema.hasAdditional) {
    joins.push('LEFT JOIN ZADDITIONALASSETATTRIBUTES AS add ON asset.ZADDITIONALASSETATTRIBUTES = add.Z_PK');
  }

  // Filter to images only (ZKIND = 0 is photo in most versions)
  // Also try ZMEDIAGROUPTYPE or just exclude known video types
  const where = 'asset.ZKIND = 0 OR asset.ZKIND IS NULL';

  const sql = `SELECT ${selects.join(', ')} FROM ${from} ${joins.join(' ')} WHERE ${where}`;
  return sql;
}

function extractFromPhotosLibrary(libraryPath, onProgress) {
  const dbPath = findPhotosDb(libraryPath);

  if (onProgress) onProgress('Copying Photos database...');
  const { tmpDir, dbFile } = copyDbToTemp(dbPath);

  try {
    if (onProgress) onProgress('Discovering database schema...');
    const schema = discoverColumns(dbFile);

    if (onProgress) onProgress('Querying photo metadata...');
    const sql = buildQuery(schema);
    const rows = runQuery(dbFile, sql);

    // Transform to the same shape as exiftool output
    const results = [];
    for (const row of rows) {
      const focalLength = row.focalLength;
      const aperture = row.aperture;
      const lensModel = row.lensModel;
      const cameraMake = row.cameraMake || '';
      const cameraModel = row.cameraModel || '';

      // Skip rows with no useful data at all
      if (!focalLength && !aperture && !lensModel && !cameraModel) continue;

      // Build camera string: prefer model alone, add make if it's not already in model
      let camera = cameraModel || '';
      if (cameraMake && camera && !camera.toLowerCase().startsWith(cameraMake.toLowerCase())) {
        camera = cameraMake + ' ' + camera;
      } else if (cameraMake && !camera) {
        camera = cameraMake;
      }

      results.push({
        FocalLength: focalLength ? focalLength + ' mm' : null,
        FNumber: aperture || null,
        LensModel: lensModel || null,
        Model: camera || null,
      });
    }

    return results;
  } finally {
    cleanupTemp(tmpDir);
  }
}

module.exports = { isPhotosLibrary, extractFromPhotosLibrary };

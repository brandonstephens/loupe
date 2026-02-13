#!/usr/bin/env node

const { execSync, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { isPhotosLibrary, extractFromPhotosLibrary } = require('../lib/photos-db');

// Progress bar helpers
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const BAR_WIDTH = 30;

function startSpinner(message) {
  let i = 0;
  const id = setInterval(() => {
    process.stderr.write(`\r${SPINNER_FRAMES[i++ % SPINNER_FRAMES.length]} ${message}`);
  }, 80);
  return () => {
    clearInterval(id);
    process.stderr.write(`\r\x1b[K`);
  };
}

function renderProgress(completed, total) {
  const pct = Math.round((completed / total) * 100);
  const filled = Math.round((completed / total) * BAR_WIDTH);
  const bar = '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled);
  process.stderr.write(`\rExtracting EXIF data  ${bar}  ${pct}%  (${completed}/${total})`);
}

// Parse arguments
const args = process.argv.slice(2);
let targetPath = '.';
let outputFormat = 'tab';
let outputFile = null;
let useCache = true;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--json') {
    outputFormat = 'json';
  } else if (arg === '--csv') {
    outputFormat = 'csv';
  } else if (arg === '--output' || arg === '-o') {
    outputFile = args[++i];
    outputFormat = 'csv';
  } else if (arg === '--no-cache') {
    useCache = false;
  } else if (arg === '--help' || arg === '-h') {
    console.log(`
loupe - analyze focal length and aperture stats from your photos

Usage:
  loupe [path] [options]

Arguments:
  path              Directory to scan, or .photoslibrary path
                    (defaults to current directory)

Options:
  --json            Output as JSON
  --csv             Output as CSV
  --output, -o      Write CSV to file
  --no-cache        Skip cache, re-extract all EXIF data
  --help, -h        Show this help

Supported file types:
  JPEG (.jpg, .jpeg), HEIC (.heic, .heif), RAW (.cr2, .cr3, .nef,
  .arw, .raf, .dng, .orf, .rw2)

Examples:
  loupe
  loupe ./photos
  loupe ~/Pictures/Photos\\ Library.photoslibrary
  loupe --json | jq '.focal_lengths'
  loupe --csv > stats.csv
  loupe --output stats.csv
`);
    process.exit(0);
  } else if (!arg.startsWith('-')) {
    targetPath = arg;
  }
}

// Resolve the path
targetPath = path.resolve(targetPath);

// Check if path exists
if (!fs.existsSync(targetPath)) {
  console.error(`Error: Path does not exist: ${targetPath}`);
  process.exit(1);
}

// --- Cache helpers ---
const CACHE_DIR = path.join(os.homedir(), '.cache', 'loupe');
const PHOTOS_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours

function ensureCacheDir() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function cachePathFor(targetPath) {
  const hash = crypto.createHash('sha256').update(targetPath).digest('hex').slice(0, 16);
  return path.join(CACHE_DIR, hash + '.json');
}

// --- Relative time formatting ---
function formatRelativeTime(timestamp) {
  const now = Date.now();
  const diffMs = now - timestamp;
  const seconds = Math.floor(diffMs / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (seconds < 60) return 'scanned just now';
  if (minutes < 60) return `scanned ${minutes}m ago`;
  if (hours < 24) return `scanned ${hours}h ago`;
  if (days === 1) return 'scanned yesterday';
  return `scanned ${days}d ago`;
}

function formatTimestamp(timestamp) {
  const d = new Date(timestamp);
  const pad = (n) => String(n).padStart(2, '0');
  const hours = d.getHours();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${h12}:${pad(d.getMinutes())} ${ampm}`;
}

// --- Detect mode and run ---
const photosMode = isPhotosLibrary(targetPath);
let exifData;
let scannedAt;

if (photosMode) {
  // --- Photos library mode ---
  const cacheFile = cachePathFor(targetPath);
  let cached = null;

  if (useCache) {
    try {
      cached = JSON.parse(fs.readFileSync(cacheFile, 'utf-8'));
      if (cached.version !== 2 || cached.mode !== 'photos') cached = null;
      // TTL-based invalidation
      if (cached && (Date.now() - cached.scannedAt) > PHOTOS_CACHE_TTL) {
        process.stderr.write('Cache expired, re-scanning...\n');
        cached = null;
      }
    } catch (e) {
      cached = null;
    }
  }

  if (cached) {
    exifData = cached.data;
    scannedAt = cached.scannedAt;
    process.stderr.write(`Using cache (${exifData.length} images, ${formatRelativeTime(scannedAt)})\n`);
  } else {
    const stopSpinner = startSpinner('Reading Photos library...');
    try {
      exifData = extractFromPhotosLibrary(targetPath, (msg) => {
        stopSpinner();
        process.stderr.write(`${msg}\n`);
      });
    } catch (e) {
      stopSpinner();
      console.error('Error reading Photos library:', e.message);
      process.exit(1);
    }
    stopSpinner();
    scannedAt = Date.now();

    if (exifData.length === 0) {
      console.error('No images with EXIF data found in Photos library.');
      process.exit(1);
    }

    process.stderr.write(`Found ${exifData.length} images with EXIF data.\n`);

    // Write cache
    if (useCache) {
      try {
        ensureCacheDir();
        fs.writeFileSync(cacheFile, JSON.stringify({
          version: 2,
          mode: 'photos',
          target: targetPath,
          scannedAt,
          data: exifData,
        }));
      } catch (e) {
        // non-fatal
      }
    }
  }
} else {
  // --- Directory mode ---

  // Check if exiftool is installed
  try {
    execSync('which exiftool', { stdio: 'pipe' });
  } catch (e) {
    console.error('Error: exiftool is not installed. Run: brew install exiftool');
    process.exit(1);
  }

  // Find all supported image files
  const stopSpinner = startSpinner('Scanning for images...');

  let files;
  try {
    const extensions = [
      '*.jpg', '*.jpeg',
      '*.heic', '*.heif',
      '*.cr2', '*.cr3', '*.nef', '*.arw', '*.raf', '*.dng', '*.orf', '*.rw2',
    ];
    const nameTests = extensions.map(ext => `-iname "${ext}"`).join(' -o ');
    const result = execSync(
      `find "${targetPath}" -type f \\( ${nameTests} \\)`,
      { encoding: 'utf-8', maxBuffer: 50 * 1024 * 1024 }
    );
    files = result.trim().split('\n').filter(f => f.length > 0);
  } catch (e) {
    stopSpinner();
    console.error('Error scanning for files:', e.message);
    process.exit(1);
  }
  stopSpinner();

  if (files.length === 0) {
    console.error('No supported image files found.');
    process.exit(1);
  }

  process.stderr.write(`Found ${files.length} images.\n`);

  // Cache-aware EXIF extraction
  const CACHE_FILE = cachePathFor(targetPath);
  const BATCH_SIZE = 200;

  // Load existing cache
  let cache = { version: 2, mode: 'directory', files: {} };
  if (useCache) {
    try {
      const loaded = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
      if (loaded.version === 2 && loaded.mode === 'directory') {
        cache = loaded;
      } else if (loaded.version === 1) {
        // Migrate v1 cache format
        cache = { version: 2, mode: 'directory', scannedAt: Date.now(), files: loaded.files || {} };
      }
    } catch (e) {
      // no cache or invalid
    }
  }

  // Partition files into cache hits vs misses
  const fileSet = new Set(files);
  const cacheHits = [];
  const cacheMisses = [];

  for (const file of files) {
    if (useCache && cache.files[file]) {
      const stat = fs.statSync(file);
      if (stat.mtimeMs === cache.files[file].mtime) {
        cacheHits.push(cache.files[file].data);
        continue;
      }
    }
    cacheMisses.push(file);
  }

  if (useCache && cacheHits.length > 0) {
    process.stderr.write(`Using cache (${cacheHits.length} cached, ${cacheMisses.length} new)\n`);
  }

  // Extract EXIF data only for cache misses
  const freshData = [];

  if (cacheMisses.length > 0) {
    for (let i = 0; i < cacheMisses.length; i += BATCH_SIZE) {
      const batch = cacheMisses.slice(i, i + BATCH_SIZE);
      const stdinInput = batch.join('\n') + '\n';
      let output;
      try {
        output = execFileSync('exiftool', ['-json', '-FocalLength', '-FNumber', '-LensModel', '-Model', '-@', '-'], {
          encoding: 'utf-8',
          input: stdinInput,
          maxBuffer: 100 * 1024 * 1024
        });
      } catch (e) {
        if (e.stdout && e.stdout.trim().startsWith('[')) {
          output = e.stdout;
        } else {
          process.stderr.write('\r\x1b[K');
          console.error('Error extracting EXIF data:', e.message);
          process.exit(1);
        }
      }
      try {
        const batchData = JSON.parse(output);
        freshData.push(...batchData);
      } catch (e) {
        // skip batch if JSON parse fails
      }
      renderProgress(Math.min(i + BATCH_SIZE, cacheMisses.length), cacheMisses.length);
    }
    process.stderr.write('\r\x1b[K');
  }

  // Update cache with fresh extractions
  for (const item of freshData) {
    const filePath = item.SourceFile;
    try {
      const stat = fs.statSync(filePath);
      cache.files[filePath] = {
        mtime: stat.mtimeMs,
        data: item
      };
    } catch (e) {
      // file may have been deleted between scan and now
    }
  }

  // Prune deleted files from cache
  for (const cachedPath of Object.keys(cache.files)) {
    if (!fileSet.has(cachedPath)) {
      delete cache.files[cachedPath];
    }
  }

  // Write updated cache
  scannedAt = Date.now();
  cache.scannedAt = scannedAt;
  if (useCache) {
    try {
      ensureCacheDir();
      fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
    } catch (e) {
      // non-fatal
    }
  }

  // If we had cache hits, use the stored scannedAt from the cache (if all from cache)
  if (cacheMisses.length === 0 && cache.scannedAt) {
    scannedAt = cache.scannedAt;
  }

  // Combine cache hits + fresh extractions
  exifData = [...cacheHits, ...freshData];
}

process.stderr.write(`Processing ${exifData.length} images...\n`);

// Aggregate stats
const stats = {
  total: exifData.length,
  scannedAt,
  focal_lengths: {},
  apertures: {},
  lenses: {},
  cameras: {},
  images: []
};

for (const img of exifData) {
  // Parse focal length (comes as "56 mm" or "56.0 mm" or numeric)
  let focalLength = img.FocalLength || 'Unknown';
  if (typeof focalLength === 'string') {
    const match = focalLength.match(/([\d.]+)\s*mm/i);
    if (match) {
      focalLength = Math.round(parseFloat(match[1])) + 'mm';
    }
  } else if (typeof focalLength === 'number') {
    focalLength = Math.round(focalLength) + 'mm';
  }

  // Parse aperture (comes as numeric or "f/2.8")
  let aperture = img.FNumber || 'Unknown';
  if (typeof aperture === 'number') {
    aperture = 'f/' + aperture.toFixed(1);
  } else if (typeof aperture === 'string' && !aperture.startsWith('f/')) {
    aperture = 'f/' + aperture;
  }

  const lens = img.LensModel || 'Unknown';
  const camera = img.Model || 'Unknown';

  // Count
  stats.focal_lengths[focalLength] = (stats.focal_lengths[focalLength] || 0) + 1;
  stats.apertures[aperture] = (stats.apertures[aperture] || 0) + 1;
  stats.lenses[lens] = (stats.lenses[lens] || 0) + 1;
  stats.cameras[camera] = (stats.cameras[camera] || 0) + 1;

  // Store per-image data for CSV
  stats.images.push({
    file: img.SourceFile || '(Photos library)',
    focal_length: focalLength,
    aperture: aperture,
    lens: lens,
    camera: camera
  });
}

// Sort helper - sorts by count descending
function sortByCount(obj) {
  return Object.entries(obj)
    .sort((a, b) => b[1] - a[1])
    .reduce((acc, [k, v]) => { acc[k] = v; return acc; }, {});
}

// Sort helper for focal lengths - sorts numerically
function sortFocalLengths(obj) {
  return Object.entries(obj)
    .sort((a, b) => {
      const aNum = parseInt(a[0]) || 9999;
      const bNum = parseInt(b[0]) || 9999;
      return aNum - bNum;
    })
    .reduce((acc, [k, v]) => { acc[k] = v; return acc; }, {});
}

// Sort helper for apertures - sorts numerically
function sortApertures(obj) {
  return Object.entries(obj)
    .sort((a, b) => {
      const aNum = parseFloat(a[0].replace('f/', '')) || 9999;
      const bNum = parseFloat(b[0].replace('f/', '')) || 9999;
      return aNum - bNum;
    })
    .reduce((acc, [k, v]) => { acc[k] = v; return acc; }, {});
}

stats.focal_lengths = sortFocalLengths(stats.focal_lengths);
stats.apertures = sortApertures(stats.apertures);
stats.lenses = sortByCount(stats.lenses);
stats.cameras = sortByCount(stats.cameras);

// Output
if (outputFormat === 'json') {
  const output = {
    total: stats.total,
    scanned_at: new Date(scannedAt).toISOString(),
    focal_lengths: stats.focal_lengths,
    apertures: stats.apertures,
    lenses: stats.lenses,
    cameras: stats.cameras
  };
  console.log(JSON.stringify(output, null, 2));
} else if (outputFormat === 'csv') {
  const lines = ['file\tfocal_length\taperture\tlens\tcamera'];
  for (const img of stats.images) {
    lines.push(`${img.file}\t${img.focal_length}\t${img.aperture}\t${img.lens}\t${img.camera}`);
  }
  const csvOutput = lines.join('\n');

  if (outputFile) {
    fs.writeFileSync(outputFile, csvOutput);
    process.stderr.write(`Wrote ${stats.images.length} rows to ${outputFile}\n`);
  } else {
    console.log(csvOutput);
  }
} else if (process.stdout.isTTY) {
  // Interactive TUI when running in a terminal
  require('../lib/tui').runTUI(stats);
} else {
  // Tab-separated summary (piped output)
  const pct = (n) => ((n / stats.total) * 100).toFixed(1) + '%';

  console.log(`TOTAL IMAGES: ${stats.total}`);
  console.log(`SCANNED: ${formatTimestamp(scannedAt)}\n`);

  console.log('FOCAL LENGTH\tCOUNT\tPERCENT');
  for (const [fl, count] of Object.entries(stats.focal_lengths)) {
    console.log(`${fl}\t${count}\t${pct(count)}`);
  }

  console.log('\nAPERTURE\tCOUNT\tPERCENT');
  for (const [ap, count] of Object.entries(stats.apertures)) {
    console.log(`${ap}\t${count}\t${pct(count)}`);
  }

  console.log('\nLENS\tCOUNT\tPERCENT');
  for (const [lens, count] of Object.entries(stats.lenses)) {
    console.log(`${lens}\t${count}\t${pct(count)}`);
  }

  console.log('\nCAMERA\tCOUNT\tPERCENT');
  for (const [cam, count] of Object.entries(stats.cameras)) {
    console.log(`${cam}\t${count}\t${pct(count)}`);
  }
}

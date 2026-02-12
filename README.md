# loupe

Analyze focal length and aperture stats from your photo library. Look back at what you actually shoot.

![loupe](loupe.png)

## 💾 Setup

**Prerequisites:** Node.js 20+ (`nvm use` will pick up the `.nvmrc`) and [exiftool](https://exiftool.org/).

```bash
brew install exiftool   # macOS
nvm use                 # optional, ensures correct Node version
npm install
npm link
```

## 📚 Reference

```bash
loupe [path] [options]
```

**Arguments**

| Argument | Description                                       |
| -------- | ------------------------------------------------- |
| `path`   | Directory to scan (defaults to current directory) |

**Options**

| Option           | Description                          |
| ---------------- | ------------------------------------ |
| `--json`         | Output as JSON                       |
| `--csv`          | Output as CSV to stdout              |
| `--output`, `-o` | Write CSV to file                    |
| `--no-cache`     | Skip cache, re-extract all EXIF data |
| `--help`, `-h`   | Show help                            |

**Examples**

```bash
loupe                              # scan current directory
loupe ~/Photos                     # scan specific path
loupe --json                       # JSON output (pipe to jq)
loupe --csv > stats.csv            # CSV to file
loupe --output stats.csv           # same thing
loupe | grep "56mm"                # filter results
loupe --json | jq '.focal_lengths' # parse with jq
```

**Interactive TUI**

When run in a terminal without `--json` or `--csv`, loupe opens an interactive viewer with bar charts.

| Key               | Action                                                 |
| ----------------- | ------------------------------------------------------ |
| `tab` / `l` / `h` | Switch between tabs (Overview, Focal Lengths, etc.)    |
| `1`-`5`           | Jump to tab by number                                  |
| `j` / `k`         | Scroll up/down                                         |
| `s`               | Cycle sort: Most used → Value ↑ → Value ↓ → Least used |
| `q`               | Quit                                                   |

The Overview tab shows the top 5 and bottom 5 entries for each category.

**Piped output**

When piped (non-TTY), loupe outputs tab-separated text:

```
TOTAL IMAGES: 1247

FOCAL LENGTH    COUNT   PERCENT
56mm            891     71.4%
14mm            203     16.3%
70mm            153     12.3%
```

**Caching**

EXIF data is cached in a `.loupe-cache.json` file inside the scanned directory. On subsequent runs, only new or modified files are re-extracted. Use `--no-cache` to force a full re-extraction, or delete the cache file to start fresh.

## 🗺️ Roadmap

- [ ] Filter by date range (`--from`, `--to`)
- [ ] Filter by lens (`--lens "56mm"`)
- [ ] Support RAW files (RAF, CR3, NEF)
- [ ] Export to HTML report

## 📋 Changelog

### 1.0.0

- Scan directories recursively for JPEGs
- Extract focal length, aperture, lens, camera from EXIF
- Interactive TUI with bar charts and sort cycling
- Per-file mtime-based EXIF cache for fast repeat runs
- Output as tab-separated, JSON, or CSV

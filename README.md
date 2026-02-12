# loupe

Analyze focal length and aperture stats from your photo library. Look back at what you actually shoot.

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

| Option           | Description             |
| ---------------- | ----------------------- |
| `--json`         | Output as JSON          |
| `--csv`          | Output as CSV to stdout |
| `--output`, `-o` | Write CSV to file       |
| `--help`, `-h`   | Show help               |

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

**Output**

Default tab-separated format:

```
TOTAL IMAGES: 1247

FOCAL LENGTH    COUNT   PERCENT
14mm            203     16.3%
56mm            891     71.4%
70mm            153     12.3%

APERTURE        COUNT   PERCENT
f/1.2           642     51.5%
f/2.8           118     9.5%
f/8.0           487     39.0%

LENS            COUNT   PERCENT
XF56mmF1.2 R WR 891     71.4%
XF14mmF2.8 R    203     16.3%
XF70-300mmF4-5.6 R LM OIS WR    153     12.3%

CAMERA          COUNT   PERCENT
X-T5            1247    100.0%
```

## 🗺️ Roadmap

- [ ] Filter by date range (`--from`, `--to`)
- [ ] Filter by lens (`--lens "56mm"`)
- [ ] Histogram visualization (`--chart`)
- [ ] Support RAW files (RAF, CR3, NEF)
- [ ] Export to HTML report

## 📋 Changelog

### 1.0.0

- Initial release
- Scan directories recursively for JPEGs
- Extract focal length, aperture, lens, camera from EXIF
- Output as tab-separated, JSON, or CSV

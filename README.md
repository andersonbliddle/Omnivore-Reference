# Drawing Reference App

A professional timed drawing reference app built with Electron for artists to practice with random images from selected directories.

## Prerequisites

**Install Node.js and npm**: https://nodejs.org/en/download/

## Build Instructions

1. **Install dependencies**:
```bash
npm install
```

2. **Run the application**:
```bash
npm start
```

3. **Build for distribution**:
```bash
npm run build
```

4. **Create distributable packages**:
```bash
npm run dist
```

## Features

- Configurable timer sessions (5s-3600s)
- Random image display from selected directories
- Zoom and pan controls
- Fullscreen mode
- Session progress tracking
- Collection management with visual previews

## Run on Unraid (v2)

- Build and push the image to the NAS registry: `npm run docker:publish -- v2.1` (`vMAJOR.MINOR`, optional `.PATCH`; never `latest`).
- Unraid template: `unraid/omnivore-reference.xml`. Copy it to `/boot/config/plugins/dockerMan/templates-user/my-omnivore-reference.xml` on the NAS.
- Then create the appdata folders (owned by 99:100), add the container from the template with your own `PASSWORD_HASH` (`npm run hash-password`) and Caddy's network, and add a Caddy site that proxies to `omnivore-reference:3000`.

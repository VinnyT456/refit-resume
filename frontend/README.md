# Refit — frontend

React + Tauri 2. API: ../CONTRACT.md. Run the whole app with `../dev.sh`.

    npm test         # reorder, unplaced-text and autosave checks
    npm run build
    VITE_API_URL=http://127.0.0.1:9999 npm run dev   # point at another backend

The built app (`npx tauri build --debug --bundles app`) starts the backend itself from `../backend`, so it only runs on the Mac it was built on, with the project folder in place. Its log: `~/Library/Logs/com.resplice.desktop/backend.log`.

# Refit — frontend

React + Tauri 2. API: ../CONTRACT.md. Run the whole app with `../dev.sh`.

    npm test         # reorder, unplaced-text and autosave checks
    npm run build
    VITE_API_URL=http://127.0.0.1:9999 npm run dev   # point at another backend

A local build (`npx tauri build --debug --bundles app`) starts the backend itself from `../backend`, so it only runs on the computer that built it, with the project folder in place. Release builds carry their own backend (see the main README). Its log: `~/Library/Logs/com.resplice.desktop/backend.log`.

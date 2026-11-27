# Anaira POS — Cloud-only runtime mode

Effective in this source package:

- The React `MobileSyncRuntime` no longer starts an Android local-to-cloud sync loop.
- Android `setSyncSession` no longer persists a sync token or schedules WorkManager jobs; it cancels the known legacy periodic/one-shot jobs.
- Android `syncNow` cancels legacy jobs and reports `mode: cloud-only`.
- The service worker no longer forwards background-sync events to the page. Normal fetch handling and asset/navigation cache logic are retained.
- Windows scheduled-task installer/background runner no longer installs or restarts the legacy bidirectional sync worker.
- `scripts/sync-worker.mjs` exits without doing work unless `ANAIRA_ENABLE_LOCAL_CLOUD_SYNC=true` is explicitly set for a controlled developer migration.

Not disabled:

- Cloud Supabase Auth, REST queries, inserts, updates, RPCs, Realtime, Edge Functions, and normal application API routes.
- Electron's embedded Next.js server watchdog (it is a local web-server health check, not a local database sync worker).
- Local database schema/files and any already queued local records. No data is deleted.

Important: the Android native source was edited, but no Gradle build/APK could be produced from this upload because the project package/lockfile and complete build configuration were not supplied. Rebuild and reinstall the Android app for native changes to take effect. Existing Windows scheduled tasks on deployed PCs are not removed by editing source files; run `scripts/uninstall-local-autostart.ps1` on each PC to remove the old tasks.

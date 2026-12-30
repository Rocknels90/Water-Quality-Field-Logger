# Water Quality Field Logger

A local-first, browser-based field data logger for multiple analysts. It captures:
- pH (0–14)
- Turbidity (NTU)
- Free residual chlorine (mg/L)
- Sampling point and optional sample ID / remarks
- Date and time (stored as UTC, displayed in Africa/Lusaka / CAT)
- GPS latitude, longitude and reported accuracy

## 1. Quick start: local capture and Excel export

1. Extract the ZIP folder.
2. Open a terminal in the extracted folder.
3. Start a local web server. With Python installed, run:
   `python -m http.server 8000`
4. Open `http://localhost:8000` in Chrome or Edge.
5. Enter readings and click **Save record**.
6. Allow location permission when asked. You can also press **Get GPS** before saving.
7. Click **Export Excel** to download `Water_Quality_Field_Records.xlsx`.

The app saves records in the browser's IndexedDB database. Records remain on that browser/device when offline. Export is an actual `.xlsx` workbook when the SheetJS library is available; if it is not available offline, the app exports a CSV file that Excel can open.

## 2. Enable shared multi-user central storage (Supabase)

Central sync is optional until configured. It requires a Supabase project and internet access for sign-in and synchronisation.

1. Create a project at https://supabase.com/.
2. In Supabase, open **SQL Editor** and run all contents of `supabase_schema.sql`.
3. Open **Project Settings → API**. Copy the Project URL and the publishable/anon key.
4. Edit `config.js`:
   ```js
   window.WQ_CONFIG = {
     SUPABASE_URL: "https://YOUR-PROJECT.supabase.co",
     SUPABASE_ANON_KEY: "YOUR-PUBLISHABLE-OR-ANON-KEY"
   };
   ```
   Never put a Supabase service-role key in this browser application.
5. In Supabase Authentication, configure the allowed site URL and redirect URLs for your deployed app.
6. Deploy the folder to an HTTPS static host. Examples include GitHub Pages or another static web host. Browser GPS generally requires HTTPS, except on localhost.
7. Each analyst creates an account with their email and password, verifies their email if required, then signs in.
8. Each analyst can capture records offline. When online and signed in, press **Sync pending records**. New records are also synced automatically after saving when possible.
9. Export the records from each device to Excel. The current app keeps the full working record list locally; shared records are stored centrally in Supabase.

## 3. Important deployment notes

- **GPS on computers:** Most desktop computers do not have a dedicated GPS receiver. The browser may use Wi-Fi/location services and can return an approximate position or no position. For reliable field coordinates, use a GPS-enabled smartphone or a laptop connected to an external GPS receiver.
- **HTTPS:** Geolocation is blocked on ordinary non-secure websites. Use `http://localhost` for local development or deploy over HTTPS.
- **Offline:** The local capture form and IndexedDB storage work offline after the app has been loaded. External Supabase and Excel library scripts may need an initial internet connection. CSV export is used if the Excel library is unavailable.
- **Shared database:** Supabase is the central database; Excel is the export/reporting format, not a live multi-user database. The app uploads pending local records and downloads shared records after synchronisation, so signed-in analysts can view and export the shared dataset.
- **Auditability:** Records are inserted/upserted by record ID. The SQL has no delete policy. For regulated or formal reporting, add an administrator workflow, audit log, backup policy and approved user management before production use.
- **Operational limits:** This app validates the physical pH range and non-negative turbidity/chlorine values. It does not impose universal compliance thresholds. Configure decision limits against current Zambian standards and the utility's approved procedures.

## 4. Excel columns

Record ID, Date (CAT), Time (CAT), Sample ID, Sampling Point, pH, Turbidity (NTU), Free Residual Chlorine (mg/L), Latitude, Longitude, GPS Accuracy (m), Analyst, Remarks, Cloud Sync Status.

## 5. File list

- `index.html` – interface
- `style.css` – responsive layout
- `app.js` – capture, IndexedDB, GPS, authentication, sync and Excel export
- `config.js` – Supabase configuration
- `manifest.json` – installable PWA metadata
- `sw.js` – basic offline application shell cache
- `supabase_schema.sql` – central database and access policies


## Automatic sample IDs and image evidence
- Sample IDs are generated automatically when a reading is saved in the format `WQ-YYYYMMDD-32-character UUID-derived code` (date prefix plus a 128-bit UUID-derived unique code). The sample ID field is read-only; analysts cannot manually reuse an ID.
- The central Supabase table enforces a unique constraint/index on `sample_id`, so a duplicate ID is rejected centrally even if two devices were offline when records were captured. UUID-based IDs make accidental offline collisions extraordinarily unlikely. Keep the central database and its records as the permanent register; do not delete records if IDs must never be reused.
- Each record can include one image. The app compresses the image to JPEG before storing it in the device's IndexedDB and syncing it to the `evidence_image` database column. Excel exports indicate whether evidence is attached; open the record in the app to view the image.
- For an existing Supabase project, run the migration statements at the bottom of `supabase_schema.sql`. Resolve any existing duplicate sample IDs before creating the unique index.
- Image data is stored directly in the database row, so keep photos focused and avoid unnecessarily large images. For very high volumes, a Supabase Storage bucket is a better long-term option.

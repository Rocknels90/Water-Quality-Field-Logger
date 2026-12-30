/* Water Quality Field Logger
   Local-first design: IndexedDB is the durable on-device store.
   When Supabase is configured and an analyst signs in, pending records sync to the shared database.
*/
(() => {
  const $ = id => document.getElementById(id);
  const DB_NAME = "WaterQualityFieldLogger";
  const DB_VERSION = 1;
  let db, supabase = null, currentUser = null, latestGPS = null, deferredInstall = null;
  const config = window.WQ_CONFIG || {};
  const cloudConfigured = Boolean(config.SUPABASE_URL && config.SUPABASE_ANON_KEY);

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("records")) {
          const store = d.createObjectStore("records", { keyPath: "id" });
          store.createIndex("capturedAt", "capturedAt");
          store.createIndex("samplingPoint", "samplingPoint");
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function storeRecord(record) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("records", "readwrite");
      tx.objectStore("records").put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  function getRecords() {
    return new Promise((resolve, reject) => {
      const req = db.transaction("records", "readonly").objectStore("records").getAll();
      req.onsuccess = () => resolve(req.result.sort((a,b) => b.capturedAt.localeCompare(a.capturedAt)));
      req.onerror = () => reject(req.error);
    });
  }
  function updateRecord(record) { return storeRecord(record); }
  function makeId() { return crypto.randomUUID ? crypto.randomUUID() : "wq-" + Date.now() + "-" + Math.random().toString(16).slice(2); }
  function makeSampleId(date = new Date()) {
    // UUID-backed identifier plus date prefix. The database also enforces UNIQUE(sample_id).
    const day = date.toISOString().slice(0,10).replace(/-/g, "");
    const unique = makeId().replace(/-/g, "").slice(0, 32).toUpperCase();
    return `WQ-${day}-${unique}`;
  }
  function compressImage(file) {
    return new Promise((resolve, reject) => {
      if (!file) return resolve(null);
      if (!file.type.startsWith("image/")) return reject(new Error("Please select an image file."));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read the selected image."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Could not process the selected image."));
        img.onload = () => {
          const max = 1280, scale = Math.min(1, max / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.76));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  $("evidenceImage").addEventListener("change", async () => {
    const file = $("evidenceImage").files[0];
    if (!file) { $("evidencePreview").classList.add("hidden"); return; }
    try {
      const preview = await compressImage(file);
      $("evidencePreview").src = preview;
      $("evidencePreview").classList.remove("hidden");
    } catch (err) { setMessage(err.message, true); }
  });
  function localDateTime(iso) {
    return new Intl.DateTimeFormat("en-GB", { timeZone:"Africa/Lusaka", year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false }).format(new Date(iso));
  }
  function escapeHtml(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
  function setMessage(message, error=false) { $("formMessage").textContent = message; $("formMessage").classList.toggle("error", error); }

  function getGPS() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error("This browser/device does not provide geolocation."));
      $("gpsStatus").textContent = "Requesting current position…";
      navigator.geolocation.getCurrentPosition(pos => {
        latestGPS = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy };
        $("gpsStatus").textContent = `${latestGPS.latitude.toFixed(6)}, ${latestGPS.longitude.toFixed(6)}`;
        $("gpsDetails").textContent = `Accuracy approximately ${Math.round(latestGPS.accuracy)} m`;
        resolve(latestGPS);
      }, err => {
        const messages = {1:"Location permission was denied.",2:"Position is unavailable. Try again in an open area.",3:"GPS request timed out."};
        $("gpsStatus").textContent = messages[err.code] || "Could not obtain GPS position.";
        reject(new Error(messages[err.code] || err.message));
      }, { enableHighAccuracy:true, timeout:15000, maximumAge:30000 });
    });
  }
  $("gpsBtn").addEventListener("click", async () => {
    try { await getGPS(); } catch(e) { $("gpsDetails").textContent = e.message; }
  });

  function render(records) {
    const term = $("searchInput").value.trim().toLowerCase();
    const filtered = records.filter(r => !term || [r.sampleId,r.samplingPoint,r.analyst].join(" ").toLowerCase().includes(term));
    $("recordsBody").innerHTML = filtered.length ? filtered.map(r => {
      const gps = r.latitude == null ? "Not captured" : `${Number(r.latitude).toFixed(5)}, ${Number(r.longitude).toFixed(5)}<small>±${Math.round(r.accuracy || 0)} m</small>`;
      const evidence = r.evidenceImage ? `<a href="${r.evidenceImage}" target="_blank" rel="noopener" aria-label="Open image evidence for ${escapeHtml(r.sampleId)}"><img class="evidence-thumb" src="${r.evidenceImage}" alt="Sample evidence"></a>` : "—";
      return `<tr><td>${escapeHtml(localDateTime(r.capturedAt))}</td><td><strong>${escapeHtml(r.samplingPoint)}</strong><small>${escapeHtml(r.sampleId || "No sample ID")}</small></td><td>${Number(r.ph).toFixed(2)}</td><td>${Number(r.turbidity).toFixed(2)}</td><td>${Number(r.frc).toFixed(2)}</td><td>${gps}</td><td>${evidence}</td><td><span class="sync-pill ${r.synced ? "synced" : ""}">${r.synced ? "Synced" : "Pending"}</span></td></tr>`;
    }).join("") : `<tr><td colspan="8" class="empty">${records.length ? "No matching records." : "No records yet. Add your first field reading above."}</td></tr>`;
    $("totalCount").textContent = records.length;
    $("pendingCount").textContent = records.filter(r => !r.synced).length;
    $("recordSummary").textContent = `Showing ${filtered.length} of ${records.length} records`;
    $("syncBtn").disabled = !supabase || !currentUser || records.every(r => r.synced);
  }
  async function refresh() { render(await getRecords()); }

  async function saveRecord(e) {
    e.preventDefault();
    const ph = Number($("ph").value), turbidity = Number($("turbidity").value), frc = Number($("frc").value);
    if (!Number.isFinite(ph) || ph < 0 || ph > 14) return setMessage("pH must be between 0 and 14.", true);
    if (!Number.isFinite(turbidity) || turbidity < 0) return setMessage("Turbidity must be zero or greater.", true);
    if (!Number.isFinite(frc) || frc < 0) return setMessage("Free residual chlorine must be zero or greater.", true);
    if (!$("samplingPoint").value.trim()) return setMessage("Enter the sampling point.", true);
    $("saveBtn").disabled = true; $("saveBtn").textContent = "Saving…";
    try {
      let gps = latestGPS;
      if (!gps) { try { gps = await getGPS(); } catch (_) { gps = null; } }
      const capturedAt = new Date().toISOString();
      const record = {
        id: makeId(), sampleId: makeSampleId(new Date(capturedAt)), samplingPoint: $("samplingPoint").value.trim(),
        ph, turbidity, frc, remarks: $("remarks").value.trim(), evidenceImage: await compressImage($("evidenceImage").files[0]), capturedAt,
        latitude: gps?.latitude ?? null, longitude: gps?.longitude ?? null, accuracy: gps?.accuracy ?? null,
        analyst: currentUser?.email || "Local analyst", userId: currentUser?.id || null, synced: false
      };
      await storeRecord(record);
      $("recordForm").reset(); $("evidencePreview").src = ""; $("evidencePreview").classList.add("hidden"); latestGPS = null;
      $("gpsStatus").textContent = "Location will be requested when you save.";
      $("gpsDetails").textContent = "Allow location access in your browser when prompted.";
      setMessage("Record saved on this device. " + (record.latitude == null ? "GPS was not available; you can add a remark and capture location on the next record." : "GPS coordinates captured."));
      await refresh();
      if (supabase && currentUser && navigator.onLine) await syncRecords(true);
    } catch(err) { setMessage("Could not save record: " + err.message, true); }
    finally { $("saveBtn").disabled = false; $("saveBtn").innerHTML = 'Save record <span>→</span>'; }
  }
  $("recordForm").addEventListener("submit", saveRecord);
  $("searchInput").addEventListener("input", refresh);

  async function syncRecords(silent=false) {
    if (!supabase || !currentUser) { if (!silent) alert("Configure Supabase and sign in first."); return; }
    if (!navigator.onLine) { if (!silent) alert("You are offline. Records remain safely stored on this device."); return; }
    $("syncBtn").disabled = true; $("cloudStatus").textContent = "Synchronising…";
    try {
      const records = (await getRecords()).filter(r => !r.synced);
      for (const r of records) {
        const payload = {
          id:r.id, sample_id:r.sampleId || null, sampling_point:r.samplingPoint, ph:r.ph, turbidity_ntu:r.turbidity,
          free_residual_chlorine_mg_l:r.frc, remarks:r.remarks || null, evidence_image:r.evidenceImage || null, captured_at:r.capturedAt,
          latitude:r.latitude, longitude:r.longitude, gps_accuracy_m:r.accuracy,
          analyst_email:currentUser.email, user_id:currentUser.id
        };
        const { error } = await supabase.from("water_quality_readings").upsert(payload, { onConflict:"id" });
        if (error) throw error;
        r.synced = true; r.userId = currentUser.id; r.analyst = currentUser.email;
        await updateRecord(r);
      }
      // Pull shared records so each signed-in analyst can view/export the central dataset.
      const { data: sharedRows, error: readError } = await supabase
        .from("water_quality_readings")
        .select("*")
        .order("captured_at", { ascending:false });
      if (readError) throw readError;
      for (const row of (sharedRows || [])) {
        const existing = (await getRecords()).find(item => item.id === row.id);
        const sharedRecord = {
          id: row.id, sampleId: row.sample_id || "", samplingPoint: row.sampling_point,
          ph: Number(row.ph), turbidity: Number(row.turbidity_ntu),
          frc: Number(row.free_residual_chlorine_mg_l), remarks: row.remarks || "", evidenceImage: row.evidence_image || null,
          capturedAt: row.captured_at, latitude: row.latitude, longitude: row.longitude,
          accuracy: row.gps_accuracy_m, analyst: row.analyst_email || "Analyst",
          userId: row.user_id, synced: true
        };
        // Preserve the local copy if it is still pending; otherwise refresh from the central record.
        if (!existing || existing.synced) await storeRecord(sharedRecord);
      }
      $("cloudStatus").textContent = "Connected – shared records synchronised";
      $("cloudDot").className = "status-dot online";
      if (!silent) setMessage(`${records.length} pending record(s) uploaded; shared records refreshed.`);
    } catch(err) {
      $("cloudStatus").textContent = "Sync issue – " + err.message;
      if (!silent) setMessage("Sync failed: " + err.message, true);
    } finally { await refresh(); $("syncBtn").disabled = false; }
  }
  $("syncBtn").addEventListener("click", () => syncRecords(false));

  function exportExcel() {
    getRecords().then(records => {
      if (!records.length) { alert("There are no records to export yet."); return; }
      const rows = records.map(r => ({
        "Record ID":r.id, "Date (CAT)":localDateTime(r.capturedAt).split(",")[0],
        "Time (CAT)":localDateTime(r.capturedAt).split(",")[1]?.trim() || "",
        "Sample ID":r.sampleId || "", "Sampling Point":r.samplingPoint,
        "pH":r.ph, "Turbidity (NTU)":r.turbidity, "Free Residual Chlorine (mg/L)":r.frc,
        "Latitude":r.latitude ?? "", "Longitude":r.longitude ?? "", "GPS Accuracy (m)":r.accuracy ?? "",
        "Analyst":r.analyst || "", "Remarks":r.remarks || "", "Image Evidence":r.evidenceImage ? "Attached (view in app)" : "None", "Cloud Sync Status":r.synced ? "Synced" : "Pending"
      }));
      if (window.XLSX) {
        const wb = XLSX.utils.book_new(), ws = XLSX.utils.json_to_sheet(rows);
        ws["!cols"] = [{wch:38},{wch:14},{wch:12},{wch:18},{wch:25},{wch:10},{wch:16},{wch:28},{wch:15},{wch:15},{wch:17},{wch:28},{wch:35},{wch:18}];
        XLSX.utils.book_append_sheet(wb, ws, "Water Quality Records");
        XLSX.writeFile(wb, "Water_Quality_Field_Records.xlsx");
      } else {
        const headers = Object.keys(rows[0]);
        const csv = [headers.join(","), ...rows.map(row => headers.map(h => `"${String(row[h]).replace(/"/g,'""')}"`).join(","))].join("\r\n");
        const blob = new Blob(["\ufeff"+csv], {type:"text/csv;charset=utf-8"});
        const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "Water_Quality_Field_Records.csv"; a.click(); URL.revokeObjectURL(a.href);
        alert("Excel library is unavailable offline, so a CSV file was exported. Open it with Excel.");
      }
    });
  }
  $("exportBtn").addEventListener("click", exportExcel);

  function showAuth() { $("authModal").classList.remove("hidden"); }
  function hideAuth() { $("authModal").classList.add("hidden"); }
  $("userLabel").addEventListener("click", () => { if (!currentUser) showAuth(); });
  $("closeAuth").addEventListener("click", hideAuth);
  $("signOutBtn").addEventListener("click", async () => { if (supabase) await supabase.auth.signOut(); currentUser = null; updateAuthUI(); await refresh(); });
  async function authenticate(mode) {
    if (!supabase) return $("authMessage").textContent = "Central database is not configured. See README.md.";
    const email = $("email").value.trim(), password = $("password").value;
    $("authMessage").textContent = "Please wait…";
    const result = mode === "signup" ? await supabase.auth.signUp({email,password}) : await supabase.auth.signInWithPassword({email,password});
    if (result.error) { $("authMessage").textContent = result.error.message; return; }
    if (mode === "signup" && !result.data.session) { $("authMessage").textContent = "Account created. Check your email to verify it, then sign in."; return; }
    currentUser = result.data.user || result.data.session?.user || null;
    updateAuthUI(); hideAuth(); await syncRecords(true); await refresh();
  }
  $("authForm").addEventListener("submit", e => { e.preventDefault(); authenticate("signin"); });
  $("signUpBtn").addEventListener("click", () => authenticate("signup"));
  function updateAuthUI() {
    $("userLabel").textContent = currentUser ? currentUser.email : "Sign in to central database";
    $("signOutBtn").classList.toggle("hidden", !currentUser);
    $("cloudDot").className = "status-dot " + (currentUser ? "online" : "");
    $("cloudStatus").textContent = !cloudConfigured ? "Not configured" : currentUser ? "Signed in – ready to sync" : "Configured – sign in required";
    $("syncBtn").disabled = !currentUser;
    $("syncHint").textContent = currentUser ? "Pending records will sync to the shared database." : "Sign in to synchronise records with the central database.";
  }

  function connectionStatus() {
    const online = navigator.onLine;
    $("connectionBadge").textContent = online ? "Online" : "Offline – local capture active";
    $("connectionBadge").className = "badge " + (online ? "online" : "offline");
  }
  window.addEventListener("online", () => { connectionStatus(); if (supabase && currentUser) syncRecords(true); });
  window.addEventListener("offline", connectionStatus);
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredInstall = e; $("installBtn").classList.remove("hidden"); });
  $("installBtn").addEventListener("click", async () => { if (deferredInstall) { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $("installBtn").classList.add("hidden"); } });

  async function init() {
    connectionStatus();
    db = await openDB();
    if (cloudConfigured && window.supabase) {
      supabase = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
      const { data } = await supabase.auth.getSession();
      currentUser = data.session?.user || null;
      supabase.auth.onAuthStateChange((_event, session) => { currentUser = session?.user || null; updateAuthUI(); refresh(); });
    } else { $("setupNotice").classList.remove("hidden"); }
    updateAuthUI(); await refresh();
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("./sw.js").catch(()=>{});
  }
  init().catch(err => { console.error(err); setMessage("Application initialisation failed: " + err.message, true); });
})();
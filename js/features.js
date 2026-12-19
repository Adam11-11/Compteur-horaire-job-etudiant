// ==========================================
// FONCTIONNALITÉS AVANCÉES :
// 1. Pointage direct 1-clic (Chronomètre persistant)
// 2. Mode Hors-Ligne (Cache local + File de synchro Supabase)
// 3. Sauvegarde & Restauration JSON
// 4. Installation PWA & Service Worker
// ==========================================

// ==========================================
// 1. POINTAGE DIRECT EN 1 CLIC (CHRONO SERVICE)
// ==========================================
const LIVE_SESSION_KEY = 'pixelpay_live_session';
let liveClockInterval = null;
let cancelLiveConfirm = false;
let cancelLiveTimer = null;

function getLiveSessionStorageKey() {
  return typeof getUserScopedKey === 'function'
    ? getUserScopedKey(LIVE_SESSION_KEY)
    : LIVE_SESSION_KEY;
}

function getLiveSession() {
  try {
    const raw = window.localStorage.getItem(getLiveSessionStorageKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.startedAtMs) return parsed;
  } catch (e) {}
  return null;
}

function saveLiveSession(session) {
  try {
    const key = getLiveSessionStorageKey();
    if (!session) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(session));
    }
  } catch (e) {}
}

function formatHHMM(dateObj) {
  let h = dateObj.getHours();
  let m = Math.round(dateObj.getMinutes() / 10) * 10;
  if (m === 60) {
    m = 0;
    h = (h + 1) % 24;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatDurationHMS(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function startLiveShift() {
  const now = new Date();
  const roundedStart = formatHHMM(now);
  const session = {
    startDate: toYMD(now),
    startTime: roundedStart,
    startedAtMs: now.getTime(),
    isPaused: false,
    pauseStartedAtMs: null,
    accumulatedPauseMs: 0
  };
  saveLiveSession(session);
  const startInp = document.getElementById('std-start');
  if (startInp && editingShiftId === null) {
    startInp.value = roundedStart;
  }
  playSaveSuccessSound();
  showToast(`Service démarré (arrondi à ${session.startTime}) ! Bon courage 💪`, { type: 'success', duration: 3000 });
  updateLiveClockUI();
}

function toggleLiveShiftPause() {
  const session = getLiveSession();
  if (!session) return;
  const nowMs = Date.now();
  if (session.isPaused) {
    session.accumulatedPauseMs = (session.accumulatedPauseMs || 0) + Math.max(0, nowMs - (session.pauseStartedAtMs || nowMs));
    session.isPaused = false;
    session.pauseStartedAtMs = null;
    playToggleSound(true);
    showToast('Service repris ▶', { type: 'info', duration: 2000 });
  } else {
    session.isPaused = true;
    session.pauseStartedAtMs = nowMs;
    playToggleSound(false);
    showToast('Pause démarrée ⏸', { type: 'warn', duration: 2000 });
  }
  saveLiveSession(session);
  updateLiveClockUI();
}

function resetCancelLiveConfirm() {
  cancelLiveConfirm = false;
  clearTimeout(cancelLiveTimer);
  const btn = document.getElementById('live-cancel-btn');
  if (btn) btn.textContent = '✕ ANNULER';
}

function cancelLiveShift() {
  const session = getLiveSession();
  if (!session) return;
  if (!cancelLiveConfirm) {
    cancelLiveConfirm = true;
    const btn = document.getElementById('live-cancel-btn');
    if (btn) btn.textContent = 'SUR ? RE-CLIQUE';
    cancelLiveTimer = setTimeout(resetCancelLiveConfirm, 3500);
    return;
  }
  resetCancelLiveConfirm();
  saveLiveSession(null);
  playDeleteSound();
  updateLiveClockUI();
  showToast('Pointage en direct annulé.', { type: 'warn', duration: 2500 });
}

async function finishLiveShift(autoSave = false) {
  const session = getLiveSession();
  if (!session) return;
  const now = new Date();
  const nowMs = now.getTime();
  const totalPauseMs = (session.accumulatedPauseMs || 0) + (session.isPaused && session.pauseStartedAtMs ? Math.max(0, nowMs - session.pauseStartedAtMs) : 0);
  const pauseMin = Math.max(0, Math.round(totalPauseMs / 60000));

  let endHHMM = formatHHMM(now);
  // Si on arrête dans la même tranche de 10 min, avancer d'une déciminute (+10 min) pour un calcul valide
  if (endHHMM === session.startTime) {
    const plusTen = new Date(nowMs + 10 * 60000);
    endHHMM = formatHHMM(plusTen);
  }

  if (editingShiftId !== null || editingLegacyId !== null) {
    cancelEdit();
  }

  document.getElementById('shift-date').value = session.startDate || toYMD(now);
  document.getElementById('std-start').value = session.startTime;
  document.getElementById('std-end').value = endHHMM;
  const stdBreakEl = document.getElementById('std-break');
  if (stdBreakEl) stdBreakEl.value = String(pauseMin);

  saveLiveSession(null);
  resetCancelLiveConfirm();
  updateLiveClockUI();
  calculateCurrentForm();

  if (autoSave) {
    await saveShift(null);
  } else {
    playSaveSuccessSound();
    showToast(`Fin de service (${session.startTime} → ${endHHMM}) remplie dans le formulaire !`, { type: 'success', duration: 4000 });
    const formEl = document.getElementById('shift-form');
    if (formEl) {
      formEl.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
    }
  }
}

function renderLiveClockTick() {
  const session = getLiveSession();
  const box = document.getElementById('live-clock-box');
  if (!box) return;

  if (!session) {
    box.classList.remove('is-running', 'is-paused');
    if (liveClockInterval) {
      clearInterval(liveClockInterval);
      liveClockInterval = null;
    }
    return;
  }

  const nowMs = Date.now();
  const currentPauseMs = session.isPaused && session.pauseStartedAtMs ? Math.max(0, nowMs - session.pauseStartedAtMs) : 0;
  const totalPauseMs = (session.accumulatedPauseMs || 0) + currentPauseMs;
  const elapsedWorkMs = Math.max(0, nowMs - session.startedAtMs - totalPauseMs);

  const workedMins = Math.max(1, Math.floor(elapsedWorkMs / 60000));
  const rawPay = (workedMins / 60) * HOURLY_RATE;
  const estPay = Math.max(STD_MIN_PAY, rawPay);
  const pauseMins = Math.round(totalPauseMs / 60000);

  const statusText = document.getElementById('live-clock-status-text');
  const elapsedEl = document.getElementById('live-clock-elapsed');
  const payEl = document.getElementById('live-clock-pay');
  const pauseEl = document.getElementById('live-clock-pause');
  const pauseBtn = document.getElementById('live-pause-btn');

  if (statusText) {
    statusText.textContent = session.isPaused
      ? toPixelCaps(`⏸ EN PAUSE (DEBUT SERVICE A ${session.startTime})`)
      : toPixelCaps(`EN SERVICE DEPUIS ${session.startTime} (${formatDateFR(session.startDate)})`);
  }
  if (elapsedEl) {
    elapsedEl.textContent = formatDurationHMS(elapsedWorkMs);
    if (!session.isPaused && typeof animateElementClass === 'function') {
      animateElementClass(elapsedEl, 'chrono-tick', 200);
    }
  }
  if (payEl) payEl.textContent = `${estPay.toFixed(2)} €`;
  if (pauseEl) pauseEl.textContent = `${pauseMins} min`;
  if (pauseBtn) pauseBtn.textContent = session.isPaused ? '▶ REPRENDRE' : '⏸ PAUSE';

  // Détection d'oubli du chrono (> 10 heures)
  const TEN_HOURS_MS = 10 * 3600 * 1000;
  const overtimeWarnEl = document.getElementById('live-overtime-warning');
  if (elapsedWorkMs >= TEN_HOURS_MS) {
    if (overtimeWarnEl) {
      overtimeWarnEl.classList.add('visible');
      overtimeWarnEl.textContent = `⚠ TON POINTAGE TOURNE DEPUIS ${formatHoursMin(workedMins)} (> 10H) ! T'as oublié d'arrêter ton chrono ?`;
    }
    if (!session.overtimeToastShown) {
      session.overtimeToastShown = true;
      saveLiveSession(session);
      showToast("⚠ Ton chrono tourne depuis plus de 10h ! N'as-tu pas oublié de l'arrêter ?", { type: 'warn', duration: 7000 });
    }
  } else if (overtimeWarnEl) {
    overtimeWarnEl.classList.remove('visible');
  }
}

function updateLiveClockUI() {
  const session = getLiveSession();
  const box = document.getElementById('live-clock-box');
  if (!box) return;

  if (!session) {
    box.classList.remove('is-running', 'is-paused');
    const overtimeWarnEl = document.getElementById('live-overtime-warning');
    if (overtimeWarnEl) overtimeWarnEl.classList.remove('visible');
    if (liveClockInterval) {
      clearInterval(liveClockInterval);
      liveClockInterval = null;
    }
    return;
  }

  box.classList.toggle('is-running', !session.isPaused);
  box.classList.toggle('is-paused', Boolean(session.isPaused));
  renderLiveClockTick();

  if (!liveClockInterval) {
    liveClockInterval = setInterval(renderLiveClockTick, 1000);
  }
}

// ==========================================
// 3. MODE HORS-LIGNE (CACHE LOCAL & FILE DE SYNCHRO)
// ==========================================
const LOCAL_SHIFTS_CACHE_KEY = 'pixelpay_cached_shifts_v1';
const OFFLINE_QUEUE_KEY = 'pixelpay_offline_queue_v1';
let isSyncingOfflineQueue = false;

function getShiftsCacheStorageKey() {
  return typeof getUserScopedKey === 'function'
    ? getUserScopedKey(LOCAL_SHIFTS_CACHE_KEY)
    : LOCAL_SHIFTS_CACHE_KEY;
}

function getOfflineQueueStorageKey() {
  return typeof getUserScopedKey === 'function'
    ? getUserScopedKey(OFFLINE_QUEUE_KEY)
    : OFFLINE_QUEUE_KEY;
}

function saveShiftsToLocalCache(shifts) {
  const uid = typeof getCurrentAuthUserId === 'function' ? getCurrentAuthUserId() : '';
  if (!uid) return;
  try {
    window.localStorage.setItem(getShiftsCacheStorageKey(), JSON.stringify(shifts || []));
  } catch (e) {}
}

function loadShiftsFromLocalCache() {
  const uid = typeof getCurrentAuthUserId === 'function' ? getCurrentAuthUserId() : '';
  if (!uid) return [];
  try {
    const raw = window.localStorage.getItem(getShiftsCacheStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter(s => !s.user_id || s.user_id === uid);
    }
  } catch (e) {}
  return [];
}

function getOfflineQueue() {
  const uid = typeof getCurrentAuthUserId === 'function' ? getCurrentAuthUserId() : '';
  if (!uid) return [];
  try {
    const raw = window.localStorage.getItem(getOfflineQueueStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter(item => !item.userId || item.userId === uid);
    }
  } catch (e) {}
  return [];
}

function saveOfflineQueue(queue) {
  const uid = typeof getCurrentAuthUserId === 'function' ? getCurrentAuthUserId() : '';
  if (!uid) return;
  try {
    window.localStorage.setItem(getOfflineQueueStorageKey(), JSON.stringify(queue || []));
  } catch (e) {}
  updateNetworkStatusUI();
}

function isNetworkOrOfflineError(err) {
  if (!navigator.onLine) return true;
  const msg = String((err && err.message) || err || '').toLowerCase();
  return msg.includes('failed to fetch') || msg.includes('network') || msg.includes('load failed') || msg.includes('fetch');
}

function enqueueOfflineAction(action) {
  const uid = typeof getCurrentAuthUserId === 'function' ? getCurrentAuthUserId() : '';
  if (!uid) return;
  const queue = getOfflineQueue();
  queue.push({
    ...action,
    userId: uid,
    queueId: 'q_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    queuedAt: new Date().toISOString()
  });
  saveOfflineQueue(queue);
}

function recordShiftOffline(payload, editingId = null) {
  if (editingId) {
    const idx = cachedShifts.findIndex(s => String(s.id) === String(editingId));
    if (idx !== -1) {
      cachedShifts[idx] = { ...cachedShifts[idx], ...payload, _offlinePending: true };
    }
    if (String(editingId).startsWith('offline_')) {
      const queue = getOfflineQueue();
      const qIdx = queue.findIndex(q => q.tempId === editingId);
      if (qIdx !== -1) {
        queue[qIdx].payload = payload;
        saveOfflineQueue(queue);
      }
    } else {
      enqueueOfflineAction({ type: 'update', targetId: editingId, payload });
    }
  } else {
    const tempId = 'offline_' + Date.now();
    const localShift = {
      id: tempId,
      created_at: new Date().toISOString(),
      ...payload,
      _offlinePending: true
    };
    cachedShifts.unshift(localShift);
    enqueueOfflineAction({ type: 'insert', tempId, payload });
  }
  saveShiftsToLocalCache(cachedShifts);
  renderApp();
}

async function syncOfflineQueue(manualClick = false) {
  const queue = getOfflineQueue();
  if (!navigator.onLine) {
    if (manualClick) {
      showToast('Appareil hors-ligne : la synchronisation se fera automatiquement dès le retour du réseau.', { type: 'warn' });
    }
    updateNetworkStatusUI();
    return;
  }

  if (queue.length === 0) {
    if (manualClick) {
      showToast('Synchronisation avec le cloud Supabase...', { type: 'info', duration: 1800 });
      await fetchShifts();
    }
    updateNetworkStatusUI();
    return;
  }

  if (isSyncingOfflineQueue) return;
  isSyncingOfflineQueue = true;
  updateNetworkStatusUI();

  const remaining = [];
  let syncedCount = 0;

  const uid = typeof getCurrentAuthUserId === 'function' ? getCurrentAuthUserId() : '';
  if (!uid) return;

  for (const item of queue) {
    if (item.userId && item.userId !== uid) continue;
    try {
      if (item.type === 'insert') {
        const cleanPayload = { ...item.payload, user_id: uid };
        const { error } = await supabaseClient.from('shifts').insert([cleanPayload]);
        if (error) throw error;
        syncedCount++;
      } else if (item.type === 'update') {
        const cleanPayload = { ...item.payload, user_id: uid };
        const { error } = await supabaseClient.from('shifts').update(cleanPayload).eq('id', item.targetId).eq('user_id', uid);
        if (error) throw error;
        syncedCount++;
      } else if (item.type === 'delete') {
        const { error } = await supabaseClient.from('shifts').delete().eq('id', item.targetId).eq('user_id', uid);
        if (error) throw error;
        syncedCount++;
      }
    } catch (err) {
      remaining.push(item);
    }
  }

  isSyncingOfflineQueue = false;
  saveOfflineQueue(remaining);

  if (syncedCount > 0) {
    playSaveSuccessSound();
    showToast(`✓ ${syncedCount} entrée${syncedCount > 1 ? 's' : ''} hors-ligne synchronisée${syncedCount > 1 ? 's' : ''} avec le cloud !`, { type: 'success' });
    await fetchShifts();
  } else if (manualClick && remaining.length > 0) {
    showToast('Impossible de synchroniser pour le moment.', { type: 'error' });
  }
}

function updateNetworkStatusUI() {
  const pill = document.getElementById('network-status-pill');
  const label = document.getElementById('network-status-label');
  if (!pill || !label) return;

  const queueLen = getOfflineQueue().length;
  pill.classList.remove('online', 'offline', 'syncing');

  if (isSyncingOfflineQueue) {
    pill.classList.add('syncing');
    label.textContent = 'SYNCHRO...';
  } else if (!navigator.onLine) {
    pill.classList.add('offline');
    label.textContent = queueLen > 0
      ? `HORS-LIGNE (${queueLen})`
      : 'HORS-LIGNE';
  } else if (queueLen > 0) {
    pill.classList.add('syncing');
    label.textContent = `SYNCHRO (${queueLen})`;
  } else {
    pill.classList.add('online');
    label.textContent = 'SYNCHRO';
  }
}

// ==========================================
// 4. SAUVEGARDE & RESTAURATION JSON
// ==========================================
function exportJSON() {
  const activeShifts = cachedShifts.filter(s => !pendingDeletes.has(s.id));
  const backupObj = {
    app: 'Compteur Paella',
    version: 2,
    exportedAt: new Date().toISOString(),
    presets: getRecentPresets(),
    shifts: activeShifts
  };

  const jsonStr = JSON.stringify(backupObj, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `compteur-paella-backup-${toYMD(new Date())}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  playSaveSuccessSound();
  showToast(`Sauvegarde JSON téléchargée (${activeShifts.length} entrées) !`, { type: 'success' });
}

function triggerImportJSON() {
  const inp = document.getElementById('json-import-input');
  if (inp) {
    inp.value = '';
    inp.click();
  }
}

function makeShiftSignature(s) {
  return [
    s.date || '',
    s.std_start || '',
    s.std_end || '',
    Number(s.total_pay || 0).toFixed(2),
    Boolean(s.is_legacy) ? '1' : '0'
  ].join('|');
}

async function handleImportJSONFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const incomingShifts = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.shifts) ? parsed.shifts : null);

    if (!incomingShifts) {
      showToast('Fichier JSON invalide : aucune liste de journées trouvée.', { type: 'error' });
      return;
    }

    const uid = typeof getCurrentAuthUserId === 'function' ? getCurrentAuthUserId() : '';
    if (!uid) {
      showToast('Session expirée : reconnecte-toi.', { type: 'error' });
      return;
    }

    if (Array.isArray(parsed.presets) && parsed.presets.length > 0) {
      try {
        const presetKey = typeof getRecentPresetsStorageKey === 'function'
          ? getRecentPresetsStorageKey()
          : 'pixelpay_recent_presets';
        window.localStorage.setItem(presetKey, JSON.stringify(parsed.presets.slice(0, 3)));
        renderPresetPills();
      } catch (e) {}
    }

    const existingSignatures = new Set(cachedShifts.map(makeShiftSignature));
    const toInsert = [];

    incomingShifts.forEach(item => {
      if (!item || !item.date) return;
      const sig = makeShiftSignature(item);
      if (existingSignatures.has(sig)) return;
      existingSignatures.add(sig);

      const safeOwnProof = item.proof_path && String(item.proof_path).startsWith(`${uid}/`)
        ? String(item.proof_path)
        : null;
      const tipVal = typeof getItemTipPay === 'function' ? getItemTipPay(item) : 0;
      const kmVal = typeof getItemDelKm === 'function' ? getItemDelKm(item) : 0;
      const livServiceVal = typeof getItemIsLivService === 'function' ? getItemIsLivService(item) : false;
      const cleanProofUrl = typeof encodeExtraMetaInProofUrl === 'function'
        ? encodeExtraMetaInProofUrl(tipVal, kmVal, Boolean(safeOwnProof), livServiceVal)
        : (safeOwnProof ? 'true' : null);

      toInsert.push({
        user_id: uid,
        date: item.date,
        note: String(item.note || ''),
        std_start: String(item.std_start || ''),
        std_end: String(item.std_end || ''),
        std_break: Number(item.std_break) || 0,
        std_minutes: Number(item.std_minutes) || 0,
        std_pay: Number(item.std_pay) || 0,
        has_delivery: Boolean(item.has_delivery),
        del_minutes: Number(item.del_minutes) || 0,
        del_pay: Number(item.del_pay) || 0,
        total_pay: Number(item.total_pay) || 0,
        proof_path: safeOwnProof,
        has_proof: Boolean(safeOwnProof),
        proof_url: cleanProofUrl,
        is_legacy: Boolean(item.is_legacy)
      });
    });

    if (toInsert.length === 0) {
      showToast('Toutes les journées du fichier sont déjà présentes !', { type: 'info' });
      return;
    }

    if (navigator.onLine) {
      const { error } = await supabaseClient.from('shifts').insert(toInsert);
      if (error) throw error;
      await fetchShifts();
    } else {
      toInsert.forEach(payload => recordShiftOffline(payload, null));
    }

    playSaveSuccessSound();
    showToast(`Restauration réussie : ${toInsert.length} journée${toInsert.length > 1 ? 's' : ''} importée${toInsert.length > 1 ? 's' : ''} !`, { type: 'success' });
  } catch (err) {
    playErrorSound();
    showToast(`Erreur restauration JSON : ${err.message || 'Fichier invalide'}`, { type: 'error' });
  }
}

// ==========================================
// 5. INSTALLATION PWA & SERVICE WORKER
// ==========================================
let deferredPwaPrompt = null;

function initPWA() {
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.protocol === 'http:')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  const installBtn = document.getElementById('pwa-install-btn');
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

  if (isIOS && !isStandalone && installBtn) {
    installBtn.classList.add('visible');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    if (installBtn && !isStandalone) {
      installBtn.classList.add('visible');
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredPwaPrompt = null;
    if (installBtn) installBtn.classList.remove('visible');
    showToast('Application installée sur ton écran d\'accueil ! 🎉', { type: 'success' });
  });
}

async function promptPWAInstall() {
  if (deferredPwaPrompt) {
    deferredPwaPrompt.prompt();
    const { outcome } = await deferredPwaPrompt.userChoice;
    if (outcome === 'accepted') {
      deferredPwaPrompt = null;
      document.getElementById('pwa-install-btn')?.classList.remove('visible');
    }
    return;
  }
  showToast('Sur iPhone/Safari : appuie sur le bouton Partager [↑] puis "Sur l\'écran d\'accueil" !', {
    type: 'info',
    duration: 6000
  });
}

function initNewFeatures() {
  document.body.removeAttribute('data-theme');
  try { window.localStorage.removeItem('pixelpay_theme'); } catch (e) {}
  updateLiveClockUI();
  updateNetworkStatusUI();
  initPWA();

  window.addEventListener('online', () => {
    updateNetworkStatusUI();
    syncOfflineQueue(false);
  });
  window.addEventListener('offline', () => {
    updateNetworkStatusUI();
    showToast('Mode Hors-Ligne activé : tes saisies seront gardées en mémoire sur l\'appareil.', { type: 'warn', duration: 4000 });
  });

  const jsonInp = document.getElementById('json-import-input');
  if (jsonInp) {
    jsonInp.addEventListener('change', () => {
      if (jsonInp.files && jsonInp.files[0]) {
        handleImportJSONFile(jsonInp.files[0]);
      }
    });
  }

  const shiftDateInp = document.getElementById('shift-date');
  if (shiftDateInp) {
    shiftDateInp.addEventListener('change', checkFormDuplicateDate);
    shiftDateInp.addEventListener('input', checkFormDuplicateDate);
  }

  const payCheckInp = document.getElementById('paycheck-received-input');
  if (payCheckInp) {
    payCheckInp.addEventListener('input', runPayCheckComparison);
    payCheckInp.addEventListener('change', runPayCheckComparison);
  }

  initVehicleSettingsEvents();
  initSupabaseRealtime();
}

// ==========================================
// 6. FICHE DE PAIE IMPRIMABLE (PDF)
// ==========================================
function getCurrentPeriodShiftsDetailed() {
  const activeShifts = cachedShifts.filter(s => !pendingDeletes.has(s.id));
  const bounds = getPayPeriodBounds(activePayYear, activePayMonth);
  const inPeriod = activeShifts
    .filter(s => s.date >= bounds.startYMD && s.date <= bounds.endYMD && !s.is_legacy)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const vehicle = typeof getPersonalVehicle === 'function' ? getPersonalVehicle() : null;
  let totalStdMin = 0, totalStdPay = 0, totalDelCount = 0, totalDelPay = 0, totalDelKm = 0, totalDelFuelEst = 0, totalTipPay = 0;
  const lines = inPeriod.map(item => {
    const stdMin = item.std_minutes || 0;
    let stdP = item.std_pay || 0;
    if (stdMin > 0 && stdP < STD_MIN_PAY) {
      stdP = Math.max(STD_MIN_PAY, (stdMin / 60) * HOURLY_RATE);
    }
    const delP = item.del_pay || 0;
    const isDel = Boolean(item.has_delivery || delP > 0);
    const delMin = item.del_minutes || 0;
    const delKm = isDel && typeof getItemDelKm === 'function' ? getItemDelKm(item) : 0;
    const baseDelPay = isDel ? Math.max(DELIVERY_DEFAULT_PAY, (delMin / 60) * HOURLY_RATE) : 0;
    const hasPersonalVehicle = isDel && (delKm > 0 || delP >= baseDelPay + DELIVERY_VEHICLE_BONUS - 0.01);
    const delFuelEst = delKm > 0 && vehicle && typeof estimateFuelCost === 'function' ? estimateFuelCost(delKm, vehicle) : 0;
    const tipP = getItemTipPay(item);
    const isLivService = typeof getItemIsLivService === 'function' ? getItemIsLivService(item) : false;

    totalStdMin += stdMin;
    totalStdPay += stdP;
    if (isDel) totalDelCount++;
    totalDelPay += delP;
    totalDelKm += delKm;
    totalDelFuelEst += delFuelEst;
    totalTipPay += tipP;

    return {
      item,
      stdMin,
      stdP,
      isLivService,
      isDel,
      delMin,
      delP,
      hasPersonalVehicle,
      delKm,
      delFuelEst,
      tipP,
      employerRowTotal: stdP + delP,
      fullRowTotal: stdP + delP + tipP
    };
  });

  const employerTotal = totalStdPay + totalDelPay;
  totalDelKm = Math.round(totalDelKm * 10) / 10;
  totalDelFuelEst = Math.round(totalDelFuelEst * 100) / 100;

  return {
    bounds,
    monthLabel: `${MONTH_NAMES[activePayMonth]} ${activePayYear}`,
    vehicle,
    lines,
    totalStdMin,
    totalStdPay,
    totalDelCount,
    totalDelPay,
    totalDelKm,
    totalDelFuelEst,
    totalTipPay,
    employerTotal,
    advance: 0,
    remainingEmployer: employerTotal
  };
}

function openPrintablePaySheet() {
  const recap = getCurrentPeriodShiftsDetailed();
  const reportLines = recap.lines.filter(r => r.stdMin > 0 || r.employerRowTotal > 0);
  if (reportLines.length === 0) {
    showToast('Aucune heure sur cette période pour générer le PDF.', { type: 'warn' });
    return;
  }

  const rawMonth = MONTH_NAMES[activePayMonth] || '';
  const monthTitle = rawMonth.charAt(0).toUpperCase() + rawMonth.slice(1).toLowerCase();
  const workerName = typeof getWorkerDisplayName === 'function' ? getWorkerDisplayName() : '';
  const sheetTitle = workerName ? `Horaire ${workerName} ${monthTitle}` : `Horaire ${monthTitle}`;

  let totalHoursMin = 0;
  let totalFuelPay = 0;
  let totalTheoreticalPay = 0;

  const hasVehicleSection = reportLines.some(r => r.hasPersonalVehicle || r.delKm > 0 || r.delFuelEst > 0);

  const rowsHtml = reportLines.map(r => {
    const entryMin = r.stdMin + r.delMin;
    const rowFuel = r.delFuelEst || 0;
    const rowPayWithFuel = r.employerRowTotal + rowFuel;
    totalHoursMin += entryMin;
    totalFuelPay += rowFuel;
    totalTheoreticalPay += rowPayWithFuel;

    const vehSuffix = r.hasPersonalVehicle
      ? ` (véh. perso${r.delKm > 0 ? ` • ${formatKm(r.delKm)}` : ''})`
      : '';
    const basePrestaLabel = r.isLivService ? 'Prestation service' : 'Prestation';
    let typeText = basePrestaLabel;
    if (r.stdMin > 0 && r.isDel) {
      typeText = `${basePrestaLabel} + Livraison${vehSuffix}`;
    } else if (r.isDel) {
      typeText = `Livraison${vehSuffix}`;
    }

    const startText = r.stdMin > 0 && r.item.std_start ? escapeHtml(r.item.std_start) : '—';
    const endText = r.stdMin > 0 && r.item.std_end ? escapeHtml(r.item.std_end) : '—';
    const hoursText = entryMin > 0 ? formatHoursMin(entryMin) : '—';
    const fuelCellHtml = hasVehicleSection
      ? `<td style="text-align:right">${rowFuel > 0 ? `${rowFuel.toFixed(2)} €` : '—'}</td>`
      : '';

    return `
      <tr>
        <td><strong>${escapeHtml(formatDateWithDayFR(r.item.date))}</strong></td>
        <td>${escapeHtml(typeText)}</td>
        <td style="text-align:center">${startText}</td>
        <td style="text-align:center">${endText}</td>
        <td style="text-align:right">${hoursText}</td>
        ${fuelCellHtml}
        <td style="text-align:right"><strong>${rowPayWithFuel.toFixed(2)} €</strong></td>
      </tr>
    `;
  }).join('');

  const fuelHeaderHtml = hasVehicleSection
    ? `<th style="text-align:right">Essence</th>`
    : '';
  const fuelTotalCellHtml = hasVehicleSection
    ? `<td style="text-align:right"><strong>${totalFuelPay > 0 ? `${totalFuelPay.toFixed(2)} €` : '—'}</strong></td>`
    : '';

  let vehicleFooterNote = '';
  if (hasVehicleSection) {
    if (recap.vehicle && totalFuelPay > 0) {
      const rateKm = typeof getVehicleCostPerKm === 'function' ? getVehicleCostPerKm(recap.vehicle) : 0;
      vehicleFooterNote = `<p class="pay-sheet-note">Véhicule personnel (${escapeHtml(recap.vehicle.name)}, ${recap.vehicle.consumption.toFixed(1)} L/100 à ${recap.vehicle.fuelPrice.toFixed(2)} €/L ≈ ${rateKm.toFixed(3)} €/km) : +10,00 €/livraison et ${totalFuelPay.toFixed(2)} € d'essence (${formatKm(recap.totalDelKm)}) inclus dans le montant estimé.</p>`;
    } else if (recap.totalDelKm > 0 && !recap.vehicle) {
      vehicleFooterNote = `<p class="pay-sheet-note">Livraisons véhicule personnel (${formatKm(recap.totalDelKm)}, +10,00 €/livraison inclus) — configure ton véhicule dans Paramètres pour inclure l'estimation essence.</p>`;
    } else {
      vehicleFooterNote = `<p class="pay-sheet-note">Inclut le forfait +10,00 € par livraison effectuée avec véhicule personnel.</p>`;
    }
  }

  const sheetInnerHtml = `
    <h1>${escapeHtml(sheetTitle)}</h1>
    <div class="pay-sheet-table-wrap">
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Type</th>
            <th style="text-align:center">Heure d'entrée</th>
            <th style="text-align:center">Heure de sortie</th>
            <th style="text-align:right">Heures cumulées</th>
            ${fuelHeaderHtml}
            <th style="text-align:right">Montant estimé</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
        <tfoot>
          <tr class="pay-sheet-total-row">
            <td colspan="4"><strong>TOTAL</strong></td>
            <td style="text-align:right"><strong>${formatHoursMin(totalHoursMin)}</strong></td>
            ${fuelTotalCellHtml}
            <td style="text-align:right"><strong>${totalTheoreticalPay.toFixed(2)} €</strong></td>
          </tr>
        </tfoot>
      </table>
    </div>
    ${vehicleFooterNote}
  `;

  const overlay = document.getElementById('pay-sheet-overlay');
  const paper = document.getElementById('pay-sheet-paper');
  if (!overlay || !paper) return;

  paper.dataset.printTitle = sheetTitle;
  paper.innerHTML = sheetInnerHtml;
  overlay.style.display = 'flex';
  overlay.scrollTop = 0;
  document.body.classList.add('pay-sheet-open');
  if (typeof playClickSound === 'function') playClickSound();

  try {
    if (!window.history.state || !window.history.state.paySheetOpen) {
      window.history.pushState({ paySheetOpen: true }, '');
    }
  } catch (e) {}
}

function closePrintablePaySheet(fromPopState = false) {
  const overlay = document.getElementById('pay-sheet-overlay');
  if (!overlay || overlay.style.display === 'none') return;

  overlay.style.display = 'none';
  document.body.classList.remove('pay-sheet-open');
  if (typeof playClickSound === 'function' && !fromPopState) playClickSound();

  if (!fromPopState) {
    try {
      if (window.history.state && window.history.state.paySheetOpen) {
        window.history.back();
      }
    } catch (e) {}
  }
}

function printPrintablePaySheet() {
  const paper = document.getElementById('pay-sheet-paper');
  const prevTitle = document.title;
  if (paper && paper.dataset.printTitle) {
    document.title = paper.dataset.printTitle;
  }
  window.print();
  setTimeout(() => {
    document.title = prevTitle;
  }, 500);
}

// --- PIÈCE JOINTE : FICHE DE PAIE OFFICIELLE DU MOIS (PDF OU IMAGE) ---
let payslipFilesCache = new Map();
let payslipCacheOwnerId = null;
let payslipCacheLoaded = false;
let payslipBusy = false;

function getActivePayslipKey() {
  return `${activePayYear}-${String(activePayMonth + 1).padStart(2, '0')}`;
}

async function ensurePayslipCache(forceFetch = false) {
  const uid = typeof getCurrentAuthUserId === 'function' ? getCurrentAuthUserId() : '';
  if (!uid) return;
  if (payslipCacheOwnerId !== uid) {
    payslipFilesCache = new Map();
    payslipCacheOwnerId = uid;
    payslipCacheLoaded = false;
  }
  if (payslipCacheLoaded && !forceFetch) return;
  if (!navigator.onLine || typeof supabaseClient === 'undefined') return;

  try {
    const { data, error } = await supabaseClient.storage
      .from(PHOTO_BUCKET)
      .list(`${uid}/payslips`, { limit: 100 });
    if (error) return;
    payslipFilesCache = new Map();
    (data || []).forEach(entry => {
      if (!entry || !entry.name) return;
      const baseKey = entry.name.replace(/\.[^.]+$/, '');
      if (/^\d{4}-\d{2}$/.test(baseKey)) {
        payslipFilesCache.set(baseKey, `${uid}/payslips/${entry.name}`);
      }
    });
    payslipCacheLoaded = true;
  } catch (e) {}
}

async function refreshPayslipBar(forceFetch = false) {
  const bar = document.getElementById('payslip-attach-bar');
  if (!bar) return;

  await ensurePayslipCache(forceFetch);
  const key = getActivePayslipKey();
  const filePath = payslipFilesCache.get(key) || null;
  const monthLabel = typeof MONTH_NAMES_SHORT !== 'undefined' && MONTH_NAMES_SHORT[activePayMonth]
    ? MONTH_NAMES_SHORT[activePayMonth].replace('.', '').toUpperCase()
    : '';

  if (filePath) {
    const ext = (filePath.split('.').pop() || '').toUpperCase();
    bar.innerHTML = `
      <button type="button" class="payslip-attach-btn is-attached" onclick="openAttachedPayslip()" ${payslipBusy ? 'disabled' : ''}>
        ✓ FICHE DE PAIE ${escapeHtml(monthLabel)} (${escapeHtml(ext || 'FICHIER')})
      </button>
      <button type="button" class="payslip-icon-btn" onclick="triggerPayslipUpload()" title="Remplacer la fiche de paie" aria-label="Remplacer la fiche de paie" ${payslipBusy ? 'disabled' : ''}>↻</button>
      <button type="button" class="payslip-icon-btn danger" onclick="deleteAttachedPayslip()" title="Supprimer la fiche de paie" aria-label="Supprimer la fiche de paie" ${payslipBusy ? 'disabled' : ''}>✕</button>
    `;
  } else {
    bar.innerHTML = `
      <button type="button" class="payslip-attach-btn" onclick="triggerPayslipUpload()" ${payslipBusy ? 'disabled' : ''}>
        ${payslipBusy ? '⏳ ENVOI EN COURS...' : '+ AJOUTER MA FICHE DE PAIE (PDF / IMAGE)'}
      </button>
    `;
  }
}

function triggerPayslipUpload() {
  const inp = document.getElementById('payslip-file-input');
  if (!inp || payslipBusy) return;
  inp.value = '';
  inp.click();
}

async function handlePayslipFileSelected(e) {
  const file = e && e.target && e.target.files ? e.target.files[0] : null;
  if (!file) return;
  const uid = typeof getCurrentAuthUserId === 'function' ? getCurrentAuthUserId() : '';
  if (!uid) {
    showToast('Reconnecte-toi pour ajouter ta fiche de paie.', { type: 'error' });
    return;
  }
  if (!navigator.onLine) {
    showToast('Connexion requise pour envoyer la fiche de paie.', { type: 'warn' });
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    showToast('Fichier trop lourd (20 Mo max).', { type: 'error' });
    return;
  }

  const rawExt = (file.name.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ext = rawExt || (file.type === 'application/pdf' ? 'pdf' : 'png');
  const key = getActivePayslipKey();
  const targetPath = `${uid}/payslips/${key}.${ext}`;
  const oldPath = payslipFilesCache.get(key) || null;

  payslipBusy = true;
  refreshPayslipBar();

  try {
    const { error } = await supabaseClient.storage
      .from(PHOTO_BUCKET)
      .upload(targetPath, file, {
        contentType: file.type || (ext === 'pdf' ? 'application/pdf' : 'application/octet-stream'),
        upsert: true
      });
    if (error) throw error;

    if (oldPath && oldPath !== targetPath) {
      supabaseClient.storage.from(PHOTO_BUCKET).remove([oldPath]).catch(() => {});
    }

    payslipFilesCache.set(key, targetPath);
    if (typeof playSaveSuccessSound === 'function') playSaveSuccessSound();
    showToast('Fiche de paie enregistrée !', { type: 'success' });
  } catch (err) {
    if (typeof playErrorSound === 'function') playErrorSound();
    showToast('Erreur envoi fiche : ' + ((err && err.message) || 'réseau'), { type: 'error' });
  } finally {
    payslipBusy = false;
    refreshPayslipBar();
  }
}

async function openAttachedPayslip() {
  const key = getActivePayslipKey();
  const filePath = payslipFilesCache.get(key);
  if (!filePath) return;
  if (!navigator.onLine) {
    showToast('Connexion requise pour ouvrir la fiche de paie.', { type: 'warn' });
    return;
  }
  try {
    const { data, error } = await supabaseClient.storage
      .from(PHOTO_BUCKET)
      .createSignedUrl(filePath, 3600);
    if (error || !data || !data.signedUrl) throw (error || new Error('Lien indisponible'));
    window.open(data.signedUrl, '_blank', 'noopener');
  } catch (err) {
    showToast('Impossible d\'ouvrir la fiche : ' + ((err && err.message) || 'erreur'), { type: 'error' });
  }
}

async function deleteAttachedPayslip() {
  const key = getActivePayslipKey();
  const filePath = payslipFilesCache.get(key);
  if (!filePath || payslipBusy) return;
  if (!window.confirm('Supprimer la fiche de paie de ce mois ?')) return;

  payslipBusy = true;
  refreshPayslipBar();

  try {
    const { error } = await supabaseClient.storage.from(PHOTO_BUCKET).remove([filePath]);
    if (error) throw error;
    payslipFilesCache.delete(key);
    if (typeof playDeleteSound === 'function') playDeleteSound();
    showToast('Fiche de paie supprimée.', { type: 'info' });
  } catch (err) {
    if (typeof playErrorSound === 'function') playErrorSound();
    showToast('Erreur suppression : ' + ((err && err.message) || 'réseau'), { type: 'error' });
  } finally {
    payslipBusy = false;
    refreshPayslipBar();
  }
}

// ==========================================
// 8. DÉTECTEUR D'INCOHÉRENCES / DOUBLONS & COMPARATEUR DE PAIE
// ==========================================
function checkFormDuplicateDate() {
  const dateInp = document.getElementById('shift-date');
  const warnEl = document.getElementById('form-duplicate-warning');
  if (!dateInp || !warnEl) return [];

  const ymd = dateInp.value;
  if (!ymd) {
    warnEl.classList.remove('visible');
    return [];
  }

  const curView = document.body.getAttribute('data-view') || 'prestations';
  const activeShifts = cachedShifts.filter(s => !pendingDeletes.has(s.id) && !s.is_legacy);
  const duplicates = activeShifts.filter(s => {
    if (s.date !== ymd || String(s.id) === String(editingShiftId)) return false;
    if (curView === 'prestations') return (s.std_minutes || 0) > 0 || (s.std_pay || 0) > 0;
    if (curView === 'livraisons') return Boolean(s.has_delivery || (s.del_pay || 0) > 0);
    if (curView === 'pourboires') return getItemTipPay(s) > 0;
    return true;
  });

  if (duplicates.length > 0) {
    const summary = duplicates.map(d => {
      const parts = [];
      if (d.std_minutes > 0) parts.push(`${d.std_start}-${d.std_end}`);
      if (d.has_delivery || d.del_pay > 0) parts.push('Livraison');
      const tp = getItemTipPay(d);
      if (tp > 0) parts.push(`Pourboire +${tp.toFixed(2)}€`);
      return parts.join(' + ') || `${Number(d.total_pay || 0).toFixed(2)}€`;
    }).join(', ');
    warnEl.innerHTML = `⚠ <strong>Attention doublon :</strong> tu as déjà une entrée dans cette catégorie le <strong>${escapeHtml(formatDateWithDayFR(ymd))}</strong> (${escapeHtml(summary)}).`;
    warnEl.classList.add('visible');
  } else {
    warnEl.classList.remove('visible');
  }
  return duplicates;
}

function renderPeriodAnomalies() {
  const container = document.getElementById('period-anomalies-box');
  if (!container) return;

  const activeShifts = cachedShifts.filter(s => !pendingDeletes.has(s.id) && !s.is_legacy);
  const bounds = getPayPeriodBounds(activePayYear, activePayMonth);
  const inPeriod = activeShifts.filter(s => s.date >= bounds.startYMD && s.date <= bounds.endYMD);

  const prestByDate = new Map();
  const delByDate = new Map();
  const longShifts = [];

  inPeriod.forEach(s => {
    if ((s.std_minutes || 0) > 0 || (s.std_pay || 0) > 0) {
      if (!prestByDate.has(s.date)) prestByDate.set(s.date, []);
      prestByDate.get(s.date).push(s);
    }
    if (s.has_delivery || (s.del_pay || 0) > 0) {
      if (!delByDate.has(s.date)) delByDate.set(s.date, []);
      delByDate.get(s.date).push(s);
    }
    if ((s.std_minutes || 0) > 12 * 60) {
      longShifts.push(s);
    }
  });

  const alertsHtml = [];

  prestByDate.forEach((list, dateStr) => {
    if (list.length > 1) {
      alertsHtml.push(`
        <div class="anomaly-alert-item">
          <span>⚠ <strong>DOUBLON PRESTATION :</strong> ${list.length} prestations enregistrées le <strong>${escapeHtml(formatDateWithDayFR(dateStr))}</strong></span>
        </div>
      `);
    }
  });

  delByDate.forEach((list, dateStr) => {
    if (list.length > 1) {
      alertsHtml.push(`
        <div class="anomaly-alert-item">
          <span>⚠ <strong>DOUBLON LIVRAISON :</strong> ${list.length} livraisons enregistrées le <strong>${escapeHtml(formatDateWithDayFR(dateStr))}</strong></span>
        </div>
      `);
    }
  });

  longShifts.forEach(s => {
    alertsHtml.push(`
      <div class="anomaly-alert-item">
        <span>⚠ <strong>DURÉE > 12H :</strong> ${formatHoursMin(s.std_minutes)} le <strong>${escapeHtml(formatDateWithDayFR(s.date))}</strong> (${escapeHtml(s.std_start)} → ${escapeHtml(s.std_end)}) — vérifie qu'il n'y a pas d'erreur d'heure.</span>
      </div>
    `);
  });

  if (alertsHtml.length > 0) {
    container.innerHTML = alertsHtml.join('');
    container.classList.add('has-anomalies');
  } else {
    container.innerHTML = '';
    container.classList.remove('has-anomalies');
  }

  checkFormDuplicateDate();
}

function togglePayCheckPanel() {
  const panel = document.getElementById('paycheck-compare-panel');
  const goalPanel = document.getElementById('goal-edit-panel');
  const advPanel = document.getElementById('advance-edit-panel');
  if (!panel) return;
  if (goalPanel) goalPanel.classList.remove('open');
  if (advPanel) advPanel.classList.remove('open');

  const isOpen = panel.classList.toggle('open');
  if (isOpen) {
    const inp = document.getElementById('paycheck-received-input');
    if (inp) {
      inp.focus();
      runPayCheckComparison();
    }
  }
}

function findMissingPayClues(missingAmount, recap) {
  const clues = [];
  const eps = 0.05;

  // 1. Multiple exact de livraisons forfait (30 €)
  const delCountEq = Math.round(missingAmount / DELIVERY_DEFAULT_PAY);
  if (delCountEq >= 1 && delCountEq <= 10 && Math.abs(missingAmount - delCountEq * DELIVERY_DEFAULT_PAY) < eps) {
    clues.push(`Équivalent exact à <strong>${delCountEq} livraison${delCountEq > 1 ? 's' : ''} forfait (${(delCountEq * DELIVERY_DEFAULT_PAY).toFixed(2)} €)</strong> oubliée${delCountEq > 1 ? 's' : ''}.`);
  }

  // 2. Multiple du minimum garanti (60 €)
  const minShiftEq = Math.round(missingAmount / STD_MIN_PAY);
  if (minShiftEq >= 1 && minShiftEq <= 5 && Math.abs(missingAmount - minShiftEq * STD_MIN_PAY) < eps) {
    clues.push(`Équivalent à <strong>${minShiftEq} journée${minShiftEq > 1 ? 's' : ''} au forfait minimum garanti (${(minShiftEq * STD_MIN_PAY).toFixed(2)} €)</strong>.`);
  }

  // 3. Correspondance exacte avec une journée enregistrée sur la période
  recap.lines.forEach(r => {
    if (Math.abs(r.employerRowTotal - missingAmount) < eps) {
      clues.push(`Correspond pile au total de ta journée du <strong>${escapeHtml(formatDateWithDayFR(r.item.date))} (${r.employerRowTotal.toFixed(2)} €)</strong> !`);
    } else if (r.stdP > 0 && Math.abs(r.stdP - missingAmount) < eps && r.stdP !== STD_MIN_PAY) {
      clues.push(`Correspond aux heures de prestation du <strong>${escapeHtml(formatDateWithDayFR(r.item.date))} (${r.stdP.toFixed(2)} €)</strong>.`);
    }
  });

  // 4. Vérifier si le patron a payé les services courts (< 5h) au taux réel 12€/h au lieu du minimum garanti 60€
  let shortShiftsDiff = 0;
  let shortShiftsCount = 0;
  recap.lines.forEach(r => {
    if (r.stdMin > 0) {
      const rawPay = (r.stdMin / 60) * HOURLY_RATE;
      if (rawPay < STD_MIN_PAY) {
        shortShiftsDiff += (STD_MIN_PAY - rawPay);
        shortShiftsCount++;
      }
    }
  });
  if (shortShiftsCount > 0 && Math.abs(missingAmount - shortShiftsDiff) < 0.5) {
    clues.push(`⚠ Correspond à l'écart du <strong>minimum garanti 60 €</strong> sur tes ${shortShiftsCount} service(s) de moins de 5h (${shortShiftsDiff.toFixed(2)} €) : ton patron a calculé à l'heure réelle au lieu du forfait 60 € min !`);
  }

  // 5. Équivalent en heures de prestation à 12€/h
  const hoursEq = missingAmount / HOURLY_RATE;
  const minsEq = Math.round(hoursEq * 60);
  if (minsEq >= 15 && minsEq % 15 === 0) {
    clues.push(`Équivalent en temps de travail : <strong>${formatHoursMin(minsEq)} de prestation à ${HOURLY_RATE} €/h</strong>.`);
  }

  return clues;
}

function runPayCheckComparison() {
  const inp = document.getElementById('paycheck-received-input');
  const resBox = document.getElementById('paycheck-result-box');
  if (!inp || !resBox) return;

  const rawVal = inp.value.trim();
  if (rawVal === '') {
    resBox.classList.remove('visible', 'match-ok', 'match-short', 'match-bonus');
    resBox.innerHTML = '';
    return;
  }

  const received = parseFloat(rawVal);
  if (isNaN(received) || received < 0) return;

  const recap = getCurrentPeriodShiftsDetailed();
  const expected = recap.remainingEmployer;
  const diff = received - expected;

  resBox.classList.remove('match-ok', 'match-short', 'match-bonus');
  resBox.classList.add('visible');

  if (Math.abs(diff) < 0.01) {
    resBox.classList.add('match-ok');
    resBox.innerHTML = `
      <div class="paycheck-verdict-title" style="color: var(--green-soft);">✅ COMPTE 100% BON !</div>
      <div>Le montant reçu (<strong>${received.toFixed(2)} €</strong>) correspond au centime près à ton compteur.</div>
    `;
  } else if (diff < 0) {
    const missing = Math.abs(diff);
    const clues = findMissingPayClues(missing, recap);
    resBox.classList.add('match-short');
    const cluesHtml = clues.length > 0
      ? `<ul class="paycheck-clues-list">${clues.map(c => `<li>${c}</li>`).join('')}</ul>`
      : `<div style="margin-top:6px;">Vérifie le détail jour par jour avec le bouton <strong>🖨 Fiche de paie PDF</strong>.</div>`;

    resBox.innerHTML = `
      <div class="paycheck-verdict-title" style="color: var(--red-light);">⚠ IL MANQUE ${missing.toFixed(2)} € !</div>
      <div>Attendu : <strong>${expected.toFixed(2)} €</strong> • Reçu : <strong>${received.toFixed(2)} €</strong></div>
      ${cluesHtml}
    `;
  } else {
    resBox.classList.add('match-bonus');
    resBox.innerHTML = `
      <div class="paycheck-verdict-title" style="color: var(--gold-soft);">🎉 +${diff.toFixed(2)} € EN PLUS !</div>
      <div>Tu as reçu <strong>${received.toFixed(2)} €</strong> pour <strong>${expected.toFixed(2)} €</strong> attendus (prime, pourboire ou arrondi).</div>
    `;
  }
}

// ==========================================
// 11. SYNCHRONISATION TEMPS RÉEL (SUPABASE REALTIME)
// ==========================================
let realtimeDebounceTimer = null;
let isLocalSaveInFlight = false;
let activeShiftsRealtimeChannel = null;

function teardownSupabaseRealtime() {
  if (!supabaseClient) return;
  try {
    if (activeShiftsRealtimeChannel && typeof supabaseClient.removeChannel === 'function') {
      supabaseClient.removeChannel(activeShiftsRealtimeChannel);
    } else if (typeof supabaseClient.removeAllChannels === 'function') {
      supabaseClient.removeAllChannels();
    }
  } catch (e) {}
  activeShiftsRealtimeChannel = null;
}

function initSupabaseRealtime() {
  if (!supabaseClient || typeof supabaseClient.channel !== 'function') return;
  const uid = typeof getCurrentAuthUserId === 'function' ? getCurrentAuthUserId() : '';
  if (!uid) return;

  teardownSupabaseRealtime();

  try {
    activeShiftsRealtimeChannel = supabaseClient
      .channel(`shifts-live-${uid}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shifts', filter: `user_id=eq.${uid}` },
        (payload) => {
          if (isLocalSaveInFlight) return;
          clearTimeout(realtimeDebounceTimer);
          realtimeDebounceTimer = setTimeout(async () => {
            const oldStats = getPeriodStatsSnapshot(activePayYear, activePayMonth);
            const newRecordId = payload && payload.new && payload.new.id ? payload.new.id : null;
            if (newRecordId) {
              highlightedShiftId = newRecordId;
              setTimeout(() => { highlightedShiftId = null; }, 2200);
            }

            await fetchShifts();
            const newStats = { ...latestRenderedPeriodStats };
            const delta = newStats.totalPay - oldStats.totalPay;

            if (Math.abs(delta) > 0.005) {
              playSaveSuccessSound();
              showToast('⚡ Synchronisé en direct depuis un autre appareil !', { type: 'info', duration: 3500 });
              await runPostSaveSequence(oldStats, newStats, Math.max(0, delta));
            } else {
              playClickSound();
              showToast('⚡ Mis à jour en direct !', { type: 'info', duration: 2500 });
            }
          }, 300);
        }
      )
      .subscribe();
  } catch (e) {}
}

// ==========================================
// 10. ONGLETS SPÉCIALISÉS : PRESTATIONS / LIVRAISONS / POURBOIRES
// ==========================================
function setCounterQuickFormMode(mode, interactive = false) {
  const validModes = ['all', 'prestations', 'livraisons', 'pourboires'];
  const nextMode = validModes.includes(mode) ? mode : 'all';
  const formSec = document.getElementById('section-form');
  if (formSec) formSec.setAttribute('data-form-mode', nextMode);

  document.querySelectorAll('.mobile-quick-mode-btn').forEach(btn => {
    const active = btn.getAttribute('data-quick-mode') === nextMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  if (interactive) {
    if (typeof playClickSound === 'function') playClickSound();
    if (editingShiftId === null && editingLegacyId === null) {
      if (nextMode === 'all') {
        const titleEl = document.getElementById('form-section-title');
        if (titleEl) titleEl.textContent = 'AJOUTER UNE JOURNEE';
        if (typeof calculateCurrentForm === 'function') calculateCurrentForm();
        if (typeof checkFormDuplicateDate === 'function') checkFormDuplicateDate();
      } else {
        syncFormForCategoryView(nextMode, true);
      }
    }
  }
}
window.setCounterQuickFormMode = setCounterQuickFormMode;

function syncFormForCategoryView(viewName, keepQuickMode = false) {
  const titleEl = document.getElementById('form-section-title');
  const startInp = document.getElementById('std-start');
  const endInp = document.getElementById('std-end');
  const breakInp = document.getElementById('std-break');
  const tipInp = document.getElementById('tip-amount');
  const legacyBox = document.getElementById('legacy-container');

  if (!keepQuickMode) {
    setCounterQuickFormMode('all');
  }

  if (viewName === 'livraisons') {
    if (titleEl) titleEl.textContent = 'ENREGISTRER UNE LIVRAISON';
    if (legacyBox) legacyBox.classList.remove('active');
    if (startInp) startInp.value = '';
    if (endInp) endInp.value = '';
    if (breakInp) breakInp.value = '0';
    if (tipInp) tipInp.value = '';
    setDeliveryState(true);
  } else if (viewName === 'pourboires') {
    if (titleEl) titleEl.textContent = 'ENREGISTRER UN POURBOIRE';
    if (legacyBox) legacyBox.classList.remove('active');
    if (startInp) startInp.value = '';
    if (endInp) endInp.value = '';
    if (breakInp) breakInp.value = '0';
    if (typeof clearFormPhoto === 'function') clearFormPhoto(true);
    setDeliveryState(false);
  } else {
    if (titleEl) {
      titleEl.textContent = viewName === 'counter'
        ? 'AJOUTER UNE JOURNEE'
        : 'ENREGISTRER UNE PRESTATION';
    }
    if (tipInp) tipInp.value = '';
    setDeliveryState(false);
  }
  calculateCurrentForm();
  checkFormDuplicateDate();
}

const categoryLedgerState = {
  prestations: false,
  livraisons: false,
  pourboires: false
};

function formatDateSlashFR(dateStr) {
  const parts = String(dateStr || '').split('-');
  if (parts.length !== 3) return String(dateStr || '');
  return `${parts[2].padStart(2, '0')}/${parts[1].padStart(2, '0')}/${parts[0]}`;
}

function toggleCategoryLedger(categoryKey) {
  if (!(categoryKey in categoryLedgerState)) return;
  categoryLedgerState[categoryKey] = !categoryLedgerState[categoryKey];
  if (typeof playClickSound === 'function') playClickSound();
  renderCategoryViews();
}
window.toggleCategoryLedger = toggleCategoryLedger;

function buildCategoryLedgerHtml(catKey, accentClass, entries, totalPay, payYear = activePayYear, payMonth = activePayMonth) {
  if (!categoryLedgerState[catKey]) return '';
  const sorted = [...entries].sort(
    (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (Number(b.id || 0) - Number(a.id || 0))
  );
  const countLabel = `${sorted.length} opération${sorted.length > 1 ? 's' : ''}`;
  const rowsHtml = sorted.length > 0
    ? sorted.map(entry => `
        <div class="cat-ledger-row">
          <div class="cat-ledger-left">
            <span class="cat-ledger-date">${escapeHtml(formatDateSlashFR(entry.date))}</span>
            ${entry.label ? `<span class="cat-ledger-desc">${escapeHtml(entry.label)}</span>` : ''}
          </div>
          <span class="cat-ledger-amt">+${Number(entry.amount || 0).toFixed(2)} €</span>
        </div>
      `).join('')
    : '<div class="cat-ledger-empty">Aucune opération sur ce mois.</div>';
  const footerHtml = sorted.length > 0
    ? `
      <div class="cat-ledger-footer">
        <span>SOLDE DU MOIS</span>
        <strong>+${Number(totalPay || 0).toFixed(2)} €</strong>
      </div>
    `
    : '';

  return `
    <div class="cat-ledger-box ${accentClass}" aria-label="Relevé détaillé du mois">
      <div class="cat-ledger-head">
        <span class="cat-ledger-head-title">RELEVE • ${toPixelCaps(MONTH_NAMES[payMonth])} ${payYear}</span>
        <span class="cat-ledger-head-count">${countLabel}</span>
      </div>
      <div class="cat-ledger-list">${rowsHtml}</div>
      ${footerHtml}
    </div>
  `;
}

function buildCategoryHeaderAndNav(titleText, accentClass, summaryMetricsHtml, extraFooterHtml = '', payYear = activePayYear, payMonth = activePayMonth) {
  return `
    <div class="cat-summary-strip ${accentClass}">
      <div class="cat-strip-top">
        <div class="cat-strip-period">
          <button type="button" class="nav-btn compact-nav-btn" onclick="changePeriod(-1)" aria-label="Mois précédent">◀</button>
          <span class="cat-strip-month-label">PAIE DE ${toPixelCaps(MONTH_NAMES[payMonth])} ${payYear}</span>
          <button type="button" class="nav-btn compact-nav-btn" onclick="changePeriod(1)" aria-label="Mois suivant">▶</button>
        </div>
        <div class="cat-strip-scope">
          <button type="button" class="nav-btn compact-nav-btn compact-today-btn" onclick="resetToCurrentPeriod()" title="Revenir à aujourd'hui">AUJ.</button>
        </div>
      </div>
      <div class="cat-strip-metrics">
        ${summaryMetricsHtml}
      </div>
      ${extraFooterHtml}
    </div>
  `;
}

function buildSingleCategoryHtml(categoryKey, payYear = activePayYear, payMonth = activePayMonth, forceZero = false) {
  const activeShifts = cachedShifts.filter(s => !pendingDeletes.has(s.id) && !s.is_legacy);
  const bounds = getPayPeriodBounds(payYear, payMonth);
  const formatCatStatVal = (val) => (forceZero ? '0.00 €' : `${val.toFixed(2)} €`);

  if (categoryKey === 'prestations') {
    let monthCount = 0, monthMin = 0, monthPay = 0;
    const monthPrestDates = new Set();
    const prestEntries = [];

    activeShifts.forEach(item => {
      const stdMin = item.std_minutes || 0;
      let stdP = item.std_pay || 0;
      if (stdMin > 0 && stdP < STD_MIN_PAY) {
        stdP = Math.max(STD_MIN_PAY, (stdMin / 60) * HOURLY_RATE);
      }
      if (stdMin <= 0 && stdP <= 0) return;

      if (item.date >= bounds.startYMD && item.date <= bounds.endYMD) {
        monthCount++;
        monthMin += stdMin;
        monthPay += stdP;
        if (item.date) monthPrestDates.add(item.date);
        let label = item.std_start && item.std_end
          ? `${item.std_start}-${item.std_end} (${formatHoursMin(stdMin)})`
          : (stdMin > 0 ? formatHoursMin(stdMin) : 'Prestation');
        if (item.note) label += ` • ${item.note}`;
        prestEntries.push({ id: item.id, date: item.date, label, amount: stdP });
      }
    });

    const monthPrestDays = monthPrestDates.size;
    const avgMin = monthPrestDays > 0 ? Math.round(monthMin / monthPrestDays) : 0;
    const isPrestOpen = Boolean(categoryLedgerState.prestations);
    const metricsHtml = `
      <div class="stat-card std-card stat-card-clickable cat-ledger-trigger${isPrestOpen ? ' is-open' : ''}" role="button" tabindex="0" aria-expanded="${isPrestOpen ? 'true' : 'false'}" onclick="toggleCategoryLedger('prestations')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleCategoryLedger('prestations');}">
        <span class="stat-title">PRESTATIONS DU MOIS (12€/H, MIN. 60€)</span>
        <div class="stat-value" id="cat-prestations-stat-pay" data-cat-pay="${monthPay.toFixed(2)}">${formatCatStatVal(monthPay)}</div>
        <div class="stat-sub">${monthCount} j • ${formatHoursMin(monthMin)} • Moy. ${formatHoursMin(avgMin)}/j</div>
        <div class="cat-ledger-toggle-hint">${isPrestOpen ? '▲ MASQUER LE RELEVE' : '▼ VOIR LE RELEVE'}</div>
      </div>
      ${buildCategoryLedgerHtml('prestations', 'red-accent', prestEntries, monthPay, payYear, payMonth)}
    `;
    return buildCategoryHeaderAndNav('PRESTATIONS', 'red-accent', metricsHtml, '', payYear, payMonth);
  }

  if (categoryKey === 'livraisons') {
    const vehicle = typeof getPersonalVehicle === 'function' ? getPersonalVehicle() : null;
    let monthCount = 0, monthPay = 0, monthFlatCount = 0, monthLongCount = 0;
    let monthPersonalDelCount = 0, monthKm = 0, monthFuelEst = 0;
    const delEntries = [];

    activeShifts.forEach(item => {
      const delP = item.del_pay || 0;
      const isDel = Boolean(item.has_delivery || delP > 0);
      if (!isDel) return;

      if (item.date >= bounds.startYMD && item.date <= bounds.endYMD) {
        const delMin = item.del_minutes || 0;
        const delKm = typeof getItemDelKm === 'function' ? getItemDelKm(item) : 0;
        const baseDelPay = Math.max(DELIVERY_DEFAULT_PAY, (delMin / 60) * HOURLY_RATE);
        const isPersonalVeh = delKm > 0 || delP >= baseDelPay + DELIVERY_VEHICLE_BONUS - 0.01;
        const delFuelEst = delKm > 0 && vehicle && typeof estimateFuelCost === 'function'
          ? estimateFuelCost(delKm, vehicle)
          : 0;
        monthCount++;
        monthPay += delP;
        if (isPersonalVeh) monthPersonalDelCount++;
        monthKm += delKm;
        monthFuelEst += delFuelEst;
        if (delMin > 150) monthLongCount++;
        else monthFlatCount++;

        let label = delMin > 150 ? `Livraison ${formatHoursMin(delMin)}` : 'Livraison forfait';
        if (isPersonalVeh) label += ' • Véh. perso';
        if (item.note) label += ` • ${item.note}`;
        delEntries.push({ id: item.id, date: item.date, label, amount: delP });
      }
    });

    monthKm = Math.round(monthKm * 10) / 10;
    monthFuelEst = Math.round(monthFuelEst * 100) / 100;

    let fuelMonthBoxHtml = '';
    if (monthPersonalDelCount > 0) {
      if (vehicle) {
        const kmStr = monthKm > 0 ? formatKm(monthKm) : '0 km saisi';
        const essStr = monthKm > 0 ? `<strong>~${monthFuelEst.toFixed(2)} €</strong> essence` : '0.00 € essence';
        fuelMonthBoxHtml = `
          <div class="cat-fuel-month-box">
            <div class="cat-fuel-month-info">
              <span class="cat-fuel-month-title">${PX_ICO.fuel} CONSO PERSO DU MOIS (${escapeHtml(toPixelCaps(vehicle.name))})</span>
              <span class="cat-fuel-month-stats">${monthPersonalDelCount} déplacement${monthPersonalDelCount > 1 ? 's' : ''} • <strong>${kmStr}</strong> • ${essStr}</span>
            </div>
            <button type="button" class="cat-veh-config-btn" onclick="openVehicleSettingsModal()">${PX_ICO.gear} Véhicule</button>
          </div>
        `;
      } else {
        const kmStr = monthKm > 0 ? ` • <strong>${formatKm(monthKm)}</strong>` : '';
        fuelMonthBoxHtml = `
          <div class="cat-fuel-month-box">
            <div class="cat-fuel-month-info">
              <span class="cat-fuel-month-title">${PX_ICO.fuel} CONSO PERSO DU MOIS</span>
              <span class="cat-fuel-month-stats">${monthPersonalDelCount} déplacement${monthPersonalDelCount > 1 ? 's' : ''}${kmStr} — configure ton véhicule pour estimer l'essence</span>
            </div>
            <button type="button" class="cat-veh-config-btn" onclick="openVehicleSettingsModal()">${PX_ICO.gear} Ajouter véhicule</button>
          </div>
        `;
      }
    }

    const isDelOpen = Boolean(categoryLedgerState.livraisons);
    const metricsHtml = `
      <div class="stat-card delivery-card stat-card-clickable cat-ledger-trigger${isDelOpen ? ' is-open' : ''}" role="button" tabindex="0" aria-expanded="${isDelOpen ? 'true' : 'false'}" onclick="toggleCategoryLedger('livraisons')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleCategoryLedger('livraisons');}">
        <span class="stat-title">LIVRAISONS DU MOIS</span>
        <div class="stat-value" id="cat-livraisons-stat-pay" data-cat-pay="${monthPay.toFixed(2)}">${formatCatStatVal(monthPay)}</div>
        <div class="stat-sub">${monthCount} livraison${monthCount > 1 ? 's' : ''} • ${monthFlatCount} forf. / ${monthLongCount} &gt;2h30</div>
        <div class="cat-ledger-toggle-hint">${isDelOpen ? '▲ MASQUER LE RELEVE' : '▼ VOIR LE RELEVE'}</div>
      </div>
      ${buildCategoryLedgerHtml('livraisons', 'blue-accent', delEntries, monthPay, payYear, payMonth)}
    `;
    return buildCategoryHeaderAndNav('LIVRAISONS', 'blue-accent', metricsHtml, fuelMonthBoxHtml, payYear, payMonth);
  }

  let monthCount = 0, monthPay = 0, monthMaxTip = 0;
  const tipEntries = [];

  activeShifts.forEach(item => {
    const tipP = getItemTipPay(item);
    if (tipP <= 0) return;

    if (item.date >= bounds.startYMD && item.date <= bounds.endYMD) {
      monthCount++;
      monthPay += tipP;
      if (tipP > monthMaxTip) monthMaxTip = tipP;
      const label = item.note ? item.note : 'Pourboire';
      tipEntries.push({ id: item.id, date: item.date, label, amount: tipP });
    }
  });

  const avgTip = monthCount > 0 ? (monthPay / monthCount) : 0;
  const isTipOpen = Boolean(categoryLedgerState.pourboires);
  const metricsHtml = `
    <div class="stat-card tip-card stat-card-clickable cat-ledger-trigger${isTipOpen ? ' is-open' : ''}" role="button" tabindex="0" aria-expanded="${isTipOpen ? 'true' : 'false'}" onclick="toggleCategoryLedger('pourboires')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleCategoryLedger('pourboires');}">
      <span class="stat-title">POURBOIRES DU MOIS</span>
      <div class="stat-value" id="cat-pourboires-stat-pay" data-cat-pay="${monthPay.toFixed(2)}">${formatCatStatVal(monthPay)}</div>
      <div class="stat-sub">${monthCount} pourboire${monthCount > 1 ? 's' : ''} • Moy. ${avgTip.toFixed(1)}€ / Max +${monthMaxTip.toFixed(0)}€</div>
      <div class="cat-ledger-toggle-hint">${isTipOpen ? '▲ MASQUER LE RELEVE' : '▼ VOIR LE RELEVE'}</div>
    </div>
    ${buildCategoryLedgerHtml('pourboires', 'green-accent', tipEntries, monthPay, payYear, payMonth)}
  `;
  return buildCategoryHeaderAndNav('POURBOIRES', 'green-accent', metricsHtml, '', payYear, payMonth);
}

function buildCategorySwipePreview(categoryKey, delta) {
  const d = new Date(activePayYear, activePayMonth + delta, 1, 12, 0, 0);
  const wrap = document.createElement('div');
  wrap.innerHTML = buildSingleCategoryHtml(categoryKey, d.getFullYear(), d.getMonth(), true);
  wrap.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
  return wrap;
}

function renderCategoryViews(animateFromZero = false) {
  const curView = document.body.getAttribute('data-view');
  [
    ['prestations', 'prestations-view-content'],
    ['livraisons', 'livraisons-view-content'],
    ['pourboires', 'pourboires-view-content']
  ].forEach(([catKey, containerId]) => {
    const el = document.getElementById(containerId);
    if (!el) return;
    const shouldCountUp = Boolean(animateFromZero) && curView === catKey && !prefersReducedMotion();
    el.innerHTML = buildSingleCategoryHtml(catKey, activePayYear, activePayMonth, shouldCountUp);
    if (shouldCountUp && typeof animateValueCounter === 'function') {
      const valId = `cat-${catKey}-stat-pay`;
      const valEl = document.getElementById(valId);
      const targetPay = valEl ? (parseFloat(valEl.getAttribute('data-cat-pay')) || 0) : 0;
      if (targetPay > 0) {
        animateValueCounter(valId, 0, targetPay, 420, false);
      } else if (valEl) {
        valEl.textContent = '0.00 €';
      }
    }
  });
}

// ==========================================
// 11. PARAMÈTRES VÉHICULE PERSONNEL (ESSENCE STRICT)
// ==========================================
let vehPriceManuallyEdited = false;

function updateVehicleSettingsUI() {
  const statusEl = document.getElementById('settings-vehicle-status');
  const vehicle = typeof getPersonalVehicle === 'function' ? getPersonalVehicle() : null;
  if (statusEl) {
    statusEl.textContent = vehicle
      ? `${vehicle.name} (${vehicle.consumption.toFixed(1)}L • ${vehicle.fuelPrice.toFixed(2)}€)`
      : 'Non configuré';
  }
  if (typeof calculateCurrentForm === 'function' && document.getElementById('live-details')) {
    calculateCurrentForm();
  }
  if (typeof renderApp === 'function' && typeof activePayYear === 'number' && typeof activePayMonth === 'number' && document.getElementById('log-list')) {
    renderApp();
  }
}

function updateVehicleModalPreview() {
  const previewEl = document.getElementById('veh-live-preview');
  if (!previewEl) return;
  const conso = Math.round((Number(document.getElementById('veh-conso-input')?.value) || 0) * 10) / 10;
  const price = Math.round((Number(document.getElementById('veh-price-input')?.value) || 0) * 100) / 100;

  if (!(conso > 0) || !(price > 0)) {
    previewEl.innerHTML = `<span class="veh-prev-warn">Indique ta consommation (L/100km) et le prix au litre pour voir l'estimation instantanée.</span>`;
    return;
  }

  const perKm = (conso / 100) * price;
  const ex30 = Math.round(30 * perKm * 100) / 100;
  const ex60 = Math.round(60 * perKm * 100) / 100;

  previewEl.innerHTML = `
    <div>Coût essence strict : <strong>${perKm.toFixed(3)} €/km</strong></div>
    <div>Exemple 30 km A/R : <strong>~${ex30.toFixed(2)} €</strong> • 60 km A/R : <strong>~${ex60.toFixed(2)} €</strong></div>
  `;
}

function onVehicleFuelTypeChange() {
  const selectEl = document.getElementById('veh-fuel-select');
  const priceEl = document.getElementById('veh-price-input');
  if (!selectEl || !priceEl) return;
  const cfg = typeof FUEL_TYPES_CONFIG !== 'undefined' ? FUEL_TYPES_CONFIG[selectEl.value] : null;
  if (cfg && selectEl.value !== 'custom' && !vehPriceManuallyEdited) {
    priceEl.value = cfg.defaultPrice.toFixed(2);
  }
  updateVehicleModalPreview();
}

function openVehicleSettingsModal() {
  if (typeof toggleHeaderSettingsMenu === 'function') {
    toggleHeaderSettingsMenu(false);
  }
  if (typeof playClickSound === 'function') playClickSound();

  const modal = document.getElementById('vehicle-settings-modal');
  if (!modal) return;

  const existing = typeof getPersonalVehicle === 'function' ? getPersonalVehicle() : null;
  const nameEl = document.getElementById('veh-name-input');
  const fuelEl = document.getElementById('veh-fuel-select');
  const priceEl = document.getElementById('veh-price-input');
  const consoEl = document.getElementById('veh-conso-input');
  const delBtn = document.getElementById('veh-delete-btn');

  if (existing) {
    if (nameEl) nameEl.value = existing.name === 'Mon véhicule' ? '' : existing.name;
    if (fuelEl) fuelEl.value = existing.fuelType || 'sp95e10';
    if (priceEl) priceEl.value = existing.fuelPrice.toFixed(2);
    if (consoEl) consoEl.value = existing.consumption.toFixed(1);
    vehPriceManuallyEdited = true;
    if (delBtn) delBtn.style.display = '';
  } else {
    if (nameEl) nameEl.value = '';
    if (fuelEl) fuelEl.value = 'sp95e10';
    if (priceEl) priceEl.value = FUEL_TYPES_CONFIG.sp95e10.defaultPrice.toFixed(2);
    if (consoEl) consoEl.value = '';
    vehPriceManuallyEdited = false;
    if (delBtn) delBtn.style.display = 'none';
  }

  updateVehicleModalPreview();
  modal.style.display = 'flex';

  setTimeout(() => {
    const focusTarget = existing ? nameEl : consoEl;
    if (focusTarget) focusTarget.focus();
  }, 40);
}

function closeVehicleSettingsModal() {
  const modal = document.getElementById('vehicle-settings-modal');
  if (modal) modal.style.display = 'none';
}

function saveVehicleSettingsFromModal(e) {
  if (e) e.preventDefault();
  const raw = {
    name: document.getElementById('veh-name-input')?.value || '',
    fuelType: document.getElementById('veh-fuel-select')?.value || 'sp95e10',
    fuelPrice: document.getElementById('veh-price-input')?.value,
    consumption: document.getElementById('veh-conso-input')?.value
  };
  const clean = typeof sanitizeVehicleData === 'function' ? sanitizeVehicleData(raw) : null;
  if (!clean) {
    showToast('Renseigne une consommation (L/100km) et un prix (€/L) valides.', { type: 'warn' });
    return;
  }

  persistPersonalVehicleLocal(clean);
  syncVehicleToSupabase(clean);
  if (typeof playSaveSuccessSound === 'function') playSaveSuccessSound();
  closeVehicleSettingsModal();
  updateVehicleSettingsUI();
  showToast(`Véhicule enregistré : ${clean.name} (~${getVehicleCostPerKm(clean).toFixed(3)} €/km)`, { type: 'success' });
}

function deleteVehicleSettingsFromModal() {
  persistPersonalVehicleLocal(null);
  syncVehicleToSupabase(null);
  if (typeof playClickSound === 'function') playClickSound();
  closeVehicleSettingsModal();
  updateVehicleSettingsUI();
  showToast('Véhicule supprimé des paramètres.', { type: 'info' });
}

function initVehicleSettingsEvents() {
  const priceEl = document.getElementById('veh-price-input');
  const consoEl = document.getElementById('veh-conso-input');
  if (priceEl) {
    priceEl.addEventListener('input', () => {
      vehPriceManuallyEdited = true;
      updateVehicleModalPreview();
    });
  }
  if (consoEl) {
    consoEl.addEventListener('input', updateVehicleModalPreview);
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const sheetOverlay = document.getElementById('pay-sheet-overlay');
      if (sheetOverlay && sheetOverlay.style.display !== 'none') {
        closePrintablePaySheet();
        return;
      }
      const modal = document.getElementById('vehicle-settings-modal');
      if (modal && modal.style.display === 'flex') {
        closeVehicleSettingsModal();
      }
    }
  });
  window.addEventListener('popstate', () => {
    const sheetOverlay = document.getElementById('pay-sheet-overlay');
    if (sheetOverlay && sheetOverlay.style.display !== 'none') {
      closePrintablePaySheet(true);
    }
  });
  updateVehicleSettingsUI();
}

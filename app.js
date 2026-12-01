/* ============================================
   ⚠️ SUPABASE CONFIGURATION
============================================ */
const SUPABASE_URL = 'https://jlfiiuaxbskoddsmnfpf.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_lA6nVTn8ulad_JDcSkhMtg_9MqDb3Mm';

const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let currentFilter = 'all'; // 'all' | 'prepaid' | 'deferred'

/* ============================================
   STATE
============================================ */
let state = {
  students: [],
  settings: { supervisorPassword: 'super123', managerPassword: 'admin123', pin: '1234' },
  auth: { role: null }
};

/* ============================================
   UTILITIES
============================================ */
const uid = () => 's_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const now = () => Date.now();
const nf = (n) => (Number(n) || 0).toLocaleString('ar-EG');

function formatDateTime(ts) {
  const d = new Date(Number(ts));
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('ar-EG', { year:'numeric', month:'2-digit', day:'2-digit' })
    + ' - ' + d.toLocaleTimeString('ar-EG', { hour:'2-digit', minute:'2-digit' });
}
function escapeHtml(s) {
  if (s == null) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function toast(msg, type='info') {
  const c = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  const icons = { success:'✅', error:'❌', info:'ℹ️' };
  el.innerHTML = `<span>${icons[type]||''}</span><span>${escapeHtml(msg)}</span>`;
  c.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, 2800);
}

/* ============================================
   CALCULATIONS — بدون قيد الشهر
============================================ */

// عدد الحصص المدروسة الحالية للطالب (منذ آخر تصفير)
function getStudiedForStudent(s) {
  return Math.max(0, Number(s.studied) || 0);
}

// الإجمالي الكلي = مجموع studied لكل الطلاب
function getMonthlyTotal() {
  return state.students.reduce((sum, s) => sum + getStudiedForStudent(s), 0);
}

// مستحقات طالب مؤجل = studied × price
function getStudentOwed(s) {
  if (s.type !== 'deferred') return 0;
  return getStudiedForStudent(s) * (Number(s.price) || 0);
}

// إجمالي المستحقات = مجموع مستحقات المؤجلين فقط
function getTotalRevenue() {
  let total = 0, deferredCount = 0;
  state.students.forEach(s => {
    if (s.type === 'deferred') {
      total += getStudentOwed(s);
      deferredCount++;
    }
  });
  return { total, deferredCount };
}

/* ============================================
   SUPABASE DATA LAYER
============================================ */
async function loadAllData() {
  const { data: students, error: stuErr } = await supabaseClient
    .from('students').select('*').order('name', { ascending: true });
  if (stuErr) throw stuErr;

  const { data: historyRows, error: histErr } = await supabaseClient
    .from('session_history').select('*').order('ts', { ascending: false });
  if (histErr) throw histErr;

  const historyMap = {};
  (historyRows || []).forEach(h => {
    if (!historyMap[h.student_id]) historyMap[h.student_id] = [];
    historyMap[h.student_id].push({
      ts: Number(h.ts) || 0,
      type: h.type,
      count: Number(h.count) || 0,
      by: h.performed_by || ''
    });
  });

  state.students = (students || []).map(s => ({
    id: s.id,
    name: s.name,
    phone: s.phone || '',
    price: Number(s.price) || 0,
    type: s.type,
    studied: Number(s.studied) || 0,
    cumulativeStudied: Number(s.cumulative_studied) || 0,
    totalPaid: Number(s.total_paid) || 0,
    history: historyMap[s.id] || []
  }));

  const { data: settingsRows, error: setErr } = await supabaseClient
    .from('app_settings').select('*');
  if (setErr) throw setErr;

  const settingsMap = {};
  (settingsRows || []).forEach(r => { settingsMap[r.key] = r.value; });
  if (settingsMap.supervisor_password) state.settings.supervisorPassword = settingsMap.supervisor_password;
  if (settingsMap.manager_password) state.settings.managerPassword = settingsMap.manager_password;
  if (settingsMap.pin) state.settings.pin = settingsMap.pin;
}

async function saveSettingsToCloud() {
  const rows = [
    { key: 'supervisor_password', value: state.settings.supervisorPassword },
    { key: 'manager_password', value: state.settings.managerPassword },
    { key: 'pin', value: state.settings.pin }
  ];
  const { error } = await supabaseClient.from('app_settings').upsert(rows, { onConflict: 'key' });
  if (error) throw error;
}

async function cloudAddStudent(student) {
  const { error } = await supabaseClient.from('students').insert({
    id: student.id, name: student.name, phone: student.phone,
    price: student.price, type: student.type,
    studied: 0, cumulative_studied: 0, total_paid: student.totalPaid
  });
  if (error) throw error;
}

async function cloudDeleteStudent(id) {
  const { error: hErr } = await supabaseClient
    .from('session_history').delete().eq('student_id', id);
  if (hErr) throw hErr;
  const { error } = await supabaseClient.from('students').delete().eq('id', id);
  if (error) throw error;
}

async function cloudUpdateStudent(id, updates) {
  const { error } = await supabaseClient.from('students').update(updates).eq('id', id);
  if (error) throw error;
}

async function cloudAddHistory(studentId, type, count, performedBy) {
  const { error } = await supabaseClient.from('session_history').insert({
    student_id: studentId,
    ts: Date.now(),
    type,
    count: Number(count) || 0,
    performed_by: performedBy
  });
  if (error) throw error;
}

async function cloudDeleteHistoryForStudent(studentId) {
  const { error } = await supabaseClient
    .from('session_history')
    .delete()
    .eq('student_id', studentId);
  if (error) throw error;
}

/* ============================================
   MODAL
============================================ */
let modalResolver = null;

function openModal({ title, body, footer }) {
  document.getElementById('modalTitle').textContent = title || 'تأكيد';
  document.getElementById('modalBody').innerHTML = body || '';
  document.getElementById('modalFooter').innerHTML = footer || '';
  document.getElementById('modalOverlay').classList.add('active');
}
function closeModal(result = null) {
  document.getElementById('modalOverlay').classList.remove('active');
  if (modalResolver) { const r = modalResolver; modalResolver = null; r(result); }
}

function promptPin({ title, message, confirmText = 'تأكيد' }) {
  return new Promise(resolve => {
    modalResolver = resolve;
    openModal({
      title,
      body: `
        <div class="form-hint" style="white-space:pre-line">${escapeHtml(message || '')}</div>
        <input type="password" inputmode="numeric" class="form-input" id="pinInput" placeholder="••••" autocomplete="off">
        <div class="form-hint" id="pinError" style="color:var(--danger)"></div>`,
      footer: `
        <button class="btn btn-outline" onclick="closeModal()">إلغاء</button>
        <button class="btn btn-primary" id="pinConfirmBtn">${escapeHtml(confirmText)}</button>`
    });
    setTimeout(() => {
      const input = document.getElementById('pinInput');
      if (input) {
        input.focus();
        input.onkeydown = (e) => { if (e.key === 'Enter') document.getElementById('pinConfirmBtn').click(); };
      }
    }, 50);
    document.getElementById('pinConfirmBtn').onclick = () => {
      const val = document.getElementById('pinInput').value.trim();
      if (val === state.settings.pin) closeModal(true);
      else {
        document.getElementById('pinError').textContent = 'رمز غير صحيح';
        document.getElementById('pinInput').value = '';
        document.getElementById('pinInput').focus();
      }
    };
  });
}

function promptRolePassword({ role, title, message, confirmText = 'دخول' }) {
  return new Promise(resolve => {
    modalResolver = resolve;
    const expected = role === 'manager' ? state.settings.managerPassword : state.settings.supervisorPassword;
    openModal({
      title,
      body: `
        <div class="form-hint">${escapeHtml(message || '')}</div>
        <input type="password" class="form-input" id="rolePassInput" placeholder="كلمة المرور" autocomplete="off">
        <div class="form-hint" id="rolePassError" style="color:var(--danger)"></div>`,
      footer: `
        <button class="btn btn-outline" onclick="closeModal()">إلغاء</button>
        <button class="btn btn-primary" id="rolePassBtn">${escapeHtml(confirmText)}</button>`
    });
    setTimeout(() => {
      const el = document.getElementById('rolePassInput');
      if (el) {
        el.focus();
        el.onkeydown = (e) => { if (e.key === 'Enter') document.getElementById('rolePassBtn').click(); };
      }
    }, 50);
    document.getElementById('rolePassBtn').onclick = () => {
      const val = document.getElementById('rolePassInput').value;
      if (val === expected) closeModal(true);
      else {
        document.getElementById('rolePassError').textContent = 'كلمة المرور غير صحيحة';
        document.getElementById('rolePassInput').value = '';
        document.getElementById('rolePassInput').focus();
      }
    };
  });
}

/* ============================================
   ACTIONS (Cloud-synced)
============================================ */
async function addSessions(studentId, count) {
  const s = state.students.find(x => x.id === studentId);
  if (!s) return;
  try {
    await cloudAddHistory(studentId, 'add', count, state.auth.role || 'unknown');
    await cloudUpdateStudent(studentId, {
      studied: (Number(s.studied) || 0) + count,
      cumulative_studied: (Number(s.cumulativeStudied) || 0) + count
    });
    await loadAllData();
    render();
    toast(`تمت إضافة ${count} حصة إلى ${s.name}`, 'success');
  } catch (e) {
    console.error(e);
    toast('حدث خطأ في الحفظ', 'error');
    try { await loadAllData(); render(); } catch (_) {}
  }
}

async function subtractSession(studentId) {
  const s = state.students.find(x => x.id === studentId);
  if (!s) return;
  if ((Number(s.studied) || 0) <= 0) { toast('لا توجد حصص لإنقاصها', 'error'); return; }
  try {
    await cloudAddHistory(studentId, 'subtract', 1, state.auth.role || 'unknown');
    await cloudUpdateStudent(studentId, {
      studied: (Number(s.studied) || 0) - 1,
      cumulative_studied: Math.max(0, (Number(s.cumulativeStudied) || 0) - 1)
    });
    await loadAllData();
    render();
    toast(`تم إنقاص حصة من ${s.name}`, 'info');
  } catch (e) {
    console.error(e);
    toast('حدث خطأ في الحفظ', 'error');
    try { await loadAllData(); render(); } catch (_) {}
  }
}

/**
 * تصفير عداد الطالب — يرجع للحالة الأصلية:
 * - حذف كل سجل الحصص القديم.
 * - studied = 0 و cumulative_studied = 0 للجميع.
 * - total_paid يبقى كما هو (باقة المقدم لا تتأثر).
 */
async function resetStudent(studentId) {
  const s = state.students.find(x => x.id === studentId);
  if (!s) return;
  try {
    await cloudDeleteHistoryForStudent(studentId);
    await cloudUpdateStudent(studentId, { studied: 0, cumulative_studied: 0 });
    await cloudAddHistory(studentId, 'reset', 0, 'manager');

    await loadAllData();
    render();

    if (s.type === 'prepaid') {
      toast(`تم تصفير ${s.name} — عاد إلى باقته الأصلية (${nf(s.totalPaid)} حصة)`, 'success');
    } else {
      toast(`تم تصفير عداد ${s.name} بالكامل`, 'success');
    }
  } catch (e) { console.error(e); toast('حدث خطأ في الحفظ', 'error'); }
}

async function resetAllDeferred() {
  const deferred = state.students.filter(s => s.type === 'deferred');
  if (!deferred.length) { toast('لا يوجد طلاب مؤجلون', 'info'); return; }
  try {
    for (const s of deferred) {
      await cloudDeleteHistoryForStudent(s.id);
      await cloudUpdateStudent(s.id, { studied: 0, cumulative_studied: 0 });
      await cloudAddHistory(s.id, 'reset', 0, 'manager');
    }
    await loadAllData();
    render();
    toast(`تم تصفير ${deferred.length} طالب مؤجل بالكامل`, 'success');
  } catch (e) { console.error(e); toast('حدث خطأ في الحفظ', 'error'); }
}

/* ============================================
   RENDER
============================================ */
function renderHeader() {
  const el = document.getElementById('headerActions');
  const badge = document.getElementById('roleBadge');
  const role = state.auth.role;
  if (role === 'supervisor') {
    badge.textContent = 'مشرف';
    badge.className = 'role-badge';
    el.innerHTML = `
      <button class="btn btn-gold btn-sm" onclick="requestRole('manager')">🔓 لوحة المدير</button>
      <button class="btn btn-danger btn-sm" onclick="logout()">🚪 خروج</button>`;
  } else if (role === 'manager') {
    badge.textContent = 'مدير';
    badge.className = 'role-badge manager';
    el.innerHTML = `
      <button class="btn btn-outline btn-sm" onclick="requestRole('supervisor')">👨‍🏫 صفحة المشرف</button>
      <button class="btn btn-danger btn-sm" onclick="logout()">🚪 خروج</button>`;
  }
}

function renderAdmin() {
  document.getElementById('adminMonthlyTotal').textContent = nf(getMonthlyTotal());
  const grid = document.getElementById('studentsGrid');
  const q = (document.getElementById('searchInput').value || '').trim().toLowerCase();
  let list = [...state.students];
  if (currentFilter !== 'all') list = list.filter(s => s.type === currentFilter);
  if (q) list = list.filter(s => (s.name || '').toLowerCase().includes(q));
  list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));

  if (!list.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
      <div class="emoji">📭</div>
      <div>${state.students.length === 0 ? 'لا يوجد طلاب بعد. أضف طلاباً من لوحة المدير.' : 'لا توجد نتائج مطابقة للبحث.'}</div>
    </div>`;
    return;
  }
  grid.innerHTML = list.map(studentCardHtml).join('');
}

function studentCardHtml(s) {
  const studied = getStudiedForStudent(s);
  let stats = `<span class="stat-chip">درست: <span class="stat-num">${nf(studied)}</span></span>`;
  if (s.type === 'prepaid') {
    const remaining = Math.max(0, (Number(s.totalPaid) || 0) - (Number(s.cumulativeStudied) || 0));
    stats += `<span class="stat-chip gold">متبقي: <span class="stat-num">${nf(remaining)}</span></span>`;
  }
  const typeLabel = s.type === 'prepaid' ? 'مقدم' : 'مؤجل';
  return `
    <div class="student-card ${s.type}">
      <div class="student-name">
        <span>${escapeHtml(s.name)}</span>
        <span class="student-type-badge ${s.type}">${typeLabel}</span>
      </div>
      <div class="student-stats">${stats}</div>
      <div class="student-actions">
        <button class="action-btn add" onclick="onAddOne('${s.id}')" title="إضافة حصة واحدة">+1</button>
        <button class="action-btn sub" onclick="onSubtract('${s.id}')" title="إنقاص حصة (PIN)">−</button>
        <button class="action-btn history" onclick="onHistory('${s.id}')" title="سجل الحصص">📋</button>
      </div>
    </div>`;
}

function renderManager() {
  document.getElementById('managerMonthlyTotal').textContent = nf(getMonthlyTotal());
  const rev = getTotalRevenue();
  document.getElementById('managerTotalRevenue').textContent = nf(rev.total) + ' ر.س';
  document.getElementById('managerRevenueBreakdown').textContent =
    `محسوبة من ${rev.deferredCount} طالب مؤجل • (الحصص المدروسة الحالية × سعر الحصة)`;

  const list = document.getElementById('managerStudentsList');
  if (!state.students.length) {
    list.innerHTML = `<div class="empty-state"><div class="emoji">📭</div><div>لا يوجد طلاب بعد.</div></div>`;
    return;
  }
  const sorted = [...state.students].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
  list.innerHTML = sorted.map(managerStudentRowHtml).join('');
}

function managerStudentRowHtml(s) {
  const studied = getStudiedForStudent(s);
  const cumulative = Number(s.cumulativeStudied) || 0;
  const price = Number(s.price) || 0;
  let details = `<span>النوع: <strong>${s.type === 'prepaid' ? 'مقدم' : 'مؤجل'}</strong></span>`;
  details += `<span>درس حالياً: <strong>${nf(studied)}</strong></span>`;
  details += `<span>درس إجمالاً: <strong>${nf(cumulative)}</strong></span>`;
  details += `<span>سعر الحصة: <strong>${nf(price)}ر.س</strong></span>`;
  if (s.type === 'prepaid') {
    const remaining = Math.max(0, (Number(s.totalPaid) || 0) - cumulative);
    details += `<span>مدفوع مقدماً: <strong>${nf(s.totalPaid || 0)}</strong></span>`;
    details += `<span>متبقي: <strong style="color:var(--emerald)">${nf(remaining)}</strong></span>`;
  } else {
    const owed = getStudentOwed(s);
    details += `<span>مستحق: <strong style="color:var(--gold)">${nf(owed)}ر.س</strong></span>`;
  }
  if (s.phone) details += `<span>📞 ${escapeHtml(s.phone)}</span>`;

  return `
    <div class="manager-student-row">
      <div class="manager-student-info">
        <div class="manager-student-name">
          ${escapeHtml(s.name)}
          <span class="student-type-badge ${s.type}">${s.type === 'prepaid' ? 'مقدم' : 'مؤجل'}</span>
        </div>
        <div class="manager-student-details">${details}</div>
      </div>
      <div class="manager-student-actions">
        <button class="btn btn-outline btn-sm" onclick="onResetOne('${s.id}')">🔄 تصفير</button>
        <button class="btn btn-danger btn-sm" onclick="onDeleteStudent('${s.id}')">🗑️ حذف</button>
      </div>
    </div>`;
}

function render() {
  renderHeader();
  if (state.auth.role === 'manager') renderManager(); else renderAdmin();
}

/* ============================================
   HANDLERS — إضافة حصة واحدة بدون PIN مرة واحدة يومياً
============================================ */
const DAILY_ADD_KEY = 'academy_daily_add_';

function todayString() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function hasAddedToday(studentId) {
  try {
    return localStorage.getItem(DAILY_ADD_KEY + studentId) === todayString();
  } catch (e) { return false; }
}
function markAddedToday(studentId) {
  try {
    localStorage.setItem(DAILY_ADD_KEY + studentId, todayString());
  } catch (e) {}
}

async function onAddOne(id) {
  const s = state.students.find(x => x.id === id);
  if (!s) return;

  if (!hasAddedToday(id)) {
    await addSessions(id, 1);
    markAddedToday(id);
    return;
  }

  const ok = await promptPin({
    title: '➕ إضافة حصة',
    message: `تمت إضافة حصة لهذا الطالب اليوم بالفعل.\nلإضافة حصة أخرى لـ: ${s.name}\nأدخل رمز التأكيد.`,
    confirmText: 'إضافة'
  });
  if (ok === true) await addSessions(id, 1);
}

async function onSubtract(id) {
  const s = state.students.find(x => x.id === id);
  if (!s) return;
  if ((Number(s.studied) || 0) <= 0) { toast('لا توجد حصص لإنقاصها', 'error'); return; }
  const ok = await promptPin({
    title: '➖ إنقاص حصة',
    message: `سيتم إنقاص حصة واحدة من: ${s.name}`,
    confirmText: 'إنقاص'
  });
  if (ok === true) subtractSession(id);
}

function onHistory(id) {
  const s = state.students.find(x => x.id === id);
  if (!s) return;
  const history = (s.history || []).slice().sort((a, b) => Number(b.ts) - Number(a.ts));
  const body = history.length === 0
    ? `<div class="empty-state" style="padding:20px"><div class="emoji">📋</div><div>لا يوجد سجل بعد.</div></div>`
    : `<div class="history-list">${history.map(h => {
        const label = h.type === 'add' ? 'إضافة' : h.type === 'subtract' ? 'إنقاص' : 'تصفير';
        const cls = h.type === 'add' ? 'add' : h.type === 'subtract' ? 'sub' : 'reset';
        const cnt = (h.type === 'add' || h.type === 'subtract') ? ` (${h.count || 1})` : '';
        return `<div class="history-item">
          <div><span class="h-type ${cls}">${label}${cnt}</span></div>
          <div class="h-date">${formatDateTime(h.ts)}</div>
        </div>`;
      }).join('')}</div>`;
  openModal({
    title: `📋 سجل الحصص: ${s.name}`,
    body,
    footer: `<button class="btn btn-outline" onclick="closeModal()" style="flex:1;justify-content:center">إغلاق</button>`
  });
}

async function onResetOne(id) {
  const s = state.students.find(x => x.id === id);
  if (!s) return;
  let msg;
  if (s.type === 'prepaid') {
    msg = `سيتم تصفير عداد الطالب: ${s.name}\n\n` +
          `🔄 سيعود إلى باقته الأصلية: ${nf(s.totalPaid)} حصة متبقية.\n` +
          `⚠️ سيُحذف سجل الحصص القديم.\n` +
          `(الباقة المدفوعة لن تتأثر)`;
  } else {
    msg = `سيتم تصفير جميع حصص الطالب: ${s.name}\n` +
          `⚠️ سيُحذف سجل الحصص القديم نهائياً، ولن يُحسب أي درس سابق في الإجمالي.`;
  }
  const ok = await promptPin({ title: '🔄 تصفير عداد طالب', message: msg, confirmText: 'تصفير' });
  if (ok === true) resetStudent(id);
}

async function onResetAllDeferred() {
  const deferred = state.students.filter(s => s.type === 'deferred');
  if (!deferred.length) { toast('لا يوجد طلاب مؤجلون', 'info'); return; }
  const ok = await promptPin({
    title: '🔄 تصفير جميع المؤجلين',
    message: `سيتم تصفير عدادات ${deferred.length} طالب مؤجل.\n⚠️ سيُحذف سجل الحصص القديم نهائياً، ولن يُحسب أي درس سابق في الإجمالي.\nلا يمكن التراجع.`,
    confirmText: 'تصفير الكل'
  });
  if (ok === true) resetAllDeferred();
}

async function onDeleteStudent(id) {
  const s = state.students.find(x => x.id === id);
  if (!s) return;
  const ok = await promptPin({
    title: '🗑️ حذف طالب',
    message: `سيتم حذف الطالب نهائياً: ${s.name}\nلا يمكن التراجع عن هذا الإجراء.`,
    confirmText: 'حذف'
  });
  if (ok === true) {
    try {
      await cloudDeleteStudent(id);
      await loadAllData();
      render();
      toast('تم حذف الطالب', 'success');
    } catch (e) { console.error(e); toast('حدث خطأ في الحذف', 'error'); }
  }
}

/* ============================================
   ADD STUDENT
============================================ */
document.getElementById('addStudentForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('newName').value.trim();
  const phone = document.getElementById('newPhone').value.trim();
  const price = parseFloat(document.getElementById('newPrice').value);
  const type = document.getElementById('newType').value;
  const prepaid = parseInt(document.getElementById('newPrepaidSessions').value, 10);

  if (!name) { toast('أدخل اسم الطالب', 'error'); return; }
  if (isNaN(price) || price < 0) { toast('أدخل سعراً صحيحاً', 'error'); return; }
  if (type === 'prepaid' && (!prepaid || prepaid < 1)) {
    toast('أدخل عدد الحصص المشتراة', 'error'); return;
  }

  try {
    const newStudent = {
      id: uid(), name, phone: phone || '', price, type,
      totalPaid: type === 'prepaid' ? prepaid : 0
    };
    await cloudAddStudent(newStudent);
    await loadAllData();
    render();
    document.getElementById('addStudentForm').reset();
    document.getElementById('prepaidSessionsGroup').style.display = 'none';
    toast(`تمت إضافة الطالب: ${name}`, 'success');
  } catch (e) { console.error(e); toast('حدث خطأ في الإضافة', 'error'); }
});

document.getElementById('newType').addEventListener('change', (e) => {
  document.getElementById('prepaidSessionsGroup').style.display =
    e.target.value === 'prepaid' ? 'block' : 'none';
});

/* ============================================
   SETTINGS
============================================ */
function toggleSettings() {
  const toggle = document.getElementById('settingsToggle');
  const content = document.getElementById('settingsContent');
  toggle.classList.toggle('open');
  content.classList.toggle('open');
}

document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
  const supPass = document.getElementById('settingsSupervisorPassword').value.trim();
  const mgrPass = document.getElementById('settingsManagerPassword').value.trim();
  const pin = document.getElementById('settingsPin').value.trim();
  let changed = false;

  if (supPass) {
    if (supPass.length < 4) { toast('كلمة سر المشرف يجب أن تكون 4 أحرف على الأقل', 'error'); return; }
    state.settings.supervisorPassword = supPass; changed = true;
  }
  if (mgrPass) {
    if (mgrPass.length < 4) { toast('كلمة سر المدير يجب أن تكون 4 أحرف على الأقل', 'error'); return; }
    state.settings.managerPassword = mgrPass; changed = true;
  }
  if (pin) {
    if (pin.length < 3) { toast('رمز التأكيد يجب أن يكون 3 أرقام على الأقل', 'error'); return; }
    state.settings.pin = pin; changed = true;
  }
  if (!changed) { toast('لا توجد تغييرات', 'info'); return; }

  try {
    await saveSettingsToCloud();
    document.getElementById('settingsSupervisorPassword').value = '';
    document.getElementById('settingsManagerPassword').value = '';
    document.getElementById('settingsPin').value = '';
    toast('تم حفظ الإعدادات بنجاح', 'success');
  } catch (e) { console.error(e); toast('حدث خطأ في الحفظ', 'error'); }
});

/* ============================================
   AUTH
============================================ */
async function requestRole(role) {
  if (state.auth.role === role) return;

  if (!state.auth.role) {
    const ok = await promptRolePassword({
      role,
      title: role === 'manager' ? '🔒 دخول المدير' : '🔒 دخول المشرف',
      message: role === 'manager'
        ? 'أدخل كلمة سر المدير للمتابعة.'
        : 'أدخل كلمة سر المشرف للمتابعة.',
      confirmText: 'دخول'
    });
    if (ok === true) enterApp(role);
    return;
  }

  const ok = await promptRolePassword({
    role,
    title: role === 'manager' ? '🔓 الانتقال إلى لوحة المدير' : '👨‍🏫 الانتقال إلى صفحة المشرف',
    message: role === 'manager'
      ? 'أدخل كلمة سر المدير للانتقال إلى لوحته.'
      : 'أدخل كلمة سر المشرف للانتقال إلى صفحته.',
    confirmText: 'انتقال'
  });
  if (ok === true) enterApp(role);
}

function enterApp(role) {
  state.auth.role = role;
  document.getElementById('roleSelectScreen').style.display = 'none';
  document.getElementById('appRoot').style.display = 'block';
  document.getElementById('adminView').classList.toggle('active', role === 'supervisor');
  document.getElementById('managerView').classList.toggle('active', role === 'manager');
  render();
  toast(role === 'manager' ? 'مرحباً بك في لوحة المدير' : 'مرحباً بك في صفحة المشرف', 'success');
}

function logout() {
  state.auth.role = null;
  document.getElementById('appRoot').style.display = 'none';
  document.getElementById('roleSelectScreen').style.display = 'flex';
  document.getElementById('searchInput').value = '';
}

/* ============================================
   EVENTS & INIT
============================================ */
document.getElementById('searchInput').addEventListener('input', renderAdmin);
document.getElementById('resetAllDeferredBtn').addEventListener('click', onResetAllDeferred);
document.getElementById('modalOverlay').addEventListener('click', (e) => {
  if (e.target.id === 'modalOverlay') closeModal();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

document.getElementById('filterTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.filter-tab');
  if (!btn) return;
  document.querySelectorAll('.filter-tab').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  currentFilter = btn.dataset.filter;
  renderAdmin();
});

async function init() {
  try {
    await loadAllData();
    document.getElementById('loadingScreen').style.display = 'none';
    document.getElementById('roleSelectScreen').style.display = 'flex';
  } catch (e) {
    console.error(e);
    document.getElementById('loadingScreen').innerHTML = `
      <div style="color:var(--danger);text-align:center">
        <div style="font-size:2rem;margin-bottom:8px">⚠️</div>
        <div style="font-weight:700;margin-bottom:8px">فشل الاتصال بقاعدة البيانات</div>
        <div style="font-size:.85rem">${escapeHtml(e.message || 'تحقق من إعدادات Supabase')}</div>
      </div>`;
  }
}

init();
import {
    collection,
    onSnapshot,
    doc,
    updateDoc,
    setDoc
} from "https://www.gstatic.com/firebasejs/12.12.1/firebase-firestore.js";

import { app, db, auth, getUserRole, getCurrentUser, firebaseConfig } from "./auth.js";
import {
    updateProfile, updatePassword, reauthenticateWithCredential, EmailAuthProvider
} from "https://www.gstatic.com/firebasejs/12.12.1/firebase-auth.js";
import {
    initializeApp
} from "https://www.gstatic.com/firebasejs/12.12.1/firebase-app.js";
import {
    getAuth, createUserWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/12.12.1/firebase-auth.js";

let guestProfiles = [];
let allReservations = [];
let allGuests = [];
let profilesLoaded = false;
let reservationsLoaded = false;
let activeStatusFilter = 'all';
let activeDateFilter = { start: null, end: null };
let isInitialLoad = true;
let currentReassignGuestId = null;
let earlyCheckoutGuestId = null;
let activeHKFilter = 'all';

let currentCalDate = new Date(2026, 7, 1);
let selectedDayForRoster = "30-08-2026";

let dailyRevChartInstance = null;
let paymentDonutChartInstance = null;
let lastHardPaidBookings = [];
let roomStatusMap = {};
let hkNotifCache = [];

const hotelRooms = [
    { number: "101", type: "Classic Room", category: "Classic", floor: "1st Floor", status: "Clean", rate: 1200 },
    { number: "102", type: "Classic Room", category: "Classic", floor: "1st Floor", status: "Inspected", rate: 1200 },
    { number: "103", type: "Classic Room", category: "Classic", floor: "1st Floor", status: "Dirty", rate: 1200 },
    { number: "104", type: "Classic Suite", category: "Classic", floor: "1st Floor", status: "Occupied", rate: 1800 },
    { number: "201", type: "Superior Room", category: "Superior", floor: "2nd Floor", status: "Occupied", rate: 1550 },
    { number: "202", type: "Superior Room", category: "Superior", floor: "2nd Floor", status: "Clean", rate: 1550 },
    { number: "301", type: "Executive Suite", category: "Executive", floor: "3rd Floor", status: "Clean", rate: 2400 }
];

const themeToggleBtn = document.getElementById('theme-toggle-btn');
const themeIcon = document.getElementById('theme-icon');

const guestTableBody = document.getElementById('guest-table-body');
const statTotalBookings = document.getElementById('stat-total-bookings');
const statConfirmedCount = document.getElementById('stat-confirmed-count');
const statSoftHoldCount = document.getElementById('stat-softhold-count');
const statDisplacedCount = document.getElementById('stat-displaced-count');
const statRevenue = document.getElementById('stat-revenue');
const statAddons = document.getElementById('stat-addons');
const searchInput = document.getElementById('search-input');
const activeFilterBadge = document.getElementById('active-filter-badge');
const notificationBellBtn = document.getElementById('notification-bell-btn');
const notificationBadge = document.getElementById('notif-badge');
const exportFinanceBtn = document.getElementById('export-finance-btn');

const simulateBotBtn = document.getElementById('simulate-bot-btn');

const filterStartDate = document.getElementById('filter-start-date');
const filterEndDate = document.getElementById('filter-end-date');
const applyDateFilterBtn = document.getElementById('apply-date-filter-btn');

const folioModal = document.getElementById('folio-modal');
const closeModalBtn = document.getElementById('close-modal-btn');
const closeModalFooterBtn = document.getElementById('close-modal-footer-btn');

const reassignModal = document.getElementById('reassign-modal');
const closeReassignBtn = document.getElementById('close-reassign-btn');
const confirmReassignBtn = document.getElementById('confirm-reassign-btn');

const walkinModal = document.getElementById('walkin-modal');
const quickCreateBtn = document.getElementById('quick-create-btn');
const closeWalkinBtn = document.getElementById('close-walkin-btn');
const walkinForm = document.getElementById('walkin-form');

const navButtons = {
    dashboard: document.getElementById('nav-dashboard'),
    calendar: document.getElementById('nav-calendar'),
    tapechart: document.getElementById('nav-tapechart'),
    finance: document.getElementById('nav-finance'),
    housekeeping: document.getElementById('nav-housekeeping'),
    guests: document.getElementById('nav-guests'),
    settings: document.getElementById('nav-settings'),
    profile: document.getElementById('nav-profile')
};

const viewPanels = {
    dashboard: document.getElementById('view-dashboard'),
    calendar: document.getElementById('view-calendar'),
    tapechart: document.getElementById('view-tapechart'),
    finance: document.getElementById('view-finance'),
    housekeeping: document.getElementById('view-housekeeping'),
    guests: document.getElementById('view-guests'),
    settings: document.getElementById('view-settings'),
    profile: document.getElementById('view-profile')
};

function showModal(modalEl) {
    modalEl.classList.remove('hidden');
    const focusTarget = modalEl.querySelector('.modal-close-btn, input, select, textarea, button:not([disabled])');
    if (focusTarget) focusTarget.focus();
}

function hideModal(modalEl) {
    modalEl.classList.add('hidden');
}

window.switchTab = function(key) {
    if (!navButtons[key]) return;
    Object.values(navButtons).forEach(btn => {
        btn.classList.remove('active');
        btn.setAttribute('aria-current', 'false');
    });
    navButtons[key].classList.add('active');
    navButtons[key].setAttribute('aria-current', 'page');

    Object.values(viewPanels).forEach(panel => panel.classList.add('hidden'));
    viewPanels[key].classList.remove('hidden');

    if (key === 'calendar') renderCalendar();
    if (key === 'tapechart') renderTapeChart();
    if (key === 'finance') renderFinances();
    if (key === 'housekeeping') { renderHousekeeping(); renderHKTasks(); }
    if (key === 'guests') renderGuestCRM();
    if (key === 'profile') renderProfile();
    if (key === 'settings') renderStaff();

    const now = Date.now();
    if (lastViewLog.view !== key || now - lastViewLog.ts > 15000) {
        lastViewLog = { view: key, ts: now };
        logAction(`opened_${key}`, '', 'navigation', key);
    }
};

Object.keys(navButtons).forEach(key => {
    if (navButtons[key]) navButtons[key].addEventListener('click', () => switchTab(key));
});

themeToggleBtn.addEventListener('click', () => {
    const isDark = document.documentElement.classList.toggle('dark');
    themeIcon.className = isDark ? "ph ph-sun text-lg" : "ph ph-moon text-lg";
    if (dailyRevChartInstance) renderDailyRevenueChart(lastHardPaidBookings);
    if (paymentDonutChartInstance) renderPaymentDonutChart(lastHardPaidBookings);
});

function parseCustomDate(dateStr) {
    if (!dateStr) return null;
    if (dateStr.includes('-') && dateStr.split('-')[0].length === 4) {
        return new Date(dateStr);
    }
    const parts = dateStr.split('-');
    if (parts.length === 3) {
        return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
    }
    return null;
}

function formatDateToCustom(dateObj) {
    const d = String(dateObj.getDate()).padStart(2, '0');
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const y = dateObj.getFullYear();
    return `${d}-${m}-${y}`;
}

function calculateNights(checkInStr, checkOutStr) {
    const inDate = parseCustomDate(checkInStr);
    const outDate = parseCustomDate(checkOutStr);
    if (inDate && outDate) {
        const timeDiff = outDate.getTime() - inDate.getTime();
        const nights = Math.ceil(timeDiff / (1000 * 3600 * 24));
        return nights > 0 ? nights : 1;
    }
    return 2;
}

function chartTickColor() {
    return document.documentElement.classList.contains('dark') ? '#7E8FAB' : '#5B6B80';
}

function chartGridColor() {
    return document.documentElement.classList.contains('dark') ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.07)';
}

function emptyRowHTML(icon, title, sub, colspan) {
    return `<tr><td colspan="${colspan}"><div class="empty-state"><i class="ph ${icon} empty-icon" aria-hidden="true"></i><p class="empty-title">${title}</p><p class="empty-sub">${sub}</p></div></td></tr>`;
}

function renderTableSkeleton(rowCount = 6) {
    if (!guestTableBody) return;
    const widths = ['38%', '22%', '30%', '26%', '30%', '18%', '24%'];
    guestTableBody.innerHTML = Array.from({ length: rowCount }).map(() => `
        <tr class="reservation-row skeleton-row" aria-hidden="true">
            ${widths.map(w => `<td><div class="skeleton" style="height:13px; width:${w};"></div><div class="skeleton mt-2" style="height:9px; width:${w}; opacity:0.6;"></div></td>`).join('')}
        </tr>
    `).join('');
}

renderTableSkeleton();

let customRoles = [];
let staffUsers = [];
let myProfile = null;
let myProfileUid = null;
let pendingProfilePhoto = null;

const ALL_VIEWS = [
    ["dashboard", "Dashboard"], ["calendar", "Calendar"], ["tapechart", "Tape Chart"],
    ["finance", "Finance"], ["housekeeping", "Housekeeping"], ["guests", "Guest CRM"],
    ["settings", "Settings"], ["profile", "My Profile"]
];

const BUILTIN_ROLES = window.KGOSI_BUILTIN_ROLES || {
    admin:        { label: "Administrator", home: "dashboard", nav: ALL_VIEWS.map(v => v[0]), is_admin: true },
    manager:      { label: "Manager",       home: "dashboard", nav: ALL_VIEWS.map(v => v[0]), is_admin: true },
    finance:      { label: "Finance",       home: "finance",   nav: ["dashboard","finance","guests","profile"], is_admin: false },
    frontdesk:    { label: "Front Desk",    home: "dashboard", nav: ["dashboard","calendar","tapechart","housekeeping","guests","profile"], is_admin: false },
    housekeeping: { label: "Housekeeping",  home: "housekeeping", nav: ["dashboard","housekeeping","calendar","tapechart","profile"], is_admin: false }
};
const POSITIONS = window.KGOSI_POSITIONS || [
    { label: "General Manager", role: "admin" }, { label: "Financial Manager", role: "admin" },
    { label: "Duty Manager", role: "manager" }, { label: "Front Desk Agent", role: "frontdesk" },
    { label: "Housekeeping Manager", role: "housekeeping" }, { label: "Housekeeper / Room Attendant", role: "housekeeping" },
    { label: "Other", role: "frontdesk" }
];

function allRoleOptions() {
    const builtins = Object.entries(BUILTIN_ROLES).map(([id, r]) => ({ id, label: `${r.label} (built-in)` }));
    const customs = customRoles.map(r => ({ id: r.id, label: r.label || r.id }));
    return [{ id: "pending", label: "Pending approval" }, ...builtins, ...customs];
}

function roleLabel(roleId) {
    const b = BUILTIN_ROLES[roleId];
    if (b) return b.label;
    const c = customRoles.find(r => r.id === roleId);
    return c ? (c.label || c.id) : roleId;
}

onSnapshot(collection(db, "roles"), (snapshot) => {
    customRoles = [];
    snapshot.forEach(d => customRoles.push({ id: d.id, ...d.data() }));
    renderStaff();
    renderProfile();
    fillAddStaffSelects();
}, () => {});

onSnapshot(collection(db, "users"), (snapshot) => {
    staffUsers = [];
    snapshot.forEach(d => staffUsers.push({ id: d.id, ...d.data() }));
    renderStaff();
}, () => {});

function handleAuthReady(detail) {
    myProfileUid = detail?.uid || null;
    const home = detail?.home || 'dashboard';
    applyCapabilityVisibility();
    kickAuditDrain();
    if (navButtons[home]) switchTab(home);
    if (myProfileUid) {
        onSnapshot(doc(db, "users", myProfileUid), (snap) => {
            if (snap.exists()) { myProfile = snap.data(); renderProfile(); }
        }, () => {});
    }
}
window.addEventListener('kgosi:auth-ready', (e) => handleAuthReady(e.detail));
if (window.__kgosiAuthReady) handleAuthReady(window.__kgosiAuthReady);

function renderStaff() {
    const body = document.getElementById('staff-table-body');
    if (!body) return;
    const role = getUserRole();
    const canManage = role === 'admin' || role === 'manager';
    if (!canManage) {
        body.innerHTML = emptyRowHTML('ph-lock-key', 'Admin only', 'Only administrators and managers can manage staff roles.', 5);
        return;
    }
    if (staffUsers.length === 0) {
        body.innerHTML = emptyRowHTML('ph-users', 'No staff yet', 'New sign-ins appear here for approval.', 5);
        return;
    }
    const options = allRoleOptions().map(o => `<option value="${o.id}">${o.label}</option>`).join('');
    body.innerHTML = staffUsers.map(u => {
        const name = u.name || [u.first_name, u.surname].filter(Boolean).join(' ') || u.email || 'Staff';
        const statusChip = u.role === 'pending'
            ? '<span class="chip chip-amber">Pending</span>'
            : `<span class="chip chip-emerald">Active</span>`;
        const roleSelect = `<select class="form-select staff-role-select text-[11px]" data-user="${u.id}" aria-label="Role for ${name}">${options.replace(`value="${u.role || 'pending'}"`, `value="${u.role || 'pending'}" selected`)}</select>`;
        return `<tr>
            <td><div class="cell-strong">${name}</div><div class="cell-muted">${u.email || ''}</div></td>
            <td class="cell-sub">${u.position || '—'}</td>
            <td>${roleSelect}</td>
            <td>${statusChip}</td>
            <td><button type="button" class="log-view-btn" onclick="window.viewWorkerLogs('${u.id}')" aria-label="View activity log for ${name}"><i class="ph ph-list-magnifying-glass" aria-hidden="true"></i> Logs</button></td>
        </tr>`;
    }).join('');
    body.querySelectorAll('.staff-role-select').forEach(sel => {
        sel.addEventListener('change', async () => {
            const newRole = sel.value;
            try {
                await updateDoc(doc(db, "users", sel.dataset.user), { role: newRole });
                logAction('changed_staff_role', `${name} → ${roleLabel(newRole)}`, 'settings', 'settings');
                showToastNotification(`Role updated to ${roleLabel(newRole)}.`, 'success');
            } catch (e) {
                showToastNotification('Could not update role — check Firestore rules.', 'error');
            }
        });
    });
}

function initRolePicker() {
    const wrap = document.getElementById('new-role-nav');
    if (!wrap) return;
    wrap.innerHTML = ALL_VIEWS.map(([key, label]) =>
        `<label class="role-nav-pick"><input type="checkbox" value="${key}" ${key === 'dashboard' || key === 'profile' ? 'checked' : ''}> ${label}</label>`
    ).join('');
}
initRolePicker();

document.getElementById('create-role-btn')?.addEventListener('click', async () => {
    const label = document.getElementById('new-role-label').value.trim();
    const home = document.getElementById('new-role-home').value;
    const isAdmin = document.getElementById('new-role-admin').value === 'yes';
    const nav = Array.from(document.querySelectorAll('#new-role-nav input:checked')).map(i => i.value);
    if (!label) return showToastNotification('Give the role a label first.', 'error');
    if (nav.length === 0) return showToastNotification('Select at least one visible page.', 'error');
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `role-${Date.now()}`;
    try {
        await setDoc(doc(db, "roles", slug), { label, home, nav, is_admin: isAdmin, created_at: new Date().toISOString() });
        document.getElementById('new-role-label').value = '';
        logAction('created_custom_role', `"${label}" · home: ${home} · pages: ${nav.join(', ')} · admin: ${isAdmin}`, 'settings', 'settings');
        showToastNotification(`Role "${label}" created — assign it to staff above.`, 'success');
    } catch (e) {
        showToastNotification('Could not create role — only admins can write roles (deploy rules).', 'error');
    }
});

function fillPositions(selectEl, selected) {
    const positions = POSITIONS;
    selectEl.innerHTML = positions.map(p => `<option value="${p.label}" ${p.label === selected ? 'selected' : ''}>${p.label}</option>`).join('');
}

// ---- Admin / manager adds a worker from Settings: they can sign in immediately ----
function fillAddStaffSelects() {
    fillPositions(document.getElementById('as-position'));
    const roleSel = document.getElementById('as-role');
    if (roleSel) {
        const current = roleSel.value;
        roleSel.innerHTML = allRoleOptions().filter(o => o.id !== 'pending')
            .map(o => `<option value="${o.id}" ${o.id === current ? 'selected' : ''}>${o.label}</option>`).join('');
    }
}
fillAddStaffSelects();

let secondaryApp = null;
function getSecondaryAuth() {
    if (!secondaryApp) secondaryApp = initializeApp(firebaseConfig, "kgosi-add-staff");
    return getAuth(secondaryApp);
}

document.getElementById('add-staff-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const role = getUserRole();
    const canManage = role === 'admin' || role === 'manager';
    if (!canManage) {
        showToastNotification('Only administrators and managers can add staff members.', 'error');
        return;
    }
    const firstName = document.getElementById('as-firstname').value.trim();
    const surname = document.getElementById('as-surname').value.trim();
    const email = document.getElementById('as-email').value.trim();
    const pin = document.getElementById('as-pin').value;
    const position = document.getElementById('as-position').value;
    const roleSel = document.getElementById('as-role').value;
    if (!firstName || !surname || !email || !pin) {
        showToastNotification('Fill in first name, surname, email and a temporary PIN.', 'error');
        return;
    }
    if (pin.length < 6) {
        showToastNotification('Temporary PIN must be at least 6 characters.', 'error');
        return;
    }
    const btn = e.target.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
        // Secondary app so the new account's session never touches the admin's session.
        const secondaryAuth = getSecondaryAuth();
        const cred = await createUserWithEmailAndPassword(secondaryAuth, email, pin);
        await signOut(secondaryAuth);
        const positionRole = POSITIONS.find(p => p.label === position)?.role || 'frontdesk';
        const fullName = `${firstName} ${surname}`.trim();
        await setDoc(doc(db, "users", cred.user.uid), {
            email,
            first_name: firstName,
            surname,
            name: fullName,
            position,
            phone: null,
            photo: null,
            role: roleSel,
            default_role: positionRole,
            createdAt: new Date().toISOString(),
            lastLoginAt: new Date().toISOString(),
            created_by: auth.currentUser?.uid || null
        });
        e.target.reset();
        fillAddStaffSelects();
        logAction('added_staff_member', `${fullName} · ${email} · position: ${position} · role: ${roleLabel(roleSel)}`, 'settings', 'settings');
        showToastNotification(`${fullName} added — they can sign in immediately with ${email}.`, 'success');
    } catch (err) {
        const code = err?.code || '';
        const msg = code === 'auth/email-already-in-use'
            ? 'That email already has an account — set their role in the staff table above instead.'
            : (err?.message || 'Could not add staff member.');
        showToastNotification(msg, 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
});

function renderProfile() {
    if (!myProfile) return;
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
    setVal('profile-firstname', myProfile.first_name);
    setVal('profile-surname', myProfile.surname);
    setVal('profile-email', myProfile.email);
    setVal('profile-phone', myProfile.phone);
    setVal('profile-role', roleLabel(myProfile.role));
    setVal('profile-status', myProfile.role === 'pending' ? 'Awaiting approval' : 'Active');
    fillPositions(document.getElementById('profile-position'), myProfile.position);
    const img = document.getElementById('profile-photo-img');
    const initials = document.getElementById('profile-initials');
    const photo = pendingProfilePhoto || myProfile.photo;
    if (img && initials) {
        if (photo) { img.src = photo; img.classList.remove('hidden'); initials.classList.add('hidden'); }
        else { img.classList.add('hidden'); initials.classList.remove('hidden'); initials.innerText = (myProfile.name || '?').split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase(); }
    }
    const hasPassword = (auth.currentUser?.providerData || []).some(p => p.providerId === 'password');
    const pwCard = document.getElementById('profile-password-card');
    const pwNote = document.getElementById('profile-password-note');
    if (pwCard && pwNote) {
        if (hasPassword) { pwCard.classList.remove('hidden'); pwNote.classList.add('hidden'); }
        else { pwCard.classList.add('hidden'); pwNote.classList.remove('hidden'); }
    }
}

function resizeProfilePhoto(file, cb) {
    const reader = new FileReader();
    reader.onload = () => {
        const img = new Image();
        img.onload = () => {
            const scale = Math.min(1, 160 / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            cb(canvas.toDataURL('image/jpeg', 0.82));
        };
        img.src = reader.result;
    };
    reader.readAsDataURL(file);
}

document.getElementById('profile-photo-input')?.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    resizeProfilePhoto(file, (dataUrl) => {
        pendingProfilePhoto = dataUrl;
        renderProfile();
    });
});

document.getElementById('profile-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!myProfileUid) return;
    const firstName = document.getElementById('profile-firstname').value.trim();
    const surname = document.getElementById('profile-surname').value.trim();
    const position = document.getElementById('profile-position').value;
    const phone = document.getElementById('profile-phone').value.trim();
    const fullName = `${firstName} ${surname}`.trim();
    const photo = pendingProfilePhoto || myProfile?.photo || null;
    try {
        await setDoc(doc(db, "users", myProfileUid), {
            first_name: firstName, surname, name: fullName, position, phone, photo
        }, { merge: true });
        if (auth.currentUser) await updateProfile(auth.currentUser, { displayName: fullName, photoURL: photo });
        pendingProfilePhoto = null;
        logAction('updated_profile', 'Changed profile details' + (photo ? ' + photo' : ''), 'settings', 'profile');
        const nameEl = document.getElementById('current-user-display');
        if (nameEl) nameEl.innerText = fullName;
        const avatar = document.querySelector('.staff-avatar');
        if (avatar) avatar.innerHTML = photo ? `<img src="${photo}" alt="">` : fullName.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
        showToastNotification('Profile saved — synced to Firebase.', 'success');
    } catch (err) {
        showToastNotification(err?.message || 'Could not save profile.', 'error');
    }
});

document.getElementById('password-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user || !user.email) return;
    const current = document.getElementById('pw-current').value;
    const next = document.getElementById('pw-new').value;
    try {
        const cred = EmailAuthProvider.credential(user.email, current);
        await reauthenticateWithCredential(user, cred);
        await updatePassword(user, next);
        document.getElementById('pw-current').value = '';
        document.getElementById('pw-new').value = '';
        logAction('changed_pin', 'Updated own sign-in PIN', 'security', 'profile');
        showToastNotification('Access PIN updated.', 'success');
    } catch (err) {
        showToastNotification(err?.code === 'auth/wrong-password' || err?.code === 'auth/invalid-credential'
            ? 'Current PIN is incorrect.' : (err?.message || 'Could not update PIN.'), 'error');
    }
});

document.getElementById('staff-profile-btn')?.addEventListener('click', () => switchTab('profile'));

onSnapshot(collection(db, "guests"), (snapshot) => {
    guestProfiles = [];
    snapshot.forEach((docSnap) => {
        guestProfiles.push({ id: docSnap.id, ...docSnap.data() });
    });
    profilesLoaded = true;
    rebuildJoinedStays();
});

onSnapshot(collection(db, "reservations"), (snapshot) => {
    const prevCount = allReservations.length;
    let latestNewStay = null;
    allReservations = [];
    snapshot.forEach((docSnap) => {
        allReservations.push({ id: docSnap.id, ...docSnap.data() });
    });
    if (!isInitialLoad && allReservations.length > prevCount) {
        latestNewStay = allReservations[allReservations.length - 1];
    }
    reservationsLoaded = true;
    rebuildJoinedStays(latestNewStay);
});

onSnapshot(collection(db, "room_status"), (snapshot) => {
    roomStatusMap = {};
    snapshot.forEach((docSnap) => {
        roomStatusMap[docSnap.id] = docSnap.data();
    });
    if (profilesLoaded && reservationsLoaded) syncRoomStatuses();
    refreshWalkInRoomOptions();
    runReminderEngine();
    if (!viewPanels.housekeeping.classList.contains('hidden')) { renderHousekeeping(); renderHKTasks(); }
    if (!viewPanels.tapechart.classList.contains('hidden')) renderTapeChart();
    if (!viewPanels.calendar.classList.contains('hidden')) renderCalendar();
}, () => {});

function rebuildJoinedStays(latestNewStay) {
    allGuests = allReservations.map(res => {
        const profile = guestProfiles.find(p => p.id === res.guest_id);
        return {
            ...res,
            full_name: (profile && profile.full_name) || res.guest_name || 'Guest',
            id_type: (profile && profile.id_type) || res.id_type || 'Omang',
            id_number: (profile && profile.id_number) || res.id_number || '',
            whatsapp_number: (profile && profile.whatsapp_number) || res.whatsapp_number || '',
            guestDocId: res.guest_id || null
        };
    });

    if (!profilesLoaded || !reservationsLoaded) return;

    populateExistingGuestOptions();
    updateMigrationStatus();

    evaluateCollisions();
    syncRoomStatuses();

    if (latestNewStay) {
        const latest = allGuests.find(g => g.id === latestNewStay.id);
        if (latest) {
            if(latest.payment_status === "Complete") {
                showToastNotification(`👑 New OCR Paid Receipt Verified: ${latest.full_name || 'Guest'} Hard-Locked!`);
            } else {
                showToastNotification(`⏳ New Soft Hold: ${latest.full_name || 'Guest'} (Pay at Property)`);
            }
        }
    }
    isInitialLoad = false;

    updateNotifBadge();

    runReminderEngine();
    applyFiltersAndRender();
    if (!viewPanels.finance.classList.contains('hidden')) renderFinances();
    if (!viewPanels.calendar.classList.contains('hidden')) renderCalendar();
    if (!viewPanels.tapechart.classList.contains('hidden')) renderTapeChart();
    if (!viewPanels.housekeeping.classList.contains('hidden')) { renderHousekeeping(); renderHKTasks(); }
    if (!viewPanels.guests.classList.contains('hidden')) renderGuestCRM();
}

function evaluateCollisions() {
    const guaranteedBookings = allGuests.filter(g => g.payment_status === "Complete");

    allGuests.forEach(guest => {
        if (guest.payment_status !== "Complete") {
            const gIn = parseCustomDate(guest.check_in_date);
            const gOut = parseCustomDate(guest.check_out_date);

            const collision = guaranteedBookings.find(h => {
                if (h.room_number !== guest.room_number || h.id === guest.id) return false;
                const hIn = parseCustomDate(h.check_in_date);
                const hOut = parseCustomDate(h.check_out_date);
                return (gIn <= hOut && gOut >= hIn);
            });

            guest.isDisplaced = !!collision;
            guest.displacedBy = collision ? collision.full_name : null;
        } else {
            guest.isDisplaced = false;
        }
    });
}

function datesOverlap(aIn, aOut, bIn, bOut) {
    if (!aIn || !aOut || !bIn || !bOut) return false;
    return aIn <= bOut && aOut >= bIn;
}

function roomStaysInWindow(roomNumber, inStr, outStr) {
    const inD = parseCustomDate(inStr);
    const outD = parseCustomDate(outStr);
    if (!inD || !outD) return [];
    return allGuests.filter(g => g.room_number === roomNumber && !g.isDisplaced && g.booking_status !== 'Checked-Out'
        && datesOverlap(inD, outD, parseCustomDate(g.check_in_date), parseCustomDate(g.check_out_date)));
}

function roomHK(roomNumber) {
    return roomStatusMap[roomNumber] || { occupied: false, hk_status: 'complete' };
}

function hkLabel(status) {
    return { unattended: 'Needs cleaning', in_progress: 'Cleaning in progress', complete: 'Ready (complete)' }[status] || 'Needs cleaning';
}

// Hard blocks: date conflicts and current occupancy can never be booked.
// Soft block: a not-ready room MAY be booked for future dates if a clean-by
// date/time before check-in is set (housekeeping gets notified + reminders).
function roomAvailability(roomNumber, inStr, outStr) {
    const conflicts = roomStaysInWindow(roomNumber, inStr, outStr);
    if (conflicts.length > 0) {
        const c = conflicts[0];
        return { ok: false, hard: true, reason: `Room ${roomNumber} is already booked ${c.check_in_date} → ${c.check_out_date} by ${c.full_name}. Pick another room or dates.` };
    }
    const hk = roomHK(roomNumber);
    if (hk.occupied) return { ok: false, hard: true, reason: `Room ${roomNumber} is currently occupied — it cannot be booked.` };
    if (hk.hk_status !== 'complete') {
        return { ok: false, hard: false, needsCleanBy: true, reason: `Room ${roomNumber} is dirty / not ready (housekeeping: ${hkLabel(hk.hk_status)}). You can still book it for these dates if you set a clean-by date & time before check-in — housekeeping will be notified.` };
    }
    return { ok: true, hard: false, reason: '' };
}

// Strict check used by the WhatsApp bot: only clean, free rooms.
function isRoomSellable(roomNumber, inStr, outStr) {
    const a = roomAvailability(roomNumber, inStr, outStr);
    if (!a.ok && a.hard) return { ok: false, reason: a.reason };
    if (!a.ok) return { ok: false, reason: `Room ${roomNumber} is not ready — housekeeping: ${hkLabel(roomHK(roomNumber).hk_status)}. It must be marked complete before it can be booked.` };
    return { ok: true };
}

function todayStart() {
    const t = new Date();
    t.setHours(0, 0, 0, 0);
    return t;
}

function checkInDateTime(inStr) {
    const d = parseCustomDate(inStr);
    if (!d) return null;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 14, 0, 0); // standard 14:00 check-in
}

function findAvailableRoom(inStr, outStr) {
    const room = hotelRooms.find(r => isRoomSellable(r.number, inStr, outStr).ok);
    return room ? room.number : null;
}

async function syncRoomStatuses() {
    for (const room of hotelRooms) {
        const occupied = allGuests.some(g => g.room_number === room.number && !g.isDisplaced && g.booking_status === 'Checked-In');
        const cur = roomStatusMap[room.number];
        if (!cur || !!cur.occupied !== occupied) {
            try {
                await setDoc(doc(db, "room_status", room.number), { occupied, updated_at: new Date().toISOString() }, { merge: true });
            } catch (e) { /* room_status rules not deployed yet */ }
        }
    }
}

async function setRoomOccupied(roomNumber, occupied) {
    try {
        await setDoc(doc(db, "room_status", roomNumber), { occupied, updated_at: new Date().toISOString() }, { merge: true });
    } catch (e) { /* room_status rules not deployed yet */ }
}

async function markRoomNeedsCleaning(roomNumber) {
    try {
        await setDoc(doc(db, "room_status", roomNumber), {
            occupied: false,
            hk_status: 'unattended',
            updated_at: new Date().toISOString()
        }, { merge: true });
    } catch (e) { /* room_status rules not deployed yet */ }
    showToastNotification(`Room ${roomNumber} checked out — marked as needing cleaning (unattended).`, 'info');
}

window.setRoomHK = async function(roomNumber, status) {
    try {
        const extra = status === 'complete' ? { clean_by: null, last_clean_reminder_at: null } : {};
        await setDoc(doc(db, "room_status", roomNumber), { hk_status: status, updated_at: new Date().toISOString(), ...extra }, { merge: true });
    } catch (e) {
        showToastNotification('Could not update room status — deploy the room_status rules first.', 'error');
        return;
    }
    logAction('room_status_change', `Room ${roomNumber} → ${hkLabel(status)}`, 'housekeeping', 'housekeeping');
    if (status === 'in_progress') showToastNotification(`Room ${roomNumber}: cleaning started (in progress).`);
    if (status === 'complete') showToastNotification(`Room ${roomNumber} is clean and complete — now available for booking.`, 'success');
    if (status === 'unattended') showToastNotification(`Room ${roomNumber} marked as needing cleaning.`);
};

function roomDisplayState(roomNumber) {
    const hk = roomHK(roomNumber);
    if (hk.occupied) return { key: 'occupied', label: 'Occupied', chip: 'chip-amber' };
    if (hk.hk_status === 'in_progress') return { key: 'in_progress', label: 'Cleaning in progress', chip: 'chip-blue' };
    if (hk.hk_status === 'unattended') return { key: 'unattended', label: 'Needs cleaning', chip: 'chip-red' };
    return { key: 'complete', label: 'Ready (complete)', chip: 'chip-emerald' };
}

// =========================================================================
// AUDIT LOG — every staff action is recorded with user, date and time.
// Resilient by design: if the audit_logs rules are not deployed yet (or the
// device is offline), entries are queued in localStorage and flushed
// automatically once writes succeed — no action is ever silently lost.
// =========================================================================
let auditLogCache = [];
let auditReadError = false;
let lastViewLog = { view: null, ts: 0 };
let lastFolioLog = { id: null, ts: 0 };

const AUDIT_QUEUE_KEY = 'kgosi_audit_queue_v1';

function auditQueueGet() {
    try { return JSON.parse(localStorage.getItem(AUDIT_QUEUE_KEY) || '[]'); } catch (e) { return []; }
}
function auditQueueSave(q) {
    try { localStorage.setItem(AUDIT_QUEUE_KEY, JSON.stringify(q.slice(-300))); } catch (e) {}
}
function auditQueuePush(entry) {
    const q = auditQueueGet();
    q.push(entry);
    auditQueueSave(q);
    updateAuditStatus();
}

async function drainAuditQueue() {
    const q = auditQueueGet();
    if (!q.length) return;
    const remaining = [];
    for (const e of q) {
        try { await setDoc(doc(db, "audit_logs", e.id), e.data); }
        catch (err) { remaining.push(e); }
    }
    auditQueueSave(remaining);
    updateAuditStatus();
    renderAuditLogs();
}
window.retryAuditFlush = drainAuditQueue;

function buildAuditEntry(action, details, category, view) {
    const u = auth.currentUser;
    const now = new Date();
    return {
        id: `${now.getTime()}_${Math.random().toString(36).slice(2, 9)}`,
        data: {
            uid: u?.uid || 'anonymous',
            email: u?.email || myProfile?.email || '',
            name: myProfile?.name || u?.displayName || u?.email || 'Unknown',
            role: getUserRole() || '',
            action,
            category,
            view,
            details,
            ts: now.toISOString(),
            date: now.toISOString().slice(0, 10)
        }
    };
}

async function logAction(action, details = '', category = 'general', view = '') {
    const entry = buildAuditEntry(action, details, category, view);
    try {
        await setDoc(doc(db, "audit_logs", entry.id), entry.data);
    } catch (e) {
        auditQueuePush(entry); // keep locally, flush later — never block the action
    }
    updateAuditStatus();
}

function updateAuditStatus() {
    const chip = document.getElementById('audit-status');
    if (!chip) return;
    const pending = auditQueueGet().length;
    if (pending > 0) {
        chip.textContent = `${pending} saved locally — retry`;
        chip.className = 'chip chip-red text-[9px]';
        chip.title = 'audit_logs writes are failing (deploy the firestore.rules audit_logs block). Entries are queued locally — press the retry icon to flush.';
    } else if (auditReadError) {
        chip.textContent = 'Read blocked';
        chip.className = 'chip chip-amber text-[9px]';
        chip.title = 'Cannot read audit_logs — deploy the rules and sign in as admin/manager.';
    } else {
        chip.textContent = 'Live';
        chip.className = 'chip chip-emerald text-[9px]';
        chip.title = 'Audit logging is writing to Firestore in real time.';
    }
    renderAuditLogs();
}

onSnapshot(collection(db, "audit_logs"), (snapshot) => {
    auditReadError = false;
    auditLogCache = [];
    snapshot.forEach(d => auditLogCache.push({ id: d.id, ...d.data() }));
    auditLogCache.sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
    updateAuditStatus();
    renderAuditLogs();
}, () => { auditReadError = true; updateAuditStatus(); renderAuditLogs(); });

function auditLogFilters() {
    return {
        user: document.getElementById('log-user')?.value || 'all',
        from: document.getElementById('log-from')?.value || '',
        to: document.getElementById('log-to')?.value || ''
    };
}

function filteredAuditLogs() {
    const f = auditLogFilters();
    return auditLogCache.filter(l => {
        if (f.user !== 'all' && l.uid !== f.user) return false;
        if (f.from && (l.date || '') < f.from) return false;
        if (f.to && (l.date || '') > f.to) return false;
        return true;
    });
}

function fmtAuditTs(ts) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return ts || '—';
    const date = formatDateToCustom(d);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${date} ${hh}:${mm}`;
}

function renderAuditLogs() {
    const body = document.getElementById('audit-log-body');
    const userSel = document.getElementById('log-user');
    if (userSel) {
        const current = userSel.value || 'all';
        userSel.innerHTML = '<option value="all">All staff</option>' + staffUsers.map(u => {
            const name = u.name || [u.first_name, u.surname].filter(Boolean).join(' ') || u.email || u.id;
            return `<option value="${u.id}" ${u.id === current ? 'selected' : ''}>${name}</option>`;
        }).join('');
    }
    if (!body) return;
    const pending = auditQueueGet().length;
    if (auditReadError) {
        body.innerHTML = emptyRowHTML('ph-warning', 'Cannot read the audit log',
            `Firestore denied the read — deploy the audit_logs block in firestore.rules and view this page as admin/manager.${pending ? ` ${pending} action(s) are queued locally.` : ''}`, 4)
            + (pending ? `<tr><td colspan="4"><button type="button" class="log-view-btn" onclick="window.retryAuditFlush()"><i class="ph ph-arrow-clockwise" aria-hidden="true"></i> Flush ${pending} locally saved action${pending === 1 ? '' : 's'}</button></td></tr>` : '');
        return;
    }
    const logs = filteredAuditLogs().slice(0, 300);
    if (logs.length === 0) {
        body.innerHTML = emptyRowHTML('ph-list-magnifying-glass', 'No activity recorded yet', 'Actions like sign-ins, bookings, check-outs and room status changes will appear here.', 4)
            + (pending ? `<tr><td colspan="4"><button type="button" class="log-view-btn" onclick="window.retryAuditFlush()"><i class="ph ph-arrow-clockwise" aria-hidden="true"></i> Flush ${pending} locally saved action${pending === 1 ? '' : 's'}</button></td></tr>` : '');
        return;
    }
    body.innerHTML = logs.map(l => `
        <tr>
            <td class="audit-when">${fmtAuditTs(l.ts)}</td>
            <td><div class="cell-strong">${l.name || 'Unknown'}</div><div class="cell-muted">${l.role || ''}</div></td>
            <td><span class="audit-action">${l.action}</span>${l.view ? `<div class="cell-muted">in ${l.view}</div>` : ''}</td>
            <td class="cell-sub">${l.details || ''}</td>
        </tr>
    `).join('');
}

window.viewWorkerLogs = function(uid) {
    const userSel = document.getElementById('log-user');
    if (userSel) userSel.value = uid;
    renderAuditLogs();
    document.getElementById('audit-log-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

document.getElementById('log-apply-btn')?.addEventListener('click', () => renderAuditLogs());
document.getElementById('log-reset-btn')?.addEventListener('click', () => {
    const from = document.getElementById('log-from');
    const to = document.getElementById('log-to');
    const user = document.getElementById('log-user');
    if (from) from.value = '';
    if (to) to.value = '';
    if (user) user.value = 'all';
    renderAuditLogs();
});

function downloadAuditExcel() {
    const logs = filteredAuditLogs();
    const headers = ['When', 'Staff', 'Email', 'Role', 'Action', 'Category', 'View', 'Details'];
    const rows = logs.map(l => [
        fmtAuditTs(l.ts), l.name || '', l.email || '', l.role || '', l.action || '',
        l.category || '', l.view || '', l.details || ''
    ]);
    const csv = '\ufeff' + [headers, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    link.download = `kgosi-audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
    logAction('downloaded_audit_log_excel', `${logs.length} log rows exported`, 'export', 'settings');
    showToastNotification('Audit log exported for Excel.');
}

function downloadAuditPDF() {
    const logs = filteredAuditLogs();
    const f = auditLogFilters();
    const rangeTxt = [f.from, f.to].filter(Boolean).join(' → ') || 'all dates';
    const userTxt = f.user === 'all' ? 'All staff' : (staffUsers.find(u => u.id === f.user)?.name || f.user);
    const rows = logs.map(l => `<tr><td>${fmtAuditTs(l.ts)}</td><td>${l.name || ''}<br><span style="color:#666">${l.role || ''}</span></td><td><b>${l.action || ''}</b>${l.view ? `<br><span style="color:#666">in ${l.view}</span>` : ''}</td><td>${l.details || ''}</td></tr>`).join('');
    const w = window.open('', '_blank', 'width=980,height=720');
    if (!w) { showToastNotification('Popup blocked — allow popups to export PDF.', 'error'); return; }
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Kgosi Sands — Audit Log</title>
<style>body{font-family:Arial,sans-serif;background:#fff;color:#111;padding:28px} h1{font-family:Georgia,serif;font-size:20px;margin:0 0 4px} .sub{color:#555;font-size:12px;margin-bottom:18px}
table{border-collapse:collapse;width:100%;font-size:11px} th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top} th{background:#060B14;color:#D4AF37}</style>
</head><body><h1>Kgosi Sands Hotel &amp; Spa — Activity / Audit Log</h1>
<div class="sub">${userTxt} · ${rangeTxt} · exported ${new Date().toLocaleString()} · ${logs.length} entries</div>
<table><thead><tr><th>When</th><th>Staff</th><th>Action</th><th>Details</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No entries for this filter.</td></tr>'}</tbody></table>
</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 350);
    logAction('downloaded_audit_log_pdf', `${logs.length} log rows exported`, 'export', 'settings');
    showToastNotification('Audit log opened in a print window — choose "Save as PDF".');
}

document.getElementById('log-download-excel')?.addEventListener('click', downloadAuditExcel);
document.getElementById('log-download-pdf')?.addEventListener('click', downloadAuditPDF);

// Self-test: proves the write path works and tells the admin exactly what to fix.
document.getElementById('audit-selftest-btn')?.addEventListener('click', async () => {
    const entry = buildAuditEntry('self_test', 'Audit pipeline check — this entry proves writes work', 'system', 'settings');
    try {
        await setDoc(doc(db, "audit_logs", entry.id), entry.data);
        showToastNotification('Audit write OK — as admin/manager this entry appears in the table within a second.', 'success');
    } catch (e) {
        auditQueuePush(entry);
        showToastNotification('Audit write FAILED — deploy the audit_logs block in firestore.rules, then use the retry button in this card.', 'error');
    }
    updateAuditStatus();
    renderAuditLogs();
});

// Flush any locally queued entries once signed in, and keep retrying in the background.
function kickAuditDrain() { drainAuditQueue(); updateAuditStatus(); }
setInterval(kickAuditDrain, 30000);

// =========================================================================
// HOUSEKEEPING NOTIFICATIONS & REMINDERS — one live system across the site.
// hk_notifications: clean-by schedules, overdue reminders (every 3h),
// pre-arrival "confirm still clean" (8h before check-in).
// =========================================================================
onSnapshot(collection(db, "hk_notifications"), (snapshot) => {
    hkNotifCache = [];
    snapshot.forEach(d => hkNotifCache.push({ id: d.id, ...d.data() }));
    hkNotifCache.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    updateNotifBadge();
    renderNotifPanel();
    if (!viewPanels.housekeeping.classList.contains('hidden')) renderHKTasks();
}, () => {});

function updateNotifBadge() {
    if (!notificationBadge) return;
    const unread = hkNotifCache.filter(n => !n.read).length;
    const pendingCount = allGuests.filter(guest => guest.payment_status !== 'Complete').length;
    const earlyCheckoutCount = allGuests.filter(guest => guest.early_checkout_reason).length;
    const needsCleaning = hotelRooms.filter(r => roomHK(r.number).hk_status === 'unattended' && !roomHK(r.number).occupied).length;
    notificationBadge.innerText = unread + pendingCount + earlyCheckoutCount + needsCleaning;
}

async function pushHKNotification(key, room, type, message) {
    if (hkNotifCache.some(n => n.key === key)) return; // dedupe
    const now = new Date();
    const u = auth.currentUser;
    const entry = {
        key, room, type, message,
        read: false,
        created_at: now.toISOString(),
        created_by: u?.uid || 'system'
    };
    try {
        await setDoc(doc(db, "hk_notifications", key), entry);
        // optimistic local echo so the bell/panel react instantly
        hkNotifCache.unshift({ id: key, ...entry });
        hkNotifCache.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
        updateNotifBadge();
        renderNotifPanel();
    } catch (e) { /* hk_notifications rules not deployed yet */ }
}

function renderNotifPanel() {
    const list = document.getElementById('notif-list');
    if (!list) return;
    const items = hkNotifCache.slice(0, 30);
    const needsCleaning = hotelRooms.filter(r => roomHK(r.number).hk_status === 'unattended' && !roomHK(r.number).occupied);
    let html = '';
    items.forEach(n => {
        const type = n.type || 'info';
        const icon = type === 'reminder' ? 'ph-alarm' : type === 'confirm_clean' ? 'ph-seal-question' : type === 'clean_scheduled' ? 'ph-broom' : 'ph-info';
        const chip = type === 'reminder' ? 'chip-red' : type === 'confirm_clean' ? 'chip-gold' : 'chip-blue';
        html += `<div class="notif-item ${n.read ? '' : 'unread'}" data-id="${n.id}">
            <i class="ph ${icon}" aria-hidden="true"></i>
            <div class="flex-1">
                <p class="text-[11px] font-semibold" style="color: var(--text-primary);">${n.message}</p>
                <p class="text-[10px] mt-0.5" style="color: var(--text-muted);">${fmtAuditTs(n.created_at)} · Room ${n.room || '—'} · <span class="chip ${chip} text-[9px] py-0.5 px-1.5">${type.replace('_', ' ')}</span></p>
            </div>
        </div>`;
    });
    needsCleaning.forEach(r => {
        html += `<div class="notif-item unread">
            <i class="ph ph-warning" aria-hidden="true"></i>
            <div class="flex-1">
                <p class="text-[11px] font-semibold" style="color: var(--text-primary);">Room ${r.number} needs cleaning after checkout</p>
                <p class="text-[10px] mt-0.5" style="color: var(--text-muted);">Marked unattended · <span class="chip chip-red text-[9px] py-0.5 px-1.5">needs cleaning</span></p>
            </div>
        </div>`;
    });
    if (!html) html = `<div class="empty-state py-4"><i class="ph ph-bell-slash empty-icon" aria-hidden="true"></i><p class="empty-sub">No notifications — everything is in sync.</p></div>`;
    list.innerHTML = html;
    list.querySelectorAll('.notif-item[data-id]').forEach(el => {
        el.addEventListener('click', async () => {
            try { await updateDoc(doc(db, "hk_notifications", el.dataset.id), { read: true }); } catch (e) {}
        });
    });
}

notificationBellBtn?.addEventListener('click', () => {
    const panel = document.getElementById('notif-panel');
    if (!panel) return;
    const willOpen = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !willOpen);
    notificationBellBtn.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) renderNotifPanel();
});
document.getElementById('notif-mark-read')?.addEventListener('click', async () => {
    for (const n of hkNotifCache.filter(x => !x.read)) {
        try { await updateDoc(doc(db, "hk_notifications", n.id), { read: true }); } catch (e) {}
    }
});
document.addEventListener('click', (e) => {
    const panel = document.getElementById('notif-panel');
    if (panel && !panel.classList.contains('hidden') && !panel.contains(e.target) && e.target !== notificationBellBtn && !notificationBellBtn?.contains(e.target)) {
        panel.classList.add('hidden');
        notificationBellBtn?.setAttribute('aria-expanded', 'false');
    }
});

// ---- Reminder engine: overdue clean-by → reminder every 3h; 8h before
// ---- check-in → "please confirm the room is still clean". ----
async function runReminderEngine() {
    const now = new Date();
    for (const room of hotelRooms) {
        const st = roomStatusMap[room.number] || {};
        if (st.clean_by && st.hk_status !== 'complete' && !st.occupied) {
            const due = new Date(st.clean_by);
            if (now > due) {
                const last = st.last_clean_reminder_at ? new Date(st.last_clean_reminder_at) : null;
                if (!last || (now - last) >= 3 * 3600 * 1000) {
                    await pushHKNotification(`reminder_${room.number}_${Math.floor(now.getTime() / (3 * 3600 * 1000))}`, room.number, 'reminder',
                        `Room ${room.number} was due to be cleaned by ${fmtAuditTs(st.clean_by)} but is still "${hkLabel(st.hk_status)}" — clean it before the next arrival.`);
                    try { await setDoc(doc(db, "room_status", room.number), { last_clean_reminder_at: now.toISOString() }, { merge: true }); } catch (e) {}
                    logAction('cleaning_overdue_reminder_sent', `Room ${room.number} · due ${fmtAuditTs(st.clean_by)} · still ${hkLabel(st.hk_status)}`, 'housekeeping', 'housekeeping');
                }
            }
        }
    }
    for (const g of allGuests) {
        if (g.isDisplaced || g.booking_status === 'Checked-Out' || g.booking_status === 'Checked-In') continue;
        const ci = checkInDateTime(g.check_in_date);
        if (!ci) continue;
        const msUntil = ci - now;
        if (msUntil > 0 && msUntil <= 8 * 3600 * 1000) {
            await pushHKNotification(`confirm_${g.id}`, g.room_number, 'confirm_clean',
                `Room ${g.room_number}: ${g.full_name} checks in ${g.check_in_date} (${fmtAuditTs(ci.toISOString())}) — please confirm the room is still clean.`);
        }
    }
}
setInterval(() => { runReminderEngine(); }, 15 * 60 * 1000);
window.runReminderEngine = runReminderEngine;

// ---- Tasks & reminders card on the housekeeping view ----
function renderHKTasks() {
    const wrap = document.getElementById('hk-tasks');
    if (!wrap) return;
    const now = new Date();
    const rows = [];
    hotelRooms.forEach(r => {
        const st = roomStatusMap[r.number] || {};
        if (st.clean_by) {
            const due = new Date(st.clean_by);
            const overdue = now > due && st.hk_status !== 'complete' && !st.occupied;
            rows.push(`<div class="hk-task ${overdue ? 'overdue' : ''}">
                <i class="ph ${overdue ? 'ph-alarm' : 'ph-broom'}" aria-hidden="true"></i>
                <div class="flex-1">
                    <p class="text-[11.5px] font-semibold" style="color: var(--text-primary);">Room ${r.number} — clean by ${fmtAuditTs(st.clean_by)}</p>
                    <p class="text-[10.5px]" style="color: var(--text-muted);">${overdue ? 'OVERDUE — reminders sent every 3h until complete' : `current status: ${hkLabel(st.hk_status)}`} ${st.clean_by_set_for ? `· for arrival ${st.clean_by_set_for}` : ''}</p>
                </div>
                <span class="chip ${overdue ? 'chip-red' : 'chip-blue'} text-[9.5px]">${overdue ? 'Overdue' : 'Scheduled'}</span>
            </div>`);
        }
    });
    hkNotifCache.filter(n => n.type === 'confirm_clean' && !n.read).forEach(n => {
        rows.push(`<div class="hk-task">
            <i class="ph ph-seal-question" aria-hidden="true"></i>
            <div class="flex-1">
                <p class="text-[11.5px] font-semibold" style="color: var(--text-primary);">${n.message}</p>
                <p class="text-[10.5px]" style="color: var(--text-muted);">${fmtAuditTs(n.created_at)}</p>
            </div>
            <span class="chip chip-gold text-[9.5px]">Confirm</span>
        </div>`);
    });
    if (!rows.length) {
        wrap.innerHTML = `<div class="empty-state py-3"><i class="ph ph-check-circle empty-icon" aria-hidden="true"></i><p class="empty-sub">No scheduled cleanings or reminders — every room is accounted for.</p></div>`;
        return;
    }
    wrap.innerHTML = rows.join('');
}

// ---- Capability: only front desk & management roles may create reservations ----
function canManageReservations() {
    const role = getUserRole();
    if (role === 'admin' || role === 'manager' || role === 'frontdesk') return true;
    const custom = customRoles.find(r => r.id === role);
    return !!(custom && custom.is_admin);
}

function applyCapabilityVisibility() {
    const allowed = canManageReservations();
    [quickCreateBtn, simulateBotBtn].forEach(btn => {
        if (btn) btn.classList.toggle('hidden', !allowed);
    });
}

window.filterTableBy = function(statusType) {
    activeStatusFilter = statusType;
    if (statusType === 'all') {
        activeFilterBadge.classList.add('hidden');
    } else {
        activeFilterBadge.classList.remove('hidden');
        activeFilterBadge.innerText = `Filter: ${statusType}`;
    }
    applyFiltersAndRender();
};

window.applyQuickDatePreset = function(preset) {
    if (preset === 'all') {
        activeDateFilter = { start: null, end: null };
        filterStartDate.value = ''; filterEndDate.value = '';
    } else if (preset === 'aug2026') {
        activeDateFilter = { start: new Date(2026, 7, 1), end: new Date(2026, 7, 31) };
        filterStartDate.value = '2026-08-01'; filterEndDate.value = '2026-08-31';
    } else if (preset === 'sep2026') {
        activeDateFilter = { start: new Date(2026, 8, 1), end: new Date(2026, 8, 30) };
        filterStartDate.value = '2026-09-01'; filterEndDate.value = '2026-09-30';
    }
    applyFiltersAndRender();
};

window.resetDateAndStatusFilters = function() {
    activeStatusFilter = 'all';
    activeDateFilter = { start: null, end: null };
    filterStartDate.value = ''; filterEndDate.value = '';
    activeFilterBadge.classList.add('hidden');
    applyFiltersAndRender();
};

applyDateFilterBtn.addEventListener('click', () => {
    const s = filterStartDate.value ? new Date(filterStartDate.value) : null;
    const e = filterEndDate.value ? new Date(filterEndDate.value) : null;
    activeDateFilter = { start: s, end: e };
    applyFiltersAndRender();
});

function applyFiltersAndRender() {
    let filtered = allGuests;

    if (activeStatusFilter === 'Confirmed') {
        filtered = filtered.filter(g => g.payment_status === 'Complete');
    } else if (activeStatusFilter === 'Tentative') {
        filtered = filtered.filter(g => g.payment_status !== 'Complete' && !g.isDisplaced);
    } else if (activeStatusFilter === 'Conflict') {
        filtered = filtered.filter(g => g.isDisplaced);
    } else if (activeStatusFilter === 'addons') {
        filtered = filtered.filter(g => g.addons && g.addons.length > 0);
    }

    if (activeDateFilter.start && activeDateFilter.end) {
        filtered = filtered.filter(g => {
            const checkIn = parseCustomDate(g.check_in_date);
            return checkIn && checkIn >= activeDateFilter.start && checkIn <= activeDateFilter.end;
        });
    }

    renderDashboard(filtered);
}

function renderDashboard(data) {
    const guaranteed = allGuests.filter(g => g.payment_status === "Complete");
    const tentative = allGuests.filter(g => g.payment_status !== "Complete" && !g.isDisplaced);
    const conflicts = allGuests.filter(g => g.isDisplaced);

    if(statTotalBookings) statTotalBookings.innerText = allGuests.length;
    if(statConfirmedCount) statConfirmedCount.innerText = guaranteed.length;
    if(statSoftHoldCount) statSoftHoldCount.innerText = tentative.length;
    if(statDisplacedCount) statDisplacedCount.innerText = conflicts.length;

    const totalRev = guaranteed.reduce((acc, curr) => acc + (Number(curr.total_price_bwp) || 0), 0);
    if(statRevenue) statRevenue.innerText = `BWP ${totalRev.toLocaleString()}`;

    const totalAddons = allGuests.reduce((acc, curr) => acc + (curr.addons ? curr.addons.length : 0), 0);
    if(statAddons) statAddons.innerText = totalAddons;

    if (data.length === 0) {
        guestTableBody.innerHTML = emptyRowHTML('ph-calendar-x', 'No reservations found', 'No reservations match the current filters. Try resetting the view or widening the date range.', 7);
        return;
    }

    guestTableBody.innerHTML = data.map(guest => {
        const isPaid = guest.payment_status === "Complete";
        const isDisplaced = guest.isDisplaced;
        const proof = getPaymentProof(guest);
        const status = guest.booking_status || 'Confirmed';

        return `
        <tr class="reservation-row ${isDisplaced ? 'row-displaced' : ''}">
            <td>
                <div class="cell-strong flex items-center gap-1.5">${guest.full_name || 'Guest'}</div>
                <div class="cell-sub flex items-center gap-1 mt-0.5"><i class="ph ph-whatsapp-logo cell-emerald" aria-hidden="true"></i> ${guest.whatsapp_number || 'N/A'}</div>
                ${proof ? `<div class="flex items-center gap-3 mt-2"><button type="button" onclick="window.viewPaymentProof('${guest.id}')" class="proof-link" aria-label="View payment proof for ${guest.full_name || 'guest'}"><i class="ph ph-eye" aria-hidden="true"></i> View proof</button><button type="button" onclick="window.downloadPaymentProof('${guest.id}')" class="proof-link" aria-label="Download payment proof for ${guest.full_name || 'guest'}"><i class="ph ph-download-simple" aria-hidden="true"></i> Download</button></div>` : `<div class="cell-muted mt-2 flex items-center gap-1"><i class="ph ph-check-circle cell-emerald" aria-hidden="true"></i> ${guest.payment_method === 'Paid at Hotel' ? 'Receipt recorded at hotel' : 'Proof not uploaded'}</div>`}
            </td>
            <td>
                <div class="cell-strong">${guest.id_number || 'N/A'}</div>
                <div class="cell-sub uppercase mt-0.5">${guest.id_type || 'Omang'}</div>
            </td>
            <td>
                <div class="cell-gold">Room ${guest.room_number || 'TBD'} <span class="cell-muted">•</span> <span style="color: var(--text-secondary); font-weight: 500;">${guest.room_type || 'Standard'}</span></div>
                <div class="flex flex-wrap gap-1 mt-1.5">${(guest.addons || []).map(addon => `<span class="addon-chip">${addon}</span>`).join('')}</div>
            </td>
            <td class="cell-sub">
                <div>In: ${guest.check_in_date || 'N/A'}</div><div>Out: ${guest.check_out_date || 'N/A'}</div>
            </td>
            <td>
                ${isPaid
                    ? `<span class="payment-pill payment-complete">Complete (${guest.payment_method || 'Payment'})</span>`
                    : isDisplaced
                    ? `<span class="payment-pill payment-conflict">Conflict Detected</span>`
                    : `<span class="payment-pill payment-pending">Pending (${guest.payment_method || 'Payment'})</span>`
                }
                <div class="cell-muted mt-1.5">Status: <strong class="cell-gold">${status}</strong></div>
            </td>
            <td class="cell-strong">BWP ${(Number(guest.total_price_bwp) || 0).toLocaleString()}</td>
            <td class="text-right whitespace-nowrap">
                <div class="flex items-center justify-end gap-1.5 flex-wrap">
                ${isDisplaced
                    ? `<button type="button" onclick="window.openReassignModal('${guest.id}')" class="btn-mini btn-mini-danger" aria-label="Reassign room for ${guest.full_name || 'guest'}"><i class="ph ph-arrows-left-right" aria-hidden="true"></i> Reassign</button>`
                    : status === 'Checked-Out'
                    ? `<span class="btn-mini-plain text-[10.5px]">Checked Out</span>`
                    : `<button type="button" onclick="window.toggleCheckIn('${guest.id}', '${status}')" class="btn-mini ${status === 'Checked-In' ? 'btn-mini-checkout' : 'btn-mini-checkin'}" aria-label="${status === 'Checked-In' ? 'Check out' : 'Check in'} ${guest.full_name || 'guest'}">${status === 'Checked-In' ? 'Check Out' : 'Check In'}</button>`
                }
                <button type="button" onclick="window.openFolio('${guest.id}')" class="btn-mini btn-mini-ghost" aria-label="Open folio for ${guest.full_name || 'guest'}">Folio / OCR</button>
                </div>
            </td>
        </tr>
    `}).join('');
}

function populateExistingGuestOptions() {
    const selector = document.getElementById('walkin-existing');
    if (!selector) return;
    selector.innerHTML = '<option value="new">Create a new guest</option>' + guestProfiles
        .slice()
        .sort((first, second) => (first.full_name || '').localeCompare(second.full_name || ''))
        .map(guest => `<option value="${guest.id}">${guest.full_name || 'Guest'} - ${guest.id_number || 'No ID'}</option>`)
        .join('');
}

function getPaymentProof(guest) {
    return guest.payment_proof_url || guest.proof_of_payment || guest.payment_proof || guest.receipt_url || guest.receipt || null;
}

function getProofUrl(proof) {
    if (typeof proof === 'string') return proof;
    if (proof && typeof proof === 'object') return proof.url || proof.downloadURL || proof.data || null;
    return null;
}

window.viewPaymentProof = function(guestId) {
    const guest = allGuests.find(item => item.id === guestId);
    const proofUrl = guest ? getProofUrl(getPaymentProof(guest)) : null;
    if (!proofUrl) return showToastNotification('No payment proof is available for this guest.');
    logAction('viewed_payment_proof', `${guest.full_name} · ref ${guest.booking_reference || guest.id}`, 'guest-data', 'dashboard');
    window.open(proofUrl, '_blank', 'noopener,noreferrer');
};

window.downloadPaymentProof = function(guestId) {
    const guest = allGuests.find(item => item.id === guestId);
    const proofUrl = guest ? getProofUrl(getPaymentProof(guest)) : null;
    if (!proofUrl) return showToastNotification('No payment proof is available for this guest.');
    const link = document.createElement('a');
    link.href = proofUrl;
    link.download = `${guest.booking_reference || guest.id}-payment-proof`;
    link.target = '_blank';
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    logAction('downloaded_payment_proof', `${guest.full_name} · ref ${guest.booking_reference || guest.id}`, 'guest-data', 'dashboard');
};

window.toggleCheckIn = async function(guestDocId, currentStatus) {
    const guest = allGuests.find(item => item.id === guestDocId);
    if (currentStatus === "Confirmed") {
        await updateDoc(doc(db, "reservations", guestDocId), { booking_status: "Checked-In" });
        if (guest && guest.room_number) await setRoomOccupied(guest.room_number, true);
        logAction('check_in', `${guest?.full_name || guestDocId} → room ${guest?.room_number || '?'}`, 'reservation', 'dashboard');
        return;
    }
    if (currentStatus !== "Checked-In") return;
    const expectedCheckout = guest ? parseCustomDate(guest.check_out_date) : null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (expectedCheckout && expectedCheckout > today) {
        earlyCheckoutGuestId = guestDocId;
        document.getElementById('early-checkout-reason').value = '';
        showModal(document.getElementById('early-checkout-modal'));
        logAction('early_checkout_started', `${guest?.full_name || guestDocId} · room ${guest?.room_number || '?'} · due ${guest?.check_out_date}`, 'reservation', 'dashboard');
        return;
    }
    await updateDoc(doc(db, "reservations", guestDocId), { booking_status: "Checked-Out" });
    if (guest && guest.room_number) await markRoomNeedsCleaning(guest.room_number);
    logAction('check_out', `${guest?.full_name || guestDocId} ← room ${guest?.room_number || '?'} · room marked unattended`, 'reservation', 'dashboard');
};

function renderFinances() {
    const hardPaid = allGuests.filter(g => g.payment_status === "Complete");
    const softHolds = allGuests.filter(g => g.payment_status !== "Complete");
    lastHardPaidBookings = hardPaid;

    const totalRev = hardPaid.reduce((acc, curr) => acc + (Number(curr.total_price_bwp) || 0), 0);
    const uncollectedRev = softHolds.reduce((acc, curr) => acc + (Number(curr.total_price_bwp) || 0), 0);
    const addonRev = hardPaid.reduce((acc, curr) => acc + (curr.addons ? curr.addons.length * 395 : 0), 0);
    const roomRev = totalRev - addonRev;
    const occupiedRooms = hardPaid.length;
    const adr = occupiedRooms > 0 ? Math.round(totalRev / occupiedRooms) : 0;

    document.getElementById('fin-grand-total').innerText = `BWP ${totalRev.toLocaleString()}`;
    if (document.getElementById('fin-uncollected-total')) document.getElementById('fin-uncollected-total').innerText = `BWP ${uncollectedRev.toLocaleString()}`;
    document.getElementById('fin-addon-revenue').innerText = `BWP ${addonRev.toLocaleString()}`;
    if(document.getElementById('fin-room-revenue')) document.getElementById('fin-room-revenue').innerText = `BWP ${roomRev.toLocaleString()}`;
    if(document.getElementById('fin-adr-rate')) document.getElementById('fin-adr-rate').innerText = `BWP ${adr.toLocaleString()}`;

    const ledgerBody = document.getElementById('finance-ledger-body');
    if (hardPaid.length === 0) {
        ledgerBody.innerHTML = emptyRowHTML('ph-receipt-x', 'No transactions yet', 'Verified paid receipts will appear here in real time.', 7);
    } else {
        ledgerBody.innerHTML = hardPaid.map(g => {
            const total = Number(g.total_price_bwp) || 0;
            const addonsAmt = (g.addons ? g.addons.length * 395 : 0);
            const roomAmt = total - addonsAmt;
            const nights = calculateNights(g.check_in_date, g.check_out_date);

            return `
                <tr class="font-mono text-xs">
                    <td class="cell-gold font-bold">${g.booking_reference || 'KGOSI-TX-001'}</td>
                    <td class="font-sans cell-strong font-semibold">${g.full_name} <span class="cell-muted font-normal">(${g.id_number})</span></td>
                    <td class="cell-sub font-sans">Room ${g.room_number} • <span class="cell-gold">${nights} Nts</span></td>
                    <td class="cell-strong">BWP ${roomAmt.toLocaleString()}</td>
                    <td class="cell-purple">${g.addons && g.addons.length > 0 ? `BWP ${addonsAmt.toLocaleString()}` : '—'}</td>
                    <td class="font-sans"><span class="chip chip-slate">${g.payment_method || 'Mobile Money'}</span></td>
                    <td class="text-right cell-strong font-sans">BWP ${total.toLocaleString()}</td>
                </tr>
            `;
        }).join('');
    }

    renderDailyRevenueChart(hardPaid);
    renderPaymentDonutChart(hardPaid);
}

function renderDailyRevenueChart(hardPaidBookings) {
    const canvas = document.getElementById('dailyRevenueChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const guestsByDate = {};
    const dateRevMap = {};

    hardPaidBookings.forEach(g => {
        const d = g.check_in_date || '30-08-2026';
        if (!dateRevMap[d]) {
            dateRevMap[d] = 0;
            guestsByDate[d] = [];
        }
        dateRevMap[d] += (Number(g.total_price_bwp) || 0);
        guestsByDate[d].push({
            name: g.full_name,
            room: g.room_number,
            nights: calculateNights(g.check_in_date, g.check_out_date),
            total: Number(g.total_price_bwp) || 0
        });
    });

    const sortedDates = Object.keys(dateRevMap).sort((a, b) => parseCustomDate(a) - parseCustomDate(b));
    const values = sortedDates.map(date => dateRevMap[date]);

    if (dailyRevChartInstance) dailyRevChartInstance.destroy();

    dailyRevChartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: sortedDates.length > 0 ? sortedDates : ["30-08-2026"],
            datasets: [{
                label: 'Realized Revenue (BWP)',
                data: values.length > 0 ? values : [0],
                backgroundColor: function(context) {
                    const chart = context.chart;
                    const { ctx, chartArea } = chart;
                    if (!chartArea) return 'rgba(212,175,55,0.75)';
                    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                    gradient.addColorStop(0, 'rgba(232,204,96,0.95)');
                    gradient.addColorStop(1, 'rgba(201,162,39,0.45)');
                    return gradient;
                },
                hoverBackgroundColor: 'rgba(232,204,96,1)',
                borderColor: '#D4AF37',
                borderWidth: 1,
                borderRadius: 7,
                maxBarThickness: 46
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: document.documentElement.classList.contains('dark') ? 'rgba(10,16,29,0.96)' : 'rgba(255,255,255,0.97)',
                    titleColor: document.documentElement.classList.contains('dark') ? '#E8CC60' : '#7A5E10',
                    bodyColor: document.documentElement.classList.contains('dark') ? '#F2F6FC' : '#0F172A',
                    borderColor: 'rgba(212,175,55,0.35)',
                    borderWidth: 1,
                    padding: 12,
                    cornerRadius: 10,
                    displayColors: false,
                    titleFont: { family: "'Plus Jakarta Sans', sans-serif", weight: '700' },
                    bodyFont: { family: "'Plus Jakarta Sans', sans-serif" },
                    callbacks: {
                        title: function(context) { return "Date: " + context[0].label; },
                        label: function(context) {
                            const dateStr = context.label;
                            const specificGuests = guestsByDate[dateStr];
                            let tooltipLines = [`Daily Total: BWP ${context.raw.toLocaleString()}`, '---------------------------'];
                            if (specificGuests) {
                                specificGuests.forEach(g => {
                                    tooltipLines.push(`• ${g.name} (Rm ${g.room}): ${g.nights} Nts — BWP ${g.total.toLocaleString()}`);
                                });
                            }
                            return tooltipLines;
                        }
                    }
                }
            },
            scales: {
                x: {
                    grid: { display: false },
                    border: { color: chartGridColor() },
                    ticks: { color: chartTickColor(), font: { family: "'Plus Jakarta Sans', sans-serif", size: 10.5 } }
                },
                y: {
                    grid: { color: chartGridColor() },
                    border: { display: false },
                    ticks: { color: chartTickColor(), font: { family: "'Plus Jakarta Sans', sans-serif", size: 10.5 }, callback: v => 'BWP ' + Number(v).toLocaleString() }
                }
            }
        }
    });
}

function renderPaymentDonutChart(hardPaidBookings) {
    const canvas = document.getElementById('paymentDonutChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const methodMap = { "MyZaka": 0, "Orange Money": 0, "FNB POS": 0, "Paid at Hotel": 0 };
    const methodColors = ['#D4AF37', '#FB923C', '#38BDF8', '#34D399'];

    hardPaidBookings.forEach(g => {
        const m = g.payment_method || 'MyZaka';
        if (m.includes('Orange')) methodMap["Orange Money"] += (Number(g.total_price_bwp) || 0);
        else if (m.includes('FNB')) methodMap["FNB POS"] += (Number(g.total_price_bwp) || 0);
        else if (m === 'Paid at Hotel') methodMap["Paid at Hotel"] += (Number(g.total_price_bwp) || 0);
        else methodMap["MyZaka"] += (Number(g.total_price_bwp) || 0);
    });

    if (paymentDonutChartInstance) paymentDonutChartInstance.destroy();
    paymentDonutChartInstance = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: Object.keys(methodMap),
            datasets: [{
                data: Object.values(methodMap),
                backgroundColor: methodColors,
                hoverBackgroundColor: methodColors,
                borderWidth: 3,
                borderColor: document.documentElement.classList.contains('dark') ? '#0D1524' : '#FFFFFF',
                hoverOffset: 8
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: document.documentElement.classList.contains('dark') ? 'rgba(10,16,29,0.96)' : 'rgba(255,255,255,0.97)',
                    titleColor: document.documentElement.classList.contains('dark') ? '#E8CC60' : '#7A5E10',
                    bodyColor: document.documentElement.classList.contains('dark') ? '#F2F6FC' : '#0F172A',
                    borderColor: 'rgba(212,175,55,0.35)',
                    borderWidth: 1,
                    padding: 12,
                    cornerRadius: 10,
                    displayColors: true,
                    titleFont: { family: "'Plus Jakarta Sans', sans-serif", weight: '700' },
                    bodyFont: { family: "'Plus Jakarta Sans', sans-serif" },
                    callbacks: {
                        label: function(context) {
                            return ` ${context.label}: BWP ${Number(context.raw).toLocaleString()}`;
                        }
                    }
                }
            },
            cutout: '72%'
        }
    });

    document.getElementById('payment-method-legend').innerHTML = Object.keys(methodMap).map((k, idx) => `
        <div class="flex items-center justify-between" style="color: var(--text-secondary);">
            <span class="flex items-center gap-2"><span class="w-2.5 h-2.5 rounded-full" style="background-color: ${methodColors[idx]}"></span> ${k}</span>
            <span class="font-bold font-mono">BWP ${methodMap[k].toLocaleString()}</span>
        </div>
    `).join('');
}

function renderCalendar() {
    const grid = document.getElementById('calendar-days-grid');
    const year = currentCalDate.getFullYear();
    const month = currentCalDate.getMonth();
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    document.getElementById('cal-month-title').innerText = `${monthNames[month]} ${year}`;

    const firstDayIndex = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();

    const calendarStart = new Date(year, month, 1 - firstDayIndex);
    const weekCount = Math.ceil((firstDayIndex + totalDays) / 7);
    const reservations = allGuests.filter(guest => {
        const checkIn = parseCustomDate(guest.check_in_date);
        const checkOut = parseCustomDate(guest.check_out_date);
        return checkIn && checkOut && checkIn <= new Date(year, month + 1, 0) && checkOut >= new Date(year, month, 1) && !guest.isDisplaced;
    });
    let weeksHTML = '';

    for (let weekIndex = 0; weekIndex < weekCount; weekIndex++) {
        const weekStart = new Date(calendarStart);
        weekStart.setDate(calendarStart.getDate() + weekIndex * 7);
        const weekEnd = new Date(weekStart);
        weekEnd.setDate(weekStart.getDate() + 6);
        const weekBookings = reservations.filter(guest => parseCustomDate(guest.check_in_date) <= weekEnd && parseCustomDate(guest.check_out_date) >= weekStart);
        const lanes = [];
        const bars = weekBookings.map(guest => {
            const checkIn = parseCustomDate(guest.check_in_date);
            const checkOut = parseCustomDate(guest.check_out_date);
            const segmentStart = checkIn > weekStart ? checkIn : weekStart;
            const segmentEnd = checkOut < weekEnd ? checkOut : weekEnd;
            const startColumn = Math.floor((segmentStart - weekStart) / 86400000);
            const span = Math.floor((segmentEnd - segmentStart) / 86400000) + 1;
            const lane = lanes.findIndex(endColumn => endColumn <= startColumn);
            const laneIndex = lane === -1 ? lanes.push(startColumn + span) - 1 : lane;
            if (lane !== -1) lanes[lane] = startColumn + span;
            const status = guest.booking_status || 'Confirmed';
            const statusClass = status === 'Checked-In' ? 'calendar-bar-checked-in' : status === 'Checked-Out' ? 'calendar-bar-checked-out' : 'calendar-bar-confirmed';
            return `<button type="button" style="--bar-start: ${startColumn + 1}; --bar-span: ${span}; --bar-lane: ${laneIndex}" class="calendar-booking-bar ${statusClass}" onclick="window.openFolio('${guest.id}')" title="Room ${guest.room_number} — ${guest.full_name}: ${guest.check_in_date} to ${guest.check_out_date} (${status})" aria-label="Room ${guest.room_number}, ${guest.full_name}, ${guest.check_in_date} to ${guest.check_out_date}, status ${status}. Opens folio with stay and payment details."><i class="ph ph-bed" aria-hidden="true"></i><span>${guest.full_name.split(' ')[0]} · Rm ${guest.room_number}</span><b>${status}</b></button>`;
        }).join('');
        let daysHTML = '';
        for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
            const thisDate = new Date(weekStart);
            thisDate.setDate(weekStart.getDate() + dayIndex);
            const dateText = formatDateToCustom(thisDate);
            const activeBookings = reservations.filter(guest => parseCustomDate(guest.check_in_date) <= thisDate && parseCustomDate(guest.check_out_date) >= thisDate);
            const isCurrentMonth = thisDate.getMonth() === month;
            const isSelected = dateText === selectedDayForRoster;
            daysHTML += `<button type="button" onclick="window.selectCalendarDate('${dateText}')" class="calendar-day-cell ${isCurrentMonth ? '' : 'calendar-day-outside'} ${isSelected ? 'calendar-day-selected' : ''}" aria-label="Select ${dateText}" aria-pressed="${isSelected}"><span>${thisDate.getDate()}</span>${activeBookings.length ? `<em>${activeBookings.length} stay${activeBookings.length === 1 ? '' : 's'}</em>` : ''}</button>`;
        }
        weeksHTML += `<div class="calendar-week" style="--booking-lanes: ${Math.max(lanes.length, 1)}"><div class="calendar-week-days">${daysHTML}</div><div class="calendar-booking-layer">${bars}</div></div>`;
    }
    grid.innerHTML = weeksHTML;
    renderSelectedCalendarRoster(selectedDayForRoster);
}

window.selectCalendarDate = function(dateStr) { selectedDayForRoster = dateStr; renderCalendar(); };
document.getElementById('cal-prev-month').addEventListener('click', () => { currentCalDate.setMonth(currentCalDate.getMonth() - 1); renderCalendar(); });
document.getElementById('cal-next-month').addEventListener('click', () => { currentCalDate.setMonth(currentCalDate.getMonth() + 1); renderCalendar(); });

function renderSelectedCalendarRoster(dateStr) {
    document.getElementById('selected-calendar-date-text').innerText = dateStr;
    const parsed = parseCustomDate(dateStr);
    const guestsOnDate = allGuests.filter(g => {
        const checkIn = parseCustomDate(g.check_in_date);
        const checkOut = parseCustomDate(g.check_out_date);
        return checkIn && checkOut && parsed >= checkIn && parsed <= checkOut && !g.isDisplaced;
    });

    const list = document.getElementById('selected-date-guests-list');
    if (guestsOnDate.length === 0) {
        list.innerHTML = `<div class="empty-state" style="padding: 32px 16px;"><i class="ph ph-users empty-icon" aria-hidden="true"></i><p class="empty-title">No active stays</p><p class="empty-sub">No active guest stays on this date.</p></div>`;
        return;
    }

    list.innerHTML = guestsOnDate.map(g => `
        <div class="hk-room-card space-y-2">
            <div class="flex items-center justify-between gap-2">
                <h4 class="font-bold text-[12px]" style="color: var(--text-primary);">${g.full_name}</h4>
                <span class="chip ${g.payment_status === 'Complete' ? 'chip-emerald' : 'chip-amber'}">
                    ${g.payment_status === 'Complete' ? 'Guaranteed' : 'Tentative'}
                </span>
            </div>
            <div class="text-[11px] space-y-1" style="color: var(--text-secondary);">
                <div>Room: <strong style="color: var(--gold-400);">${g.room_number}</strong> (${g.room_type})</div>
                <div>Dates: ${g.check_in_date} → ${g.check_out_date}</div>
            </div>
        </div>
    `).join('');
}

function renderTapeChart() {
    document.getElementById('tape-chart-rows').innerHTML = hotelRooms.map(room => {
        const bookings = allGuests.filter(g => g.room_number === room.number && !g.isDisplaced);
        const chartStart = new Date(2026, 7, 28);
        const chartEnd = new Date(2026, 8, 6);
        const booking = bookings.find(g => parseCustomDate(g.check_in_date) <= chartEnd && parseCustomDate(g.check_out_date) >= chartStart);
        const hkState = roomHK(room.number);
        let bookingBlock;
        if (hkState.occupied && !booking) {
            bookingBlock = `<div class="tape-checked-in col-span-10 rounded-xl flex items-center justify-center text-[10px] h-9">Occupied</div>`;
        } else if (hkState.hk_status === 'unattended') {
            bookingBlock = `<div class="tape-needs-cleaning col-span-10 rounded-xl flex items-center justify-center text-[10px] h-9">Needs cleaning</div>`;
        } else if (hkState.hk_status === 'in_progress') {
            bookingBlock = `<div class="tape-cleaning col-span-10 rounded-xl flex items-center justify-center text-[10px] h-9">Cleaning in progress</div>`;
        } else {
            bookingBlock = `<div class="tape-available col-span-10 rounded-xl flex items-center justify-center text-[10px] h-9">Available for walk-in / booking</div>`;
        }

        if (booking) {
            const checkIn = parseCustomDate(booking.check_in_date);
            const checkOut = parseCustomDate(booking.check_out_date);
            const visibleStart = checkIn < chartStart ? chartStart : checkIn;
            const visibleEnd = checkOut > chartEnd ? chartEnd : checkOut;
            const startColumn = Math.max(1, Math.floor((visibleStart - chartStart) / 86400000) + 1);
            const span = Math.max(1, Math.floor((visibleEnd - visibleStart) / 86400000) + 1);
            const status = booking.booking_status || 'Confirmed';
            const statusClass = status === 'Checked-In' ? 'tape-checked-in' : status === 'Checked-Out' ? 'tape-checked-out' : 'tape-confirmed';
            bookingBlock = `<button type="button" style="grid-column: ${startColumn} / span ${Math.min(span, 10 - startColumn + 1)}" class="${statusClass} rounded-xl flex items-center px-2.5 h-9 font-bold text-[11px] truncate text-left transition-transform hover:scale-[1.015]" onclick="window.openFolio('${booking.id}')" aria-label="${booking.full_name}, room ${room.number}, ${status}"><i class="ph ph-user mr-1.5" aria-hidden="true"></i> ${booking.full_name} (${status})</button>`;
        }

        const dotClass = room.status === 'Clean' || room.status === 'Inspected' ? 'bg-emerald-400' : room.status === 'Dirty' ? 'bg-red-400' : 'bg-amber-400';
        return `
            <div class="tape-row grid grid-cols-12 py-3 px-4 items-center">
                <div class="col-span-2 flex items-center gap-2.5">
                    <span class="w-2.5 h-2.5 rounded-full ${dotClass} flex-shrink-0" aria-hidden="true"></span>
                    <div>
                        <span class="cell-strong">Room ${room.number}</span>
                        <span class="cell-muted block">${room.type}</span>
                    </div>
                </div>
                <div class="col-span-10 grid grid-cols-10 gap-1">
                    ${bookingBlock}
                </div>
            </div>
        `;
    }).join('');
}

const HK_FILTERS = [
    ['all', 'All rooms'],
    ['unattended', 'Needs cleaning'],
    ['in_progress', 'In progress'],
    ['complete', 'Ready'],
    ['occupied', 'Occupied'],
    ['departures', 'Departures today'],
    ['arrivals', 'Arrivals today']
];

function pmsTodayStr() { return formatDateToCustom(new Date()); }

function roomStays(roomNumber) {
    return allGuests.filter(g => g.room_number === roomNumber && !g.isDisplaced && g.booking_status !== 'Checked-Out');
}

function roomPriority(roomNumber) {
    const today = pmsTodayStr();
    const stays = roomStays(roomNumber);
    const dep = stays.find(g => g.check_out_date === today);
    if (dep) return { key: 'departures', label: 'Departure today', chip: 'chip-red', guest: dep };
    const arr = stays.find(g => g.check_in_date === today && g.booking_status !== 'Checked-In');
    if (arr) return { key: 'arrivals', label: 'Arrival today', chip: 'chip-gold', guest: arr };
    return null;
}

function nextArrival(roomNumber) {
    const today = parseCustomDate(pmsTodayStr());
    return roomStays(roomNumber)
        .filter(g => g.booking_status !== 'Checked-In' && parseCustomDate(g.check_in_date) >= today)
        .sort((a, b) => parseCustomDate(a.check_in_date) - parseCustomDate(b.check_in_date))[0] || null;
}

function hkRoomMatches(room, filter) {
    const state = roomDisplayState(room.number);
    switch (filter) {
        case 'unattended': return state.key === 'unattended';
        case 'in_progress': return state.key === 'in_progress';
        case 'complete': return state.key === 'complete';
        case 'occupied': return state.key === 'occupied';
        case 'departures': return !!roomPriority(room.number) && roomPriority(room.number).key === 'departures';
        case 'arrivals': return !!roomPriority(room.number) && roomPriority(room.number).key === 'arrivals';
        default: return true;
    }
}

function fmtUpdated(ts) {
    if (!ts) return '—';
    const d = ts.toDate ? ts.toDate() : new Date(ts);
    if (isNaN(d.getTime())) return '—';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${formatDateToCustom(d)} ${hh}:${mm}`;
}

function renderHKFilters() {
    const bar = document.getElementById('hk-filter-bar');
    if (!bar) return;
    const counts = { all: hotelRooms.length };
    hotelRooms.forEach(r => {
        const st = roomDisplayState(r.number).key;
        counts[st] = (counts[st] || 0) + 1;
        const pri = roomPriority(r.number);
        if (pri) counts[pri.key] = (counts[pri.key] || 0) + 1;
    });
    bar.innerHTML = HK_FILTERS.map(([key, label]) => `
        <button type="button" class="hk-filter-pill ${activeHKFilter === key ? 'active' : ''}"
                onclick="window.filterHK('${key}')" aria-pressed="${activeHKFilter === key}">
            ${label} <span class="hk-filter-count">${counts[key] || 0}</span>
        </button>
    `).join('');
}

window.filterHK = function(key) {
    activeHKFilter = HK_FILTERS.some(([k]) => k === key) ? key : 'all';
    renderHousekeeping();
};

function renderHousekeeping() {
    renderHKFilters();
    const states = hotelRooms.map(r => roomDisplayState(r.number));
    const cleanCount = states.filter(s => s.key === 'complete').length;
    const dirtyCount = states.filter(s => s.key === 'unattended').length;
    const occupiedCount = states.filter(s => s.key === 'occupied').length;
    const progressCount = states.filter(s => s.key === 'in_progress').length;
    if (document.getElementById('hk-clean-count')) document.getElementById('hk-clean-count').innerText = cleanCount;
    if (document.getElementById('hk-dirty-count')) document.getElementById('hk-dirty-count').innerText = dirtyCount;
    if (document.getElementById('hk-occupied-count')) document.getElementById('hk-occupied-count').innerText = occupiedCount;
    if (document.getElementById('hk-progress-count')) document.getElementById('hk-progress-count').innerText = progressCount;

    const STATE_RANK = { unattended: 0, in_progress: 1, occupied: 2, complete: 3 };
    const visibleRooms = hotelRooms
        .filter(r => hkRoomMatches(r, activeHKFilter))
        .sort((a, b) => {
            const pa = roomPriority(a.number), pb = roomPriority(b.number);
            if (!!pa !== !!pb) return pa ? -1 : 1;
            const ra = STATE_RANK[roomDisplayState(a.number).key];
            const rb = STATE_RANK[roomDisplayState(b.number).key];
            if (ra !== rb) return ra - rb;
            return String(a.number).localeCompare(String(b.number));
        });

    const grid = document.getElementById('housekeeping-grid');
    if (visibleRooms.length === 0) {
        grid.innerHTML = `<div class="empty-state" style="grid-column: 1 / -1;"><i class="ph ph-funnel-x empty-icon" aria-hidden="true"></i><p class="empty-title">No rooms match this filter</p><p class="empty-sub">Switch filter to see other rooms.</p></div>`;
        return;
    }

    grid.innerHTML = visibleRooms.map(room => {
        const state = roomDisplayState(room.number);
        const occupant = allGuests.find(g => g.room_number === room.number && !g.isDisplaced && g.booking_status === 'Checked-In');
        const pri = roomPriority(room.number);
        const arrival = nextArrival(room.number);
        const updatedStr = fmtUpdated(roomStatusMap[room.number]?.updated_at);
        let action = '';
        if (state.key === 'unattended') {
            action = `<button type="button" class="hk-action-btn hk-action-start" onclick="window.setRoomHK('${room.number}', 'in_progress')" aria-label="Start cleaning room ${room.number}"><i class="ph ph-broom" aria-hidden="true"></i> Start cleaning</button>`;
        } else if (state.key === 'in_progress') {
            action = `<button type="button" class="hk-action-btn hk-action-complete" onclick="window.setRoomHK('${room.number}', 'complete')" aria-label="Mark room ${room.number} complete"><i class="ph ph-check-fat" aria-hidden="true"></i> Mark complete</button>`;
        } else if (state.key === 'complete') {
            action = `<button type="button" class="hk-action-quiet" onclick="window.setRoomHK('${room.number}', 'unattended')" aria-label="Report room ${room.number} as dirty" title="Report dirty"><i class="ph ph-warning" aria-hidden="true"></i></button>`;
        } else {
            action = `<span class="cell-muted text-[10.5px]">Front desk event</span>`;
        }
        const occupantHTML = occupant
            ? `<div class="hk-detail"><i class="ph ph-user" style="color: var(--gold-400);" aria-hidden="true"></i> <span><strong style="color: var(--text-primary);">${occupant.full_name}</strong> · in-house until ${occupant.check_out_date} (${calculateNights(occupant.check_in_date, occupant.check_out_date)} nights)</span></div>`
            : '';
        const arrivalHTML = !occupant && arrival
            ? `<div class="hk-detail"><i class="ph ph-calendar-plus" style="color: var(--gold-400);" aria-hidden="true"></i> <span>Next arrival: <strong style="color: var(--text-primary);">${arrival.full_name}</strong> · ${arrival.check_in_date} → ${arrival.check_out_date}</span></div>`
            : '';
        const priorityHTML = pri
            ? `<div class="hk-detail"><i class="ph ph-alarm" aria-hidden="true"></i> <span class="chip ${pri.chip} text-[9.5px] py-0.5 px-2">${pri.label}: ${pri.guest.full_name}</span></div>`
            : '';
        return `
        <div class="hk-room-card">
            <div class="flex items-center justify-between mb-3 gap-2">
                <div>
                    <h4 class="font-bold text-[14px]" style="color: var(--text-primary);">Room ${room.number}</h4>
                    <p class="text-[11px] mt-0.5" style="color: var(--text-secondary);">${room.type} • ${room.floor}</p>
                </div>
                <span class="chip ${state.chip}">${state.label}</span>
            </div>
            <div class="space-y-1.5 mb-3">
                ${priorityHTML}
                ${occupantHTML}
                ${arrivalHTML}
            </div>
            <div class="flex items-center justify-between text-xs pt-3 mt-3" style="border-top: 1px solid var(--border-card);">
                <span class="text-[10px] hk-updated" style="color: var(--text-muted);"><i class="ph ph-clock" aria-hidden="true"></i> Updated ${updatedStr} · ${state.key === 'complete' ? 'Sellable now' : state.key === 'occupied' ? 'In-house guest' : 'Not sellable'}</span>
                ${action}
            </div>
        </div>
        `;
    }).join('');
}

function renderGuestCRM() {
    const container = document.getElementById('crm-guest-cards');
    if (guestProfiles.length === 0) {
        container.innerHTML = `<div class="empty-state md:col-span-2 lg:col-span-3"><i class="ph ph-users-three empty-icon" aria-hidden="true"></i><p class="empty-title">No guest profiles yet</p><p class="empty-sub">Guest profiles appear here automatically when the WhatsApp bot or a walk-in creates a booking.</p></div>`;
        return;
    }
    container.innerHTML = guestProfiles.map(profile => {
        const stays = allGuests
            .filter(stay => stay.guestDocId === profile.id)
            .sort((a, b) => (parseCustomDate(b.check_in_date) || 0) - (parseCustomDate(a.check_in_date) || 0));

        const currentStay = stays.find(s => s.booking_status === 'Checked-In');
        const upcomingStay = stays.find(s => s.booking_status === 'Confirmed');
        const lifetimeSpend = stays.reduce((sum, s) => sum + (Number(s.total_price_bwp) || 0), 0);
        const lifetimeNights = stays.reduce((sum, s) => sum + calculateNights(s.check_in_date, s.check_out_date), 0);

        const statusChip = currentStay
            ? '<span class="chip chip-emerald text-[10px] py-2 px-3"><i class="ph ph-door-open" aria-hidden="true"></i> In-House</span>'
            : upcomingStay
            ? '<span class="chip chip-gold text-[10px] py-2 px-3"><i class="ph ph-calendar-check" aria-hidden="true"></i> Upcoming</span>'
            : '<span class="chip chip-slate text-[10px] py-2 px-3"><i class="ph ph-clock" aria-hidden="true"></i> Past Guest</span>';

        const focusStay = currentStay || upcomingStay || stays[0];

        const historyRows = stays.slice(0, 3).map(s => `
                    <div class="flex items-center justify-between gap-2">
                        <span style="color: var(--text-secondary);">${s.check_in_date} → ${s.check_out_date} · Rm ${s.room_number || '—'}</span>
                        <span style="color: var(--gold-400); font-weight: 700;">BWP ${(Number(s.total_price_bwp) || 0).toLocaleString()}</span>
                    </div>`).join('');

        return `
        <div class="card" style="padding: 0; overflow: hidden;">
            <div class="card-header">
                <div>
                    <h4 class="card-title" style="font-size: 13px; font-family: 'Plus Jakarta Sans', sans-serif; text-transform: none; letter-spacing: 0;">${profile.full_name || 'Guest'}</h4>
                    <p class="card-subtitle text-[11px]">Omang: ${profile.id_number || 'N/A'}</p>
                </div>
                ${statusChip}
            </div>
            <div class="card-body" style="padding-top: 14px;">
                <div class="space-y-2 p-3 rounded-xl text-[11px]" style="background: var(--inset-bg); border: 1px solid var(--border-card);">
                    <div style="color: var(--text-secondary);"><span style="color: var(--text-muted);">WhatsApp:</span> ${profile.whatsapp_number || 'Not recorded'}</div>
                    <div style="color: var(--text-secondary);"><span style="color: var(--text-muted);">Stays:</span> ${stays.length} &nbsp;·&nbsp; <span style="color: var(--text-muted);">Nights:</span> ${lifetimeNights}</div>
                    ${focusStay ? `<div style="color: var(--text-secondary);"><span style="color: var(--text-muted);">Current:</span> Room ${focusStay.room_number || '—'} (${focusStay.booking_status || 'Confirmed'})</div>` : ''}
                    <div style="color: var(--text-secondary);"><span style="color: var(--text-muted);">Lifetime Value:</span> <strong style="color: var(--gold-400);">BWP ${lifetimeSpend.toLocaleString()}</strong></div>
                </div>
                ${stays.length > 0 ? `
                <div class="space-y-2 mt-3 p-3 rounded-xl text-[11px]" style="background: var(--inset-bg); border: 1px dashed var(--border-card);">
                    <p class="text-[9.5px] font-bold uppercase tracking-[0.14em]" style="color: var(--text-muted);">Stay History</p>
                    ${historyRows}
                    ${stays.length > 3 ? `<p class="text-[10px]" style="color: var(--text-muted);">+ ${stays.length - 3} earlier stay${stays.length - 3 === 1 ? '' : 's'}</p>` : ''}
                </div>` : ''}
            </div>
        </div>
    `;}).join('');
}

window.openFolio = function(guestId) {
    const guest = allGuests.find(g => g.id === guestId);
    if (!guest) return;
    const now = Date.now();
    if (lastFolioLog.id !== guestId || now - lastFolioLog.ts > 15000) {
        lastFolioLog = { id: guestId, ts: now };
        logAction('opened_folio', `${guest.full_name} · room ${guest.room_number} · ref ${guest.booking_reference || ''}`, 'folio', 'dashboard');
    }

    const isPaid = guest.payment_status === "Complete";

    document.getElementById('modal-booking-ref').innerText = `REF: ${guest.booking_reference || 'KGOSI-BOT-2026'}`;
    document.getElementById('modal-guest-name').innerText = guest.full_name;
    document.getElementById('modal-guest-id').innerText = `ID: ${guest.id_number}`;
    document.getElementById('modal-guest-dates').innerText = `${guest.check_in_date} → ${guest.check_out_date}`;

    const paymentStatus = document.getElementById('modal-payment-status');
    paymentStatus.innerText = isPaid ? "Paid in Full" : "Payment Pending";
    paymentStatus.className = `chip ${isPaid ? 'chip-emerald' : 'chip-amber'} text-[11px]`;
    document.getElementById('modal-guest-phone').innerText = guest.whatsapp_number || 'N/A';
    document.getElementById('modal-payment-method').innerText = `Payment via ${guest.payment_method || 'Not recorded'}`;

    document.getElementById('modal-total-amount').innerText = `BWP ${(Number(guest.total_price_bwp) || 0).toLocaleString()}`;

    if(document.getElementById('ocr-amt')) document.getElementById('ocr-amt').innerText = Number(guest.total_price_bwp) || 0;
    if(document.getElementById('ocr-method')) document.getElementById('ocr-method').innerText = guest.payment_method || 'Unknown';

    const nights = calculateNights(guest.check_in_date, guest.check_out_date);
    const roomAmt = (Number(guest.total_price_bwp) || 0) - (guest.addons ? guest.addons.length * 395 : 0);

    let rowsHTML = `<tr><td class="p-3">${guest.room_type} (${nights} Nights)</td><td class="p-3 text-center">Room</td><td class="p-3 text-right">BWP ${roomAmt}</td></tr>`;
    if (guest.addons) guest.addons.forEach(a => rowsHTML += `<tr><td class="p-3">${a}</td><td class="p-3 text-center">Addon</td><td class="p-3 text-right">BWP 395</td></tr>`);

    document.getElementById('modal-ledger-rows').innerHTML = rowsHTML;
    showModal(folioModal);
};

closeModalBtn.addEventListener('click', () => hideModal(folioModal));
closeModalFooterBtn.addEventListener('click', () => hideModal(folioModal));
document.getElementById('folio-finance-btn').addEventListener('click', () => {
    hideModal(folioModal);
    switchTab('finance');
    showToastNotification('Showing the finance ledger — paid stays are itemized there.');
});

window.openReassignModal = function(guestId) {
    currentReassignGuestId = guestId;
    showModal(reassignModal);
};
closeReassignBtn.addEventListener('click', () => hideModal(reassignModal));
confirmReassignBtn.addEventListener('click', async () => {
    const newRoom = document.getElementById('reassign-room-select').value;
    const guest = allGuests.find(g => g.id === currentReassignGuestId);
    await updateDoc(doc(db, "reservations", currentReassignGuestId), { room_number: newRoom });
    hideModal(reassignModal);
    logAction('reassigned_room', `${guest?.full_name || currentReassignGuestId} → room ${newRoom}`, 'reservation', 'dashboard');
    showToastNotification(`Room reassigned to ${newRoom}. Conflict resolved.`);
});

quickCreateBtn.addEventListener('click', () => { refreshWalkInRoomOptions(); showModal(walkinModal); });
closeWalkinBtn.addEventListener('click', () => hideModal(walkinModal));

document.getElementById('walkin-existing').addEventListener('change', (event) => {
    const guest = guestProfiles.find(item => item.id === event.target.value);
    if (!guest) {
        document.getElementById('walkin-name').value = '';
        document.getElementById('walkin-idnum').value = '';
        document.getElementById('walkin-phone').value = '';
        return;
    }
    document.getElementById('walkin-name').value = guest.full_name || '';
    document.getElementById('walkin-idtype').value = guest.id_type || 'Omang';
    document.getElementById('walkin-idnum').value = guest.id_number || '';
    document.getElementById('walkin-phone').value = guest.whatsapp_number || '';
});
document.getElementById('walkin-payment-method').addEventListener('change', (event) => {
    document.getElementById('walkin-payment-help').innerText = event.target.value === 'Paid at Hotel'
        ? 'Physical hotel payments do not require proof of payment.'
        : 'Bot payments should include the proof file or URL received from the payment flow.';
});

function roomShortStatus(roomNumber, inStr, outStr) {
    const a = roomAvailability(roomNumber, inStr, outStr);
    if (a.ok) return { txt: 'ready', cls: 'ok' };
    if (a.hard) return { txt: a.reason.replace(`Room ${roomNumber} is `, '').replace(/ —.*/, '').replace(/\.$/, ''), cls: 'bad' };
    return { txt: hkLabel(roomHK(roomNumber).hk_status).toLowerCase(), cls: 'warn' };
}

function refreshWalkInRoomOptions() {
    const roomSelect = document.getElementById('walkin-room');
    if (!roomSelect) return;
    const inStr = (document.getElementById('walkin-checkin').value || '').split('-').reverse().join('-');
    const outStr = (document.getElementById('walkin-checkout').value || '').split('-').reverse().join('-');
    const current = roomSelect.value;
    roomSelect.innerHTML = hotelRooms.map(r => {
        const st = roomShortStatus(r.number, inStr, outStr);
        const suffix = st.cls === 'ok' ? '· ready' : `· ${st.txt}`;
        const selected = r.number === current ? ' selected' : '';
        return `<option value="${r.number}" data-type="${r.type}" data-rate="${r.rate}" data-status="${st.cls}"${selected}>Room ${r.number} — ${r.type} · BWP ${r.rate} ${suffix}</option>`;
    }).join('');
    if (!roomSelect.value && roomSelect.options.length) roomSelect.selectedIndex = 0;
    updateWalkInRoomHint();
}

function updateWalkInRoomHint() {
    const roomSelect = document.getElementById('walkin-room');
    const hint = document.getElementById('walkin-room-hint');
    const wrap = document.getElementById('walkin-cleanby-wrap');
    if (!roomSelect || !hint) return;
    const inStr = (document.getElementById('walkin-checkin').value || '').split('-').reverse().join('-');
    const outStr = (document.getElementById('walkin-checkout').value || '').split('-').reverse().join('-');
    const room = roomSelect.value;
    const a = roomAvailability(room, inStr, outStr);
    if (a.ok) {
        hint.textContent = `Room ${room} is ready and free for these dates.`;
    } else {
        hint.textContent = a.reason;
    }
    const hk = roomHK(room);
    if (wrap) wrap.classList.toggle('hidden', !(a.needsCleanBy && hk.hk_status !== 'complete' && !hk.occupied));
}

['walkin-checkin', 'walkin-checkout', 'walkin-room'].forEach(id => {
    document.getElementById(id).addEventListener('change', () => { refreshWalkInRoomOptions(); });
});
// never allow booking a past date
const todayISO = new Date().toISOString().slice(0, 10);
['walkin-checkin', 'walkin-checkout'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.min = todayISO;
});
refreshWalkInRoomOptions();

walkinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const idNum = document.getElementById('walkin-idnum').value;
    const roomSelect = document.getElementById('walkin-room');
    const paymentMethod = document.getElementById('walkin-payment-method').value;
    const checkIn = document.getElementById('walkin-checkin').value;
    const checkOut = document.getElementById('walkin-checkout').value;
    const guestName = document.getElementById('walkin-name').value;
    const guestPhone = document.getElementById('walkin-phone').value;

    const inStr = checkIn.split('-').reverse().join('-');
    const outStr = checkOut.split('-').reverse().join('-');
    const inD = parseCustomDate(inStr);
    const outD = parseCustomDate(outStr);
    if (!inD || !outD || outD <= inD) {
        showToastNotification('Check-out date must be after the check-in date.', 'error');
        return;
    }
    if (inD < todayStart()) {
        showToastNotification(`You cannot book a room for a past date — ${inStr} has already passed. Pick a check-in date from today onwards.`, 'error');
        return;
    }
    const availability = roomAvailability(roomSelect.value, inStr, outStr);
    if (!availability.ok && availability.hard) {
        showToastNotification(availability.reason, 'error');
        return;
    }
    let cleanByISO = null;
    if (!availability.ok && availability.needsCleanBy) {
        const cleanByVal = document.getElementById('walkin-cleanby').value;
        if (!cleanByVal) {
            showToastNotification(availability.reason + ' Set the "cleaned by" date & time below to book it anyway.', 'error');
            return;
        }
        const cleanBy = new Date(cleanByVal);
        const arrivalAt = checkInDateTime(inStr);
        if (cleanBy < new Date()) {
            showToastNotification('The clean-by date & time must be in the future.', 'error');
            return;
        }
        if (cleanBy >= arrivalAt) {
            showToastNotification(`Room ${roomSelect.value} must be cleaned before the guest arrives (${inStr} 14:00). Pick an earlier clean-by date & time.`, 'error');
            return;
        }
        cleanByISO = cleanBy.toISOString();
    }

    await setDoc(doc(db, "guests", `ID${idNum}`), {
        full_name: guestName,
        id_type: document.getElementById('walkin-idtype').value,
        id_number: idNum,
        whatsapp_number: guestPhone,
        is_profile: true
    }, { merge: true });

    const bookingRef = `WALK-${idNum}-${checkIn}`;
    await setDoc(doc(db, "reservations", bookingRef), {
        guest_id: `ID${idNum}`,
        guest_name: guestName,
        room_number: roomSelect.value,
        room_type: roomSelect.options[roomSelect.selectedIndex].getAttribute('data-type'),
        check_in_date: inStr,
        check_out_date: outStr,
        addons: [],
        total_price_bwp: Number(roomSelect.options[roomSelect.selectedIndex].getAttribute('data-rate')) * calculateNights(checkIn, checkOut),
        payment_status: paymentMethod === 'Pay at Property' ? 'Pending' : 'Complete',
        booking_status: "Confirmed",
        payment_method: paymentMethod,
        booking_reference: bookingRef,
        source: "walk-in"
    });
    if (cleanByISO) {
        try {
            await setDoc(doc(db, "room_status", roomSelect.value), {
                clean_by: cleanByISO,
                clean_by_set_for: inStr,
                updated_at: new Date().toISOString()
            }, { merge: true });
        } catch (e) {}
        await pushHKNotification(`cleanby_${roomSelect.value}_${bookingRef}`, roomSelect.value, 'clean_scheduled',
            `Room ${roomSelect.value} to be cleaned by ${fmtAuditTs(cleanByISO)} — ${guestName} arrives ${inStr} (ref ${bookingRef}).`);
        logAction('scheduled_cleaning', `Room ${roomSelect.value} clean-by ${fmtAuditTs(cleanByISO)} for ${guestName} arriving ${inStr}`, 'housekeeping', 'dashboard');
    }
    hideModal(walkinModal);
    logAction('created_reservation', `Walk-in ${guestName} · room ${roomSelect.value} · ${inStr} → ${outStr} · ref ${bookingRef}${cleanByISO ? ' · clean-by ' + fmtAuditTs(cleanByISO) : ''}`, 'reservation', 'dashboard');
    showToastNotification(cleanByISO ? `Reservation saved — housekeeping notified to clean room ${roomSelect.value} by ${fmtAuditTs(cleanByISO)}.` : "Walk-in Checked In Successfully.");
});

simulateBotBtn.addEventListener('click', async () => {
    const rId = Math.floor(100000 + Math.random() * 900000).toString();
    const roomNumber = findAvailableRoom("30-08-2026", "02-09-2026");
    if (!roomNumber) {
        showToastNotification("No room available for 30-08-2026 → 02-09-2026: every room is either booked for those dates or awaiting cleaning.", 'error');
        return;
    }
    const room = hotelRooms.find(r => r.number === roomNumber);
    await setDoc(doc(db, "guests", `ID${rId}`), {
        full_name: "Kabo Molosiwa", id_type: "Omang", id_number: rId,
        whatsapp_number: "+26772000000", is_profile: true
    }, { merge: true });
    await setDoc(doc(db, "reservations", `OCR-${rId}`), {
        guest_id: `ID${rId}`, guest_name: "Kabo Molosiwa",
        check_in_date: "30-08-2026", check_out_date: "02-09-2026",
        room_type: room.type, room_number: roomNumber, addons: ["Dinner Package"], total_price_bwp: 2795,
        payment_method: "Orange Money", payment_status: "Complete", booking_status: "Confirmed",
        booking_reference: `OCR-${rId}`, source: "whatsapp-bot"
    });
    logAction('simulated_bot_booking', `WhatsApp bot booking auto-assigned room ${roomNumber} (OCR-${rId})`, 'reservation', 'dashboard');
    showToastNotification(`WhatsApp payment receipt simulated and verified — auto-assigned clean room ${roomNumber}.`);
});

function legacyGuestDocs() {
    return guestProfiles.filter(p => p.check_in_date && !p.is_profile);
}

function updateMigrationStatus() {
    const btn = document.getElementById('migrate-data-model-btn');
    const status = document.getElementById('data-model-migration-status');
    if (!btn || !status) return;
    const legacy = legacyGuestDocs().length;
    if (legacy > 0) {
        status.innerHTML = `<span style="color: #FCD34D;"><i class="ph ph-warning-circle" aria-hidden="true"></i> Legacy merged records detected: <strong>${legacy}</strong>. Run the migration to split every stay into the reservations collection.</span>`;
        if (!btn.dataset.running) { btn.disabled = false; }
    } else {
        status.innerHTML = `<span style="color: var(--emerald);"><i class="ph ph-check-circle" aria-hidden="true"></i> Data model v2 active: guest profiles and stays are cleanly separated.</span>`;
        if (!btn.dataset.running) { btn.disabled = true; }
    }
}

async function migrateLegacyData() {
    const legacy = legacyGuestDocs();
    if (legacy.length === 0) return showToastNotification('No legacy records to migrate.', 'info');
    const btn = document.getElementById('migrate-data-model-btn');
    if (btn) {
        btn.dataset.running = 'true';
        btn.disabled = true;
        btn.innerHTML = '<i class="ph ph-circle-notch ph-spin" aria-hidden="true"></i> Migrating…';
    }
    let migrated = 0;
    for (const docRecord of legacy) {
        await setDoc(doc(db, "reservations", `LEG-${docRecord.id}`), {
            guest_id: docRecord.id,
            guest_name: docRecord.full_name || 'Guest',
            room_number: docRecord.room_number || null,
            room_type: docRecord.room_type || null,
            check_in_date: docRecord.check_in_date,
            check_out_date: docRecord.check_out_date,
            addons: docRecord.addons || [],
            total_price_bwp: Number(docRecord.total_price_bwp) || 0,
            payment_method: docRecord.payment_method || null,
            payment_status: docRecord.payment_status || 'Pending',
            booking_status: docRecord.booking_status || 'Confirmed',
            booking_reference: docRecord.booking_reference || `LEG-${docRecord.id}`,
            early_checkout_reason: docRecord.early_checkout_reason || null,
            source: "legacy"
        });
        await setDoc(doc(db, "guests", docRecord.id), {
            full_name: docRecord.full_name || 'Guest',
            id_type: docRecord.id_type || 'Omang',
            id_number: docRecord.id_number || null,
            whatsapp_number: docRecord.whatsapp_number || null,
            is_profile: true
        });
        migrated++;
    }
    if (btn) {
        delete btn.dataset.running;
        btn.innerHTML = '<i class="ph ph-split-vertical" aria-hidden="true"></i> Run Migration';
    }
    logAction('ran_data_migration', `${migrated} legacy record${migrated === 1 ? '' : 's'} split into profiles + reservations`, 'settings', 'settings');
    showToastNotification(`Migration complete: ${migrated} legacy record${migrated === 1 ? '' : 's'} split into profiles + reservations.`, 'success');
}

document.getElementById('migrate-data-model-btn')?.addEventListener('click', migrateLegacyData);

function showToastNotification(message, type) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    const iconMap = { success: 'ph-check-circle', error: 'ph-x-circle', info: 'ph-info', default: 'ph-crown' };
    const colorMap = { success: 'var(--emerald)', error: 'var(--red)', info: '#60A5FA', default: 'var(--gold-400)' };
    const ttype = type || 'default';
    toast.className = 'toast';
    toast.innerHTML = `
        <i class="ph ${iconMap[ttype] || iconMap.default} toast-icon" style="color: ${colorMap[ttype] || colorMap.default};" aria-hidden="true"></i>
        <div>
            <p class="toast-title">${ttype === 'error' ? 'Error' : ttype === 'success' ? 'Success' : 'Kgosi PMS'}</p>
            <p class="toast-msg">${message}</p>
        </div>
    `;
    container.appendChild(toast);
    setTimeout(() => {
        toast.classList.add('toast-exit');
        setTimeout(() => toast.remove(), 400);
    }, 4200);
}

window.showToastNotification = showToastNotification;

searchInput.addEventListener('input', (e) => {
    const t = e.target.value.toLowerCase();
    renderDashboard(allGuests.filter(g =>
        (g.full_name && g.full_name.toLowerCase().includes(t)) ||
        (g.id_number && g.id_number.includes(t)) ||
        (g.booking_reference && g.booking_reference.toLowerCase().includes(t))
    ));
});

document.getElementById('cancel-early-checkout-btn').addEventListener('click', () => {
    hideModal(document.getElementById('early-checkout-modal'));
    earlyCheckoutGuestId = null;
});
document.getElementById('early-checkout-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!earlyCheckoutGuestId) return;
    await updateDoc(doc(db, "reservations", earlyCheckoutGuestId), {
        booking_status: "Checked-Out",
        early_checkout_reason: document.getElementById('early-checkout-reason').value.trim(),
        early_checkout_at: new Date().toISOString()
    });
    hideModal(document.getElementById('early-checkout-modal'));
    const checkedOutGuest = allGuests.find(item => item.id === earlyCheckoutGuestId);
    if (checkedOutGuest && checkedOutGuest.room_number) await markRoomNeedsCleaning(checkedOutGuest.room_number);
    logAction('early_checkout', `${checkedOutGuest?.full_name || ''} · room ${checkedOutGuest?.room_number || '?'} · reason: ${document.getElementById('early-checkout-reason').value.trim()}`, 'reservation', 'dashboard');
    earlyCheckoutGuestId = null;
    showToastNotification('Early checkout reason recorded.');
});

notificationBellBtn?.addEventListener('click', () => {
    // opening handled by the panel toggle above; keep a quick summary toast too
    const unread = hkNotifCache.filter(n => !n.read).length;
    const pending = allGuests.filter(guest => guest.payment_status !== 'Complete').length;
    const needsCleaning = hotelRooms.filter(r => roomHK(r.number).hk_status === 'unattended' && !roomHK(r.number).occupied)
        .map(r => r.number).join(', ');
    if (unread) showToastNotification(`${unread} unread notification${unread === 1 ? '' : 's'} — see the bell panel.`);
    else showToastNotification(`${pending} payment item${pending === 1 ? '' : 's'} pending${needsCleaning ? `; rooms needing cleaning: ${needsCleaning}` : '; all rooms attended'}.`);
});

exportFinanceBtn.addEventListener('click', () => {
    const headers = ['Reference', 'Guest', 'Room', 'Nights', 'Payment Method', 'Status', 'Total BWP'];
    const rows = allGuests.filter(guest => guest.payment_status === 'Complete').map(guest => [
        guest.booking_reference || '', guest.full_name || '', guest.room_number || '',
        calculateNights(guest.check_in_date, guest.check_out_date), guest.payment_method || '',
        guest.booking_status || 'Confirmed', Number(guest.total_price_bwp) || 0
    ]);
    const csv = [headers, ...rows].map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    link.download = `kgosi-finance-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
    logAction('exported_finance_csv', `${rows.length} paid stays exported`, 'export', 'finance');
    showToastNotification('Finance ledger exported as CSV.');
});

document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    document.querySelectorAll('#folio-modal, #walkin-modal, #reassign-modal, #early-checkout-modal').forEach(modal => modal.classList.add('hidden'));
});

document.querySelectorAll('#folio-modal, #walkin-modal, #reassign-modal, #early-checkout-modal').forEach(modal => {
    modal.addEventListener('click', (event) => {
        if (event.target === modal) modal.classList.add('hidden');
    });
});

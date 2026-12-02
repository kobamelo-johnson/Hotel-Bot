import {
    collection,
    onSnapshot,
    doc,
    updateDoc,
    setDoc
} from "https://www.gstatic.com/firebasejs/12.12.1/firebase-firestore.js";
import { app, db, getUserRole } from "./auth.js";

// Firebase init, config & authentication now live in auth.js.

// Application Cache & State Management — DATA MODEL v2
// Two Firestore collections, joined in memory for rendering:
//   guests       → one doc per PERSON (profile: name, Omang ID, WhatsApp)
//   reservations → one doc per STAY (room, dates, payment, status)
// `allGuests` below is the joined VIEW (reservation + profile) the render
// layer consumes; its shape matches the legacy merged docs, so every
// existing view code (dashboard, calendar, tape chart, finance) keeps working.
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

// Calendar State
let currentCalDate = new Date(2026, 7, 1); 
let selectedDayForRoster = "30-08-2026";

// Chart.js Instances (Managed to avoid memory leaks)
let dailyRevChartInstance = null;
let paymentDonutChartInstance = null;

// Static Room Inventory Configuration
const hotelRooms = [
    { number: "101", type: "Classic Room", category: "Classic", floor: "1st Floor", status: "Clean", rate: 1200 },
    { number: "102", type: "Classic Room", category: "Classic", floor: "1st Floor", status: "Inspected", rate: 1200 },
    { number: "103", type: "Classic Room", category: "Classic", floor: "1st Floor", status: "Dirty", rate: 1200 },
    { number: "104", type: "Classic Suite", category: "Classic", floor: "1st Floor", status: "Occupied", rate: 1800 },
    { number: "201", type: "Superior Room", category: "Superior", floor: "2nd Floor", status: "Occupied", rate: 1550 },
    { number: "202", type: "Superior Room", category: "Superior", floor: "2nd Floor", status: "Clean", rate: 1550 },
    { number: "301", type: "Executive Suite", category: "Executive", floor: "3rd Floor", status: "Clean", rate: 2400 }
];

// DOM Elements - Setup
// (login-screen, login-form & logout-btn are owned by auth.js now)
const themeToggleBtn = document.getElementById('theme-toggle-btn');
const themeIcon = document.getElementById('theme-icon');

// Tables & KPIs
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

// Simulators
const simulateBotBtn = document.getElementById('simulate-bot-btn');

// Date Filters
const filterStartDate = document.getElementById('filter-start-date');
const filterEndDate = document.getElementById('filter-end-date');
const applyDateFilterBtn = document.getElementById('apply-date-filter-btn');

// Modals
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

// Navigation Tabs
const navButtons = {
    dashboard: document.getElementById('nav-dashboard'),
    calendar: document.getElementById('nav-calendar'),
    tapechart: document.getElementById('nav-tapechart'),
    finance: document.getElementById('nav-finance'),
    housekeeping: document.getElementById('nav-housekeeping'),
    guests: document.getElementById('nav-guests'),
    settings: document.getElementById('nav-settings')
};

const viewPanels = {
    dashboard: document.getElementById('view-dashboard'),
    calendar: document.getElementById('view-calendar'),
    tapechart: document.getElementById('view-tapechart'),
    finance: document.getElementById('view-finance'),
    housekeeping: document.getElementById('view-housekeeping'),
    guests: document.getElementById('view-guests'),
    settings: document.getElementById('view-settings')
};

// =========================================================================
// 1. GLOBAL TAB SWITCHER
// =========================================================================
window.switchTab = function(key) {
    if (!navButtons[key]) return;
    Object.values(navButtons).forEach(btn => {
        btn.classList.remove('active');
    });
    navButtons[key].classList.add('active');

    Object.values(viewPanels).forEach(panel => panel.classList.add('hidden'));
    viewPanels[key].classList.remove('hidden');

    if (key === 'calendar') renderCalendar();
    if (key === 'tapechart') renderTapeChart();
    if (key === 'finance') renderFinances();
    if (key === 'housekeeping') renderHousekeeping();
    if (key === 'guests') renderGuestCRM();
};

Object.keys(navButtons).forEach(key => {
    if (navButtons[key]) navButtons[key].addEventListener('click', () => switchTab(key));
});

// =========================================================================
// 2. THEME (login/logout flow is owned by auth.js)
// =========================================================================
themeToggleBtn.addEventListener('click', () => {
    const isDark = document.documentElement.classList.toggle('dark');
    themeIcon.className = isDark ? "ph ph-sun text-lg" : "ph ph-moon text-lg";
    if (dailyRevChartInstance) renderDailyRevenueChart();
    if (paymentDonutChartInstance) renderPaymentDonutChart();
});

// =========================================================================
// 3. DATE UTILITIES (Parsing standard formats & calculating nights)
// =========================================================================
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
    return 2; // Fallback
}

// =========================================================================
// 4. REAL-TIME FIRESTORE LISTENER & COLLISION ENGINE
// =========================================================================
// --- DATA MODEL v2: two live listeners, one joined view ---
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

    // Guard: render nothing until the first snapshot of BOTH collections has arrived.
    if (!profilesLoaded || !reservationsLoaded) return;

    populateExistingGuestOptions();
    updateMigrationStatus();

    evaluateCollisions();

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

    if (notificationBadge) {
        const pendingCount = allGuests.filter(guest => guest.payment_status !== 'Complete').length;
        const earlyCheckoutCount = allGuests.filter(guest => guest.early_checkout_reason).length;
        notificationBadge.innerText = pendingCount + earlyCheckoutCount;
    }

    applyFiltersAndRender();
    if (!viewPanels.finance.classList.contains('hidden')) renderFinances();
    if (!viewPanels.calendar.classList.contains('hidden')) renderCalendar();
    if (!viewPanels.tapechart.classList.contains('hidden')) renderTapeChart();
    if (!viewPanels.housekeeping.classList.contains('hidden')) renderHousekeeping();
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

// =========================================================================
// 5. FILTERING ENGINE
// =========================================================================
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

// =========================================================================
// 6. RENDER DASHBOARD FEED
// =========================================================================
function renderDashboard(data) {
    const guaranteed = allGuests.filter(g => g.payment_status === "Complete");
    const tentative = allGuests.filter(g => g.payment_status !== "Complete" && !g.isDisplaced);
    const conflicts = allGuests.filter(g => g.isDisplaced);

    if(statTotalBookings) statTotalBookings.innerText = allGuests.length;
    if(statConfirmedCount) statConfirmedCount.innerText = guaranteed.length;
    if(statSoftHoldCount) statSoftHoldCount.innerText = tentative.length;
    if(statDisplacedCount) statDisplacedCount.innerText = conflicts.length;

    // Revenue only counts VERIFIED paid receipts
    const totalRev = guaranteed.reduce((acc, curr) => acc + (Number(curr.total_price_bwp) || 0), 0);
    if(statRevenue) statRevenue.innerText = `BWP ${totalRev.toLocaleString()}`;

    const totalAddons = allGuests.reduce((acc, curr) => acc + (curr.addons ? curr.addons.length : 0), 0);
    if(statAddons) statAddons.innerText = totalAddons;

    if (data.length === 0) {
        guestTableBody.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-slate-500">No reservations matching current filters.</td></tr>`;
        return;
    }

    guestTableBody.innerHTML = data.map(guest => {
        const isPaid = guest.payment_status === "Complete";
        const isDisplaced = guest.isDisplaced;
        const proof = getPaymentProof(guest);
        
        return `
        <tr class="reservation-row hover:bg-slate-50 transition-all ${isDisplaced ? 'bg-red-50' : ''}">
            <td class="py-4 px-5">
                <div class="font-bold text-slate-900 flex items-center gap-1.5">${guest.full_name || 'Guest'}</div>
                <div class="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5"><i class="ph ph-whatsapp-logo text-emerald-400"></i> ${guest.whatsapp_number || 'N/A'}</div>
                ${proof ? `<div class="flex items-center gap-2 mt-2"><button onclick="window.viewPaymentProof('${guest.id}')" class="proof-link"><i class="ph ph-eye"></i> View proof</button><button onclick="window.downloadPaymentProof('${guest.id}')" class="proof-link"><i class="ph ph-download-simple"></i> Download</button></div>` : `<div class="text-[10px] text-slate-400 mt-2"><i class="ph ph-check-circle text-emerald-500"></i> ${guest.payment_method === 'Paid at Hotel' ? 'Receipt recorded at hotel' : 'Proof not uploaded'}</div>`}
            </td>
            <td class="py-4 px-5">
                <div class="font-semibold text-slate-900">${guest.id_number || 'N/A'}</div>
                <div class="text-[11px] text-slate-500 uppercase mt-0.5">${guest.id_type || 'Omang'}</div>
            </td>
            <td class="py-4 px-5">
                <div class="font-medium text-amber-600">Room ${guest.room_number || 'TBD'} <span class="text-slate-400">•</span> ${guest.room_type || 'Standard'}</div>
                <div class="flex flex-wrap gap-1 mt-1">${(guest.addons || []).map(addon => `<span class="addon-chip">${addon}</span>`).join('')}</div>
            </td>
            <td class="py-4 px-5 text-slate-700 text-[11px]">
                <div>In: ${guest.check_in_date || 'N/A'}</div><div>Out: ${guest.check_out_date || 'N/A'}</div>
            </td>
            <td class="py-4 px-5">
                ${isPaid 
                    ? `<span class="payment-pill payment-complete">Complete (${guest.payment_method || 'Payment'})</span>`
                    : isDisplaced
                    ? `<span class="payment-pill payment-conflict">Conflict Detected</span>`
                    : `<span class="payment-pill payment-pending">Pending (${guest.payment_method || 'Payment'})</span>`
                }
                <div class="text-[11px] mt-1 text-slate-500">Status: <strong class="text-amber-600">${guest.booking_status || 'Confirmed'}</strong></div>
            </td>
            <td class="py-4 px-5 font-bold text-slate-900">BWP ${(Number(guest.total_price_bwp) || 0).toLocaleString()}</td>
            <td class="py-4 px-5 text-right space-x-1.5 whitespace-nowrap">
                ${isDisplaced 
                    ? `<button onclick="window.openReassignModal('${guest.id}')" class="text-xs bg-red-600 hover:bg-red-500 text-white font-bold px-3 py-1 rounded-lg shadow-md transition-all">Reassign</button>`
                    : guest.booking_status === 'Checked-Out'
                    ? `<span class="text-xs text-slate-400 font-semibold px-2.5 py-1">Checked Out</span>`
                    : `<button onclick="window.toggleCheckIn('${guest.id}', '${guest.booking_status || 'Confirmed'}')" class="text-xs ${guest.booking_status === 'Checked-In' ? 'bg-slate-800 text-slate-400' : 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'} font-semibold px-2.5 py-1 rounded-lg">${guest.booking_status === 'Checked-In' ? 'Check Out' : 'Check In'}</button>`
                }
                <button onclick="window.openFolio('${guest.id}')" class="text-xs bg-slate-800 text-gold-400 font-semibold px-2.5 py-1 rounded-lg border border-slate-700 hover:bg-slate-700">Folio / OCR</button>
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
};

window.toggleCheckIn = async function(guestDocId, currentStatus) {
    if (currentStatus === "Confirmed") {
        await updateDoc(doc(db, "reservations", guestDocId), { booking_status: "Checked-In" });
        return;
    }
    if (currentStatus !== "Checked-In") return;
    const guest = allGuests.find(item => item.id === guestDocId);
    const expectedCheckout = guest ? parseCustomDate(guest.check_out_date) : null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (expectedCheckout && expectedCheckout > today) {
        earlyCheckoutGuestId = guestDocId;
        document.getElementById('early-checkout-reason').value = '';
        document.getElementById('early-checkout-modal').classList.remove('hidden');
        return;
    }
    await updateDoc(doc(db, "reservations", guestDocId), { booking_status: "Checked-Out" });
};

// =========================================================================
// 7. DEEP FINANCE INTELLIGENCE ENGINE (The "Drill Down")
// =========================================================================
function renderFinances() {
    const hardPaid = allGuests.filter(g => g.payment_status === "Complete");
    const softHolds = allGuests.filter(g => g.payment_status !== "Complete");

    const totalRev = hardPaid.reduce((acc, curr) => acc + (Number(curr.total_price_bwp) || 0), 0);
    const uncollectedRev = softHolds.reduce((acc, curr) => acc + (Number(curr.total_price_bwp) || 0), 0);
    const addonRev = hardPaid.reduce((acc, curr) => acc + (curr.addons ? curr.addons.length * 395 : 0), 0);
    const roomRev = totalRev - addonRev;

    document.getElementById('fin-grand-total').innerText = `BWP ${totalRev.toLocaleString()}`;
    if (document.getElementById('fin-uncollected-total')) document.getElementById('fin-uncollected-total').innerText = `BWP ${uncollectedRev.toLocaleString()}`;
    document.getElementById('fin-addon-revenue').innerText = `BWP ${addonRev.toLocaleString()}`;
    if(document.getElementById('fin-room-revenue')) document.getElementById('fin-room-revenue').innerText = `BWP ${roomRev.toLocaleString()}`;

    const ledgerBody = document.getElementById('finance-ledger-body');
    if (hardPaid.length === 0) {
        ledgerBody.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-slate-500">No transactions recorded yet.</td></tr>`;
    } else {
        ledgerBody.innerHTML = hardPaid.map(g => {
            const total = Number(g.total_price_bwp) || 0;
            const addonsAmt = (g.addons ? g.addons.length * 395 : 0);
            const roomAmt = total - addonsAmt;
            const nights = calculateNights(g.check_in_date, g.check_out_date);

            return `
                <tr class="hover:bg-slate-800/40 transition-all font-mono text-xs border-b border-slate-800/50">
                    <td class="py-3.5 px-4 font-bold text-gold-400">${g.booking_reference || 'KGOSI-TX-001'}</td>
                    <td class="py-3.5 px-4 text-slate-200 font-sans font-semibold">${g.full_name} <span class="text-slate-500 font-normal">(${g.id_number})</span></td>
                    <td class="py-3.5 px-4 text-slate-300 font-sans">Room ${g.room_number} • <span class="text-gold-400">${nights} Nts</span></td>
                    <td class="py-3.5 px-4 text-slate-200">BWP ${roomAmt.toLocaleString()}</td>
                    <td class="py-3.5 px-4 text-purple-400">${g.addons && g.addons.length > 0 ? `BWP ${addonsAmt.toLocaleString()}` : '—'}</td>
                    <td class="py-3.5 px-4 font-sans"><span class="px-2 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300">${g.payment_method || 'Mobile Money'}</span></td>
                    <td class="py-3.5 px-4 text-right font-extrabold text-slate-100 font-sans">BWP ${total.toLocaleString()}</td>
                </tr>
            `;
        }).join('');
    }

    renderDailyRevenueChart(hardPaid);
    renderPaymentDonutChart(hardPaid);
}

function renderDailyRevenueChart(hardPaidBookings) {
    const ctx = document.getElementById('dailyRevenueChart').getContext('2d');
    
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
                backgroundColor: 'rgba(212, 175, 55, 0.8)',
                borderColor: '#D4AF37',
                borderWidth: 1,
                borderRadius: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.95)',
                    titleColor: '#D4AF37',
                    bodyColor: '#F8FAFC',
                    borderColor: '#374151',
                    borderWidth: 1,
                    padding: 12,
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
                x: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94A3B8' } },
                y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94A3B8' } }
            }
        }
    });
}

function renderPaymentDonutChart(hardPaidBookings) {
    const ctx = document.getElementById('paymentDonutChart').getContext('2d');
    const methodMap = { "MyZaka": 0, "Orange Money": 0, "FNB POS": 0, "Paid at Hotel": 0 };
    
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
            datasets: [{ data: Object.values(methodMap), backgroundColor: ['#D4AF37', '#F97316', '#38BDF8'], borderWidth: 0 }]
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, cutout: '75%' }
    });

    document.getElementById('payment-method-legend').innerHTML = Object.keys(methodMap).map((k, idx) => {
        const colors = ['#D4AF37', '#F97316', '#38BDF8'];
        return `
            <div class="flex items-center justify-between text-slate-300">
                <span class="flex items-center gap-2"><span class="w-2.5 h-2.5 rounded-full" style="background-color: ${colors[idx]}"></span> ${k}</span>
                <span class="font-bold font-mono">BWP ${methodMap[k].toLocaleString()}</span>
            </div>
        `;
    }).join('');
}

// =========================================================================
// 8. INTERACTIVE CALENDAR ENGINE
// =========================================================================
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
            return `<button type="button" style="--bar-start: ${startColumn + 1}; --bar-span: ${span}; --bar-lane: ${laneIndex}" class="calendar-booking-bar ${statusClass}" onclick="window.openFolio('${guest.id}')" title="${guest.full_name}: ${guest.check_in_date} to ${guest.check_out_date}"><i class="ph ph-user"></i><span>${guest.full_name.split(' ')[0]}</span><b>${status}</b></button>`;
        }).join('');
        let daysHTML = '';
        for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
            const thisDate = new Date(weekStart);
            thisDate.setDate(weekStart.getDate() + dayIndex);
            const dateText = formatDateToCustom(thisDate);
            const activeBookings = reservations.filter(guest => parseCustomDate(guest.check_in_date) <= thisDate && parseCustomDate(guest.check_out_date) >= thisDate);
            const isCurrentMonth = thisDate.getMonth() === month;
            const isSelected = dateText === selectedDayForRoster;
            daysHTML += `<button type="button" onclick="window.selectCalendarDate('${dateText}')" class="calendar-day-cell ${isCurrentMonth ? '' : 'calendar-day-outside'} ${isSelected ? 'calendar-day-selected' : ''}"><span>${thisDate.getDate()}</span>${activeBookings.length ? `<em>${activeBookings.length} stay${activeBookings.length === 1 ? '' : 's'}</em>` : ''}</button>`;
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
        list.innerHTML = `<div class="py-8 text-center text-slate-500 text-xs">No active guest stays on this date.</div>`;
        return;
    }

    list.innerHTML = guestsOnDate.map(g => `
        <div class="hk-room-card space-y-2">
            <div class="flex items-center justify-between">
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

// =========================================================================
// 9. RENDER TAPE CHART
// =========================================================================
function renderTapeChart() {
    document.getElementById('tape-chart-rows').innerHTML = hotelRooms.map(room => {
        const bookings = allGuests.filter(g => g.room_number === room.number && !g.isDisplaced);
        const chartStart = new Date(2026, 7, 28);
        const chartEnd = new Date(2026, 8, 6);
        const booking = bookings.find(g => parseCustomDate(g.check_in_date) <= chartEnd && parseCustomDate(g.check_out_date) >= chartStart);
        let bookingBlock = `<div class="col-span-10 border border-dashed border-slate-400 rounded-xl flex items-center justify-center text-slate-500 text-[10px]">Available for Walk-in / Booking</div>`;

        if (booking) {
            const checkIn = parseCustomDate(booking.check_in_date);
            const checkOut = parseCustomDate(booking.check_out_date);
            const visibleStart = checkIn < chartStart ? chartStart : checkIn;
            const visibleEnd = checkOut > chartEnd ? chartEnd : checkOut;
            const startColumn = Math.max(1, Math.floor((visibleStart - chartStart) / 86400000) + 1);
            const span = Math.max(1, Math.floor((visibleEnd - visibleStart) / 86400000) + 1);
            const status = booking.booking_status || 'Confirmed';
            const statusClass = status === 'Checked-In' ? 'tape-checked-in' : status === 'Checked-Out' ? 'tape-checked-out' : 'tape-confirmed';
            bookingBlock = `<div style="grid-column: ${startColumn} / span ${Math.min(span, 10 - startColumn + 1)}" class="${statusClass} rounded-xl flex items-center px-2.5 font-bold text-[11px] truncate cursor-pointer hover:scale-[1.01]" onclick="window.openFolio('${booking.id}')"><i class="ph ph-user mr-1.5"></i> ${booking.full_name} (${status})</div>`;
        }
        
        return `
            <div class="grid grid-cols-12 py-3.5 px-4 items-center hover:bg-slate-950/40 border-b border-slate-800/50">
                <div class="col-span-2 flex items-center gap-2.5">
                    <span class="w-2.5 h-2.5 rounded-full ${room.status === 'Clean' ? 'bg-emerald-400' : 'bg-amber-400'}"></span>
                    <div>
                        <span class="font-bold text-slate-200">Room ${room.number}</span>
                        <span class="text-[10px] block text-slate-500">${room.type}</span>
                    </div>
                </div>
                <div class="col-span-10 grid grid-cols-10 gap-1 h-9">
                    ${bookingBlock}
                </div>
            </div>
        `;
    }).join('');
}

// =========================================================================
// 10. HOUSEKEEPING MATRIX
// =========================================================================
function renderHousekeeping() {
    document.getElementById('housekeeping-grid').innerHTML = hotelRooms.map(room => `
        <div class="hk-room-card">
            <div class="flex items-center justify-between mb-4">
                <div>
                    <h4 class="font-bold text-[14px]" style="color: var(--text-primary);">Room ${room.number}</h4>
                    <p class="text-[11px] mt-0.5" style="color: var(--text-secondary);">${room.type} &bull; ${room.floor}</p>
                </div>
                <span class="chip ${
                    room.status === 'Clean' || room.status === 'Inspected' ? 'chip-emerald' :
                    room.status === 'Dirty' ? 'chip-red' : 'chip-amber'
                }">${room.status}</span>
            </div>
            <div class="flex items-center justify-between text-xs pt-3" style="border-top: 1px solid var(--border-card);">
                <span class="text-[11px]" style="color: var(--text-muted);">Housekeeper: Assigned</span>
                <button onclick="showToastNotification('Room ${room.number} status updated!', 'success')" 
                    class="text-[11px] font-bold" style="color: var(--gold-400); background: none; border: none; cursor: pointer;">
                    Mark Clean
                </button>
            </div>
        </div>
    `).join('');
}

// =========================================================================
// 11. GUEST CRM
// =========================================================================
function renderGuestCRM() {
    document.getElementById('crm-guest-cards').innerHTML = guestProfiles.map(profile => {
        // All stays that belong to this person (newest first)
        const stays = allGuests
            .filter(stay => stay.guestDocId === profile.id)
            .sort((a, b) => (parseCustomDate(b.check_in_date) || 0) - (parseCustomDate(a.check_in_date) || 0));

        const currentStay = stays.find(s => s.booking_status === 'Checked-In');
        const upcomingStay = stays.find(s => s.booking_status === 'Confirmed');
        const lifetimeSpend = stays.reduce((sum, s) => sum + (Number(s.total_price_bwp) || 0), 0);
        const lifetimeNights = stays.reduce((sum, s) => sum + calculateNights(s.check_in_date, s.check_out_date), 0);

        const statusChip = currentStay
            ? '<span class="chip chip-emerald text-[10px] py-2 px-3"><i class="ph ph-door-open"></i> In-House</span>'
            : upcomingStay
            ? '<span class="chip chip-gold text-[10px] py-2 px-3"><i class="ph ph-calendar-check"></i> Upcoming</span>'
            : '<span class="chip text-[10px] py-2 px-3" style="background: rgba(255,255,255,0.06); color: var(--text-muted);"><i class="ph ph-clock"></i> Past Guest</span>';

        const focusStay = currentStay || upcomingStay || stays[0];

        const historyRows = stays.slice(0, 3).map(s => `
                    <div class="flex items-center justify-between">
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
                <div class="space-y-2 p-3 rounded-xl text-[11px]" style="background: rgba(6,11,20,0.5); border: 1px solid var(--border-card);">
                    <div style="color: var(--text-secondary);"><span style="color: var(--text-muted);">WhatsApp:</span> ${profile.whatsapp_number || 'Not recorded'}</div>
                    <div style="color: var(--text-secondary);"><span style="color: var(--text-muted);">Stays:</span> ${stays.length} &nbsp;·&nbsp; <span style="color: var(--text-muted);">Nights:</span> ${lifetimeNights}</div>
                    ${focusStay ? `<div style="color: var(--text-secondary);"><span style="color: var(--text-muted);">Current:</span> Room ${focusStay.room_number || '—'} (${focusStay.booking_status || 'Confirmed'})</div>` : ''}
                    <div style="color: var(--text-secondary);"><span style="color: var(--text-muted);">Lifetime Value:</span> <strong style="color: var(--gold-400);">BWP ${lifetimeSpend.toLocaleString()}</strong></div>
                </div>
                ${stays.length > 0 ? `
                <div class="space-y-2 mt-3 p-3 rounded-xl text-[11px]" style="background: rgba(6,11,20,0.3); border: 1px dashed var(--border-card);">
                    <p class="text-[9.5px] font-bold uppercase tracking-[0.14em]" style="color: var(--text-muted);">Stay History</p>
                    ${historyRows}
                    ${stays.length > 3 ? `<p class="text-[10px]" style="color: var(--text-muted);">+ ${stays.length - 3} earlier stay${stays.length - 3 === 1 ? '' : 's'}</p>` : ''}
                </div>` : ''}
            </div>
        </div>
    `;}).join('');
}

// =========================================================================
// 12. MODALS: FOLIO, REASSIGN & WALKIN
// =========================================================================
window.openFolio = function(guestId) {
    const guest = allGuests.find(g => g.id === guestId);
    if (!guest) return;
    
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
    
    // OCR Verification details
    if(document.getElementById('ocr-amt')) document.getElementById('ocr-amt').innerText = Number(guest.total_price_bwp) || 0;
    if(document.getElementById('ocr-method')) document.getElementById('ocr-method').innerText = guest.payment_method || 'Unknown';

    const nights = calculateNights(guest.check_in_date, guest.check_out_date);
    const roomAmt = (Number(guest.total_price_bwp) || 0) - (guest.addons ? guest.addons.length * 395 : 0);
    
    let rowsHTML = `<tr><td class="p-3">${guest.room_type} (${nights} Nights)</td><td class="p-3 text-center">Room</td><td class="p-3 text-right">BWP ${roomAmt}</td></tr>`;
    if (guest.addons) guest.addons.forEach(a => rowsHTML += `<tr><td class="p-3">${a}</td><td class="p-3 text-center">Addon</td><td class="p-3 text-right">BWP 395</td></tr>`);
    
    document.getElementById('modal-ledger-rows').innerHTML = rowsHTML;
    document.getElementById('folio-modal').classList.remove('hidden');
};

document.getElementById('close-modal-btn').addEventListener('click', () => document.getElementById('folio-modal').classList.add('hidden'));
document.getElementById('close-modal-footer-btn').addEventListener('click', () => document.getElementById('folio-modal').classList.add('hidden'));

// Reassign Modal
window.openReassignModal = function(guestId) { 
    currentReassignGuestId = guestId; 
    document.getElementById('reassign-modal').classList.remove('hidden'); 
};
document.getElementById('close-reassign-btn').addEventListener('click', () => document.getElementById('reassign-modal').classList.add('hidden'));
document.getElementById('confirm-reassign-btn').addEventListener('click', async () => {
    const newRoom = document.getElementById('reassign-room-select').value;
    await updateDoc(doc(db, "reservations", currentReassignGuestId), { room_number: newRoom });
    document.getElementById('reassign-modal').classList.add('hidden');
    showToastNotification(`Room reassigned to ${newRoom}. Conflict resolved.`);
});

// Walk-in Modal
document.getElementById('quick-create-btn').addEventListener('click', () => document.getElementById('walkin-modal').classList.remove('hidden'));
document.getElementById('close-walkin-btn').addEventListener('click', () => document.getElementById('walkin-modal').classList.add('hidden'));
document.getElementById('walkin-existing').addEventListener('change', (event) => {
    const guest = guestProfiles.find(item => item.id === event.target.value);
    if (!guest) {
        document.getElementById('walkin-name').value = '';
        document.getElementById('walkin-idnum').value = '';
        document.getElementById('walkin-phone').value = '';
        return;
    }
    // Returning guest: prefill their profile (room + dates are per-stay, chosen below)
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
document.getElementById('walkin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const idNum = document.getElementById('walkin-idnum').value;
    const roomSelect = document.getElementById('walkin-room');
    const paymentMethod = document.getElementById('walkin-payment-method').value;
    const checkIn = document.getElementById('walkin-checkin').value;
    const checkOut = document.getElementById('walkin-checkout').value;
    const guestName = document.getElementById('walkin-name').value;
    const guestPhone = document.getElementById('walkin-phone').value;

    // 1) GUEST PROFILE — one doc per person (repeated visits reuse the same profile)
    await setDoc(doc(db, "guests", `ID${idNum}`), {
        full_name: guestName,
        id_type: document.getElementById('walkin-idtype').value,
        id_number: idNum,
        whatsapp_number: guestPhone,
        is_profile: true
    }, { merge: true });

    // 2) RESERVATION — one doc per stay, keyed by booking reference (unique per stay)
    const bookingRef = `WALK-${idNum}-${checkIn}`;
    await setDoc(doc(db, "reservations", bookingRef), {
        guest_id: `ID${idNum}`,
        guest_name: guestName,
        room_number: roomSelect.value,
        room_type: roomSelect.options[roomSelect.selectedIndex].getAttribute('data-type'),
        check_in_date: checkIn.split('-').reverse().join('-'),
        check_out_date: checkOut.split('-').reverse().join('-'),
        addons: [],
        total_price_bwp: Number(roomSelect.options[roomSelect.selectedIndex].getAttribute('data-rate')) * calculateNights(checkIn, checkOut),
        payment_status: paymentMethod === 'Pay at Property' ? 'Pending' : 'Complete',
        booking_status: "Confirmed",
        payment_method: paymentMethod,
        booking_reference: bookingRef,
        source: "walk-in"
    });
    document.getElementById('walkin-modal').classList.add('hidden');
    showToastNotification("Walk-in Checked In Successfully.");
});

// =========================================================================
// 13. SIMULATORS (Testing the system)
// =========================================================================
simulateBotBtn.addEventListener('click', async () => {
    const rId = Math.floor(100000 + Math.random() * 900000).toString();
    // 1) Guest profile
    await setDoc(doc(db, "guests", `ID${rId}`), {
        full_name: "Kabo Molosiwa", id_type: "Omang", id_number: rId,
        whatsapp_number: "+26772000000", is_profile: true
    }, { merge: true });
    // 2) Reservation (the simulated stay)
    await setDoc(doc(db, "reservations", `OCR-${rId}`), {
        guest_id: `ID${rId}`, guest_name: "Kabo Molosiwa",
        check_in_date: "30-08-2026", check_out_date: "02-09-2026",
        room_type: "Classic Room", room_number: "101", addons: ["Dinner Package"], total_price_bwp: 2795,
        payment_method: "Orange Money", payment_status: "Complete", booking_status: "Confirmed",
        booking_reference: `OCR-${rId}`, source: "whatsapp-bot"
    });
    showToastNotification("WhatsApp payment receipt simulated and verified.");
});

// =========================================================================
// 13.5 DATA MODEL v2 MIGRATION (Settings → one-time legacy split)
// Legacy docs (guest merged with stay in one `guests` doc, detectable by
// a check_in_date field on the profile) are split into a pure profile +
// a reservation doc. The dashboard shows nothing from legacy records
// until this split has been run.
// =========================================================================
function legacyGuestDocs() {
    return guestProfiles.filter(p => p.check_in_date && !p.is_profile);
}

function updateMigrationStatus() {
    const btn = document.getElementById('migrate-data-model-btn');
    const status = document.getElementById('data-model-migration-status');
    if (!btn || !status) return;
    const legacy = legacyGuestDocs().length;
    if (legacy > 0) {
        status.innerHTML = `<span style="color: #FBBF24;"><i class="ph ph-warning-circle"></i> Legacy merged records detected: <strong>${legacy}</strong>. Run the migration to split every stay into the reservations collection.</span>`;
        if (!btn.dataset.running) { btn.disabled = false; }
    } else {
        status.innerHTML = `<span style="color: #34D399;"><i class="ph ph-check-circle"></i> Data model v2 active: guest profiles and stays are cleanly separated.</span>`;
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
        btn.innerHTML = '<i class="ph ph-circle-notch ph-spin"></i> Migrating…';
    }
    let migrated = 0;
    for (const docRecord of legacy) {
        // 1) The stay → a reservation doc (keyed LEG- so it can never collide)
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
        // 2) The person → the same doc id, rewritten as a pure profile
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
        btn.innerHTML = '<i class="ph ph-split-vertical"></i> Run Migration';
    }
    showToastNotification(`Migration complete: ${migrated} legacy record${migrated === 1 ? '' : 's'} split into profiles + reservations.`, 'success');
}

document.getElementById('migrate-data-model-btn')?.addEventListener('click', migrateLegacyData);

// =========================================================================
// 14. TOAST NOTIFICATION & SEARCH
// =========================================================================
function showToastNotification(message, type) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    const iconMap = { success: 'ph-check-circle', error: 'ph-x-circle', info: 'ph-info', default: 'ph-crown' };
    const colorMap = { success: '#34D399', error: '#F87171', info: '#60A5FA', default: '#D4AF37' };
    const ttype = type || 'default';
    toast.className = 'toast';
    toast.innerHTML = `
        <i class="ph ${iconMap[ttype] || iconMap.default} toast-icon" style="color: ${colorMap[ttype] || colorMap.default};"></i>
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

searchInput.addEventListener('input', (e) => {
    const t = e.target.value.toLowerCase();
    renderDashboard(allGuests.filter(g => 
        (g.full_name && g.full_name.toLowerCase().includes(t)) || 
        (g.id_number && g.id_number.includes(t)) ||
        (g.booking_reference && g.booking_reference.toLowerCase().includes(t))
    ));
});

document.getElementById('cancel-early-checkout-btn').addEventListener('click', () => {
    document.getElementById('early-checkout-modal').classList.add('hidden');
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
    document.getElementById('early-checkout-modal').classList.add('hidden');
    earlyCheckoutGuestId = null;
    showToastNotification('Early checkout reason recorded.');
});

notificationBellBtn.addEventListener('click', () => {
    const pending = allGuests.filter(guest => guest.payment_status !== 'Complete').length;
    const earlyCheckouts = allGuests.filter(guest => guest.early_checkout_reason).length;
    showToastNotification(`${pending} payment item${pending === 1 ? '' : 's'} pending; ${earlyCheckouts} early checkout${earlyCheckouts === 1 ? '' : 's'} recorded.`);
    notificationBadge.innerText = '0';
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
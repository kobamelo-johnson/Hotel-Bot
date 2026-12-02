// =========================================================================
// KGOSI SANDS PMS — auth.js
// Real authentication: Gmail (Google), Outlook (Microsoft), Staff email+PIN.
// This module is the single gate between the app and Firestore.
// =========================================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.12.1/firebase-app.js";
import {
    getAuth, GoogleAuthProvider, OAuthProvider,
    signInWithPopup, signInWithEmailAndPassword, createUserWithEmailAndPassword,
    onAuthStateChanged, signOut, updateProfile
} from "https://www.gstatic.com/firebasejs/12.12.1/firebase-auth.js";
import {
    getFirestore, doc, getDoc, setDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.12.1/firebase-firestore.js";

// ---- Firebase config (this stays public by design; your API key is not a secret.
// ---- Security comes from the Firestore rules + Auth, not from hiding this.)
export const firebaseConfig = {
  apiKey: "AIzaSyCUtbxD0RY3URXoGQ6V_XjTHK71nBv1mZE",
  authDomain: "kgosi-sands-dashboard.firebaseapp.com",
  projectId: "kgosi-sands-dashboard",
  storageBucket: "kgosi-sands-dashboard.firebasestorage.app",
  messagingSenderId: "221536423915",
  appId: "1:221536423915:web:0e300abdc7689ed4abd3ae"
};

export const app  = initializeApp(firebaseConfig);
export const db   = getFirestore(app);
export const auth = getAuth(app);

// ---- Shared session state (app.js can import getUserRole if needed) ----

let currentUserRole = null;
export function getUserRole() { return currentUserRole; }
export function getCurrentUser() { return auth.currentUser; }

// ---- Audit trail: every auth event is recorded with user, date and time.
// ---- If the audit_logs rules are not deployed yet, the entry is queued in
// ---- localStorage (same queue app.js drains) so it is never lost.
const AUDIT_QUEUE_KEY = "kgosi_audit_queue_v1";
function auditQueuePush(entry) {
    try {
        const q = JSON.parse(localStorage.getItem(AUDIT_QUEUE_KEY) || "[]");
        q.push(entry);
        localStorage.setItem(AUDIT_QUEUE_KEY, JSON.stringify(q.slice(-300)));
    } catch (e) {}
}
async function audit(action, details, category) {
    const u = auth.currentUser;
    const now = new Date();
    const entry = {
        id: `${now.getTime()}_${Math.random().toString(36).slice(2, 9)}`,
        data: {
            uid: u?.uid || "anonymous",
            email: u?.email || "",
            name: u?.displayName || u?.email || "Unknown",
            role: currentUserRole || "",
            action, category, view: "login", details,
            ts: now.toISOString(),
            date: now.toISOString().slice(0, 10)
        }
    };
    try {
        await setDoc(doc(db, "audit_logs", entry.id), entry.data);
    } catch (e) {
        auditQueuePush(entry); // flushed by app.js once rules are deployed
    }
}

// ---- Login screen elements ----
const loginScreen = document.getElementById('login-screen');
const appShell    = document.getElementById('app-shell');
const authError   = document.getElementById('auth-error-msg');
const authPending = document.getElementById('auth-pending-banner');
const googleBtn   = document.getElementById('google-login-btn');
const msBtn       = document.getElementById('microsoft-login-btn');
const staffForm   = document.getElementById('login-form');
const authBtns    = [googleBtn, msBtn];

// ---- Providers ----
const googleProvider = new GoogleAuthProvider(); // Gmail / Google Workspace
const msProvider = new OAuthProvider("microsoft.com"); // Outlook / Microsoft 365
msProvider.setCustomParameters({ prompt: "select_account" }); // always show account picker

// ---- UI helpers ----
function setAuthBusy(busy) {
    authBtns.forEach(b => { if (b) { b.disabled = busy; b.classList.toggle('auth-busy', busy); } });
    const submit = staffForm?.querySelector('.login-submit-btn');
    if (submit) {
        submit.disabled = busy;
        submit.classList.toggle('auth-busy', busy);
        submit.innerHTML = busy
            ? '<i class="ph ph-circle-notch ph-spin text-base font-bold"></i><span>Verifying…</span>'
            : '<i class="ph ph-sign-in text-base font-bold"></i><span>Sign In to Operational Hub</span>';
    }
}
function showAuthError(msg) { if (authError) { authError.innerText = msg; authError.classList.remove('hidden'); } }
function clearAuthFeedback() { authError?.classList.add('hidden'); authPending?.classList.add('hidden'); }

function friendlyError(err) {
    const code = err?.code || "";
    if (code.includes("popup-closed-by-user"))  return "Sign-in window closed before finishing. Please try again.";
    if (code.includes("cancelled-popup-request")) return "Another sign-in window is already open. Please use that one.";
    if (code.includes("popup-blocked"))        return "Your browser blocked the sign-in window. Allow popups for this site.";
    if (code.includes("unauthorized-domain"))  return "This domain is not authorised in Firebase → Authentication → Settings. Add it to Authorized domains.";
    if (code.includes("invalid-credential") || code === "auth/wrong-password" || code === "auth/user-not-found" || code === "auth/invalid-email")
        return "Incorrect staff email or PIN. Please try again.";
    if (code === "auth/email-already-in-use") return "This email already has an account — switch to the Sign In tab.";
    if (code === "auth/weak-password")        return "PIN is too weak — use at least 6 characters.";
    if (code.includes("operation-not-allowed")) return "This sign-in method is not enabled in the Firebase console yet.";
    if (code.includes("network-request-failed")) return "Network problem — check your connection and try again.";
    return err?.message || "Sign-in failed. Please try again.";
}

async function handleLogin(fn) {
    clearAuthFeedback();
    setAuthBusy(true);
    try {
        await fn();
        // Success → onAuthStateChanged below takes over the UI.
    } catch (err) {
        showAuthError(friendlyError(err));
    } finally {
        setAuthBusy(false);
    }
}

// ---- Buttons ----
googleBtn?.addEventListener('click', () => handleLogin(() => signInWithPopup(auth, googleProvider)));
msBtn?.addEventListener('click',     () => handleLogin(() => signInWithPopup(auth, msProvider)));

// Staff terminal login (email + PIN via Email/Password provider)
staffForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('login-username').value.trim();
    const pin   = document.getElementById('login-password').value;
    if (!email || !pin) { showAuthError("Enter your staff email and PIN."); return; }
    handleLogin(() => signInWithEmailAndPassword(auth, email, pin));
});

// ---- Sign In / Sign Up tabs ----
const tabSignin   = document.getElementById('tab-signin');
const tabSignup   = document.getElementById('tab-signup');
const panelSignin = document.getElementById('panel-signin');
const panelSignup = document.getElementById('panel-signup');
const signupForm  = document.getElementById('signup-form');

function switchAuthTab(which) {
    const isSignin = which === 'signin';
    tabSignin?.classList.toggle('active', isSignin);
    tabSignup?.classList.toggle('active', !isSignin);
    tabSignin?.setAttribute('aria-selected', String(isSignin));
    tabSignup?.setAttribute('aria-selected', String(!isSignin));
    panelSignin?.classList.toggle('hidden', !isSignin);
    panelSignup?.classList.toggle('hidden', isSignin);
    clearAuthFeedback();
}

tabSignin?.addEventListener('click', () => switchAuthTab('signin'));
tabSignup?.addEventListener('click', () => switchAuthTab('signup'));

// Arrow-key navigation across the two tabs (role="tablist")
document.querySelector('[role="tablist"]')?.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = tabSignin?.classList.contains('active') ? 'signup' : 'signin';
    switchAuthTab(next);
    (next === 'signup' ? tabSignup : tabSignin)?.focus();
});

// New staff sign-up: email + PIN. On success onAuthStateChanged shows the
// first-login onboarding form; the account then waits for manager approval.
signupForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const email   = document.getElementById('signup-email').value.trim();
    const pin     = document.getElementById('signup-password').value;
    const confirm = document.getElementById('signup-confirm').value;
    if (!email || !pin) { showAuthError("Enter your work email and choose a PIN."); return; }
    if (pin.length < 6) { showAuthError("PIN must be at least 6 characters."); return; }
    if (pin !== confirm) { showAuthError("PINs do not match — please re-enter both."); return; }
    const submitBtn = signupForm.querySelector('.login-submit-btn');
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="ph ph-circle-notch ph-spin text-base font-bold"></i><span>Creating account…</span>';
    }
    handleLogin(async () => {
        await createUserWithEmailAndPassword(auth, email, pin);
        await audit("signed_up", `New staff account created: ${email}`, "auth");
        // Success: onAuthStateChanged takes over (first login -> onboarding form).
    }).finally(() => {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="ph ph-user-plus text-base font-bold"></i><span>Create Staff Account</span>';
        }
    });
});

// Logout
document.getElementById('logout-btn')?.addEventListener('click', async () => {
    await audit("logout", "Signed out", "auth");
    signOut(auth);
});

// =========================================================================
// THE GATE: everything shows/hides from here.
// =========================================================================
onAuthStateChanged(auth, async (user) => {
    if (!user) {
        currentUserRole = null;
        appShell.style.display = 'none';
        if (onboardingScreen) onboardingScreen.classList.add('hidden');
        loginScreen.classList.remove('hidden');
        requestAnimationFrame(() => { loginScreen.style.opacity = '1'; loginScreen.style.pointerEvents = ''; });
        clearAuthFeedback();
        return;
    }

    // 1) First login → onboarding form (name, surname, position, photo).
    //    After submit the doc exists with role "pending" = awaiting manager approval.
    const userRef = doc(db, "users", user.uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
        showOnboarding(user);
        return;
    } else {
        currentUserRole = snap.data().role || "pending";
        await setDoc(userRef, { lastLoginAt: serverTimestamp() }, { merge: true }); // needs rules: see firestore.rules
    }

    // 2) Pending approval → stay on login screen with a clear banner
    if (currentUserRole === "pending") {
        currentUserRole = null;
        if (authPending) authPending.classList.remove('hidden');
        await signOut(auth);
        return;
    }

    // 3) Approved → enter the app (role resolved from built-ins or custom `roles` doc)
    clearAuthFeedback();
    const roleInfo = await resolveRole(currentUserRole);
    currentRoleHome = roleInfo.home || "dashboard";
    const profile = snap.data();
    const displayName = profile.name || user.displayName || user.email;
    document.getElementById('current-user-display').innerText = displayName;
    const initialsEl = document.querySelector('.staff-avatar');
    if (initialsEl) {
        if (profile.photo) {
            initialsEl.innerHTML = `<img src="${profile.photo}" alt="">`;
        } else {
            initialsEl.innerText = displayName.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
        }
    }
    if (profile.position) {
        const stationEl = document.querySelector('.staff-name p:last-child');
        if (stationEl) stationEl.innerText = profile.position;
    }

    applyRoleVisibility(roleInfo.nav || ROLE_NAV[currentUserRole] || ROLE_NAV.frontdesk);
    audit("login", `Signed in (${(user.providerData || [])[0]?.providerId || 'unknown'} provider) as ${currentUserRole}`, "auth");

    loginScreen.style.transition = 'opacity 0.5s ease';
    loginScreen.style.opacity = '0';
    loginScreen.style.pointerEvents = 'none';
    setTimeout(() => {
        loginScreen.classList.add('hidden');
        appShell.style.display = 'flex';
        appShell.style.opacity = '0';
        appShell.style.transition = 'opacity 0.35s ease';
        requestAnimationFrame(() => requestAnimationFrame(() => { appShell.style.opacity = '1'; }));
    }, 500);

    // Let app.js react if it needs the role
    window.__kgosiAuthReady = { uid: user.uid, role: currentUserRole, home: currentRoleHome };
    window.dispatchEvent(new CustomEvent('kgosi:auth-ready', { detail: window.__kgosiAuthReady }));
});

// ---- Industry-standard hotel positions → default access role ----
// The job carries the role underneath (OPERA/Mews/Cloudbeds model).
const POSITIONS = [
    { label: "General Manager", role: "admin" },
    { label: "Financial Manager", role: "admin" },
    { label: "Financial Controller / Accountant", role: "finance" },
    { label: "Duty Manager", role: "manager" },
    { label: "Front Office Manager", role: "manager" },
    { label: "Front Desk Agent", role: "frontdesk" },
    { label: "Reservations Agent", role: "frontdesk" },
    { label: "Night Auditor", role: "finance" },
    { label: "Revenue Manager", role: "finance" },
    { label: "Housekeeping Manager", role: "housekeeping" },
    { label: "Housekeeper / Room Attendant", role: "housekeeping" },
    { label: "Maintenance / Engineering", role: "housekeeping" },
    { label: "F&B Manager", role: "frontdesk" },
    { label: "Sales & Marketing", role: "frontdesk" },
    { label: "Security", role: "frontdesk" },
    { label: "Other", role: "frontdesk" }
];
window.KGOSI_POSITIONS = POSITIONS;

// ---- Built-in roles. Custom roles live in the `roles` collection and
// ---- override these by id (label, home, nav, is_admin).
const BUILTIN_ROLES = {
    admin:        { label: "Administrator", home: "dashboard", nav: ["dashboard","calendar","tapechart","finance","housekeeping","guests","settings","profile"], is_admin: true },
    manager:      { label: "Manager",       home: "dashboard", nav: ["dashboard","calendar","tapechart","finance","housekeeping","guests","settings","profile"], is_admin: true },
    finance:      { label: "Finance",       home: "finance",   nav: ["dashboard","finance","guests","profile"], is_admin: false },
    frontdesk:    { label: "Front Desk",    home: "dashboard", nav: ["dashboard","calendar","tapechart","housekeeping","guests","profile"], is_admin: false },
    housekeeping: { label: "Housekeeping",  home: "housekeeping", nav: ["dashboard","housekeeping","calendar","tapechart","profile"], is_admin: false }
};
window.KGOSI_BUILTIN_ROLES = BUILTIN_ROLES;

const ROLE_NAV = {
    admin:        BUILTIN_ROLES.admin.nav,
    manager:      BUILTIN_ROLES.manager.nav,
    finance:      BUILTIN_ROLES.finance.nav,
    frontdesk:    BUILTIN_ROLES.frontdesk.nav,
    housekeeping: BUILTIN_ROLES.housekeeping.nav
};

let currentRoleHome = "dashboard";
export function getRoleHome() { return currentRoleHome; }

async function resolveRole(roleId) {
    if (BUILTIN_ROLES[roleId]) return { id: roleId, ...BUILTIN_ROLES[roleId] };
    try {
        const snap = await getDoc(doc(db, "roles", roleId));
        if (snap.exists()) return { id: roleId, ...snap.data() };
    } catch (e) { /* roles collection not deployed yet */ }
    return { id: "frontdesk", ...BUILTIN_ROLES.frontdesk };
}

function applyRoleVisibility(allowed) {
    document.querySelectorAll('.nav-btn').forEach(btn => {
        const view = btn.getAttribute('data-view');
        btn.classList.toggle('hidden', !allowed.includes(view));
    });
}

// ---- First-login onboarding: collect name, surname, position, photo ----
const onboardingScreen = document.getElementById('onboarding-screen');
const onboardingForm = document.getElementById('onboarding-form');
let pendingOnboardingUser = null;
let onboardingPhotoData = null;

function fillPositionSelect(selectEl) {
    if (!selectEl) return;
    selectEl.innerHTML = POSITIONS.map(p => `<option value="${p.label}" data-role="${p.role}">${p.label}</option>`).join('');
}

function showOnboarding(user) {
    pendingOnboardingUser = user;
    onboardingPhotoData = null;
    loginScreen.classList.add('hidden');
    if (onboardingScreen) onboardingScreen.classList.remove('hidden');
    const emailEl = document.getElementById('ob-email');
    if (emailEl) emailEl.value = user.email || '';
    fillPositionSelect(document.getElementById('ob-position'));
    document.getElementById('onboarding-done')?.classList.add('hidden');
    const preview = document.getElementById('ob-photo-preview');
    if (preview) { preview.classList.add('hidden'); preview.src = ''; }
}

function resizeImageToDataURL(file, maxSize, cb) {
    const reader = new FileReader();
    reader.onload = () => {
        const img = new Image();
        img.onload = () => {
            const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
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

document.getElementById('ob-photo')?.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    resizeImageToDataURL(file, 160, (dataUrl) => {
        onboardingPhotoData = dataUrl;
        const preview = document.getElementById('ob-photo-preview');
        if (preview) { preview.src = dataUrl; preview.classList.remove('hidden'); }
    });
});

onboardingForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pendingOnboardingUser) return;
    const firstName = document.getElementById('ob-firstname').value.trim();
    const surname = document.getElementById('ob-surname').value.trim();
    const position = document.getElementById('ob-position').value;
    const phone = document.getElementById('ob-phone').value.trim();
    const positionRole = POSITIONS.find(p => p.label === position)?.role || 'frontdesk';
    const fullName = `${firstName} ${surname}`.trim();
    try {
        await setDoc(doc(db, "users", pendingOnboardingUser.uid), {
            email: pendingOnboardingUser.email || null,
            first_name: firstName,
            surname: surname,
            name: fullName,
            position: position,
            phone: phone || null,
            photo: onboardingPhotoData || pendingOnboardingUser.photoURL || null,
            role: "pending",
            default_role: positionRole,
            createdAt: serverTimestamp(),
            lastLoginAt: serverTimestamp()
        });
        await updateProfile(pendingOnboardingUser, { displayName: fullName, photoURL: onboardingPhotoData || pendingOnboardingUser.photoURL || null });
        await audit("completed_onboarding", `${fullName} \u00b7 ${position} \u2014 awaiting approval`, "auth");
        document.getElementById('onboarding-done')?.classList.remove('hidden');
        onboardingForm.classList.add('hidden');
    } catch (err) {
        showAuthError(err?.message || "Could not save your profile. Please try again.");
    }
});

document.getElementById('onboarding-back-btn')?.addEventListener('click', () => signOut(auth));

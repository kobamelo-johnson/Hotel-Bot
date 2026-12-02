// =========================================================================
// KGOSI SANDS PMS — auth.js
// Real authentication: Gmail (Google), Outlook (Microsoft), Staff email+PIN.
// This module is the single gate between the app and Firestore.
// =========================================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.12.1/firebase-app.js";
import {
    getAuth, GoogleAuthProvider, OAuthProvider,
    signInWithPopup, signInWithEmailAndPassword,
    onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/12.12.1/firebase-auth.js";
import {
    getFirestore, doc, getDoc, setDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.12.1/firebase-firestore.js";

// ---- Firebase config (this stays public by design; your API key is not a secret.
// ---- Security comes from the Firestore rules + Auth, not from hiding this.)
const firebaseConfig = {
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
            : '<i class="ph ph-sign-in text-base font-bold"></i><span>Access Operational Hub</span>';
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

// Logout
document.getElementById('logout-btn')?.addEventListener('click', () => signOut(auth));

// =========================================================================
// THE GATE: everything shows/hides from here.
// =========================================================================
onAuthStateChanged(auth, async (user) => {
    if (!user) {
        currentUserRole = null;
        appShell.style.display = 'none';
        loginScreen.classList.remove('hidden');
        requestAnimationFrame(() => { loginScreen.style.opacity = '1'; loginScreen.style.pointerEvents = ''; });
        clearAuthFeedback();
        return;
    }

    // 1) Ensure a staff profile exists (first login → role 'pending' = awaiting manager approval)
    const userRef = doc(db, "users", user.uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
        await setDoc(userRef, {
            email: user.email || null,
            name: (user.displayName || (user.email || "Staff").split('@')[0]),
            photo: user.photoURL || null,
            role: "pending",            // upgrade in the users collection when you approve a staff member
            createdAt: serverTimestamp(),
            lastLoginAt: serverTimestamp()
        });
        currentUserRole = "pending";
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

    // 3) Approved → enter the app
    clearAuthFeedback();
    const displayName = snap.exists() ? (snap.data().name || user.displayName || user.email) : user.email;
    document.getElementById('current-user-display').innerText = displayName;
    const initialsEl = document.querySelector('.staff-avatar');
    if (initialsEl) initialsEl.innerText = displayName.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();

    applyRoleVisibility(currentUserRole);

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
    window.dispatchEvent(new CustomEvent('kgosi:auth-ready', { detail: { uid: user.uid, role: currentUserRole } }));
});

// ---- Cosmetic role masking of the sidebar (real enforcement is the firestore.rules!
// ---- housekeeping: housekeeping only · frontdesk: everything except settings · admin/manager: all)
const ROLE_NAV = {
    admin:       ["dashboard","calendar","tapechart","finance","housekeeping","guests","settings"],
    manager:     ["dashboard","calendar","tapechart","finance","housekeeping","guests","settings"],
    frontdesk:   ["dashboard","calendar","tapechart","housekeeping","guests"],
    housekeeping:["dashboard","housekeeping"]
};
function applyRoleVisibility(role) {
    const allowed = ROLE_NAV[role] || ROLE_NAV.frontdesk;
    document.querySelectorAll('.nav-btn').forEach(btn => {
        const view = btn.getAttribute('data-view');
        btn.classList.toggle('hidden', !allowed.includes(view));
    });
}

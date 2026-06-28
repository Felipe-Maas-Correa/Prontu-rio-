/* ══════════════════════════════════════════
   auth-guard.js — protege o app principal (index.html)
   - Redireciona para login.html se nao houver usuario autenticado
   - Le o papel (role) do usuario no Firestore
   - Injeta um cracha com nome/papel, link de admin e botao Sair
══════════════════════════════════════════ */

import { auth, db } from './firebase-init.js';
import {
  onAuthStateChanged, signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  doc, getDoc,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

function injectBadge({ name, role }) {
  if (document.getElementById('authBadge')) return;

  const wrap = document.createElement('div');
  wrap.id = 'authBadge';
  wrap.style.cssText = `
    position: fixed; top: 12px; right: 14px; z-index: 9999;
    display: flex; align-items: center; gap: 10px;
    background: #161c26; border: 1px solid #232c3a; border-radius: 10px;
    padding: 7px 10px; font: 12px 'Segoe UI', system-ui, sans-serif;
    color: #e6edf3; box-shadow: 0 4px 16px rgba(0,0,0,.35);
  `;

  const isAdmin = role === 'admin';
  const adminLink = isAdmin
    ? `<a href="admin.html" style="color:#2f81f7;text-decoration:none;font-weight:600">Painel admin</a>
       <span style="color:#323c4a">|</span>`
    : '';

  wrap.innerHTML = `
    <span style="display:flex;align-items:center;gap:6px">
      <span style="width:7px;height:7px;border-radius:50%;background:${isAdmin ? '#f0a020' : '#3fb950'}"></span>
      <strong>${escapeHtml(name)}</strong>
      <span style="color:#8b97a7">(${isAdmin ? 'admin' : 'usuário'})</span>
    </span>
    ${adminLink}
    <button id="logoutBtn" style="background:#21262d;border:1px solid #232c3a;color:#e6edf3;
      border-radius:7px;padding:5px 10px;cursor:pointer;font-size:12px">Sair</button>
  `;
  document.body.appendChild(wrap);

  document.getElementById('logoutBtn').onclick = async () => {
    await signOut(auth);
    window.location.replace('login.html');
  };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.replace('login.html');
    return;
  }
  let role = 'user';
  let name = user.displayName || user.email || 'Usuário';
  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (snap.exists()) {
      const data = snap.data();
      role = data.role || 'user';
      name = data.displayName || name;
    }
  } catch (_) { /* mantem valores padrao */ }

  // Disponibiliza para o resto do app, se precisar.
  window.currentUser = { uid: user.uid, email: user.email, name, role };
  injectBadge({ name, role });
});

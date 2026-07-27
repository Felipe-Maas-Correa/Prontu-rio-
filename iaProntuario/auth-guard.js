/* ══════════════════════════════════════════
   auth-guard.js — protege o app principal (index.html)
   - Redireciona para login.html se nao houver usuario autenticado
   - Le o papel (role) do usuario no Firestore
   - Preenche o card "Atendente" da barra lateral com nome/papel,
     transforma a engrenagem em botao "Sair" e mostra o link do
     painel admin quando o usuario for administrador.
══════════════════════════════════════════ */

import { auth, db } from './firebase-init.js';
import {
  onAuthStateChanged, signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  doc, getDoc, updateDoc,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

async function logout() {
  await signOut(auth);
  window.location.replace('login.html');
}

function applyUserToSidebar({ name, role }) {
  const isAdmin = role === 'admin';

  // Nome e papel no card existente da barra lateral.
  // Se for um email (sem nome definido), mostra so a parte antes do @.
  const label = name.includes('@') ? name.split('@')[0] : name;
  const nameEl = document.querySelector('.sidebar-user .user-name');
  const roleEl = document.querySelector('.sidebar-user .user-role');
  if (nameEl) { nameEl.textContent = label; nameEl.title = name; }
  if (roleEl) roleEl.textContent = isAdmin ? 'Administrador' : 'Atendente';

  // Transforma a engrenagem (config sem uso) em botao de Sair.
  const gearBtn = document.querySelector('.sidebar-user .icon-btn');
  if (gearBtn) {
    gearBtn.title = 'Sair da conta';
    gearBtn.onclick = logout;
    gearBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
        <path stroke-linecap="round" stroke-linejoin="round"
          d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75"/>
      </svg>`;
  }

  // Link do painel admin, somente para administradores.
  if (isAdmin) {
    const container = document.querySelector('.sidebar-user');
    if (container && !document.getElementById('adminLink')) {
      const link = document.createElement('a');
      link.id = 'adminLink';
      link.href = 'admin.html';
      link.title = 'Painel de administração';
      link.className = 'icon-btn small';
      link.style.cssText = 'display:flex;align-items:center;justify-content:center;color:#f0a020';
      link.innerHTML = `
        <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18" aria-hidden="true">
          <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54A.49.49 0 0 0 14.4 2h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.49.49 0 0 0-.59.22L2.74 8.47a.49.49 0 0 0 .12.61l2.03 1.58c-.05.3-.07.62-.07.94 0 .32.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.04.24.23.41.47.41h3.84c.24 0 .43-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.49.49 0 0 0-.12-.61l-2.01-1.58zM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2z"/>
        </svg>`;
      container.appendChild(link);
    }
  }
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.replace('login.html');
    return;
  }
  let role = 'user';
  let name = user.displayName || user.email || 'Usuário';
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      role = data.role || 'user';
      name = data.displayName || name;

      // Auto-correcao: preenche email/displayName que estejam faltando no
      // documento (sem alterar o role). Util para contas criadas manualmente.
      const patch = {};
      if (!data.email && user.email) patch.email = user.email;
      if (!data.displayName && user.displayName) patch.displayName = user.displayName;
      if (Object.keys(patch).length) {
        try { await updateDoc(ref, patch); } catch (_) { /* sem permissao: ignora */ }
      }
    }
  } catch (_) { /* mantem valores padrao */ }

  // Disponibiliza para o resto do app, se precisar.
  window.currentUser = { uid: user.uid, email: user.email, name, role };
  applyUserToSidebar({ name, role });
});

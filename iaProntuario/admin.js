/* ══════════════════════════════════════════
   admin.js — painel de administracao
   - So acessivel por usuarios com role 'admin'
   - Lista todos os usuarios e permite promover/rebaixar (user <-> admin)
   As Security Rules garantem que apenas admins consigam alterar papeis.
══════════════════════════════════════════ */

import { auth, db } from './firebase-init.js';
import {
  onAuthStateChanged, signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  collection, getDocs, doc, getDoc, updateDoc,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = (id) => document.getElementById(id);
let myUid = null;

function showMsg(text, type = '') {
  const m = $('msg');
  m.textContent = text;
  m.className = 'msg' + (type ? ' ' + type : '');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

$('logoutBtn').onclick = async () => {
  await signOut(auth);
  window.location.replace('login.html');
};

onAuthStateChanged(auth, async (user) => {
  if (!user) { window.location.replace('login.html'); return; }
  myUid = user.uid;

  // Verifica se o usuario atual e admin; senao, expulsa para o app.
  const meSnap = await getDoc(doc(db, 'users', user.uid));
  if (!meSnap.exists() || meSnap.data().role !== 'admin') {
    alert('Acesso restrito a administradores.');
    window.location.replace('index.html');
    return;
  }
  loadUsers();
});

async function loadUsers() {
  const body = $('usersBody');
  body.innerHTML = '<tr><td colspan="4" class="loading">Carregando...</td></tr>';
  try {
    const snap = await getDocs(collection(db, 'users'));
    if (snap.empty) {
      body.innerHTML = '<tr><td colspan="4" class="empty">Nenhum usuário cadastrado.</td></tr>';
      return;
    }
    const rows = [];
    snap.forEach((d) => {
      const u = d.data();
      const isAdmin = u.role === 'admin';
      const isMe = d.id === myUid;
      const name = escapeHtml(u.displayName || '—');
      const email = escapeHtml(u.email || '—');
      const action = isAdmin
        ? `<button class="act demote" data-uid="${d.id}" data-role="user">Rebaixar</button>`
        : `<button class="act" data-uid="${d.id}" data-role="admin">Promover a admin</button>`;
      rows.push(`
        <tr>
          <td>${name} ${isMe ? '<span class="you">(você)</span>' : ''}</td>
          <td>${email}</td>
          <td><span class="pill ${isAdmin ? 'admin' : 'user'}">${isAdmin ? 'admin' : 'usuário'}</span></td>
          <td style="text-align:right">${isMe ? '<span class="you">—</span>' : action}</td>
        </tr>`);
    });
    body.innerHTML = rows.join('');

    body.querySelectorAll('button.act').forEach((btn) => {
      btn.onclick = () => changeRole(btn.dataset.uid, btn.dataset.role, btn);
    });
  } catch (err) {
    body.innerHTML = `<tr><td colspan="4" class="empty">Erro ao carregar: ${escapeHtml(err.message)}</td></tr>`;
  }
}

async function changeRole(uid, newRole, btn) {
  if (uid === myUid) return; // nao mexe no proprio papel
  btn.disabled = true;
  showMsg('Atualizando...');
  try {
    await updateDoc(doc(db, 'users', uid), { role: newRole });
    showMsg(`Papel atualizado para "${newRole}".`, 'ok');
    loadUsers();
  } catch (err) {
    showMsg('Erro ao atualizar: ' + (err.message || err.code), 'error');
    btn.disabled = false;
  }
}

/* ══════════════════════════════════════════
   admin.js — painel de administracao
   - So acessivel por usuarios com role 'admin'
   - Cria novos usuarios (atendente ou admin)
   - Lista todos os usuarios e permite promover/rebaixar (user <-> admin)
   As Security Rules garantem que apenas admins consigam criar/alterar papeis.
══════════════════════════════════════════ */

import { auth, db, firebaseConfig } from './firebase-init.js';
import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  onAuthStateChanged, signOut, getAuth,
  createUserWithEmailAndPassword, updateProfile, sendPasswordResetEmail,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  collection, getDocs, doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = (id) => document.getElementById(id);
let myUid = null;

function showMsg(text, type = '') {
  const m = $('msg');
  m.textContent = text;
  m.className = 'msg' + (type ? ' ' + type : '');
}

function showCreateMsg(text, type = '') {
  const m = $('createMsg');
  m.textContent = text;
  m.className = 'msg' + (type ? ' ' + type : '');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ─── Modal interno (substitui prompt/confirm/alert do navegador) ───
   Retorna Promise: uiPrompt -> texto ou null; uiConfirm -> true/false. */
function openModal({ title, message, input, value, okText, okDanger, hideCancel }) {
  return new Promise((resolve) => {
    const backdrop = $('modalBackdrop');
    const okBtn = $('modalOk');
    const cancelBtn = $('modalCancel');
    const inp = $('modalInput');

    $('modalTitle').textContent = title || '';
    $('modalMessage').textContent = message || '';
    $('modalMessage').style.display = message ? 'block' : 'none';
    okBtn.textContent = okText || 'OK';
    okBtn.classList.toggle('danger', !!okDanger);
    cancelBtn.style.display = hideCancel ? 'none' : '';

    if (input) { inp.style.display = 'block'; inp.value = value || ''; }
    else { inp.style.display = 'none'; }

    backdrop.classList.add('open');
    if (input) setTimeout(() => { inp.focus(); inp.select(); }, 40);

    function close(result) {
      backdrop.classList.remove('open');
      okBtn.onclick = cancelBtn.onclick = backdrop.onclick = inp.onkeydown = null;
      resolve(result);
    }
    okBtn.onclick = () => close(input ? inp.value : true);
    cancelBtn.onclick = () => close(input ? null : false);
    backdrop.onclick = (e) => { if (e.target === backdrop) close(input ? null : false); };
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); okBtn.click(); }
      else if (e.key === 'Escape') cancelBtn.click();
    };
  });
}
const uiConfirm = (opts) => openModal({ ...opts, input: false });
const uiPrompt  = (opts) => openModal({ ...opts, input: true });
const uiAlert   = (opts) => openModal({ ...opts, input: false, hideCancel: true });

$('logoutBtn').onclick = async () => {
  await signOut(auth);
  window.location.replace('login.html');
};

function friendlyAuthError(code) {
  const map = {
    'auth/invalid-email': 'Email inválido.',
    'auth/weak-password': 'A senha precisa ter no mínimo 6 caracteres.',
    'auth/email-already-in-use': 'Já existe um usuário com este email.',
    'auth/network-request-failed': 'Falha de rede. Verifique sua conexão.',
  };
  return map[code] || ('Erro: ' + code);
}

/* ─── Criar novo usuario ─────────────────────────────────────────────
   Usa um app Firebase SECUNDARIO para criar a conta sem deslogar o admin
   (createUserWithEmailAndPassword troca o usuario logado do app em que e
   chamado). O documento de perfil e gravado pelo app PRIMARIO, autenticado
   como admin, pois so admin pode criar perfil com papel arbitrario. */
async function createUser(name, email, password, role) {
  const secondaryApp = initializeApp(firebaseConfig, 'userCreator-' + Date.now());
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    if (name) {
      try { await updateProfile(cred.user, { displayName: name }); } catch (_) {}
    }
    await setDoc(doc(db, 'users', cred.user.uid), {
      email,
      displayName: name || '',
      role,
      createdAt: serverTimestamp(),
    });
    await signOut(secondaryAuth);
  } finally {
    await deleteApp(secondaryApp);
  }
}

$('createForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name     = $('newName').value.trim();
  const email    = $('newEmail').value.trim();
  const password = $('newPassword').value;
  const role     = $('newRole').value;

  if (password.length < 6) {
    showCreateMsg('A senha precisa ter no mínimo 6 caracteres.', 'error');
    return;
  }

  $('createBtn').disabled = true;
  showCreateMsg('Criando usuário...');
  try {
    await createUser(name, email, password, role);
    showCreateMsg(`Usuário "${email}" criado como ${role === 'admin' ? 'Administrador' : 'Atendente'}.`, 'ok');
    $('createForm').reset();
    loadUsers();
  } catch (err) {
    showCreateMsg(friendlyAuthError(err.code || err.message), 'error');
  } finally {
    $('createBtn').disabled = false;
  }
});

onAuthStateChanged(auth, async (user) => {
  if (!user) { window.location.replace('login.html'); return; }
  myUid = user.uid;

  // Verifica se o usuario atual e admin; senao, expulsa para o app.
  const meRef = doc(db, 'users', user.uid);
  const meSnap = await getDoc(meRef);
  if (!meSnap.exists() || meSnap.data().role !== 'admin') {
    await uiAlert({ title: 'Acesso restrito', message: 'Esta área é exclusiva para administradores.', okText: 'Entendi' });
    window.location.replace('index.html');
    return;
  }

  // Auto-correcao: preenche email/nome do proprio admin se estiverem faltando.
  const me = meSnap.data();
  const patch = {};
  if (!me.email && user.email) patch.email = user.email;
  if (!me.displayName && user.displayName) patch.displayName = user.displayName;
  if (Object.keys(patch).length) {
    try { await updateDoc(meRef, patch); } catch (_) { /* ignora */ }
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
      const emailRaw = u.email || '';
      // Sem nome definido: usa a parte antes do @ do email como fallback.
      const nameRaw = u.displayName || (emailRaw ? emailRaw.split('@')[0] : '—');
      const name = escapeHtml(nameRaw);
      const email = escapeHtml(emailRaw || '—');
      // Promover/rebaixar: apenas para os outros (nao no proprio papel).
      const roleBtn = isMe ? '' : (isAdmin
        ? `<button class="act demote" data-act="role" data-uid="${d.id}" data-role="user">Rebaixar</button>`
        : `<button class="act" data-act="role" data-uid="${d.id}" data-role="admin">Promover a admin</button>`);
      const editBtn = `<button class="icon-act" data-act="edit" data-uid="${d.id}" data-name="${escapeHtml(u.displayName || '')}" title="Editar nome">${SVG_EDIT}</button>`;
      const resetBtn = `<button class="icon-act" data-act="reset" data-email="${escapeHtml(emailRaw)}" title="Redefinir senha">${SVG_KEY}</button>`;
      const delBtn = isMe ? '' : `<button class="icon-act danger" data-act="delete" data-uid="${d.id}" data-name="${escapeHtml(nameRaw)}" title="Excluir perfil">${SVG_TRASH}</button>`;

      rows.push(`
        <tr>
          <td>${name} ${isMe ? '<span class="you">(você)</span>' : ''}</td>
          <td>${email}</td>
          <td><span class="pill ${isAdmin ? 'admin' : 'user'}">${isAdmin ? 'admin' : 'usuário'}</span></td>
          <td><div class="row-actions">${roleBtn}${editBtn}${resetBtn}${delBtn}</div></td>
        </tr>`);
    });
    body.innerHTML = rows.join('');

    body.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.onclick = () => handleAction(btn);
    });
  } catch (err) {
    body.innerHTML = `<tr><td colspan="4" class="empty">Erro ao carregar: ${escapeHtml(err.message)}</td></tr>`;
  }
}

function handleAction(btn) {
  const act = btn.dataset.act;
  if (act === 'role')   return changeRole(btn.dataset.uid, btn.dataset.role, btn);
  if (act === 'edit')   return editName(btn.dataset.uid, btn.dataset.name);
  if (act === 'reset')  return resetPassword(btn.dataset.email);
  if (act === 'delete') return deleteUser(btn.dataset.uid, btn.dataset.name);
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

async function editName(uid, current) {
  const novo = await uiPrompt({
    title: 'Editar nome',
    message: 'Informe o novo nome do usuário:',
    value: current || '',
    okText: 'Salvar',
  });
  if (novo === null) return; // cancelou
  showMsg('Salvando nome...');
  try {
    await updateDoc(doc(db, 'users', uid), { displayName: novo.trim() });
    showMsg('Nome atualizado.', 'ok');
    loadUsers();
  } catch (err) {
    showMsg('Erro ao salvar nome: ' + (err.message || err.code), 'error');
  }
}

async function resetPassword(email) {
  if (!email) { showMsg('Este usuário não tem email cadastrado.', 'error'); return; }
  const ok = await uiConfirm({
    title: 'Redefinir senha',
    message: 'Enviar um email de redefinição de senha para ' + email + '?',
    okText: 'Enviar',
  });
  if (!ok) return;
  showMsg('Enviando email de redefinição...');
  try {
    await sendPasswordResetEmail(auth, email);
    showMsg('Email de redefinição enviado para ' + email + '.', 'ok');
  } catch (err) {
    showMsg('Erro ao enviar: ' + (err.message || err.code), 'error');
  }
}

async function deleteUser(uid, label) {
  if (uid === myUid) return; // nao exclui a si mesmo
  const ok = await uiConfirm({
    title: 'Excluir usuário',
    message: 'Excluir o perfil de "' + (label || uid) + '"? '
      + 'Isto remove o perfil do sistema. A conta de login não é removida por aqui.',
    okText: 'Excluir',
    okDanger: true,
  });
  if (!ok) return;
  showMsg('Excluindo...');
  try {
    await deleteDoc(doc(db, 'users', uid));
    showMsg('Perfil removido.', 'ok');
    loadUsers();
  } catch (err) {
    showMsg('Erro ao excluir: ' + (err.message || err.code), 'error');
  }
}

/* Icones (SVG inline, estilo simples e limpo) */
const SVG_EDIT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" width="15" height="15"><path stroke-linecap="round" stroke-linejoin="round" d="M16.86 4.49l1.69-1.69a1.875 1.875 0 112.65 2.65L7.5 19.81l-3.75 1.06 1.06-3.75L16.86 4.49z"/></svg>`;
const SVG_KEY = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" width="15" height="15"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.03 5.91c-.56-.1-1.16.03-1.56.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.82c0-.6.24-1.17.66-1.59l6.5-6.5c.4-.4.53-1 .43-1.56A6 6 0 1121.75 8.25z"/></svg>`;
const SVG_TRASH = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" width="15" height="15"><path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.35 9m-4.78 0L9.26 9M19.23 5.79c.34.05.68.1 1.02.17M4.77 5.79a48.1 48.1 0 011.02-.17m13.44.39l-.84 13.88a2.25 2.25 0 01-2.24 2.11H7.85a2.25 2.25 0 01-2.24-2.11L4.77 5.79m14.46 0a48.6 48.6 0 00-3.48-.4m-7.5 0v-.92c0-1.18.91-2.16 2.09-2.2 1.1-.04 2.22-.04 3.32 0 1.18.04 2.09 1.02 2.09 2.2v.92m-7.5 0a48.7 48.7 0 017.5 0"/></svg>`;

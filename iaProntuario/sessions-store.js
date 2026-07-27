/* ══════════════════════════════════════════
   sessions-store.js
   Persiste os atendimentos (chats) de cada usuario no Firestore,
   em users/{uid}/sessions/{sessionId}. Carrega ao logar e salva
   a cada mensagem/prontuario. Cada conta ve apenas os seus chats
   (garantido pelas Security Rules).

   Exposto em window.SessionStore para o app.js (script classico)
   poder chamar save()/remove() sem precisar ser modulo.
══════════════════════════════════════════ */

import { auth, db } from './firebase-init.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  collection, doc, getDocs, setDoc, deleteDoc, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

let uid = null;
let resolveReady;
const ready = new Promise((r) => { resolveReady = r; });

// Mostra um aviso visivel no rodape (em vez de falhar silenciosamente).
function notify(text) {
  let el = document.getElementById('storeToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'storeToast';
    el.style.cssText = 'position:fixed;bottom:16px;left:50%;transform:translateX(-50%);'
      + 'z-index:99999;background:#d64545;color:#fff;padding:10px 16px;border-radius:10px;'
      + "font:13px/1.4 'Segoe UI',system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.35);"
      + 'max-width:92vw;text-align:center';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.style.display = 'block';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = 'none'; }, 9000);
}

function describeError(e) {
  const code = (e && e.code) ? String(e.code) : '';
  if (code.includes('permission-denied')) {
    return 'Sem permissão para salvar no Firestore. Publique o arquivo firestore.rules '
      + '(com a subcoleção sessions) no console do Firebase.';
  }
  if (code.includes('unavailable') || code.includes('not-found')) {
    return 'Firestore indisponível. Confirme se o banco foi criado no console do Firebase.';
  }
  return 'Falha ao salvar o atendimento: ' + (code || (e && e.message) || e);
}

function serialize(s) {
  // Clona para dados puros (sem undefined/funcoes) e adiciona o timestamp.
  const plain = JSON.parse(JSON.stringify({
    id: String(s.id),
    name: s.name || 'Atendimento',
    urgency: s.urgency || '',
    time: s.time || '',
    history: s.history || [],
    prontuario: s.prontuario ?? null,
    patientName: s.patientName || '',
  }));
  plain.updatedAt = serverTimestamp();
  return plain;
}

window.SessionStore = {
  ready,
  async save(session) {
    await ready;
    if (!uid || !session || !session.id) return;
    // Nao salva atendimento vazio (sem nenhuma mensagem).
    if (!session.history || session.history.length === 0) return;
    try {
      await setDoc(doc(db, 'users', uid, 'sessions', String(session.id)), serialize(session));
    } catch (e) {
      console.error('Falha ao salvar atendimento:', e);
      notify(describeError(e));
    }
  },
  async remove(id) {
    await ready;
    if (!uid || !id) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'sessions', String(id)));
    } catch (e) {
      console.warn('Falha ao remover atendimento:', e);
    }
  },
};

onAuthStateChanged(auth, async (user) => {
  if (!user) return; // auth-guard.js cuida do redirecionamento
  uid = user.uid;

  const saved = [];
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'sessions'));
    snap.forEach((d) => saved.push(d.data()));
    // Mais recente primeiro (id = Date.now()).
    saved.sort((a, b) => Number(b.id) - Number(a.id));
  } catch (e) {
    console.error('Falha ao carregar atendimentos:', e);
    notify(describeError(e));
  }

  resolveReady();

  // Entrega os atendimentos salvos para o app montar a barra lateral.
  if (window.app && typeof window.app.hydrate === 'function') {
    window.app.hydrate(saved);
  } else {
    // app ainda nao pronto: guarda para ele consumir no init.
    window.__savedSessions = saved;
  }
});

/* ══════════════════════════════════════════
   firebase-init.js
   Inicializa o Firebase (Auth + Firestore) buscando a
   configuracao no backend (/api/firebase-config), que por sua
   vez le os valores do arquivo .env. Assim nenhuma chave fica
   escrita no codigo versionado.

   Este modulo usa top-level await: quem importar `auth`/`db`
   ja recebe instancias prontas.
══════════════════════════════════════════ */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

async function loadConfig() {
  const res = await fetch('/api/firebase-config');
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Falha ao carregar a configuracao do Firebase.');
  }
  return res.json();
}

export const firebaseConfig = await loadConfig();
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

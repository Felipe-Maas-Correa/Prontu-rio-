/* ══════════════════════════════════════════
   login.js — login e cadastro (email/senha)
══════════════════════════════════════════ */

import { auth, db } from './firebase-init.js';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  doc, getDoc, setDoc, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = (id) => document.getElementById(id);

let mode = 'login'; // 'login' | 'signup'

const tabLogin   = $('tabLogin');
const tabSignup  = $('tabSignup');
const nameField  = $('nameField');
const submitBtn  = $('submitBtn');
const msg        = $('msg');

function setMode(next) {
  mode = next;
  const signup = mode === 'signup';
  tabLogin.classList.toggle('active', !signup);
  tabSignup.classList.toggle('active', signup);
  nameField.style.display = signup ? 'block' : 'none';
  submitBtn.textContent = signup ? 'Criar conta' : 'Entrar';
  showMsg('');
}

function showMsg(text, type = '') {
  msg.textContent = text;
  msg.className = 'msg' + (type ? ' ' + type : '');
}

function friendlyError(code) {
  const map = {
    'auth/invalid-email': 'Email inválido.',
    'auth/missing-password': 'Informe a senha.',
    'auth/weak-password': 'A senha precisa ter no mínimo 6 caracteres.',
    'auth/email-already-in-use': 'Este email já está cadastrado.',
    'auth/invalid-credential': 'Email ou senha incorretos.',
    'auth/user-not-found': 'Usuário não encontrado.',
    'auth/wrong-password': 'Senha incorreta.',
    'auth/too-many-requests': 'Muitas tentativas. Tente novamente mais tarde.',
    'auth/network-request-failed': 'Falha de rede. Verifique sua conexão.',
  };
  return map[code] || ('Erro: ' + code);
}

tabLogin.onclick  = () => setMode('login');
tabSignup.onclick = () => setMode('signup');

// Se ja estiver logado, vai direto para o app.
onAuthStateChanged(auth, (user) => {
  if (user) window.location.replace('index.html');
});

$('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email    = $('email').value.trim();
  const password = $('password').value;
  const name     = $('displayName').value.trim();

  submitBtn.disabled = true;
  showMsg(mode === 'signup' ? 'Criando conta...' : 'Entrando...');

  try {
    if (mode === 'signup') {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      if (name) await updateProfile(cred.user, { displayName: name });

      // Cria o documento de perfil. Todo novo usuario entra como 'user'.
      // As Security Rules impedem que o proprio usuario se promova a admin.
      await setDoc(doc(db, 'users', cred.user.uid), {
        email,
        displayName: name || '',
        role: 'user',
        createdAt: serverTimestamp(),
      });
      showMsg('Conta criada com sucesso!', 'ok');
    } else {
      const cred = await signInWithEmailAndPassword(auth, email, password);

      // Garante que exista um documento de perfil (caso a conta seja antiga).
      const ref = doc(db, 'users', cred.user.uid);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          email: cred.user.email || email,
          displayName: cred.user.displayName || '',
          role: 'user',
          createdAt: serverTimestamp(),
        });
      }
      showMsg('Acesso liberado!', 'ok');
    }
    window.location.replace('index.html');
  } catch (err) {
    showMsg(friendlyError(err.code || err.message), 'error');
    submitBtn.disabled = false;
  }
});

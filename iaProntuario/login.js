/* ══════════════════════════════════════════
   login.js — apenas login (email/senha)
   O cadastro de novos usuarios e feito pelo administrador,
   no painel admin (admin.html). Nao ha auto-cadastro.
══════════════════════════════════════════ */

import { auth } from './firebase-init.js';
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';

const $ = (id) => document.getElementById(id);

const submitBtn = $('submitBtn');
const msg       = $('msg');

function showMsg(text, type = '') {
  msg.textContent = text;
  msg.className = 'msg' + (type ? ' ' + type : '');
}

function friendlyError(code) {
  const map = {
    'auth/invalid-email': 'Email inválido.',
    'auth/missing-password': 'Informe a senha.',
    'auth/invalid-credential': 'Email ou senha incorretos.',
    'auth/user-not-found': 'Usuário não encontrado. Peça a um administrador para criar seu acesso.',
    'auth/wrong-password': 'Senha incorreta.',
    'auth/too-many-requests': 'Muitas tentativas. Tente novamente mais tarde.',
    'auth/network-request-failed': 'Falha de rede. Verifique sua conexão.',
  };
  return map[code] || ('Erro: ' + code);
}

// Se ja estiver logado, vai direto para o app.
onAuthStateChanged(auth, (user) => {
  if (user) window.location.replace('index.html');
});

$('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email    = $('email').value.trim();
  const password = $('password').value;

  submitBtn.disabled = true;
  showMsg('Entrando...');

  try {
    await signInWithEmailAndPassword(auth, email, password);
    showMsg('Acesso liberado!', 'ok');
    window.location.replace('index.html');
  } catch (err) {
    showMsg(friendlyError(err.code || err.message), 'error');
    submitBtn.disabled = false;
  }
});

# Integração com Firebase — Login + Usuários + Admin

Sistema de autenticação (email/senha) com papéis **usuário** e **administrador**,
usando **Firebase Authentication** + **Cloud Firestore**. As chaves ficam no `.env`
(o backend Python as entrega ao frontend), portanto nada de credencial vai para o GitHub.

## Visão geral dos arquivos

| Arquivo | Função |
|---------|--------|
| `.env` | Credenciais do Firebase (NÃO vai para o git) |
| `.env.example` | Modelo do `.env` (vai para o git, sem segredos) |
| `iaProntuario/firebase-init.js` | Inicializa o Firebase buscando a config em `/api/firebase-config` |
| `iaProntuario/login.html` + `login.js` | Tela de login e cadastro |
| `iaProntuario/auth-guard.js` | Protege o `index.html` e mostra usuário/logout |
| `iaProntuario/admin.html` + `admin.js` | Painel para gerenciar papéis dos usuários |
| `firestore.rules` | Regras de segurança (impede usuário virar admin sozinho) |
| `ia_backend.py` | Lê o `.env` e expõe `/api/firebase-config` |

---

## Passo 1 — Ativar o Authentication

1. No [Firebase Console](https://console.firebase.google.com), abra o projeto **IA-Triagem**.
2. Menu lateral → **Build → Authentication** → **Get started**.
3. Aba **Sign-in method** → habilite **Email/Password** → **Save**.

## Passo 2 — Criar o banco Firestore

1. Menu lateral → **Build → Firestore Database** → **Create database**.
2. Escolha **Start in production mode** (as regras serão definidas no Passo 5).
3. Selecione a região (ex.: `southamerica-east1`) → **Enable**.

## Passo 3 — Registrar o app Web e pegar a config

1. Engrenagem (⚙️) ao lado de "Visão geral do projeto" → **Configurações do projeto**.
2. Em **Seus apps**, clique no ícone **`</>`** (Web). Dê um apelido (ex.: `clinicai-web`) → **Registrar app**.
3. O console mostra um objeto `firebaseConfig` com: `apiKey`, `authDomain`, `projectId`,
   `storageBucket`, `messagingSenderId`, `appId`.

## Passo 4 — Preencher o `.env`

Abra o arquivo **`.env`** (na raiz do projeto) e cole os valores do Passo 3:

```env
FIREBASE_API_KEY=AIza...                       (apiKey)
FIREBASE_AUTH_DOMAIN=ia-triagem.firebaseapp.com (authDomain)
FIREBASE_PROJECT_ID=ia-triagem                  (projectId)
FIREBASE_STORAGE_BUCKET=ia-triagem.appspot.com  (storageBucket)
FIREBASE_MESSAGING_SENDER_ID=123456789          (messagingSenderId)
FIREBASE_APP_ID=1:123...:web:abc...             (appId)
```

> Reinicie o backend (`python ia_backend.py`) depois de editar o `.env`.

## Passo 5 — Publicar as regras de segurança

1. **Firestore Database → aba Regras**.
2. Apague o conteúdo e cole **todo** o arquivo [`firestore.rules`](firestore.rules).
3. **Publicar**.

## Passo 6 — Subir e testar

```powershell
python ia_backend.py
```

Acesse **http://127.0.0.1:8000/login.html**:

- **Criar conta** → você entra automaticamente como **usuário comum**.
- Ao acessar o app (`index.html`), aparece um crachá no canto superior direito com seu
  nome e o botão **Sair**. Sem login, o app redireciona para a tela de acesso.

## Passo 7 — Definir o primeiro administrador

Como ninguém é admin no início, promova sua conta manualmente:

1. **Firestore Database → Data** → coleção **`users`**.
2. Abra o documento com o seu `uid` (o email aparece no campo `email`).
3. Edite o campo **`role`**: troque `user` por **`admin`** → salvar.
4. Recarregue o app: agora aparece o link **Painel admin**, onde você pode
   promover/rebaixar os demais usuários pela interface.

---

## Como funciona a segurança dos papéis

- Todo cadastro cria `users/{uid}` com `role: 'user'` — as regras **proíbem** criar já como admin.
- Um usuário comum pode editar o próprio perfil, **mas não o próprio `role`**.
- Apenas **admins** podem alterar o papel de qualquer usuário (validado nas regras, não só na tela).
- O endpoint `/api/firebase-config` só devolve a config pública do Web SDK (não há segredo ali).

## Observação

O `apiKey` do Firebase Web **não é um segredo** — ele identifica o projeto e é normal
ficar visível no navegador. A segurança real vem do **Authentication** + **Security Rules**.
Mantê-lo no `.env` é apenas boa prática para não fixar valores no código versionado.

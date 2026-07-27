/* ══════════════════════════════════════════
   MedTriagem — app.js
   Lógica principal da aplicação
══════════════════════════════════════════ */

const app = (() => {

  /* ─── Estado ─── */
  let sessions    = [];
  let currentId   = null;
  let chatHistory = [];
  let isLoading   = false;
  let sidebarOpen = true;
  let drawerOpen  = false;
  let prontuarioData = null;

  /* ─── Refs DOM ─── */
  const $ = id => document.getElementById(id);

  /* ─── Seguranca: escapa texto antes de inserir via innerHTML ─── */
  const esc = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  /* ─── Init ─── */
  function init() {
    newSession(false);
    // Os atendimentos podem ja ter sido carregados pelo sessions-store.js.
    if (window.__savedSessions) {
      hydrate(window.__savedSessions);
      window.__savedSessions = null;
    }
  }

  /* ─── Persistencia por conta (Firestore via sessions-store.js) ─── */
  function _persist(session) {
    if (session && window.SessionStore) window.SessionStore.save(session);
  }

  // Nomes genericos que NAO devem sobrescrever um nome ja identificado.
  function _isPlaceholderName(name) {
    if (!name) return true;
    return /^(paciente|n[aã]o identificado|n\/?i|n\/?d|sem nome)$/i.test(String(name).trim());
  }

  // Adiciona os atendimentos salvos da conta na barra lateral, mantendo o
  // atendimento novo (vazio) ativo. Ao recarregar, a tela inicial e sempre a
  // de "Novo atendimento"; as conversas salvas ficam listadas para abrir.
  function hydrate(saved) {
    if (!saved || !saved.length) return;
    const current = sessions.find(s => s.id === currentId);
    sessions = current ? [current, ...saved] : [...saved];
    _renderSidebar();
    if (!current) newSession(false);
  }

  /* ─── API Key (stubs — chave já embutida no gemini.js) ─── */
  function saveApiKey()    {}
  function reopenApiModal() {}

  /* ─── Sessões ─── */
  function newSession(showWelcome = true) {
    const id = Date.now().toString();
    const session = {
      id,
      name: 'Novo atendimento',
      urgency: '',
      time: _timeNow(),
      history: [],
      prontuario: null,
    };
    sessions.unshift(session);
    currentId  = id;
    chatHistory = [];
    prontuarioData = null;

    $('messagesList').innerHTML = '';
    $('messagesList').classList.remove('visible');
    $('welcomeScreen').style.display = '';
    $('topbarTitle').textContent = 'MedTriagem';
    $('patientName').value = '';
    $('urgencySelect').value = '';
    $('btnGenerate').disabled = true;
    $('btnOpenProntuario').style.display = 'none';
    $('prontuarioContent').style.display = 'none';
    $('drawerEmpty').style.display = '';

    _renderSidebar();
    if (showWelcome) closeDrawer();
  }

  function selectSession(id) {
    const session = sessions.find(s => s.id === id);
    if (!session) return;

    currentId      = id;
    chatHistory    = [...session.history];
    prontuarioData = session.prontuario;

    $('messagesList').innerHTML = '';
    if (chatHistory.length) {
      $('welcomeScreen').style.display = 'none';
      $('messagesList').classList.add('visible');
      chatHistory.forEach(m => _appendBubble(m.role, m.text, false));
    } else {
      $('welcomeScreen').style.display = '';
      $('messagesList').classList.remove('visible');
    }

    $('patientName').value   = session.patientName || '';
    $('urgencySelect').value = session.urgency || '';
    $('topbarTitle').textContent = session.patientName || 'MedTriagem';
    $('btnGenerate').disabled = chatHistory.length === 0;

    if (prontuarioData) {
      _renderProntuarioContent(prontuarioData);
      $('btnOpenProntuario').style.display = '';
    } else {
      $('prontuarioContent').style.display = 'none';
      $('drawerEmpty').style.display = '';
      $('btnOpenProntuario').style.display = 'none';
    }

    _renderSidebar();
    closeDrawer();
  }

  function _getSession() {
    return sessions.find(s => s.id === currentId);
  }

  /* ─── Sidebar ─── */
  function toggleSidebar() {
    sidebarOpen = !sidebarOpen;
    $('sidebar').classList.toggle('collapsed', !sidebarOpen);
    if (window.innerWidth <= 700) {
      $('sidebar').classList.toggle('open', sidebarOpen);
    }
  }

  function _renderSidebar() {
    const list = $('sessionList');
    list.innerHTML = '';

    if (!sessions.length) {
      list.innerHTML = '<div style="padding:16px;font-size:12px;color:var(--text-muted);text-align:center">Nenhum atendimento</div>';
      return;
    }

    sessions.forEach(s => {
      const btn = document.createElement('button');
      btn.className = `session-item${s.id === currentId ? ' active' : ''}`;
      btn.onclick = () => selectSession(s.id);

      const urgClass = s.urgency ? s.urgency.toLowerCase() : 'default';
      btn.innerHTML = `
        <span class="session-dot ${esc(urgClass)}"></span>
        <span class="session-name">${esc(s.name)}</span>
        <span class="session-time">${esc(s.time)}</span>
      `;
      list.appendChild(btn);
    });
  }

  /* ─── Patient ─── */
  function updatePatient(name) {
    const session = _getSession();
    if (session) session.patientName = name;
    $('topbarTitle').textContent = name || 'MedTriagem';
    if (session && name) session.name = name;
    _renderSidebar();
  }

  /* ─── Chat ─── */
  function handleKey(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  function resizeTextarea(el) {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 160) + 'px';
  }

  function insertSuggestion(text) {
    $('msgInput').value = text;
    resizeTextarea($('msgInput'));
    $('msgInput').focus();
  }

  async function sendMessage() {
    if (isLoading) return;

    const input = $('msgInput');
    const text  = input.value.trim();
    if (!text) return;

    $('welcomeScreen').style.display = 'none';
    $('messagesList').classList.add('visible');

    input.value = '';
    input.style.height = 'auto';
    chatHistory.push({ role: 'user', text });
    _appendBubble('user', text);

    const session = _getSession();
    if (session) {
      session.history = [...chatHistory];
      if (!session.patientName && !$('patientName').value) {
        session.name = text.substring(0, 32) + (text.length > 32 ? '…' : '');
      }
    }

    $('btnGenerate').disabled = false;
    _renderSidebar();

    isLoading = true;
    _setInputState(false);
    const typingId = _appendTyping();

    try {
      let bubble = null;
      const reply = await GeminiService.sendTriageMessage(chatHistory, (partial) => {
        // Primeiro pedaco: remove o "digitando..." e cria a bolha da IA.
        if (!bubble) { _removeTyping(typingId); bubble = _appendAiBubble(); }
        bubble.innerHTML = _formatText(partial);
        _scrollToBottom();
      });
      // Caso nao tenha vindo nenhum pedaco (resposta vazia), garante a bolha.
      if (!bubble) { _removeTyping(typingId); _appendBubble('ai', reply); }
      chatHistory.push({ role: 'ai', text: reply });
      if (session) session.history = [...chatHistory];
    } catch (err) {
      _removeTyping(typingId);
      _appendBubble('ai', `⚠️ Erro: ${err.message}`);
    } finally {
      isLoading = false;
      _setInputState(true);
      _persist(session);
    }
  }

  function _appendBubble(role, text, scroll = true) {
    const list = $('messagesList');
    const row  = document.createElement('div');
    row.className = `msg-row ${role === 'user' ? 'user' : 'ai'}`;

    const avatarHtml = role === 'user'
      ? `<div class="msg-avatar user-av">ENF</div>`
      : `<div class="msg-avatar ai-av">
           <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
             <path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z"/>
           </svg>
         </div>`;

    row.innerHTML = `
      ${avatarHtml}
      <div class="msg-body">
        <div class="msg-bubble">${_formatText(text)}</div>
      </div>`;

    list.appendChild(row);
    if (scroll) _scrollToBottom();
  }

  // Formata texto: escapa HTML, aplica **negrito** e quebras de linha.
  function _formatText(text) {
    return String(text ?? '')
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br>');
  }

  // Cria uma bolha de IA vazia e retorna o elemento .msg-bubble, para ser
  // preenchido em tempo real durante o streaming.
  function _appendAiBubble() {
    const list = $('messagesList');
    const row  = document.createElement('div');
    row.className = 'msg-row ai';
    row.innerHTML = `
      <div class="msg-avatar ai-av">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z"/>
        </svg>
      </div>
      <div class="msg-body"><div class="msg-bubble"></div></div>`;
    list.appendChild(row);
    _scrollToBottom();
    return row.querySelector('.msg-bubble');
  }

  function _appendTyping() {
    const id   = 'typing-' + Date.now();
    const list = $('messagesList');
    const row  = document.createElement('div');
    row.id        = id;
    row.className = 'msg-row ai';
    row.innerHTML = `
      <div class="msg-avatar ai-av">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z"/>
        </svg>
      </div>
      <div class="msg-body">
        <div class="msg-bubble">
          <div class="typing-bubble"><span></span><span></span><span></span></div>
        </div>
      </div>`;
    list.appendChild(row);
    _scrollToBottom();
    return id;
  }

  function _removeTyping(id) {
    const el = $(id);
    if (el) el.remove();
  }

  function _scrollToBottom() {
    const wrap = $('messagesWrap');
    wrap.scrollTop = wrap.scrollHeight;
  }

  function _setInputState(enabled) {
    $('btnSend').disabled     = !enabled;
    $('msgInput').disabled    = !enabled;
    $('btnGenerate').disabled = !enabled;
  }

  /* ─── Gerar Prontuário ─── */
  async function generateProntuario() {
    if (isLoading || !chatHistory.length) return;

    openDrawer();
    $('drawerEmpty').style.display = 'none';
    $('prontuarioContent').style.display = 'block';
    $('prontuarioContent').innerHTML = _shimmerHTML();

    const patientName   = $('patientName').value.trim();
    const forcedUrgency = $('urgencySelect').value;

    isLoading = true;
    _setInputState(false);

    try {
      const data = await GeminiService.generateProntuario(patientName, chatHistory, forcedUrgency);
      prontuarioData = data;

      const session = _getSession();
      if (session) {
        session.prontuario = data;
        session.urgency    = data.urgencia || '';
        if (patientName) {
          session.name = patientName;
        } else if (!_isPlaceholderName(data.paciente)) {
          // A IA extraiu um nome real da conversa: usa na sessao, no topo
          // e no campo de nome (sem sobrescrever por "Nao identificado").
          session.name = data.paciente;
          session.patientName = data.paciente;
          $('patientName').value = data.paciente;
          $('topbarTitle').textContent = data.paciente;
        }
      }
      _persist(session);

      _renderProntuarioContent(data);
      $('btnOpenProntuario').style.display = '';
      _renderSidebar();

    } catch (err) {
      $('prontuarioContent').innerHTML = `
        <div class="alert-strip" style="margin-top:20px">
          ⚠️ ${esc(err.message)}
        </div>`;
    } finally {
      isLoading = false;
      _setInputState(true);
    }
  }

  function _shimmerHTML() {
    const widths = [100, 70, 90, 55, 80, 65, 95, 50, 75, 85];
    return widths.map(w => `<div class="shimmer-block" style="width:${w}%"></div>`).join('');
  }

  function _urgClass(u = '') {
    const map = { VERMELHO:'vermelho', LARANJA:'laranja', AMARELO:'amarelo', VERDE:'verde', AZUL:'azul' };
    return map[u.toUpperCase()] || 'azul';
  }

  function _renderProntuarioContent(d) {
    const urg = _urgClass(d.urgencia);
    const sv  = d.sinaisVitais || {};

    const vitals = [
      { label: 'Pressão Arterial',    value: sv.pa   || 'N/I' },
      { label: 'Freq. Cardíaca',      value: sv.fc   || 'N/I' },
      { label: 'Freq. Respiratória',  value: sv.fr   || 'N/I' },
      { label: 'Temperatura',         value: sv.temp || 'N/I' },
      { label: 'SpO₂',                value: sv.spo2 || 'N/I' },
      { label: 'Escala de Dor',       value: sv.dor  ? `${sv.dor}/10` : 'N/I' },
    ];

    const chipsHtml = (arr, cls = '') =>
      (arr || []).map(s => `<span class="chip ${esc(cls)}">${esc(s)}</span>`).join('');

    const hipHtml = (arr) =>
      (arr || []).map((h, i) => `
        <div class="hyp-item">
          <div class="hyp-rank">${i + 1}</div>
          <div class="hyp-body">
            <div class="hyp-name">${esc(h.diagnostico)}</div>
            <div class="hyp-reason">${esc(h.justificativa)}</div>
          </div>
          <div class="hyp-prob">${esc((h.probabilidade || '').toUpperCase())}</div>
        </div>`).join('');

    const examsHtml = (arr) =>
      (arr || []).map(e => `
        <div class="exam-row">
          <span class="exam-name">${esc(e.exame)}</span>
          <span class="exam-reason">${esc(e.justificativa)}</span>
        </div>`).join('');

    const vitalsHtml = vitals.map(v => `
      <div class="vital-card">
        <div class="vital-label">${esc(v.label)}</div>
        <div class="vital-value">${esc(v.value)}</div>
      </div>`).join('');

    const html = `
      <div class="pront-doc">
        <div class="pront-top">
          <div>
            <div class="pront-patient">${esc(d.paciente || 'Paciente')}</div>
            <div class="pront-datetime">${esc(d.dataHora)}</div>
          </div>
          <div class="urgency-pill ${esc(urg)}">${esc(d.urgencia || 'N/A')}</div>
        </div>

        ${d.urgenciaMotivo ? `
        <div style="margin-bottom:16px;font-size:13px;color:var(--text-muted);font-style:italic">
          ${esc(d.urgenciaMotivo)}
        </div>` : ''}

        <div class="vital-grid">${vitalsHtml}</div>

        ${_section('<svg class="section-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z"/></svg>', 'Queixa Principal', `<p>${esc(d.queixaPrincipal || '—')}</p>`)}
        ${_section('<svg class="section-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>', 'Histórico da Doença Atual', `<p>${esc(d.historicoDoenca || '—')}</p>`)}

        ${(d.sintomasPrincipais?.length || d.sintomasSecundarios?.length) ? _section('<svg class="section-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 15.803 7.5 7.5 0 0015.803 15.803z"/></svg>', 'Sintomas Identificados', `
          ${d.sintomasPrincipais?.length ? `<p style="margin-bottom:8px"><strong>Principais:</strong></p><div class="chip-row" style="margin-bottom:12px">${chipsHtml(d.sintomasPrincipais, 'danger')}</div>` : ''}
          ${d.sintomasSecundarios?.length ? `<p style="margin-bottom:8px"><strong>Secundários:</strong></p><div class="chip-row">${chipsHtml(d.sintomasSecundarios, 'warn')}</div>` : ''}
        `) : ''}

        ${_section('<svg class="section-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M2.25 21h19.5m-18-18v18m10.5-18v18m6-13.5V21M6.75 6.75h.75m-.75 3h.75m-.75 3h.75m3-6h.75m-.75 3h.75m-.75 3h.75M6.75 21v-3.375c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21M3 3h12m-.75 4.5H21m-3.75 3.75h.008v.008h-.008v-.008zm0 3h.008v.008h-.008v-.008zm0 3h.008v.008h-.008v-.008z"/></svg>', 'Histórico Médico', `<p>${esc(d.historicoMedico || 'Sem informações relevantes relatadas.')}</p>`)}
        ${d.hipoteses?.length       ? _section('<svg class="section-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M9.75 3.104v5.714a2.25 2.25 0 01-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 014.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0112 15a9.065 9.065 0 00-6.23-.693L5 14.5m14.8.8l1.402 1.402c1.232 1.232.65 3.318-1.067 3.611A48.309 48.309 0 0112 21c-2.773 0-5.491-.235-8.135-.687-1.718-.293-2.3-2.379-1.067-3.61L5 14.5"/></svg>', 'Hipóteses Diagnósticas',  `<div class="hyp-list">${hipHtml(d.hipoteses)}</div>`) : ''}
        ${d.examesSugeridos?.length ? _section('<svg class="section-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M9.75 3.104v5.714a2.25 2.25 0 01-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 014.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0112 15a9.065 9.065 0 00-6.23-.693L5 14.5m14.8.8l1.402 1.402c1.232 1.232.65 3.318-1.067 3.611A48.309 48.309 0 0112 21c-2.773 0-5.491-.235-8.135-.687-1.718-.293-2.3-2.379-1.067-3.61L5 14.5"/></svg>', 'Exames Sugeridos',        `<div>${examsHtml(d.examesSugeridos)}</div>`) : ''}
        ${_section('<svg class="section-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>', 'Conduta Inicial Sugerida', `<p>${esc(d.condutaSugerida || '—')}</p>`)}
        ${d.alertas ? _section('<svg class="section-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"/></svg>', 'Alertas e Sinais de Alarme', `<div class="alert-strip">${esc(d.alertas)}</div>`) : ''}

        <div class="pront-footer">
          Documento gerado por IA — MedTriagem<br>
          O diagnóstico final é responsabilidade exclusiva do médico assistente.
        </div>
      </div>`;

    $('prontuarioContent').style.display = 'block';
    $('prontuarioContent').innerHTML = html;
    $('drawerEmpty').style.display = 'none';
  }

  function _section(icon, title, bodyHtml) {
    return `
      <div class="pront-section">
        <div class="pront-section-head">
          ${icon}<span class="section-title">${title}</span>
        </div>
        <div class="pront-section-body">${bodyHtml}</div>
      </div>`;
  }

  /* ─── Drawer ─── */
  function openDrawer() {
    drawerOpen = true;
    $('prontuarioDrawer').classList.add('open');
    $('drawerBackdrop').classList.add('open');
  }

  function closeDrawer() {
    drawerOpen = false;
    $('prontuarioDrawer').classList.remove('open');
    $('drawerBackdrop').classList.remove('open');
  }

  /* ─── Copiar prontuário ─── */
  function copyProntuario() {
    const content = $('prontuarioContent').innerText;
    if (!content.trim()) return;
    navigator.clipboard.writeText(content).then(() => {
      const copyBtn = document.querySelectorAll('.drawer-actions .icon-btn')[1];
      if (copyBtn) {
        copyBtn.style.color = 'var(--accent)';
        setTimeout(() => copyBtn.style.color = '', 2000);
      }
    });
  }

  /* ─── Helpers ─── */
  function _timeNow() {
    return new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  /* ─── Expose ─── */
  return {
    init,
    hydrate,
    saveApiKey,
    reopenApiModal,
    newSession,
    selectSession,
    updatePatient,
    handleKey,
    resizeTextarea,
    insertSuggestion,
    sendMessage,
    generateProntuario,
    openDrawer,
    closeDrawer,
    toggleSidebar,
    copyProntuario,
  };

})();

// Disponibiliza para os modulos (sessions-store.js) e handlers inline.
window.app = app;

document.addEventListener('DOMContentLoaded', () => app.init());
const GeminiService = (() => {
  const API_BASE = 'http://127.0.0.1:8000/api';

  function setApiKey() {}

  function hasKey() {
    return true;
  }

  async function _post(path, payload) {
    const response = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `Erro HTTP ${response.status}`);
    }
    return data;
  }

  async function sendTriageMessage(history, onDelta) {
    const response = await fetch(`${API_BASE}/triage-message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ history }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Erro HTTP ${response.status}`);
    }

    // Resposta em streaming (texto puro): le os pedacos conforme chegam.
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let full = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      full += decoder.decode(value, { stream: true });
      if (onDelta) onDelta(full);
    }
    full += decoder.decode();
    if (onDelta) onDelta(full);
    return full.trim();
  }

  async function generateProntuario(patientName, history, forcedUrgency = '') {
    const data = await _post('/generate-prontuario', {
      patientName,
      history,
      forcedUrgency,
    });
    return data.prontuario;
  }

  return { setApiKey, hasKey, sendTriageMessage, generateProntuario };
})();

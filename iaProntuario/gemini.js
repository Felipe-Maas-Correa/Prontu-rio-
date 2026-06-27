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

  async function sendTriageMessage(history) {
    const data = await _post('/triage-message', { history });
    return data.reply;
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

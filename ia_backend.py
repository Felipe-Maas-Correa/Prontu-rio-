from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any


BASE_DIR = Path(__file__).resolve().parent


def load_env(path: Path) -> None:
    """Carrega variaveis de um arquivo .env para os.environ (parser simples,
    sem dependencias externas). Variaveis ja definidas no ambiente tem
    prioridade e nao sao sobrescritas."""
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


load_env(BASE_DIR / ".env")


def get_firebase_config() -> dict[str, str]:
    """Monta a configuracao publica do Firebase Web a partir do .env.
    Estes valores NAO sao segredos (ficam visiveis no cliente), mas mante-los
    no .env evita escreve-los no codigo versionado."""
    return {
        "apiKey": os.environ.get("FIREBASE_API_KEY", ""),
        "authDomain": os.environ.get("FIREBASE_AUTH_DOMAIN", ""),
        "projectId": os.environ.get("FIREBASE_PROJECT_ID", ""),
        "storageBucket": os.environ.get("FIREBASE_STORAGE_BUCKET", ""),
        "messagingSenderId": os.environ.get("FIREBASE_MESSAGING_SENDER_ID", ""),
        "appId": os.environ.get("FIREBASE_APP_ID", ""),
    }

DATA_DIR = BASE_DIR / "validation_data_chatbot.csv"
STATIC_DIR = BASE_DIR / "iaProntuario"
CHROMA_DIR = DATA_DIR / "chroma_db"
COLLECTION_NAME = "casos_clinicos_biobertpt_pt"
EMBEDDING_MODEL_NAME = "pucpr/biobertpt-clin"
OLLAMA_URL = "http://127.0.0.1:11434/api/chat"
OLLAMA_MODEL = "mistral"
# Origens autorizadas a chamar a API (a interface e servida pelo proprio
# backend, entao apenas o localhost precisa de acesso). Evita que outros
# sites abertos no navegador chamem a API local e vazem dados de triagem.
ALLOWED_ORIGINS = {
    "http://127.0.0.1:8000",
    "http://localhost:8000",
}
TOP_K = 3
FETCH_K = 10
BATCH_SIZE = 8

# ---------------------------------------------------------------------------
# Configuracao de hardware — ajuste conforme sua maquina
# ---------------------------------------------------------------------------
import multiprocessing as _mp
# Numero de threads de CPU para inferencia (usa todos os nucleos logicos)
CPU_THREADS = _mp.cpu_count()
# Numero de layers do modelo carregadas na GPU (35 = modelo inteiro no Mistral 7B)
# Com 6GB VRAM o Mistral 7B quantizado (Q4) cabe quase todo na GPU
GPU_LAYERS = 35
# Tamanho do contexto — maior = mais RAM/VRAM usada
NUM_CTX = 4096
# Tamanho do batch de prompt (potencias de 2; 512 e seguro com 6GB VRAM)
NUM_BATCH = 512
# Mantem o modelo carregado na VRAM entre as requisicoes. Sem isso, o Ollama
# descarrega o modelo apos ~5 min ocioso e recarregar custa ~7s a cada uso.
# -1 (inteiro) = nunca descarrega; tambem aceita duracao como "24h" ou "30m".
KEEP_ALIVE = -1

MANCHESTER_REFERENCE = """\
Classificacao de Manchester:
- Vermelha: risco imediato de vida, atendimento imediato.
- Laranja: muito urgente, alto risco de deterioracao rapida.
- Amarela: urgente, precisa de avaliacao medica em curto prazo.
- Verde: pouca urgencia, paciente estavel sem sinais de gravidade imediata.
- Azul: nao urgente, quadro de baixa complexidade e sem sinais de alarme.

Sinais de alerta que aumentam prioridade:
- dor toracica intensa ou dor no peito com sudorese, nausea, irradiacao ou falta de ar
- falta de ar importante, cianose ou saturacao baixa
- rebaixamento de consciencia, confusao mental ou convulsao
- deficit neurologico focal, fala arrastada ou suspeita de AVC
- sangramento importante, choque, hipotensao ou sinais de sepse
- febre alta persistente com toxemia, rigidez de nuca ou dor intensa fora de proporcao
"""

_embedding_components: dict[str, Any] | None = None
_collection: Any | None = None


def clean_text(text: Any) -> str:
    if text is None:
        return ""
    text = str(text).replace("\n", " ").replace("\r", " ")
    return re.sub(r"\s+", " ", text).strip()


def require_package(module_name: str, pip_name: str | None = None) -> Any:
    import importlib

    try:
        return importlib.import_module(module_name)
    except ImportError as exc:
        package_label = pip_name or module_name
        raise RuntimeError(f"Pacote ausente: instale com `pip install {package_label}`.") from exc


def get_embedding_components() -> dict[str, Any]:
    global _embedding_components
    if _embedding_components is not None:
        return _embedding_components

    torch = require_package("torch")
    transformers = require_package("transformers")

    tokenizer = transformers.AutoTokenizer.from_pretrained(EMBEDDING_MODEL_NAME)
    model = transformers.AutoModel.from_pretrained(EMBEDDING_MODEL_NAME)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model.to(device)
    model.eval()

    _embedding_components = {
        "torch": torch,
        "tokenizer": tokenizer,
        "model": model,
        "device": device,
    }
    return _embedding_components


def embed_texts(texts: list[str]) -> list[list[float]]:
    components = get_embedding_components()
    torch = components["torch"]
    tokenizer = components["tokenizer"]
    model = components["model"]
    device = components["device"]

    embeddings: list[list[float]] = []
    with torch.inference_mode():
        for start in range(0, len(texts), BATCH_SIZE):
            batch = texts[start : start + BATCH_SIZE]
            encoded = tokenizer(
                batch,
                return_tensors="pt",
                truncation=True,
                padding=True,
                max_length=512,
            )
            encoded = {key: value.to(device) for key, value in encoded.items()}
            outputs = model(**encoded)
            hidden = outputs.last_hidden_state
            mask = encoded["attention_mask"].unsqueeze(-1).float()
            pooled = (hidden * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)
            normalized = torch.nn.functional.normalize(pooled, p=2, dim=1)
            embeddings.extend(normalized.cpu().tolist())
    return embeddings


def get_chroma_collection() -> Any:
    global _collection
    if _collection is not None:
        return _collection

    chromadb = require_package("chromadb")
    client = chromadb.PersistentClient(path=str(CHROMA_DIR))
    _collection = client.get_or_create_collection(name=COLLECTION_NAME)
    return _collection


def collection_count() -> int:
    collection = get_chroma_collection()
    data = collection.get(include=[])
    return len(data.get("ids", []))


def extract_keywords_for_rerank(text: str) -> list[str]:
    low = text.lower()
    critical_terms = [
        "dor toracica",
        "dor torácica",
        "dor no peito",
        "peito",
        "irradia",
        "braco esquerdo",
        "braço esquerdo",
        "mandibula",
        "mandíbula",
        "sudorese",
        "falta de ar",
        "dispneia",
        "saturacao",
        "saturação",
        "spo2",
        "cianose",
        "confusao",
        "confusão",
        "inconsciencia",
        "inconsciência",
        "desmaio",
        "convulsao",
        "convulsão",
        "sangramento",
        "hemorragia",
        "hipotensao",
        "hipotensão",
        "febre alta",
        "rigidez de nuca",
        "avc",
        "fala arrastada",
        "forca no braço",
        "força no braço",
        "sepse",
    ]
    return [term for term in critical_terms if term in low]


def rerank_pairs_hybrid(query: str, pairs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    keywords = extract_keywords_for_rerank(query)
    if not keywords:
        return pairs

    def keyword_score(document: str) -> int:
        low = document.lower()
        return sum(1 for keyword in keywords if keyword in low)

    best = max(
        pairs,
        key=lambda item: (
            keyword_score(item["document"]),
            -float(item["distance"]) if item["distance"] is not None else float("-inf"),
        ),
    )
    return [best] + [item for item in pairs if item != best]


def search_similar_cases(query: str, top_k: int = TOP_K) -> list[dict[str, Any]]:
    cleaned = clean_text(query)
    if not cleaned:
        return []

    collection = get_chroma_collection()
    query_embedding = embed_texts([cleaned])[0]
    results = collection.query(query_embeddings=[query_embedding], n_results=max(FETCH_K, top_k))

    documents = results.get("documents", [[]])[0]
    distances = results.get("distances", [[]])[0]
    ids = results.get("ids", [[]])[0]

    ranked = []
    for item_id, document, distance in zip(ids, documents, distances):
        distance_value = float(distance)
        ranked.append(
            {
                "id": item_id,
                "document": document,
                "distance": distance_value,
                "score": 1 / (1 + distance_value),
            }
        )

    ranked.sort(key=lambda item: item["distance"])
    return rerank_pairs_hybrid(cleaned, ranked)[:top_k]


def history_to_text(history: list[dict[str, Any]]) -> str:
    lines = []
    for item in history[-10:]:
        role = "ENFERMAGEM" if item.get("role") == "user" else "IA"
        lines.append(f"{role}: {clean_text(item.get('text', ''))}")
    return "\n".join(line for line in lines if line.strip())


def latest_user_text(history: list[dict[str, Any]]) -> str:
    for item in reversed(history):
        if item.get("role") == "user" and clean_text(item.get("text")):
            return clean_text(item.get("text"))
    return ""


def build_context_text(similar_cases: list[dict[str, Any]]) -> str:
    if not similar_cases:
        return "Nenhum caso similar recuperado."

    best = similar_cases[0]
    others = similar_cases[1:]
    text = (
        "CASO MAIS PROXIMO (referencia; pode ter sintomas diferentes):\n"
        f"- dist={best['distance']:.4f}, score={best['score']:.4f}\n"
        f"- {best['document']}\n\n"
        "OUTROS CASOS PROXIMOS (apoio secundario; podem conflitar):\n"
    )
    if not others:
        return text + "- nenhum\n"
    return text + "\n".join(
        f"- dist={item['distance']:.4f}, score={item['score']:.4f}\n  {item['document']}"
        for item in others
    )


def build_triage_messages(history: list[dict[str, Any]]) -> list[dict[str, str]]:
    symptoms = latest_user_text(history)
    similar_cases = search_similar_cases(symptoms, top_k=TOP_K)
    context_text = build_context_text(similar_cases)
    conversation = history_to_text(history)

    system_prompt = (
        "Voce e um assistente de apoio a triagem clinica hospitalar com foco educacional.\n\n"
        "RESPONDA OBRIGATORIAMENTE EM PORTUGUES DO BRASIL.\n"
        "NUNCA responda em ingles.\n\n"
        "TAREFA:\n"
        "- Auxiliar a equipe de enfermagem a coletar informacoes clinicas relevantes.\n"
        "- Identificar sinais de alarme e sugerir prioridade pelo Protocolo de Manchester quando houver dados suficientes.\n"
        "- Fazer no maximo 3 perguntas objetivas quando faltarem informacoes importantes.\n\n"
        "REGRAS DE SEGURANCA/CONSISTENCIA:\n"
        "- Nao invente sintomas, sinais vitais, historico ou exame fisico.\n"
        "- Os casos similares servem apenas como contexto e podem conter sintomas diferentes.\n"
        "- A decisao deve ser baseada principalmente no novo caso e na conversa atual.\n"
        "- Se houver sinal de gravidade, priorize seguranca e atendimento imediato.\n\n"
        f"{MANCHESTER_REFERENCE}"
    )
    user_prompt = (
        "CONVERSA ATUAL:\n"
        f"{conversation}\n\n"
        "NOVO TRECHO/SINTOMAS MAIS RECENTES (fonte principal):\n"
        f"{symptoms}\n\n"
        "CASOS CLINICOS SIMILARES RECUPERADOS POR RAG:\n"
        f"{context_text}\n\n"
        "Responda como assistente de triagem. Seja conciso, indique sinais de alerta se existirem, "
        "e faca ate 3 perguntas clinicas objetivas para completar a triagem."
    )
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]


def build_prontuario_messages(
    patient_name: str,
    history: list[dict[str, Any]],
    forced_urgency: str = "",
) -> list[dict[str, str]]:
    symptoms = history_to_text(history)
    similar_cases = search_similar_cases(symptoms, top_k=TOP_K)
    context_text = build_context_text(similar_cases)
    now = datetime.now().strftime("%d/%m/%Y %H:%M")
    urgency_rule = (
        f"Urgencia definida manualmente pela interface: {forced_urgency}."
        if forced_urgency
        else "Classifique pela Manchester: VERMELHO, LARANJA, AMARELO, VERDE ou AZUL."
    )
    name_rule = (
        f'O nome do paciente e "{clean_text(patient_name)}". Use exatamente este nome no campo "paciente".'
        if clean_text(patient_name)
        else 'O nome do paciente NAO foi preenchido no campo. Extraia o nome da CONVERSA DE TRIAGEM '
             'quando estiver claramente mencionado (ex.: "Fulano de Tal, 30 anos") e use no campo '
             '"paciente". Se nenhum nome aparecer na conversa, use "Nao identificado".'
    )

    system_prompt = (
        "Voce e um assistente de apoio a prontuario clinico estruturado.\n"
        "Responda APENAS com JSON valido, sem markdown, sem comentarios fora do JSON.\n"
        "Use portugues do Brasil. Nao invente sinais, exames, historico ou valores ausentes.\n"
        "Use os casos similares apenas como apoio contextual, sem copiar sintomas que nao aparecam na conversa.\n\n"
        f"{MANCHESTER_REFERENCE}"
    )
    user_prompt = f"""\
DATA: {now}
{name_rule}
{urgency_rule}

CONVERSA DE TRIAGEM:
{symptoms}

CASOS CLINICOS SIMILARES RECUPERADOS POR RAG:
{context_text}

Gere exatamente este JSON:
{{
  "paciente": "{clean_text(patient_name) or "<nome do paciente da conversa ou Nao identificado>"}",
  "dataHora": "{now}",
  "urgencia": "VERMELHO|LARANJA|AMARELO|VERDE|AZUL",
  "urgenciaMotivo": "justificativa em 1 frase",
  "queixaPrincipal": "queixa em 1-2 frases",
  "historicoDoenca": "HDA objetiva com inicio, duracao, evolucao e associados quando informados",
  "sinaisVitais": {{ "pa":"N/I", "fc":"N/I", "fr":"N/I", "temp":"N/I", "spo2":"N/I", "dor":"N/I" }},
  "sintomasPrincipais": ["sintoma principal"],
  "sintomasSecundarios": ["sintoma secundario"],
  "historicoMedico": "comorbidades, medicamentos, alergias ou N/I",
  "hipoteses": [{{"diagnostico":"hipotese", "probabilidade":"alta|media|baixa", "justificativa":"motivo"}}],
  "examesSugeridos": [{{"exame":"exame", "justificativa":"motivo"}}],
  "condutaSugerida": "condutas iniciais seguras e coerentes com a prioridade",
  "alertas": "sinais de alarme, limites e incertezas"
}}
"""
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]


def build_ollama_payload(
    messages: list[dict[str, str]], temperature: float, max_tokens: int, stream: bool
) -> dict[str, Any]:
    return {
        "model": OLLAMA_MODEL,
        "messages": messages,
        "stream": stream,
        "keep_alive": KEEP_ALIVE,
        "options": {
            "temperature": temperature,
            "num_predict": max_tokens,
            # Hardware: usa GPU ao maximo, CPU como overflow
            "num_gpu": GPU_LAYERS,      # layers na VRAM (35 = modelo inteiro Mistral 7B Q4)
            "num_thread": CPU_THREADS,  # threads de CPU para layers que nao cabem na GPU
            "num_ctx": NUM_CTX,         # janela de contexto
            "num_batch": NUM_BATCH,     # batch size do prompt (velocidade de pre-fill)
            "f16_kv": True,             # KV cache em float16 (menos VRAM, mesma qualidade)
            "low_vram": False,          # False = prioriza velocidade sobre economia de VRAM
        },
    }


def open_ollama_request(payload: dict[str, Any]) -> Any:
    data = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        OLLAMA_URL,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    return urllib.request.urlopen(request, timeout=420)


def call_ollama(messages: list[dict[str, str]], temperature: float, max_tokens: int) -> str:
    payload = build_ollama_payload(messages, temperature, max_tokens, stream=False)
    try:
        with open_ollama_request(payload) as response:
            body = json.loads(response.read().decode("utf-8"))
    except urllib.error.URLError as exc:
        raise RuntimeError(
            "Nao foi possivel conectar ao Ollama. Confirme se o Ollama esta aberto "
            "e se o modelo foi baixado com `ollama pull mistral`."
        ) from exc

    content = body.get("message", {}).get("content", "")
    if not content:
        raise RuntimeError("O Ollama respondeu sem conteudo.")
    return content.strip()


def stream_ollama_to_handler(
    handler: SimpleHTTPRequestHandler,
    messages: list[dict[str, str]],
    temperature: float,
    max_tokens: int,
) -> None:
    """Faz streaming da resposta do Ollama direto para o cliente como texto
    puro (cada token e enviado assim que e gerado). Se o Ollama estiver
    inacessivel, responde 500 em JSON antes de iniciar o stream."""
    payload = build_ollama_payload(messages, temperature, max_tokens, stream=True)
    try:
        response = open_ollama_request(payload)
    except urllib.error.URLError:
        json_response(handler, 503, {
            "error": "Nao foi possivel conectar ao Ollama. Confirme se ele esta aberto "
                     "e se o modelo foi baixado com `ollama pull mistral`."
        })
        return

    handler.send_response(200)
    handler.send_header("Content-Type", "text/plain; charset=utf-8")
    handler.send_header("Cache-Control", "no-cache")
    handler.send_header("X-Accel-Buffering", "no")
    handler.end_headers()

    try:
        for raw_line in response:
            line = raw_line.decode("utf-8").strip()
            if not line:
                continue
            chunk = json.loads(line)
            delta = chunk.get("message", {}).get("content", "")
            if delta:
                handler.wfile.write(delta.encode("utf-8"))
                handler.wfile.flush()
            if chunk.get("done"):
                break
    except Exception:
        # Conexao caiu / cliente desconectou: encerra com o que ja foi enviado.
        pass
    finally:
        response.close()


def parse_json_response(raw: str) -> dict[str, Any]:
    cleaned = raw.replace("```json", "").replace("```", "").strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1:
        cleaned = cleaned[start : end + 1]
    return json.loads(cleaned)


def json_response(handler: SimpleHTTPRequestHandler, status: int, payload: dict[str, Any]) -> None:
    encoded = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(encoded)))
    handler.end_headers()
    handler.wfile.write(encoded)


class TriageHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def _send_cors_headers(self) -> None:
        # So devolve cabecalhos CORS para origens locais autorizadas.
        origin = self.headers.get("Origin")
        if origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def end_headers(self) -> None:
        self._send_cors_headers()
        # Evita que o navegador sirva versoes antigas dos arquivos (HTML/JS/CSS)
        # do cache sem revalidar. Em uso local o custo de revalidar e minimo.
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path == "/api/health":
            try:
                count = collection_count()
                json_response(self, 200, {"ok": True, "indexedCases": count, "model": OLLAMA_MODEL})
            except Exception as exc:
                json_response(self, 500, {"ok": False, "error": str(exc)})
            return
        if self.path == "/api/firebase-config":
            config = get_firebase_config()
            if not config.get("apiKey") or not config.get("projectId"):
                json_response(self, 500, {
                    "error": "Firebase nao configurado. Preencha o arquivo .env "
                             "com as credenciais do projeto (veja .env.example)."
                })
                return
            json_response(self, 200, config)
            return
        super().do_GET()

    def do_POST(self) -> None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length).decode("utf-8") if length else "{}"
            payload = json.loads(body)

            if self.path == "/api/triage-message":
                messages = build_triage_messages(payload.get("history", []))
                # Streaming: envia a resposta token a token (resposta final
                # identica, mas o usuario ve o texto sendo escrito na hora).
                stream_ollama_to_handler(self, messages, temperature=0.25, max_tokens=700)
                return

            if self.path == "/api/generate-prontuario":
                messages = build_prontuario_messages(
                    payload.get("patientName", ""),
                    payload.get("history", []),
                    payload.get("forcedUrgency", ""),
                )
                raw = call_ollama(messages, temperature=0.15, max_tokens=1600)
                json_response(self, 200, {"prontuario": parse_json_response(raw)})
                return

            json_response(self, 404, {"error": "Endpoint nao encontrado."})
        except Exception as exc:
            json_response(self, 500, {"error": str(exc)})


def main() -> None:
    host = "127.0.0.1"
    port = 8000
    server = ThreadingHTTPServer((host, port), TriageHandler)
    print(f"ClinicAI local em http://{host}:{port}")
    print("Endpoints: /api/health, /api/triage-message, /api/generate-prontuario")
    server.serve_forever()


if __name__ == "__main__":
    main()
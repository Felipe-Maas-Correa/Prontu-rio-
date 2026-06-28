# Assistente de IA para Triagem Clínica (Projeto Integrador)

Assistente de inteligência artificial voltado ao **apoio da triagem clínica hospitalar**: organiza
sintomas, identifica sinais de alerta e sugere prioridade conforme o **Protocolo de Manchester**,
gerando ainda um prontuário estruturado em JSON.

> ⚠️ **Ferramenta educacional e de apoio.** Não substitui a avaliação de profissionais de saúde
> habilitados nem o exame presencial do paciente.

## Alinhamento com os ODS

- **ODS 3 — Saúde e Bem-Estar:** contribui com a organização e a qualidade do atendimento em saúde.
- **ODS 9 — Indústria, Inovação e Infraestrutura:** aplica modelos de linguagem e recuperação de
  informações (RAG) em um problema prático.

## Arquitetura

O projeto é dividido em três camadas:

| Camada | Pasta / arquivo | Descrição |
|--------|-----------------|-----------|
| Interface web | `iaProntuario/` | HTML, CSS e JavaScript (chat de triagem + prontuário) |
| Backend local | `ia_backend.py` | Servidor HTTP em Python: RAG + reranking + chamada à LLM |
| Base de dados | `validation_data_chatbot.csv/` | CSVs, casos clínicos e índice vetorial (ChromaDB) |

### Fluxo

1. O profissional digita os sintomas na interface.
2. `iaProntuario/gemini.js` envia a conversa para `http://127.0.0.1:8000/api/triage-message`.
3. O texto vira *embedding* pelo modelo clínico `pucpr/biobertpt-clin`.
4. O ChromaDB retorna os casos clínicos mais similares.
5. O backend aplica *reranking* híbrido por termos críticos (dor torácica, dispneia, AVC, convulsão, saturação baixa…).
6. Um prompt é montado com conversa atual, casos recuperados, regras de segurança e a referência do Protocolo de Manchester.
7. A resposta é gerada **localmente** pelo modelo **Mistral** via **Ollama**.

Para gerar o prontuário, o endpoint `POST /api/generate-prontuario` pede à LLM uma resposta
apenas em JSON válido, no formato esperado pela interface.

## Como executar

### 1. Pré-requisitos

- Python 3.10+
- [Ollama](https://ollama.com) instalado, com o modelo Mistral:
  ```powershell
  ollama pull mistral
  ```

### 2. Ambiente Python

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install --upgrade pip
pip install -r requirements-local.txt
```

### 3. (Opcional) Recriar a base em português

A base original (Kaggle) está em inglês. Os scripts geram uma base traduzida e o índice vetorial:

```powershell
python traduzir_csvs.py            # traduz os CSVs -> *_pt.csv e casos_clinicos_pt.txt
python indexar_casos_pt.py --max-cases 1500 --reset   # indexa no ChromaDB
```

> O repositório já inclui a base `_pt` processada e o `chroma_db`, então este passo só é
> necessário se você quiser reconstruir o índice.

### 4. Subir o backend

```powershell
python ia_backend.py
```

Abra a interface em **http://127.0.0.1:8000**.

### Endpoints úteis

- `GET /api/health` — verifica se o backend enxerga o ChromaDB:
  ```json
  { "ok": true, "indexedCases": 1500, "model": "mistral" }
  ```
- `POST /api/triage-message` — mensagem de triagem.
- `POST /api/generate-prontuario` — gera prontuário em JSON.

## Estrutura do repositório

```
.
├── ia_backend.py                 # backend HTTP (RAG + Ollama)
├── indexar_casos_pt.py           # indexa casos no ChromaDB
├── traduzir_csvs.py              # traduz a base EN -> PT
├── requirements-local.txt        # dependências Python
├── iaProntuario/                 # interface web (HTML/CSS/JS)
├── validation_data_chatbot.csv/  # base de dados + chroma_db + Projeto.py
├── PASSO_A_PASSO_INTEGRACAO.md   # guia detalhado de integração
└── RESUMO_MODELO_ODS_TRABALHO_PI.md  # resumo acadêmico (ODS)
```

## Autenticação (Firebase)

O acesso ao app é protegido por login (email/senha) via **Firebase Authentication**, com
papéis **usuário** e **administrador** armazenados no **Cloud Firestore**. As credenciais
ficam no arquivo `.env` (fora do controle de versão) e são entregues ao frontend pelo
backend. O passo a passo completo de configuração está em
[FIREBASE_SETUP.md](FIREBASE_SETUP.md).

## Tecnologias

Python · ChromaDB · Transformers (`pucpr/biobertpt-clin`) · PyTorch · Ollama (Mistral) · HTML/CSS/JS

## Aviso

Projeto acadêmico desenvolvido no Componente Curricular de **Projeto Integrador**.
Uso estritamente educacional.

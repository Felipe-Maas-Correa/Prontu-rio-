# Integracao da interface iaProntuario com RAG + Ollama

Este projeto agora fica dividido em tres camadas   

1. `iaProntuario/`
   Interface pronta em HTML, CSS e JavaScript.

2. `ia_backend.py`
   Backend local em Python. Ele recebe as mensagens da interface, recupera casos similares no ChromaDB, monta o prompt robusto e chama o Ollama/Mistral.

3. `validation_data_chatbot.csv/`
   Base de dados do projeto: CSVs, `casos_clinicos.txt` e `chroma_db`.

## Fluxo completo

1. O profissional digita sintomas na tela.
2. `iaProntuario/gemini.js` envia a conversa para `http://127.0.0.1:8000/api/triage-message`.
3. `ia_backend.py` pega o ultimo texto do usuario.
4. O texto vira embedding pelo modelo `pucpr/biobertpt-clin`.
5. O ChromaDB retorna os casos clinicos mais similares.
6. O backend aplica reranking hibrido por termos criticos, como dor toracica, dispneia, AVC, convulsao e saturacao baixa.
7. O backend monta um prompt com:
   - conversa atual;
   - sintomas mais recentes;
   - caso mais proximo;
   - outros casos proximos;
   - regras de seguranca;
   - referencia do Protocolo de Manchester.
8. O prompt e enviado ao Ollama no modelo `mistral`.
9. A resposta volta para a interface.

Para gerar prontuario, o fluxo e quase igual, mas o endpoint usado e:

```text
POST http://127.0.0.1:8000/api/generate-prontuario
```

Nesse caso, o backend pede para a LLM responder apenas com JSON valido, no formato esperado pelo drawer do prontuario.

## Como executar

Instale ou recrie o Python/venv antes, porque o `venv310` atual aponta para um Python da Microsoft Store que nao existe mais nesta maquina.

Com um Python funcional:

```powershell
cd "C:\Users\kramm\Desktop\Trabalho PI"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install --upgrade pip
pip install chromadb torch transformers pandas streamlit
```

Ou instale a lista do projeto:

```powershell
pip install -r requirements-local.txt
```

## Como traduzir os CSVs para portugues

Como a base original esta em ingles e o embedding usado e `pucpr/biobertpt-clin`, o ideal e gerar uma base textual em portugues antes de indexar no ChromaDB.

O script `traduzir_csvs.py` faz isso sem alterar os CSVs originais:

- le `train_data_chatbot.csv` e `validation_data_chatbot.csv`;
- traduz `short_question`, `short_answer` e `tags`;
- salva cache em `translation_cache_en_pt.json`;
- gera `train_data_chatbot_pt.csv`;
- gera `validation_data_chatbot_pt.csv`;
- gera `casos_clinicos_pt.txt`.

Primeiro faca um teste pequeno:

```powershell
python traduzir_csvs.py --limit-rows 20
```

Para ver quantos textos unicos faltam traduzir, sem iniciar a traducao:

```powershell
python traduzir_csvs.py --dry-run
```

Para traduzir a base completa:

```powershell
python traduzir_csvs.py
```

Para trabalhar com uma base parcial e agilizar o desenvolvimento, voce pode limitar a quantidade de textos novos traduzidos:

```powershell
python traduzir_csvs.py --model facebook/nllb-200-distilled-600M --max-new-texts 2000
```

Se ja existe cache salvo e voce quer apenas gerar os CSVs/casos com o que ja foi traduzido, sem traduzir nada novo:

```powershell
python traduzir_csvs.py --from-cache-only --only-complete-rows
```

Esse modo e util quando a traducao completa esta demorando muito. Ele cria uma base parcial com linhas cuja pergunta e resposta ja estao traduzidas.

Observacao: na primeira execucao, o modelo de traducao sera baixado pelo Hugging Face. O script usa por padrao `Helsinki-NLP/opus-mt-en-pt`, que e menor. Se quiser usar o NLLB, que e maior e precisa de mais disco:

```powershell
python traduzir_csvs.py --model facebook/nllb-200-distilled-600M
```

Depois de traduzir, recrie o indice vetorial em portugues:

```powershell
python indexar_casos_pt.py --max-cases 1500 --reset
```

Para indexar mais casos depois:

```powershell
python indexar_casos_pt.py --max-cases 5000
```

O backend `ia_backend.py` usa a colecao:

```text
casos_clinicos_biobertpt_pt
```

Depois confirme o Ollama:

```powershell
ollama list
ollama pull mistral
```

Suba o backend:

```powershell
python ia_backend.py
```

Abra a interface neste endereco:

```text
http://127.0.0.1:8000
```

## Endpoints uteis

Verifica se o backend enxerga o ChromaDB:

```text
GET http://127.0.0.1:8000/api/health
```

Resposta esperada:

```json
{
  "ok": true,
  "indexedCases": 1500,
  "model": "mistral"
}
```

O numero de `indexedCases` pode variar conforme quantos casos foram indexados no `Projeto.py`.

## O que mudou na interface

O arquivo `iaProntuario/gemini.js` manteve o mesmo nome e as mesmas funcoes:

- `sendTriageMessage(history)`
- `generateProntuario(patientName, history, forcedUrgency)`

Assim, o `app.js` continua funcionando sem alteracao. A diferenca e que agora essas funcoes chamam o backend local, e nao a API Gemini.

## Onde esta a parte robusta do prompt

No arquivo `ia_backend.py`, veja principalmente:

- `search_similar_cases`
- `rerank_pairs_hybrid`
- `build_triage_messages`
- `build_prontuario_messages`
- `call_ollama`

Essas funcoes correspondem ao nucleo do `app-bd-clin-debug.py`: embeddings clinicos, ChromaDB, reranking, prompt com regras fortes e chamada para a LLM.

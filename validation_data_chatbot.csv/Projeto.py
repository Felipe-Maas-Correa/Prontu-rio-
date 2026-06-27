from __future__ import annotations

import hashlib
import importlib
import json
import re
from pathlib import Path
from typing import Any

import pandas as pd
import streamlit as st


BASE_DIR = Path(__file__).resolve().parent
TRAIN_FILE = BASE_DIR / "train_data_chatbot.csv"
VALIDATION_FILE = BASE_DIR / "validation_data_chatbot.csv"
OUTPUT_CASES_FILE = BASE_DIR / "casos_clinicos.txt"
CHROMA_DIR = BASE_DIR / "chroma_db"
COLLECTION_NAME = "casos_clinicos_biobertpt"
EMBEDDING_MODEL_NAME = "pucpr/biobertpt-clin"
DEFAULT_MAX_CASES = 1500
BATCH_SIZE = 8
MANCHESTER_REFERENCE = """\
Classificacao de Manchester:
- Vermelha: risco imediato de vida, atendimento imediato.
- Laranja: muito urgente, alto risco de deterioracao rapida.
- Amarela: urgente, precisa de avaliacao medica em curto prazo.
- Verde: pouca urgencia, paciente estavel sem sinais de gravidade imediata.
- Azul: nao urgente, quadro de baixa complexidade e sem sinais de alarme.

Sinais de alerta que aumentam prioridade:
- dor toracica intensa
- falta de ar importante
- saturacao baixa
- rebaixamento de consciencia
- confusao mental
- deficit neurologico focal
- convulsao
- sangramento importante
- hipotensao
- febre alta persistente com toxemia
- dor intensa fora de proporcao
- sinais de sepse
"""


def clean_text(text: str) -> str:
    if pd.isna(text):
        return ""
    text = str(text).replace("\n", " ").replace("\r", " ")
    return re.sub(r"\s+", " ", text).strip()


def parse_tags(raw_tags: str) -> str:
    if pd.isna(raw_tags):
        return ""
    tags = re.findall(r"'([^']+)'", str(raw_tags))
    return ", ".join(tag.strip() for tag in tags if tag.strip())


def split_case_blocks(raw_text: str) -> list[str]:
    return [block.strip() for block in raw_text.split("\n\n---\n\n") if block.strip()]


def case_id_from_text(text: str) -> str:
    return hashlib.md5(text.encode("utf-8")).hexdigest()


def require_package(module_name: str, pip_name: str | None = None) -> Any:
    try:
        return importlib.import_module(module_name)
    except ImportError as exc:
        package_label = pip_name or module_name
        raise RuntimeError(
            f"Pacote ausente: {package_label}. Instale com `pip install {package_label}`."
        ) from exc


@st.cache_data(show_spinner=False)
def load_csv_data() -> pd.DataFrame:
    frames = []

    for source_file in [TRAIN_FILE, VALIDATION_FILE]:
        if not source_file.exists():
            continue

        df = pd.read_csv(source_file)
        df["source_file"] = source_file.name
        frames.append(df)

    if not frames:
        raise FileNotFoundError("Nenhum dos arquivos CSV foi encontrado na pasta do projeto.")

    data = pd.concat(frames, ignore_index=True)
    data["short_question"] = data["short_question"].map(clean_text)
    data["short_answer"] = data["short_answer"].map(clean_text)
    data["tags"] = data["tags"].map(parse_tags)
    data["label"] = data["label"].astype(str)

    data = data[
        (data["short_question"] != "")
        & (data["short_answer"] != "")
    ].copy()

    data["case_text"] = data.apply(build_case_text, axis=1)
    data = data.drop_duplicates(subset=["short_question", "short_answer"]).reset_index(drop=True)
    return data


def build_case_text(row: pd.Series) -> str:
    tags = row["tags"] if row["tags"] else "sem tags"
    return (
        f"Fonte: {row['source_file']}\n"
        f"Pergunta/Sintomas: {row['short_question']}\n"
        f"Resposta historica: {row['short_answer']}\n"
        f"Tags: {tags}\n"
        f"Label: {row['label']}"
    )


def export_cases_to_txt(data: pd.DataFrame, destination: Path) -> int:
    with destination.open("w", encoding="utf-8") as output:
        for case_number, (_, row) in enumerate(data.iterrows(), start=1):
            output.write(f"CASO {case_number}\n")
            output.write(row["case_text"])
            output.write("\n\n---\n\n")
    return len(data)


def load_case_file() -> list[str]:
    if not OUTPUT_CASES_FILE.exists():
        raise FileNotFoundError(
            "Arquivo `casos_clinicos.txt` nao encontrado. Gere a base textual antes de indexar."
        )

    raw_text = OUTPUT_CASES_FILE.read_text(encoding="utf-8")
    blocks = split_case_blocks(raw_text)
    if not blocks:
        raise ValueError("O arquivo `casos_clinicos.txt` esta vazio ou sem blocos validos.")
    return blocks


@st.cache_resource(show_spinner=False)
def get_embedding_components():
    torch = require_package("torch")
    transformers = require_package("transformers")

    tokenizer = transformers.AutoTokenizer.from_pretrained(EMBEDDING_MODEL_NAME)
    model = transformers.AutoModel.from_pretrained(EMBEDDING_MODEL_NAME)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model.to(device)
    model.eval()

    return {
        "torch": torch,
        "tokenizer": tokenizer,
        "model": model,
        "device": device,
    }


def embed_texts(texts: list[str]) -> list[list[float]]:
    components = get_embedding_components()
    torch = components["torch"]
    tokenizer = components["tokenizer"]
    model = components["model"]
    device = components["device"]

    embeddings: list[list[float]] = []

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

        with torch.no_grad():
            outputs = model(**encoded)
            hidden = outputs.last_hidden_state
            mask = encoded["attention_mask"].unsqueeze(-1).float()
            pooled = (hidden * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)
            normalized = torch.nn.functional.normalize(pooled, p=2, dim=1)

        embeddings.extend(normalized.cpu().tolist())

    return embeddings


@st.cache_resource(show_spinner=False)
def get_chroma_collection():
    chromadb = require_package("chromadb")
    client = chromadb.PersistentClient(path=str(CHROMA_DIR))
    return client.get_or_create_collection(name=COLLECTION_NAME)


def index_case_blocks(case_blocks: list[str], max_cases: int) -> tuple[int, int]:
    collection = get_chroma_collection()
    blocks_to_index = case_blocks[:max_cases]

    current = collection.get(include=[])
    existing_ids = set(current.get("ids", []))

    new_ids = []
    new_docs = []

    for block in blocks_to_index:
        block_id = case_id_from_text(block)
        if block_id in existing_ids:
            continue
        new_ids.append(block_id)
        new_docs.append(block)

    if not new_docs:
        return len(blocks_to_index), 0

    embeddings = embed_texts(new_docs)
    collection.add(
        ids=new_ids,
        documents=new_docs,
        embeddings=embeddings,
        metadatas=[{"source": OUTPUT_CASES_FILE.name} for _ in new_docs],
    )
    return len(blocks_to_index), len(new_docs)


def get_indexed_count() -> int:
    collection = get_chroma_collection()
    current = collection.get(include=[])
    return len(current.get("ids", []))


def search_similar_cases(query: str, top_k: int = 5) -> list[dict[str, Any]]:
    collection = get_chroma_collection()
    query_embedding = embed_texts([clean_text(query)])[0]
    results = collection.query(query_embeddings=[query_embedding], n_results=top_k)

    documents = results.get("documents", [[]])[0]
    distances = results.get("distances", [[]])[0]
    ids = results.get("ids", [[]])[0]

    ranked = []
    for item_id, document, distance in zip(ids, documents, distances):
        ranked.append(
            {
                "id": item_id,
                "document": document,
                "distance": float(distance),
                "score": 1 / (1 + float(distance)),
            }
        )
    return ranked


def build_clinical_prompt(symptoms: str, similar_cases: list[dict[str, Any]]) -> dict[str, str]:
    context_blocks = []
    for index, item in enumerate(similar_cases, start=1):
        context_blocks.append(
            f"Caso similar {index}:\n"
            f"Score aproximado: {item['score']:.4f}\n"
            f"{item['document']}"
        )

    context_text = "\n\n".join(context_blocks) if context_blocks else "Nenhum caso similar recuperado."

    system_prompt = (
        "Voce e um assistente de apoio a triagem clinica com foco educacional. "
        "Seu papel e analisar sintomas informados, considerar os casos clinicos recuperados "
        "como contexto e produzir uma resposta objetiva, prudente e estruturada. "
        "Nao invente sinais, exames ou historico que nao foram informados. "
        "Quando houver incerteza, diga explicitamente. "
        "Use linguagem de hipotese diagnostica, e nao diagnostico fechado. "
        "Se houver sinais de gravidade, priorize seguranca e urgencia.\n\n"
        f"{MANCHESTER_REFERENCE}\n"
        "Responda obrigatoriamente em portugues do Brasil e siga exatamente este formato:\n"
        "1. Hipoteses diagnosticas:\n"
        "- <hipotese 1>\n"
        "- <hipotese 2>\n"
        "- <hipotese 3>\n"
        "2. Classificacao de Manchester: <Vermelha/Laranja/Amarela/Verde/Azul>\n"
        "3. Justificativa clinica: <explicacao resumida>\n"
        "4. Conduta inicial sugerida: <orientacao inicial>\n"
        "5. Alertas importantes: <red flags, limites e incertezas>\n"
    )

    user_prompt = (
        "Sintomas informados pelo usuario:\n"
        f"{clean_text(symptoms)}\n\n"
        "Casos clinicos similares recuperados da base:\n"
        f"{context_text}\n\n"
        "Tarefa:\n"
        "Analise os sintomas, use os casos similares apenas como apoio contextual, "
        "liste ate 3 hipoteses diagnosticas plausiveis, classifique o risco pelo metodo de Manchester, "
        "explique a decisao e sugira a conduta inicial mais segura."
    )

    return {
        "system_prompt": system_prompt,
        "user_prompt": user_prompt,
    }


def render_overview(data: pd.DataFrame, txt_exists: bool):
    total = len(data)
    positives = int((data["label"] == "1.0").sum())
    negatives = int((data["label"] == "-1.0").sum())

    col1, col2, col3, col4 = st.columns(4)
    col1.metric("Total de registros", total)
    col2.metric("Labels 1.0", positives)
    col3.metric("Labels -1.0", negatives)
    col4.metric("casos_clinicos.txt", "sim" if txt_exists else "nao")


def main():
    st.set_page_config(page_title="Projeto Clinico em Etapas", layout="wide")
    st.title("Projeto de Triagem Clinica")
    st.caption(
        "Etapa atual: fonte de casos + embeddings BioBERTpt(clin) + indice vetorial ChromaDB."
    )

    try:
        data = load_csv_data()
    except Exception as exc:
        st.error(f"Erro ao carregar os CSVs: {exc}")
        st.stop()

    render_overview(data, txt_exists=OUTPUT_CASES_FILE.exists())

    st.subheader("1. Gerar base textual")
    st.write(
        "Gera ou atualiza o arquivo `casos_clinicos.txt`, que sera a fonte de casos da arquitetura."
    )
    if st.button("Gerar casos_clinicos.txt", use_container_width=True):
        total_exported = export_cases_to_txt(data, OUTPUT_CASES_FILE)
        st.success(
            f"Arquivo gerado com sucesso: {OUTPUT_CASES_FILE.name} com {total_exported} casos."
        )

    st.subheader("2. Criar indice vetorial")
    st.write(
        "Usa o modelo `pucpr/biobertpt-clin` para transformar os casos em embeddings e salvar no ChromaDB."
    )
    max_cases = st.number_input(
        "Quantidade maxima de casos para indexar nesta etapa",
        min_value=100,
        max_value=20000,
        value=DEFAULT_MAX_CASES,
        step=100,
    )

    st.caption(
        "Comece com um subconjunto para validar o fluxo. O modelo BioBERTpt(clin) e grande, "
        "entao indexar todos os casos pode levar bastante tempo."
    )

    if st.button("Criar indice vetorial", use_container_width=True):
        try:
            case_blocks = load_case_file()
            total_target, newly_indexed = index_case_blocks(case_blocks, int(max_cases))
        except Exception as exc:
            st.error(f"Erro ao criar o indice vetorial: {exc}")
            st.stop()

        st.success(
            f"Indice atualizado. Casos considerados: {total_target}. Novos casos indexados: {newly_indexed}."
        )

    indexed_count = 0
    index_error = None
    try:
        indexed_count = get_indexed_count()
    except Exception as exc:
        index_error = exc

    if index_error is None:
        st.info(f"Casos atualmente indexados no ChromaDB: {indexed_count}")
    else:
        st.warning(
            "O indice vetorial ainda nao esta disponivel. Isso e esperado antes de instalar "
            "as dependencias ou criar a indexacao."
        )

    st.subheader("3. Recuperar casos similares")
    st.write(
        "Aqui o sistema ja segue o bloco esquerdo do diagrama: sintomas -> embeddings -> recuperacao de casos."
    )
    query = st.text_area(
        "Digite sintomas, pergunta clinica ou descricao do caso",
        height=160,
        placeholder="Ex.: chest pain, shortness of breath, sweating, nausea...",
    )
    top_k = st.slider("Quantidade de casos semelhantes", min_value=3, max_value=10, value=5)

    if st.button("Buscar por embeddings", use_container_width=True):
        if not clean_text(query):
            st.warning("Digite um texto para pesquisar.")
            st.stop()

        try:
            results = search_similar_cases(query, top_k=top_k)
        except Exception as exc:
            st.error(
                f"Erro na busca vetorial: {exc}. Verifique se o indice foi criado e se as dependencias foram instaladas."
            )
            st.stop()

        if not results:
            st.info("Nenhum caso semelhante foi encontrado.")
            st.stop()

        st.subheader("Resultados da recuperacao vetorial")
        for position, item in enumerate(results, start=1):
            st.markdown(f"**Caso {position}**")
            st.write(f"Score aproximado: {item['score']:.4f}")
            st.write(f"Distancia vetorial: {item['distance']:.4f}")
            st.text(item["document"])
            st.divider()

    st.subheader("4. Orquestrador do prompt clinico")
    st.write(
        "Este passo monta automaticamente o prompt que depois sera enviado para a LLM com sintomas + contexto recuperado + regras de Manchester."
    )

    preview_top_k = st.slider(
        "Quantidade de casos para montar o contexto do prompt",
        min_value=1,
        max_value=5,
        value=3,
        key="prompt_top_k",
    )

    if st.button("Montar prompt clinico", use_container_width=True):
        if not clean_text(query):
            st.warning("Digite os sintomas antes de montar o prompt.")
            st.stop()

        try:
            prompt_cases = search_similar_cases(query, top_k=preview_top_k)
            prompt_payload = build_clinical_prompt(query, prompt_cases)
        except Exception as exc:
            st.error(
                f"Erro ao montar o prompt clinico: {exc}. Verifique se o indice vetorial foi criado corretamente."
            )
            st.stop()

        st.subheader("Resumo do orquestrador")
        st.write(f"Sintomas recebidos: {clean_text(query)}")
        st.write(f"Casos usados como contexto: {len(prompt_cases)}")

        with st.expander("Ver system prompt", expanded=True):
            st.code(prompt_payload["system_prompt"], language="text")

        with st.expander("Ver user prompt", expanded=True):
            st.code(prompt_payload["user_prompt"], language="text")

        with st.expander("Ver payload estruturado", expanded=False):
            st.code(
                json.dumps(
                    {
                        "system": prompt_payload["system_prompt"],
                        "user": prompt_payload["user_prompt"],
                    },
                    ensure_ascii=False,
                    indent=2,
                ),
                language="json",
            )

        st.success(
            "Prompt clinico montado com sucesso. O proximo passo sera enviar esse payload para o Ollama/Mistral."
        )

    st.info(
        "Proximo passo da sequencia: conectar esse orquestrador ao Ollama/Mistral para gerar hipoteses diagnosticas, classificacao Manchester e conduta."
    )


if __name__ == "__main__":
    main()

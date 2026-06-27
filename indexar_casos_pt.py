from __future__ import annotations

import argparse
import hashlib
from pathlib import Path
from typing import Any


BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "validation_data_chatbot.csv"
CASES_FILE = DATA_DIR / "casos_clinicos_pt.txt"
CHROMA_DIR = DATA_DIR / "chroma_db"
COLLECTION_NAME = "casos_clinicos_biobertpt_pt"
EMBEDDING_MODEL_NAME = "pucpr/biobertpt-clin"
BATCH_SIZE = 8

_embedding_components: dict[str, Any] | None = None


def split_case_blocks(raw_text: str) -> list[str]:
    return [block.strip() for block in raw_text.split("\n\n---\n\n") if block.strip()]


def case_id_from_text(text: str) -> str:
    return hashlib.md5(text.encode("utf-8")).hexdigest()


def get_embedding_components() -> dict[str, Any]:
    global _embedding_components
    if _embedding_components is not None:
        return _embedding_components

    import torch
    from transformers import AutoModel, AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(EMBEDDING_MODEL_NAME)
    model = AutoModel.from_pretrained(EMBEDDING_MODEL_NAME)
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


def load_cases() -> list[str]:
    if not CASES_FILE.exists():
        raise FileNotFoundError(
            f"{CASES_FILE} nao encontrado. Rode primeiro: python traduzir_csvs.py"
        )
    blocks = split_case_blocks(CASES_FILE.read_text(encoding="utf-8"))
    if not blocks:
        raise ValueError("Arquivo de casos em portugues vazio ou invalido.")
    return blocks


def main() -> None:
    parser = argparse.ArgumentParser(description="Indexa casos_clinicos_pt.txt no ChromaDB.")
    parser.add_argument(
        "--max-cases",
        type=int,
        default=1500,
        help="Quantidade maxima de casos em portugues para indexar.",
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Apaga e recria a colecao em portugues antes de indexar.",
    )
    args = parser.parse_args()

    import chromadb

    client = chromadb.PersistentClient(path=str(CHROMA_DIR))
    if args.reset:
        try:
            client.delete_collection(COLLECTION_NAME)
            print(f"Colecao removida: {COLLECTION_NAME}")
        except Exception:
            pass

    collection = client.get_or_create_collection(name=COLLECTION_NAME)
    cases = load_cases()[: args.max_cases]
    current = collection.get(include=[])
    existing_ids = set(current.get("ids", []))

    new_ids = []
    new_docs = []
    for block in cases:
        block_id = case_id_from_text(block)
        if block_id in existing_ids:
            continue
        new_ids.append(block_id)
        new_docs.append(block)

    if not new_docs:
        print(f"Nenhum caso novo para indexar. Casos na colecao: {len(existing_ids)}")
        return

    print(f"Gerando embeddings para {len(new_docs)} casos...")
    embeddings = embed_texts(new_docs)
    collection.add(
        ids=new_ids,
        documents=new_docs,
        embeddings=embeddings,
        metadatas=[{"source": CASES_FILE.name, "language": "pt"} for _ in new_docs],
    )
    print(f"Indexacao concluida. Novos casos: {len(new_docs)}")
    print(f"Colecao usada pelo backend: {COLLECTION_NAME}")


if __name__ == "__main__":
    main()

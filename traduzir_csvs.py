from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

import pandas as pd


BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "validation_data_chatbot.csv"
DEFAULT_INPUTS = [
    DATA_DIR / "train_data_chatbot.csv",
    DATA_DIR / "validation_data_chatbot.csv",
]
TRANSLATED_SUFFIX = "_pt"
CASE_OUTPUT = DATA_DIR / "casos_clinicos_pt.txt"
CACHE_FILE = DATA_DIR / "translation_cache_en_pt.json"
DEFAULT_MODEL_NAME = "Helsinki-NLP/opus-mt-en-pt"
NLLB_MODEL_NAME = "facebook/nllb-200-distilled-600M"
SOURCE_LANG = "eng_Latn"
TARGET_LANG = "por_Latn"
TRANSLATABLE_COLUMNS = ["short_question", "short_answer", "tags"]
TEXT_BATCH_SIZE = 8

GLOSSARY = {
    "chest pain": "dor torácica",
    "shortness of breath": "falta de ar",
    "difficulty breathing": "dificuldade para respirar",
    "sweating": "sudorese",
    "rash": "erupção cutânea",
    "dizziness": "tontura",
    "seizure": "convulsão",
    "stroke": "AVC",
    "heart attack": "infarto",
    "yeast infection": "infecção fúngica",
}


def clean_text(value: Any) -> str:
    if pd.isna(value):
        return ""
    text = str(value).replace("\n", " ").replace("\r", " ")
    return re.sub(r"\s+", " ", text).strip()


def parse_tags(raw_tags: Any) -> str:
    if pd.isna(raw_tags):
        return ""
    tags = re.findall(r"'([^']+)'", str(raw_tags))
    return ", ".join(tag.strip() for tag in tags if tag.strip())


def normalize_for_cache(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def apply_glossary(text: str) -> str:
    translated = text
    for english, portuguese in GLOSSARY.items():
        translated = re.sub(
            rf"\b{re.escape(english)}\b",
            portuguese,
            translated,
            flags=re.IGNORECASE,
        )
    return translated


def load_cache(path: Path) -> dict[str, str]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def save_cache(path: Path, cache: dict[str, str]) -> None:
    path.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")


def load_translator(model_name: str):
    import torch
    from transformers import AutoModelForSeq2SeqLM, AutoTokenizer

    tokenizer_kwargs = {"src_lang": SOURCE_LANG} if "nllb" in model_name.lower() else {}
    tokenizer = AutoTokenizer.from_pretrained(model_name, **tokenizer_kwargs)
    model = AutoModelForSeq2SeqLM.from_pretrained(model_name)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model.to(device)
    model.eval()
    return torch, tokenizer, model, device


def translate_batch(
    texts: list[str],
    translator: tuple[Any, Any, Any, Any],
    model_name: str,
) -> list[str]:
    torch, tokenizer, model, device = translator
    encoded = tokenizer(
        texts,
        return_tensors="pt",
        padding=True,
        truncation=True,
        max_length=512,
    )
    encoded = {key: value.to(device) for key, value in encoded.items()}
    generate_kwargs: dict[str, Any] = {
        "max_new_tokens": 512,
        "num_beams": 3,
    }
    if "nllb" in model_name.lower():
        generate_kwargs["forced_bos_token_id"] = tokenizer.convert_tokens_to_ids(TARGET_LANG)

    with torch.inference_mode():
        generated = model.generate(
            **encoded,
            **generate_kwargs,
        )
    return tokenizer.batch_decode(generated, skip_special_tokens=True)


def translate_texts(
    texts: list[str],
    cache: dict[str, str],
    model_name: str,
    max_new_texts: int | None = None,
    dry_run: bool = False,
) -> dict[str, str]:
    unique_texts = []
    for text in texts:
        cleaned = clean_text(text)
        if not cleaned:
            continue
        key = normalize_for_cache(cleaned)
        if key not in cache and key not in unique_texts:
            unique_texts.append(key)

    if dry_run:
        print(f"Textos unicos pendentes de traducao: {len(unique_texts)}")
        return cache

    if max_new_texts is not None:
        unique_texts = unique_texts[:max_new_texts]
        print(f"Limitando traducao a {len(unique_texts)} novos textos unicos nesta execucao.")

    if not unique_texts:
        return cache

    translator = load_translator(model_name)
    total = len(unique_texts)
    for start in range(0, total, TEXT_BATCH_SIZE):
        batch = unique_texts[start : start + TEXT_BATCH_SIZE]
        translated = translate_batch(batch, translator, model_name)
        for source, target in zip(batch, translated):
            cache[source] = apply_glossary(clean_text(target))
        save_cache(CACHE_FILE, cache)
        print(f"Traduzidos {min(start + TEXT_BATCH_SIZE, total)}/{total} textos unicos")
    return cache


def translated_csv_path(input_path: Path) -> Path:
    return input_path.with_name(f"{input_path.stem}{TRANSLATED_SUFFIX}{input_path.suffix}")


def translate_dataframe(df: pd.DataFrame, cache: dict[str, str]) -> pd.DataFrame:
    translated = df.copy()
    for column in TRANSLATABLE_COLUMNS:
        if column not in translated.columns:
            continue
        if column == "tags":
            translated[column] = translated[column].map(parse_tags)
        translated[column] = translated[column].map(
            lambda value: cache.get(normalize_for_cache(clean_text(value)), clean_text(value))
        )
    return translated


def keep_rows_with_translated_core(df: pd.DataFrame, cache: dict[str, str]) -> pd.DataFrame:
    if "short_question" not in df.columns or "short_answer" not in df.columns:
        return df

    mask = df.apply(
        lambda row: (
            normalize_for_cache(clean_text(row.get("short_question", ""))) in cache
            and normalize_for_cache(clean_text(row.get("short_answer", ""))) in cache
        ),
        axis=1,
    )
    return df[mask].copy()


def build_case_text(row: pd.Series, source_file: str) -> str:
    tags = clean_text(row.get("tags", "")) or "sem tags"
    return (
        f"Fonte: {source_file}\n"
        f"Pergunta/Sintomas: {clean_text(row.get('short_question', ''))}\n"
        f"Resposta historica: {clean_text(row.get('short_answer', ''))}\n"
        f"Tags: {tags}\n"
        f"Label: {clean_text(row.get('label', ''))}"
    )


def export_cases(translated_files: list[Path]) -> int:
    total = 0
    with CASE_OUTPUT.open("w", encoding="utf-8", newline="\n") as output:
        for file_path in translated_files:
            df = pd.read_csv(file_path)
            for _, row in df.iterrows():
                total += 1
                output.write(f"CASO {total}\n")
                output.write(build_case_text(row, file_path.name))
                output.write("\n\n---\n\n")
    return total


def collect_texts(input_files: list[Path], limit_rows: int | None = None) -> list[str]:
    texts: list[str] = []
    for input_file in input_files:
        df = pd.read_csv(input_file)
        if limit_rows:
            df = df.head(limit_rows)
        for column in TRANSLATABLE_COLUMNS:
            if column not in df.columns:
                continue
            values = df[column].map(parse_tags if column == "tags" else clean_text)
            texts.extend(value for value in values if clean_text(value))
    return texts


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Traduz CSVs clinicos EN->PT com cache e gera casos_clinicos_pt.txt."
    )
    parser.add_argument(
        "--limit-rows",
        type=int,
        default=None,
        help="Traduz apenas as primeiras N linhas de cada CSV para teste.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Mostra quantos textos unicos precisam ser traduzidos, sem traduzir.",
    )
    parser.add_argument(
        "--max-new-texts",
        type=int,
        default=None,
        help="Traduz no maximo N textos unicos novos nesta execucao.",
    )
    parser.add_argument(
        "--from-cache-only",
        action="store_true",
        help="Nao traduz nada novo; gera CSVs/casos apenas com o que ja existe no cache.",
    )
    parser.add_argument(
        "--only-complete-rows",
        action="store_true",
        help="Ao gerar arquivos, mantem apenas linhas cuja pergunta e resposta ja foram traduzidas.",
    )
    parser.add_argument(
        "--model",
        default=DEFAULT_MODEL_NAME,
        help=(
            "Modelo Hugging Face de traducao. Padrao: "
            f"{DEFAULT_MODEL_NAME}. Para usar NLLB: "
            f"--model {NLLB_MODEL_NAME}"
        ),
    )
    args = parser.parse_args()

    input_files = [path for path in DEFAULT_INPUTS if path.exists()]
    if not input_files:
        raise FileNotFoundError("Nenhum CSV de entrada foi encontrado.")

    cache = load_cache(CACHE_FILE)
    texts = collect_texts(input_files, limit_rows=args.limit_rows)
    if not args.from_cache_only:
        cache = translate_texts(
            texts,
            cache,
            model_name=args.model,
            max_new_texts=args.max_new_texts,
            dry_run=args.dry_run,
        )

    if args.dry_run:
        return

    translated_files = []
    for input_file in input_files:
        df = pd.read_csv(input_file)
        if args.limit_rows:
            df = df.head(args.limit_rows)
        if args.only_complete_rows or args.from_cache_only:
            before = len(df)
            df = keep_rows_with_translated_core(df, cache)
            print(f"{input_file.name}: mantendo {len(df)}/{before} linhas com pergunta/resposta traduzidas.")
        translated = translate_dataframe(df, cache)
        output_file = translated_csv_path(input_file)
        translated.to_csv(output_file, index=False)
        translated_files.append(output_file)
        print(f"CSV traduzido salvo em: {output_file}")

    total_cases = export_cases(translated_files)
    print(f"Arquivo de casos em portugues salvo em: {CASE_OUTPUT}")
    print(f"Total de casos exportados: {total_cases}")


if __name__ == "__main__":
    main()

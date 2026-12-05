"""Local Chinese semantic retrieval. Document data never leaves this process."""
import hashlib
import os
import sqlite3
import tempfile
from contextlib import closing
from functools import lru_cache
from pathlib import Path
from urllib.request import urlopen

MODEL_REV = "75c43b069aac4d136ba6bc1122f995fedcfd2781"
MODEL_URL = "https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/" + MODEL_REV
MODEL_FILES = {"onnx/model_quantized.onnx": (24010842, "15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc"),
               "tokenizer.json": (439125, "cdb3043fc938fc918c06e66cf704c2ba58f88747")}
QUERY_PREFIX = "为这个句子生成表示以用于检索相关文章："


def model_dir(index):
    return Path(index).parent / "bge-small-zh-v1.5" / MODEL_REV


def prepare(index):
    folder = model_dir(index)
    for name, (size, digest) in MODEL_FILES.items():
        dest = folder / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        def verified(raw):
            got = hashlib.sha256(raw).hexdigest() if len(digest) == 64 else hashlib.sha1(
                b"blob " + str(size).encode() + b"\0" + raw).hexdigest()
            return len(raw) == size and got == digest
        if dest.exists() and verified(dest.read_bytes()):
            continue
        with urlopen(f"{MODEL_URL}/{name}", timeout=80) as response:
            data = response.read(size + 1)
        if not verified(data):
            raise ValueError(f"Model download checksum mismatch: {name}")
        with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as tmp:
            tmp.write(data)
        os.replace(tmp.name, dest)


@lru_cache(maxsize=2)
def encoder(folder):
    import onnxruntime as ort
    from tokenizers import Tokenizer
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(folder / "onnx/model_quantized.onnx"), options, providers=["CPUExecutionProvider"])
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=128)
    tokenizer.enable_padding(pad_id=0, pad_token="[PAD]")
    return session, tokenizer


def encode(folder, texts):
    import numpy as np
    session, tokenizer = encoder(folder)
    batch = tokenizer.encode_batch(texts)
    feeds = {"input_ids": [x.ids for x in batch], "attention_mask": [x.attention_mask for x in batch],
             "token_type_ids": [x.type_ids for x in batch]}
    vectors = session.run(None, {item.name: np.asarray(feeds[item.name], dtype=np.int64)
                                 for item in session.get_inputs()})[0][:, 0, :]
    return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-10)


def build(index):
    """Numeric schedules have exact full-row lexical retrieval. Encode narrative provisions."""
    import numpy as np
    index = Path(index).resolve()
    dest = index.with_suffix(".bge.npz")
    folder = model_dir(index)
    rows = []
    with closing(sqlite3.connect(index.as_uri() + "?mode=ro", uri=True)) as conn:
        generation = conn.execute("SELECT value FROM metadata WHERE key='generation'").fetchone()[0]
        for ident, filename, heading, body in conn.execute(
            "SELECT id,filename,article,body FROM chunks WHERE kind IN ('document','attachment','commentary','reference','reprint','historical')"):
            # Lists of commodity codes keep their exact row/heading/notes in the primary index.
            if len(body) < 15 or sum(c.isdigit() for c in body) > len(body) * .22:
                continue
            if heading and any(c.isdigit() for c in heading) and not heading.startswith("第"):
                continue
            text = f"{Path(filename).stem[:38]} {heading[:24]} {body[:250]}"
            rows.append((ident, text))
    if not rows:
        raise ValueError("No narrative chunks to encode")
    texts = sorted({text for _, text in rows}, key=len)
    cache = {}
    def fingerprint(text):
        return hashlib.sha256(text.encode()).hexdigest()
    if dest.exists():
        with np.load(dest, allow_pickle=False) as old:
            if str(old["revision"]) == MODEL_REV:
                cache = dict(zip(old["keys"].tolist(), old["vectors"]))
    new = [t for t in texts if fingerprint(t) not in cache]
    print(f"Chinese BGE: {len(rows)} narrative chunks, {len(new)} new unique passages", flush=True)
    for start in range(0, len(new), 32):
        batch = new[start:start+32]
        vectors = encode(folder, batch)
        cache.update((fingerprint(t), vec.astype(np.float16)) for t, vec in zip(batch, vectors))
        if start and start % 1024 == 0: print(f"{start}/{len(new)}", flush=True)
    offsets = {t: i for i, t in enumerate(texts)}
    keys = [fingerprint(t) for t in texts]
    with tempfile.NamedTemporaryFile(suffix=".npz", dir=dest.parent, delete=False) as tmp:
        tmp_path = Path(tmp.name)
    try:
        np.savez(tmp_path, generation=generation, revision=MODEL_REV, keys=keys, vectors=np.stack([cache[k] for k in keys]),
                 ids=np.array([i for i, _ in rows]), offsets=np.array([offsets[t] for _, t in rows]))
        with closing(sqlite3.connect(index.as_uri()+"?mode=ro", uri=True)) as conn:
            current = conn.execute("SELECT value FROM metadata WHERE key='generation'").fetchone()[0]
        if current != generation:
            raise ValueError("Lexical index changed during encoding; rebuild semantic index")
        os.replace(tmp_path, dest)
    finally:
        tmp_path.unlink(missing_ok=True)
    return len(rows)


@lru_cache(maxsize=2)
def _load(dest, timestamp):
    import numpy as np
    with np.load(dest, allow_pickle=False) as data:
        return str(data["generation"]), str(data["revision"]), data["ids"], data["offsets"], data["vectors"].astype(np.float32)


def nearest(path, question, *, limit=28):
    import numpy as np
    path = Path(path).resolve()
    dest = path.with_suffix(".bge.npz")
    if not dest.is_file() or not (model_dir(path) / "tokenizer.json").is_file() or not question or limit <= 0:
        return []
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro", uri=True)) as conn:
        row = conn.execute("SELECT value FROM metadata WHERE key='generation'").fetchone()
    generation, revision, ids, offsets, vectors = _load(dest, dest.stat().st_mtime_ns)
    if not row or generation != row[0] or revision != MODEL_REV:
        return []
    query = encode(model_dir(path), [QUERY_PREFIX + question])[0]
    scores = np.einsum("ij,j->i", vectors, query)[offsets]
    n = min(limit, len(scores))
    best = np.argpartition(-scores, n-1)[:n]
    return [(int(ids[i]), float(scores[i])) for i in sorted(best, key=lambda i: -scores[i])]


if __name__ == "__main__":
    import argparse
    from policy_rag_index import index_path
    parser = argparse.ArgumentParser(description="准备或构建本地中文 BGE 法规语义索引")
    parser.add_argument("--prepare", action="store_true", help="从固定版本下载校验过的公开模型")
    parser.add_argument("--build", action="store_true")
    parser.add_argument("--index", type=Path, default=index_path())
    args = parser.parse_args()
    if args.prepare: prepare(args.index)
    if args.build: print("Indexed", build(args.index), flush=True)

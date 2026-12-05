"""Start the local-only RAG workbench alongside the production-version preview."""
import argparse
import os
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
from policy_rag_index import index_path

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8879)
    parser.add_argument("--public-excerpts", action="store_true",
                        help="使用现有 DSH 在线模型解读有官方来源的归档短摘录")
    args = parser.parse_args()
    index = index_path()
    if not index.exists():
        parser.exit(1, "先运行 ops/build-policy-rag.py 建立本机索引。\n")
    os.environ.update(HOST="127.0.0.1", PORT=str(args.port), TRUST_PROXY="0", HAINAN_POLICY_RAG="1",
                      HAINAN_RAG_PUBLIC_MODEL="1" if args.public_excerpts else "0",
                      APP_DATA_DIR=str(index.parent/"preview-state"), POLICY_REFRESH_HOURS="0")
    sys.argv = [str(root/"server.py")]
    import server
    server.main()

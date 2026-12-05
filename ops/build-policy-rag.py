"""为已核对的一批本地法规 PDF 创建或更新条款级检索索引。"""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from policy_rag_index import build_archive, folder_receipt, index_path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--receipt", help="PDF 导入回执的 SHA-256")
    source.add_argument("--folder", type=Path, help="上次导入使用的 PDF 根目录")
    parser.add_argument("--output", type=Path, default=index_path(), help="本地 SQLite 索引路径")
    args = parser.parse_args()
    print(json.dumps(build_archive(args.output, args.receipt or folder_receipt(args.folder)), ensure_ascii=False))


if __name__ == "__main__":
    main()

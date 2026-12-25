"""Build or check the public levy index from a local official PDF."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from policy_levy_build import URL, parse_pdf


def main():
    parser = argparse.ArgumentParser(description="从财政部进口征税商品清单 PDF 离线构建一线征税索引")
    parser.add_argument("source", type=Path, help=URL)
    parser.add_argument("--output", type=Path, default=ROOT / "policy-levy.json")
    parser.add_argument("--check", action="store_true", help="逐字节校验已有索引，不写入")
    args = parser.parse_args()
    try:
        data = parse_pdf(args.source.read_bytes())
        raw = (json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
        if args.check or args.output.exists():
            if args.output.read_bytes() != raw:
                parser.error("现有索引与本次构建不一致，请另指定新 --output 进行对照")
        else:
            with args.output.open("xb") as output:
                output.write(raw)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(args.output.name, len(data["rows"]), sha256(raw).hexdigest())


if __name__ == "__main__":
    main()

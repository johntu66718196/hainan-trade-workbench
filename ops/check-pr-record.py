"""Check PR records without executing or logging contributor-provided text."""
import json
import os
import re
from pathlib import Path

SECTIONS = ("改了什么", "怎么验证", "风险与交接")


def missing_sections(body):
    text = re.sub(r"<!--.*?(?:-->|\Z)", "", (body or "").replace("\r\n", "\n"), flags=re.S)
    sections = {}
    current = None
    fence = None
    for line in text.splitlines():
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", line)
        if marker and (fence is None or (marker[1].startswith(fence) and not marker[2].strip())):
            fence = marker[1] if fence is None else None
            continue
        heading = None if fence else re.fullmatch(r" {0,3}#{1,2}\s+(.+?)\s*", line)
        if heading:
            current = heading[1]
            sections.setdefault(current, [])
        elif current:
            sections[current].append(line.strip())
    def filled(name):
        content = " ".join(sections.get(name, [])).strip()
        return bool(re.search(r"[\w\u3400-\u9fff]", content)) and content.casefold() not in {"todo", "tbd", "待补充", "待填写"}
    return [name for name in SECTIONS if not filled(name)]


if __name__ == "__main__":
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    missing = missing_sections(event["pull_request"]["body"])
    if missing:
        raise SystemExit("请在 PR 正文补充以下小节并写明实际情况：" + "、".join(missing))
    print("PR 变更、验证和风险记录齐全。")

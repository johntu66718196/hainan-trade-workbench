"""Register the read-only archive in an existing operator-owned DSH web profile."""
import argparse
import json
import os
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from policy_rag_index import index_path

START = "# hainan-policy-mcp begin"
END = "# hainan-policy-mcp end"


def configure(profile):
    patch = profile / "cordis.patch.yml"
    original = patch.read_bytes()
    config = original.decode("utf-8-sig")
    exe = json.dumps(sys.executable, ensure_ascii=False)
    script = json.dumps(str(Path(__file__).with_name("policy-mcp.py").resolve()), ensure_ascii=False)
    db = json.dumps(str(index_path().resolve()), ensure_ascii=False)
    block = f"""{START}
- insert:
    - id: hainan-policy-archive
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: hainan_archive
        transport: stdio
        command: {exe}
        args: ['-B', '-X', utf8, {script}]
        env:
          HAINAN_POLICY_RAG_INDEX: {db}
        toolCallTimeoutMs: 9000
        startupTimeoutMs: 5000
        reconnect:
          maxAttempts: 2
{END}"""
    if START in config or END in config:
        if config.count(START) != 1 or config.count(END) != 1:
            raise ValueError("unexpected existing bridge markers")
        config = re.sub(re.escape(START) + ".*?" + re.escape(END), lambda _:block, config, flags=re.S)
    else:
        config = config.rstrip() + "\n" + block + "\n"
    # Upgrade this profile's configured account model only; child-specific overrides stay intact.
    config = re.sub(r"(?ms)(^- id: agent-default-model\r?\n(?:(?!^- ).)*?^    reasoningEffort: )high(?=\s*$)", r"\g<1>max", config, count=1)
    data = config.encode("utf-8-sig" if original.startswith(b"\xef\xbb\xbf") else "utf-8")
    if data == original:
        return False
    if not index_path().is_file():
        raise FileNotFoundError("先准备本机 RAG 索引")
    with tempfile.NamedTemporaryFile(dir=profile, delete=False) as out:
        out.write(data)
        staged = Path(out.name)
    try:
        if patch.read_bytes() != original:
            raise RuntimeError("profile changed while editing; retry")
        os.replace(staged, patch)
    finally:
        staged.unlink(missing_ok=True)
    return True


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("profile", type=Path, help="DSH web profile directory")
    print("updated" if configure(cli.parse_args().profile) else "current")

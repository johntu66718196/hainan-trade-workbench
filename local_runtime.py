"""Locate this user's Hainan Trade state from both Explorer and a packaged desktop app."""
import os
from pathlib import Path


def windows_state(relative):
    base = Path(os.environ["LOCALAPPDATA"])
    ordinary = base / "HainanTrade" / relative
    projected = base / "Packages/OpenAI.Codex_2p2nqsd0c76g0/LocalCache/Local/HainanTrade" / relative
    return ordinary if ordinary.exists() or not projected.exists() else projected

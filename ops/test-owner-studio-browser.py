"""Compatibility entry point for the full owner / guest browser test."""
from pathlib import Path
import runpy

if __name__ == "__main__":
    runpy.run_path(str(Path(__file__).with_name("test-owner-browser.py")), run_name="__main__")

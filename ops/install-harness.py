"""Install the project's pinned Node binary and npm dependencies on its Linux host."""
import argparse
import fcntl
import hashlib
import os
import platform
import shutil
import subprocess
import tempfile
import urllib.request
from pathlib import Path


ROOT = Path(os.environ.get("HAINAN_HARNESS_INSTALL_ROOT", "/opt/hainan-trade/harness-runtime-v11819"))
NODE_DIST = "node-v24.14.0-linux-x64"
NODE_SHA256 = "41cd79bb7877c81605a9e68ec4c91547774f46a40c67a17e34d7179ef11729df"


def point(name, target):
    link = ROOT / name
    if link.is_symlink() and link.resolve() == target.resolve():
        return
    staged = ROOT / ("." + name + ".next")
    staged.unlink(missing_ok=True)
    staged.symlink_to(target.relative_to(ROOT))
    os.replace(staged, link)


def install_node(stage):
    node = ROOT / NODE_DIST
    if not node.exists():
        archive = stage / (NODE_DIST + ".tar.xz")
        url = "https://nodejs.org/dist/v24.14.0/" + archive.name
        with urllib.request.urlopen(url, timeout=90) as response, archive.open("wb") as stream:
            shutil.copyfileobj(response, stream)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != NODE_SHA256:
            raise ValueError("Node archive checksum mismatch")
        subprocess.run(["tar", "-xJf", str(archive), "-C", str(stage)], check=True)
        (stage / NODE_DIST).rename(node)
    subprocess.run([str(node / "bin/node"), "--version"], check=True)
    point("bin", node / "bin")


def install_modules(stage, manifest_dir):
    manifest = (manifest_dir / "package.json").read_bytes()
    lock = (manifest_dir / "package-lock.json").read_bytes()
    revision = hashlib.sha256(manifest + b"\x00" + lock).hexdigest()[:20]
    destination = ROOT / ("deps-" + revision)
    if not destination.exists():
        prepared = stage / "deps"
        prepared.mkdir()
        (prepared / "package.json").write_bytes(manifest)
        (prepared / "package-lock.json").write_bytes(lock)
        env = {"PATH": str(ROOT / "bin") + ":/usr/bin:/bin",
               "HOME": str(stage), "npm_config_cache": str(stage / "npm-cache")}
        subprocess.run(["npm", "ci", "--omit=dev", "--ignore-scripts", "--no-audit",
                        "--no-fund"], cwd=prepared, env=env, check=True, timeout=300)
        prepared.chmod(0o755)
        prepared.rename(destination)
    point("node_modules", destination / "node_modules")
    print("Harness dependency set:", revision)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--node-only", action="store_true")
    cli.add_argument("--manifests", type=Path, default=Path(__file__).resolve().parents[1] / "harness")
    options = cli.parse_args()
    if platform.system() != "Linux" or platform.machine() != "x86_64":
        cli.error("This host installer supports Linux x86_64")
    if os.geteuid() != 0:
        cli.error("Run the installer with sudo on the project host")
    ROOT.mkdir(parents=True, exist_ok=True, mode=0o755)
    with (ROOT / "install.lock").open("a") as guard:
        fcntl.flock(guard, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
            stage = Path(tmp)
            install_node(stage)
            if not options.node_only:
                install_modules(stage, options.manifests)


if __name__ == "__main__":
    main()

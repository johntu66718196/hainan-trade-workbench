"""只在 http://127.0.0.1:8875/ 预览 server.py 的 STATIC。无需参数，不启动业务服务。"""
import ast
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import re
import stat
import sys

ROOT = Path(__file__).resolve().parents[1]
ADDRESS = ("127.0.0.1", 8875)
HOST = "%s:%d" % ADDRESS
# Windows 注册表中的 JS、WebP 和音频关联可能随默认应用改变。
MIME = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml", ".webp": "image/webp", ".jpg": "image/jpeg",
    ".mp4": "video/mp4", ".m4a": "audio/mp4", ".mp3": "audio/mpeg",
}


def public_name(name):
    return (isinstance(name, str) and len(name) <= 255
            and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)+", name) is not None
            and not re.match(r"(?i)(?:con|aux|prn|nul|com[0-9]|lpt[0-9])\.", name)
            and Path(name).suffix in MIME)


def requested_name(target):
    # 仅忽略查询串。路径必须是原样的单个文件名，不解码、不归一化、不接受绝对 URL。
    if not target.startswith("/") or "#" in target or not re.fullmatch(r"[!-~]+", target):
        return None
    name = target.partition("?")[0][1:] or "index.html"
    return name if public_name(name) else None


@lru_cache(maxsize=1)
def parse_static(source):
    """缓存键是原始字节，同长度、同时间戳的更改也必须重新校验。"""
    tree = ast.parse(source.decode("utf-8-sig"), "server.py")
    # 顶层 return、重复形参等到编译阶段才会报错。丢弃代码对象，不导入或运行模块。
    compile(tree, "server.py", "exec", dont_inherit=True)
    assignments = [node for node in tree.body if isinstance(node, ast.Assign)
                   and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name)
                   and node.targets[0].id == "STATIC"]
    if len(assignments) != 1 or not isinstance(assignments[0].value, ast.Set):
        raise ValueError("STATIC 必须为唯一的顶层集合字面量")
    assignment = assignments[0]
    # 只认可当前服务的成员判断。经别名或函数传递的集合可能已经被修改。
    allowed = {assignment.targets[0]}
    references = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Name) and node.id == "STATIC":
            references.add(node)
        if isinstance(node, ast.Compare) and len(node.ops) == 1 and isinstance(node.ops[0], (ast.In, ast.NotIn)):
            allowed.add(node.comparators[0])
    if references - allowed:
        raise ValueError("STATIC 不支持动态使用")
    entries = assignment.value.elts
    if not all(isinstance(item, ast.Constant) and public_name(item.value) for item in entries):
        raise ValueError("STATIC 含非常规文件名或类型")
    return frozenset(item.value for item in entries)


def identity(info):
    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise OSError("只允许普通文件")
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def open_readonly(path, flags):
    return os.open(path, flags | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))


def snapshot(path, *, head=False):
    """先核实路径和打开的句柄，读完复核。确认前不发送响应头或文件内容。"""
    if path.parent != ROOT:
        raise OSError("文件越界")
    before = path.lstat()
    expected = identity(before)
    if path.resolve(strict=True) != path or not before.st_size:
        raise OSError("无效的预览文件")
    with open(path, "rb", opener=open_readonly) as stream:
        if identity(os.fstat(stream.fileno())) != expected:
            raise OSError("文件已替换")
        body = b"" if head else stream.read(before.st_size + 1)
        if (not head and len(body) != before.st_size
                or identity(os.fstat(stream.fileno())) != expected or identity(path.lstat()) != expected):
            raise OSError("读取期间文件已变更")
    return before.st_size, body


def asset(target, *, head=False):
    name = requested_name(target)
    if not name:
        return 404, None, 0, b""
    source_path = ROOT / "server.py"
    try:
        _, source = snapshot(source_path)
        if name not in parse_static(source):
            return 404, None, 0, b""
        try:
            size, body = snapshot(ROOT / name, head=head)
        except OSError:
            return 404, None, 0, b""
        # 读取资源期间若主线撤销授权，不能用旧集合交付刚刚读取的文件。
        if source != snapshot(source_path)[1]:
            return 503, None, 0, b""
    except (OSError, SyntaxError, ValueError, RuntimeError, OverflowError):
        return 503, None, 0, b""
    return 200, MIME[Path(name).suffix], size, body


class Preview(BaseHTTPRequestHandler):
    timeout = 20
    default_request_version = "HTTP/1.0"

    def log_message(self, *args):
        # 不让含工单编号的查询串进入控制台或日志。
        pass

    def parse_request(self):
        if not super().parse_request():
            return False
        if self.command not in ("GET", "HEAD"):
            self.send_error(405)
            return False
        # BaseHTTPRequestHandler 会折叠开头的多重斜杠，必须同时核对原始请求行。
        if (self.request_version not in ("HTTP/1.0", "HTTP/1.1")
                or self.requestline != f"{self.command} {self.path} {self.request_version}"
                or self.headers.get_all("Host") != [HOST]
                or self.headers.get_all("Content-Length", []) not in ([], ["0"])
                or any(key in self.headers for key in ("Transfer-Encoding", "Upgrade", "Expect"))):
            self.send_error(400)
            return False
        return True

    def respond(self, status, kind, size, body):
        self.close_connection = True
        self.send_response_only(status)
        self.send_header("Connection", "close")
        self.send_header("Content-Length", str(size))
        if kind:
            self.send_header("Content-Type", kind)
        if status == 405:
            self.send_header("Allow", "GET, HEAD")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def send_error(self, code, message=None, explain=None):
        self.respond(code, None, 0, b"")

    def do_GET(self):
        self.respond(*asset(self.path, head=self.command == "HEAD"))

    do_HEAD = do_GET

    def handle(self):
        try:
            super().handle()
        except ConnectionError:
            self.close_connection = True


class StaticPreview(ThreadingHTTPServer):
    request_queue_size = 128
    allow_reuse_address = False

    def __init__(self):
        super().__init__(ADDRESS, Preview)


def main():
    if len(sys.argv) != 1:
        print(__doc__)
        return 0 if sys.argv[1:] in (["-h"], ["--help"]) else 2
    try:
        with StaticPreview() as server:
            print(__doc__, flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        return 0
    except OSError:
        print("本机预览未能运行，请检查 127.0.0.1:8875 是否已占用。", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

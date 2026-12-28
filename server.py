# -*- coding: utf-8 -*-
r"""
微信媒体库检索与空间分析工具 —— 扫描微信目录中的视频、图片与文件，提供网页浏览与存储占用可视化。

用法:
    python server.py              # 启动后在网页里选择微信文件夹
    python server.py --root D:\xwechat_files\wxid_xxx   # 直接指定目录
    python server.py --port 8787  # 指定端口
    python server.py --scan       # 只扫描并打印统计，不启动服务
"""
import argparse
import gzip
import hashlib
import io
import json
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    from PIL import Image, ImageOps
except Exception:
    Image = None
    ImageOps = None

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(BASE_DIR, "web")
CACHE_DIR = os.environ.get("WXSEARCH_CACHE") or os.path.join(BASE_DIR, ".cache")
THUMB_DIR = os.path.join(CACHE_DIR, "thumbs")
INDEX_FILE = os.path.join(CACHE_DIR, "index.json")
STORAGE_FILE = os.path.join(CACHE_DIR, "storage.json")
TRASH_DIR = os.path.join(BASE_DIR, ".trash")
CFG_FILE = os.environ.get("WXSEARCH_CONFIG") or os.path.join(BASE_DIR, "config.json")

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".heic"}
VIDEO_EXT = {".mp4", ".mov", ".m4v", ".avi", ".mkv", ".webm"}
DOC_EXT = {
    ".pdf", ".doc", ".docx", ".wps", ".xls", ".xlsx", ".et", ".ppt", ".pptx", ".dps",
    ".txt", ".md", ".csv", ".zip", ".rar", ".7z", ".tar", ".gz", ".apk", ".psd", ".ai",
    ".xmind", ".epub", ".mp3", ".wav", ".m4a", ".amr", ".aac", ".flac", ".ogg", ".wma",
}
SKIP_DIRS = {
    ".git", ".svn", "node_modules", "__pycache__", "$RECYCLE.BIN",
    "System Volume Information", ".cache", ".trash",
}
MONTH_RE = re.compile(r"^(?:19|20)\d{2}[-_](?:0[1-9]|1[0-2])$")

# ---- 存储占用统计分类：按扩展名归类 ----
STORAGE_CATS = [
    ("video", "视频", "#35d07f"),
    ("dat", "聊天图片 .dat（加密）", "#8b5cf6"),
    ("image", "图片 / 封面", "#4f9bff"),
    ("doc", "文档", "#ff9f43"),
    ("archive", "压缩包", "#f472b6"),
    ("db", "数据库", "#f5c451"),
    ("audio", "音频", "#22d3ee"),
    ("other", "缓存 / 其他", "#6b7280"),
]
STORAGE_EXTS = {
    "video": VIDEO_EXT,
    "image": IMAGE_EXT,
    "dat": {".dat"},
    "doc": {".pdf", ".doc", ".docx", ".wps", ".xls", ".xlsx", ".et", ".ppt", ".pptx",
            ".dps", ".txt", ".md", ".csv", ".epub", ".xmind"},
    "archive": {".zip", ".rar", ".7z", ".tar", ".gz"},
    "audio": {".mp3", ".wav", ".m4a", ".amr", ".aac", ".flac", ".ogg", ".wma"},
    "db": {".db", ".db-wal", ".db-shm", ".sqlite", ".sqlite3"},
}
STORAGE_EXT_TO_CAT = {}
for _cat, _exts in STORAGE_EXTS.items():
    for _e in _exts:
        STORAGE_EXT_TO_CAT[_e] = _cat


def _storage_cat(ext):
    return STORAGE_EXT_TO_CAT.get(ext, "other")


def compute_storage(root, cancel=None, progress=None):
    """统计整个目录的占用：按类型、按扩展名、按子目录。"""
    t0 = time.time()
    total = 0
    n = 0
    cats = {}
    exts = {}
    dirs = {}
    stack = [(root, "")]
    while stack:
        if cancel and cancel():
            return None
        path, rel = stack.pop()
        try:
            with os.scandir(path) as it:
                for e in it:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            if e.name in SKIP_DIRS or e.name.startswith("."):
                                continue
                            stack.append((e.path, (rel + "/" + e.name) if rel else e.name))
                        elif e.is_file(follow_symlinks=False):
                            sz = e.stat(follow_symlinks=False).st_size
                            total += sz
                            n += 1
                            ext = os.path.splitext(e.name.lower())[1]
                            cat = _storage_cat(ext)
                            slot = cats.get(cat)
                            if slot is None:
                                slot = cats[cat] = [0, 0]
                            slot[0] += sz
                            slot[1] += 1
                            es = exts.get(ext)
                            if es is None:
                                es = exts[ext] = [0, 0, cat]
                            es[0] += sz
                            es[1] += 1
                            seg = rel.split("/") if rel else []
                            dk = "/".join(seg[:2]) if seg else "(根目录)"
                            ds = dirs.get(dk)
                            if ds is None:
                                ds = dirs[dk] = [0, 0]
                            ds[0] += sz
                            ds[1] += 1
                    except OSError:
                        continue
        except OSError:
            continue
        if progress and n % 20000 < 300:
            progress(n)
    cat_list = []
    for key, name, color in STORAGE_CATS:
        slot = cats.get(key)
        cat_list.append({
            "key": key, "name": name, "color": color,
            "size": slot[0] if slot else 0, "count": slot[1] if slot else 0,
        })
    cat_list.sort(key=lambda x: -x["size"])
    ext_list = [{"ext": k, "size": v[0], "count": v[1], "cat": v[2]} for k, v in exts.items()]
    ext_list.sort(key=lambda x: -x["size"])
    dir_list = [{"path": k, "size": v[0], "count": v[1]} for k, v in dirs.items()]
    dir_list.sort(key=lambda x: -x["size"])
    return {
        "root": root,
        "total": total,
        "files": n,
        "scanned": int(time.time()),
        "elapsed": round(time.time() - t0, 1),
        "cats": cat_list,
        "exts": ext_list[:16],
        "extsMore": max(0, len(ext_list) - 16),
        "extsMoreSize": sum(x["size"] for x in ext_list[16:]),
        "dirs": dir_list[:12],
        "dirsMore": max(0, len(dir_list) - 12),
        "dirsMoreSize": sum(x["size"] for x in dir_list[12:]),
    }

STATE_LOCK = threading.Lock()
THUMB_LOCK = threading.Semaphore(4)


# --------------------------------------------------------------------------- #
# 索引扫描
# --------------------------------------------------------------------------- #
def _sha(text, n=10):
    return hashlib.sha1(text.encode("utf-8", "ignore")).hexdigest()[:n]


def _image_size(path):
    if Image is None:
        return 0, 0
    try:
        with Image.open(path) as im:
            w, h = im.size
            if im.getexif().get(274) in (5, 6, 7, 8):
                w, h = h, w
            return int(w), int(h)
    except Exception:
        return 0, 0


def _mp4_probe(path):
    """返回 (时长秒, 宽, 高)，解析失败返回 (None, 0, 0)。"""
    dur, w, h = None, 0, 0
    try:
        fsize = os.path.getsize(path)
        with open(path, "rb") as f:
            def boxes(start, end):
                pos = start
                while pos + 8 <= end:
                    f.seek(pos)
                    hdr = f.read(8)
                    if len(hdr) < 8:
                        return
                    size = int.from_bytes(hdr[0:4], "big")
                    typ = hdr[4:8]
                    head = 8
                    if size == 1:
                        size = int.from_bytes(f.read(8), "big")
                        head = 16
                    elif size == 0:
                        size = end - pos
                    if size < head:
                        return
                    yield typ, pos + head, min(pos + size, end)
                    pos += size

            moov = None
            for typ, bs, be in boxes(0, fsize):
                if typ == b"moov":
                    moov = (bs, be)
                    break
            if not moov:
                return dur, w, h
            for typ, bs, be in boxes(*moov):
                if typ == b"mvhd" and dur is None:
                    f.seek(bs)
                    ver = f.read(1)[0] if f.read(1) else 0
                    f.read(3)
                    if ver == 1:
                        f.read(16)
                        ts = int.from_bytes(f.read(4), "big")
                        d = int.from_bytes(f.read(8), "big")
                    else:
                        f.read(8)
                        ts = int.from_bytes(f.read(4), "big")
                        d = int.from_bytes(f.read(4), "big")
                    if ts:
                        dur = round(d / ts, 2)
                elif typ == b"trak" and not w:
                    for t2, b2, e2 in boxes(bs, be):
                        if t2 == b"tkhd":
                            f.seek(b2)
                            ver = f.read(1)[0] if f.read(1) else 0
                            f.read(3)
                            f.seek(b2 + (84 if ver == 1 else 76))
                            w = int.from_bytes(f.read(4), "big") >> 16
                            h = int.from_bytes(f.read(4), "big") >> 16
                            if w < 0 or w > 20000:
                                w = 0
                            if h < 0 or h > 20000:
                                h = 0
                            break
    except Exception:
        pass
    return dur, w, h


def _classify(name):
    low = name.lower()
    stem, ext = os.path.splitext(low)
    if ext in VIDEO_EXT:
        return "video", stem
    if ext in IMAGE_EXT:
        if stem.endswith("_thumb"):
            return "thumb", stem[:-6]
        return "image", stem
    if ext in DOC_EXT:
        return "file", name
    return None, None


def _month_from_dir(rel_dir):
    for seg in (rel_dir or "").split("/"):
        if MONTH_RE.match(seg):
            return seg
    return ""


def _month_from_ts(ts):
    try:
        return time.strftime("%Y-%m", time.localtime(ts))
    except Exception:
        return "未知"


def scope_key(subpaths):
    return "|".join(subpaths or [])


def load_prev_index(root, subpaths=None):
    try:
        with open(INDEX_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if data.get("root") != root or (data.get("sc") or "") != scope_key(subpaths):
            return {}
        return {it["r"]: it for it in data.get("items", [])}
    except Exception:
        return {}


def walk_entries(root, subpaths=None):
    """用 scandir 递归遍历，返回 (相对目录, [(name, path, size, mtime)])，避免重复 stat。"""
    starts = []
    if subpaths:
        for sub in subpaths:
            p = os.path.join(root, sub.replace("/", os.sep))
            if os.path.isdir(p):
                starts.append((p, sub))
    else:
        starts.append((root, ""))
    stack = list(reversed(starts))
    while stack:
        path, rel = stack.pop()
        dirs = []
        files = []
        try:
            with os.scandir(path) as it:
                for e in it:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            if e.name in SKIP_DIRS:
                                continue
                            dirs.append((e.path, (rel + "/" + e.name) if rel else e.name))
                        elif e.is_file(follow_symlinks=False):
                            st = e.stat(follow_symlinks=False)
                            files.append((e.name, e.path, st.st_size, int(st.st_mtime)))
                    except OSError:
                        continue
        except OSError:
            continue
        dirs.sort(key=lambda x: x[0], reverse=True)
        stack.extend(dirs)
        yield rel, files


def scan(root, subpaths=None, progress=None, cancel=None):
    """扫描目录，返回索引字典。cancel() 返回 True 时放弃本次扫描并返回 None。"""
    prev = load_prev_index(root, subpaths)
    groups = {}
    file_items = []
    total_files = 0
    for rel_dir, files in walk_entries(root, subpaths):
        if cancel and cancel():
            return None
        month = _month_from_dir(rel_dir)
        for fn, fpath, size, mtime in files:
            kind, base = _classify(fn)
            if not kind:
                continue
            total_files += 1
            if kind == "file":
                rel = (rel_dir + "/" + fn) if rel_dir else fn
                ext = os.path.splitext(fn)[1].lower().lstrip(".")
                file_items.append({
                    "i": _sha(rel),
                    "t": "file",
                    "m": month or _month_from_ts(mtime),
                    "n": fn,
                    "x": ext,
                    "r": rel,
                    "pr": "",
                    "s": size,
                    "ts": mtime,
                })
                continue
            key = (rel_dir, base)
            g = groups.get(key)
            if g is None:
                g = groups[key] = {"month": month, "dir": rel_dir, "files": {}}
            g["files"][kind] = (fn, fpath, size, mtime)

    items = list(file_items)
    done = 0
    total_groups = len(groups)
    for (rel_dir, base), g in groups.items():
        done += 1
        if progress and done % 500 == 0:
            progress(done, total_groups)
        if cancel and cancel():
            return None
        month = g["month"]
        f = g["files"]
        video = f.get("video")
        image = f.get("image")
        thumb = f.get("thumb")

        if video:
            kind = "video"
            primary = video
            poster = image or thumb or video
        elif image:
            kind = "photo"
            primary = image
            poster = image
        elif thumb:
            kind = "cover"
            primary = thumb
            poster = thumb
        else:
            continue

        rel = (rel_dir + "/" + primary[0]) if rel_dir else primary[0]
        rel_poster = (rel_dir + "/" + poster[0]) if rel_dir else poster[0]
        old = prev.get(rel)

        if old and old.get("s") == primary[2] and old.get("ts") == primary[3]:
            w, h, dur = old.get("w", 0), old.get("h", 0), old.get("d") or 0
        else:
            w, h = _image_size(poster[1])
            dur = 0
            if kind == "video":
                d, vw, vh = _mp4_probe(primary[1])
                dur = d or 0
                if not w or not h:
                    w, h = vw, vh

        item = {
            "i": _sha(rel),
            "t": kind,
            "m": month or _month_from_ts(primary[3]),
            "n": base,
            "r": rel,
            "pr": rel_poster,
            "s": primary[2],
            "ts": primary[3],
            "d": round(float(dur), 1) if dur else 0,
            "w": w,
            "h": h,
        }
        if kind == "video" and not image and not thumb:
            item["np"] = 1
        items.append(item)

    items.sort(key=lambda x: (x["ts"], x["r"]), reverse=True)
    index = {
        "version": 2,
        "root": root,
        "sc": scope_key(subpaths),
        "scanned": int(time.time()),
        "files": total_files,
        "items": items,
    }
    try:
        os.makedirs(CACHE_DIR, exist_ok=True)
        tmp = INDEX_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(index, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, INDEX_FILE)
    except Exception:
        traceback.print_exc()
    return index


def build_summary(index):
    counts = {"video": 0, "photo": 0, "cover": 0, "file": 0}
    months = {}
    total_size = 0
    for it in index["items"]:
        k = it["t"]
        counts[k] = counts.get(k, 0) + 1
        total_size += it["s"]
        m = it["m"] or "未知"
        slot = months.setdefault(m, {"m": m, "video": 0, "photo": 0, "cover": 0, "file": 0, "n": 0})
        slot[k] = slot.get(k, 0) + 1
        slot["n"] += 1
    return {
        "root": index["root"],
        "scanned": index["scanned"],
        "total": len(index["items"]),
        "counts": counts,
        "size": total_size,
        "months": sorted(months.values(), key=lambda x: x["m"], reverse=True),
    }


# --------------------------------------------------------------------------- #
# 目录识别 / 文件夹浏览
# --------------------------------------------------------------------------- #
def _wechat_accounts(path):
    """目录下的微信账号子目录：[(名称, 关键子目录)]。"""
    out = []
    try:
        with os.scandir(path) as it:
            for e in it:
                try:
                    if not e.is_dir(follow_symlinks=False):
                        continue
                    nm = e.name
                    if nm.lower() in ("all_users", "old_backup"):
                        continue
                    for sub in ("msg", "FileStorage", "Msg"):
                        if os.path.isdir(os.path.join(e.path, sub)):
                            out.append((nm, sub))
                            break
                except OSError:
                    continue
    except OSError:
        pass
    out.sort(key=lambda x: x[0].lower())
    return out


def _is_wechat_dir(path, name=""):
    low = (name or os.path.basename(path.rstrip("\\/"))).lower()
    if low in ("xwechat_files", "wechat files", "msg", "video"):
        return True
    if low.startswith("wxid_"):
        return True
    try:
        if os.path.isdir(os.path.join(path, "msg")) or os.path.isdir(os.path.join(path, "FileStorage")):
            return True
    except OSError:
        pass
    try:
        if _wechat_accounts(path):
            return True
    except Exception:
        pass
    return False


def resolve_scope(path):
    """根据所选路径判断检索范围，返回 {kind, label, subpaths}。"""
    p = os.path.abspath(path)
    base = os.path.basename(p.rstrip("\\/"))
    low = base.lower()
    if os.path.isdir(os.path.join(p, "msg")):
        return {"kind": "account", "label": "微信账号目录 · 已自动检索其中的视频、图片与文件",
                "subpaths": ["msg"], "account": base}
    accts = _wechat_accounts(p)
    if accts:
        subs = [(a + "/" + sub) for a, sub in accts]
        names = [a for a, _ in accts]
        label = "微信数据根目录 · 已自动发现 %d 个账号" % len(subs) if len(subs) > 1 else "微信数据根目录"
        return {"kind": "root", "label": label, "subpaths": subs, "accounts": names}
    if low == "msg":
        return {"kind": "msg", "label": "微信消息目录 · 检索其中的视频、图片与文件", "subpaths": None}
    if low == "video":
        return {"kind": "video", "label": "微信视频目录 · 检索其中的视频与封面图", "subpaths": None}
    return {"kind": "custom", "label": "自定义目录 · 递归检索其中的视频、图片与文件", "subpaths": None}


def detect_suggestions():
    """自动探测本机常见的微信数据目录。"""
    bases = []
    if sys.platform == "win32":
        for c in "CDEFGHIJKLMNOPQRSTUVWXYZ":
            drv = c + ":\\"
            if not os.path.isdir(drv):
                continue
            for sub in ("xwechat_files", "WeChat Files",
                        os.path.join("Documents", "xwechat_files"),
                        os.path.join("Documents", "WeChat Files")):
                q = os.path.join(drv, sub)
                if os.path.isdir(q):
                    bases.append(q)
    home = os.path.expanduser("~")
    for sub in ("Documents/xwechat_files", "Documents/WeChat Files", "xwechat_files", "WeChat Files"):
        q = os.path.join(home, *sub.split("/"))
        if os.path.isdir(q):
            bases.append(q)

    cands = []
    seen = set()

    def seen_before(p):
        k = os.path.normcase(os.path.abspath(p))
        if k in seen:
            return True
        seen.add(k)
        return False

    for base in bases:
        accts = _wechat_accounts(base)
        if not accts:
            continue
        added = 0
        for acct, sub in accts:
            ap = os.path.join(base, acct)
            tags = []
            folders = (("msg/video", "视频"), ("msg/file", "文件"), ("msg/attach", "聊天附件")) \
                if sub == "msg" else \
                (("FileStorage/Video", "视频"), ("FileStorage/File", "文件"), ("FileStorage/Image", "图片"))
            for folder, tag in folders:
                if os.path.isdir(os.path.join(ap, *folder.split("/"))):
                    tags.append(tag)
            if not tags:
                only = {"msg": "msg", "Msg": "Msg", "FileStorage": "FileStorage"}.get(sub, sub)
                if os.path.isdir(os.path.join(ap, only)):
                    tags.append(only)
            if seen_before(ap):
                continue
            cands.append({
                "path": ap,
                "name": acct,
                "kind": "account",
                "note": "微信账号目录",
                "tags": tags,
            })
            added += 1
        if added and not seen_before(base):
            cands.append({
                "path": base,
                "name": os.path.basename(base.rstrip("\\/")),
                "kind": "root",
                "note": "微信数据根目录 · 含 %d 个账号" % added,
                "tags": ["全部账号"],
            })
    return cands


def browse_dir(path):
    p = (path or "").strip().strip('"').strip("'")
    if not p:
        entries = []
        if sys.platform == "win32":
            for c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ":
                d = c + ":\\"
                if os.path.isdir(d):
                    entries.append({"name": c + ":\\", "path": d, "wechat": False, "drive": True})
        else:
            entries.append({"name": "/", "path": "/", "wechat": False, "drive": True})
        return {"ok": True, "path": "", "parent": "", "crumbs": [], "entries": entries,
                "driveMode": True, "looksWechat": False}
    p = os.path.abspath(os.path.expandvars(os.path.expanduser(p)))
    if not os.path.isdir(p):
        return {"ok": False, "error": "目录不存在：%s" % p}
    entries = []
    try:
        with os.scandir(p) as it:
            for e in it:
                try:
                    if not e.is_dir(follow_symlinks=False):
                        continue
                    nm = e.name
                    if nm in SKIP_DIRS or nm.startswith(".") or nm.startswith("$"):
                        continue
                    entries.append({"name": nm, "path": e.path, "wechat": _is_wechat_dir(e.path, nm)})
                except OSError:
                    continue
    except OSError as ex:
        return {"ok": False, "error": "无法读取目录：%s" % ex}
    entries.sort(key=lambda x: (0 if x.get("wechat") else 1, x["name"].lower()))
    pn = p.rstrip("\\/") or p
    if len(pn) == 2 and pn[1] == ":":
        parent = ""
    else:
        parent = os.path.dirname(pn)
    crumbs = []
    cur = pn
    while True:
        crumbs.append({"name": os.path.basename(cur) or cur, "path": cur + (os.sep if len(cur) == 2 and cur[1] == ":" else "")})
        nxt = os.path.dirname(cur)
        if nxt == cur:
            break
        cur = nxt
    crumbs.reverse()
    # 修正盘符根路径的斜杠
    if crumbs:
        first = crumbs[0]["path"]
        if len(first) == 2 and first[1] == ":":
            crumbs[0]["path"] = first + "\\"
    scope = resolve_scope(p)
    return {
        "ok": True, "path": p, "parent": parent, "crumbs": crumbs, "entries": entries,
        "driveMode": False, "looksWechat": _is_wechat_dir(p, os.path.basename(pn)),
        "scope": {"kind": scope["kind"], "label": scope["label"]},
    }


# --------------------------------------------------------------------------- #
# 缩略图
# --------------------------------------------------------------------------- #
def thumb_path(item, width):
    raw = "%s|%s|%s|%s" % (item["r"], item["s"], item["ts"], width)
    return os.path.join(THUMB_DIR, hashlib.sha1(raw.encode("utf-8")).hexdigest()[:28] + ".webp")


def ensure_thumb(item, width=480, src=None):
    dst = thumb_path(item, width)
    if os.path.exists(dst):
        return dst
    src = src or item.get("_p")
    if Image is None or not src or not os.path.exists(src):
        return None
    tmp = dst + ".tmp"
    with THUMB_LOCK:
        if os.path.exists(dst):
            return dst
        try:
            with Image.open(src) as im:
                if ImageOps is not None:
                    im = ImageOps.exif_transpose(im)
                if im.mode not in ("RGB", "L"):
                    im = im.convert("RGB")
                im.thumbnail((width, width * 3), Image.LANCZOS)
                os.makedirs(THUMB_DIR, exist_ok=True)
                im.save(tmp, "WEBP", quality=78, method=4)
            os.replace(tmp, dst)
            return dst
        except Exception:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except OSError:
                pass
            return None


# --------------------------------------------------------------------------- #
# 配置读写
# --------------------------------------------------------------------------- #
def load_config():
    try:
        with open(CFG_FILE, "r", encoding="utf-8") as f:
            cfg = json.load(f)
        return cfg if isinstance(cfg, dict) else {}
    except Exception:
        return {}


def save_config(cfg):
    try:
        tmp = CFG_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
        os.replace(tmp, CFG_FILE)
        return True
    except Exception:
        traceback.print_exc()
        return False


# --------------------------------------------------------------------------- #
# HTTP 服务
# --------------------------------------------------------------------------- #
class App:
    def __init__(self, root, forced=False):
        self.root = os.path.abspath(root) if root else None
        self.forced = forced
        self.scope = resolve_scope(self.root) if self.root else None
        empty = {
            "items": [], "root": self.root or "", "scanned": 0, "files": 0,
            "sc": scope_key((self.scope or {}).get("subpaths")),
        }
        self.index = empty
        self.summary = build_summary(empty)
        self.by_id = {}
        self.state = {"phase": "setup" if not self.root else "idle", "done": 0, "total": 0, "message": ""}
        self.thumb_total = 0
        self.thumb_done = 0
        self.version = 0
        self.gen = 0
        self.lock = threading.Lock()
        self.scan_lock = threading.Lock()
        # 存储占用统计（按当前 root 缓存）
        self.storage = None
        self.storage_dirty = True
        self.storage_state = {"phase": "idle", "done": 0, "message": ""}
        self.storage_gen = 0
        self.storage_running = False
        self.storage_lock = threading.Lock()

    # ---------- 启动 / 切换目录 ----------
    def bootstrap(self):
        if not self.root or not os.path.isdir(self.root):
            self.root = None
            self.scope = None
            self.state = {"phase": "setup", "done": 0, "total": 0, "message": "请选择微信文件夹"}
            return
        self.scope = resolve_scope(self.root)
        cached_store = self._load_storage_cache(self.root)
        if cached_store:
            with self.storage_lock:
                self.storage = cached_store
                self.storage_dirty = False
                self.storage_state = {"phase": "ready", "done": 0, "message": "就绪"}
        token = self.gen
        if self._load_cache():
            # 有缓存：立即就绪，后台静默刷新索引
            self.state.update(phase="ready", done=0, total=0, message="就绪")
            threading.Thread(target=self.rescan,
                             kwargs={"token": token, "reason": "startup", "silent": True}, daemon=True).start()
        else:
            self.state.update(phase="scanning", done=0, total=0, message="正在遍历目录…")
            threading.Thread(target=self.rescan, kwargs={"token": token, "reason": "startup"}, daemon=True).start()

    def _load_cache(self, root=None, scope=None):
        root = root or self.root
        scope = scope or self.scope or {}
        try:
            with open(INDEX_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            if data.get("root") != root or (data.get("sc") or "") != scope_key(scope.get("subpaths")):
                return False
            data.setdefault("items", [])
            with self.lock:
                self.index = data
                self.summary = build_summary(data)
                self.by_id = {it["i"]: it for it in data["items"]}
                self.version += 1
            return True
        except Exception:
            return False

    def set_root(self, path, persist=True):
        p = os.path.abspath(path)
        scope = resolve_scope(p)
        with self.lock:
            self.gen += 1
            token = self.gen
            self.root = p
            self.scope = scope
            empty = {
                "version": 2, "root": p, "sc": scope_key(scope.get("subpaths")),
                "scanned": 0, "files": 0, "items": [],
            }
            self.index = empty
            self.summary = build_summary(empty)
            self.by_id = {}
            self.state = {"phase": "scanning", "done": 0, "total": 0, "message": "正在检索目录…"}
            self.thumb_total = 0
            self.thumb_done = 0
            self.invalidate_storage()
        if persist and not self.forced:
            save_config({"root": p})
        if self._load_cache(p, scope):
            # 之前扫描过同一目录：直接使用缓存秒开，后台静默刷新
            cached_store = self._load_storage_cache(p)
            if cached_store:
                with self.storage_lock:
                    self.storage = cached_store
                    self.storage_dirty = False
                    self.storage_state = {"phase": "ready", "done": 0, "message": "就绪"}
            self.state = {"phase": "ready", "done": 0, "total": 0, "message": "就绪"}
            threading.Thread(target=self.rescan,
                             kwargs={"token": token, "reason": "root-refresh", "silent": True}, daemon=True).start()
        else:
            threading.Thread(target=self.rescan, kwargs={"token": token, "reason": "root"}, daemon=True).start()
        return scope

    def clear_root(self):
        with self.lock:
            self.gen += 1
            self.root = None
            self.scope = None
            empty = {"items": [], "root": "", "scanned": 0, "files": 0, "sc": ""}
            self.index = empty
            self.summary = build_summary(empty)
            self.by_id = {}
            self.state = {"phase": "setup", "done": 0, "total": 0, "message": "请选择微信文件夹"}
            self.version += 1
            self.thumb_total = 0
            self.thumb_done = 0
            self.invalidate_storage()

    # ---------- 扫描 ----------
    def rescan(self, reason="manual", token=None, silent=False):
        if token is None:
            token = self.gen
        if token != self.gen or not self.root:
            return self.index
        with self.scan_lock:
            if token != self.gen or not self.root:
                return self.index
            if not silent:
                self.state.update(phase="scanning", done=0, total=0, message="正在遍历目录…")
            try:
                root = self.root
                subpaths = (self.scope or {}).get("subpaths")
                index = scan(root, subpaths,
                             progress=(None if silent else (lambda d, t: self._scan_progress(d, t, token))),
                             cancel=lambda: token != self.gen)
                if index is None or token != self.gen:
                    return self.index
                summary = build_summary(index)
                with self.lock:
                    if token != self.gen:
                        return self.index
                    self.index = index
                    self.summary = summary
                    self.by_id = {it["i"]: it for it in index["items"]}
                    self.version += 1
                if silent:
                    self.state.update(message="就绪")
                else:
                    self.state.update(phase="ready", done=self.state.get("total", 0), message="就绪")
            except Exception as e:
                traceback.print_exc()
                if token == self.gen and not silent:
                    self.state.update(phase="error", message=str(e))
        return self.index

    def _scan_progress(self, done, total, token=None):
        if token is not None and token != self.gen:
            return
        self.state.update(done=done, total=total, message="正在分析 %d / %d" % (done, total))

    # ---------- 存储占用统计 ----------
    def invalidate_storage(self):
        with self.storage_lock:
            self.storage_gen += 1
            self.storage = None
            self.storage_dirty = True
            self.storage_state = {"phase": "idle", "done": 0, "message": ""}

    def _load_storage_cache(self, root):
        try:
            with open(STORAGE_FILE, "r", encoding="utf-8") as f:
                obj = json.load(f)
            if obj.get("root") == root and isinstance(obj.get("data"), dict) and obj["data"].get("root") == root:
                return obj["data"]
        except Exception:
            pass
        return None

    def _save_storage_cache(self, data):
        try:
            os.makedirs(CACHE_DIR, exist_ok=True)
            tmp = STORAGE_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"root": data["root"], "data": data}, f, ensure_ascii=False, separators=(",", ":"))
            os.replace(tmp, STORAGE_FILE)
        except Exception:
            traceback.print_exc()

    def _start_storage(self, root):
        with self.storage_lock:
            if self.storage_running:
                return
            self.storage_running = True
            self.storage_gen += 1
            gen = self.storage_gen
            self.storage_state = {"phase": "scanning", "done": 0, "message": "正在统计目录占用…"}
        threading.Thread(target=self._storage_worker, args=(root, gen), daemon=True).start()

    def _storage_worker(self, root, gen):
        try:
            data = compute_storage(
                root,
                cancel=lambda: gen != self.storage_gen or self.root != root,
                progress=lambda n: self._storage_progress(n, gen),
            )
            with self.storage_lock:
                if data is not None and gen == self.storage_gen and self.root == root:
                    self.storage = data
                    self.storage_dirty = False
                    self.storage_state = {"phase": "ready", "done": 0, "message": "就绪"}
                    self._save_storage_cache(data)
                elif gen == self.storage_gen and self.root == root and data is None and self.storage_state.get("phase") == "scanning":
                    self.storage_state = {"phase": "idle", "done": 0, "message": ""}
        except Exception as e:
            traceback.print_exc()
            with self.storage_lock:
                if gen == self.storage_gen:
                    self.storage_state = {"phase": "error", "done": 0, "message": str(e)}
        finally:
            with self.storage_lock:
                self.storage_running = False

    def _storage_progress(self, n, gen):
        with self.storage_lock:
            if gen == self.storage_gen:
                self.storage_state.update(done=n, message="正在统计目录占用…（已统计 %d 个文件）" % n)

    def storage_snapshot(self, refresh=False):
        root = self.root
        if not root:
            return {"configured": False, "root": "",
                    "state": {"phase": "setup", "done": 0, "message": "请先选择微信文件夹"}, "data": None}
        if refresh:
            with self.storage_lock:
                self.storage_gen += 1
                self.storage_dirty = True
                self.storage = None
        with self.storage_lock:
            data = self.storage if (self.storage and self.storage.get("root") == root) else None
            dirty = self.storage_dirty
            running = self.storage_running
            state = dict(self.storage_state)
        if data is None and not dirty:
            cached = self._load_storage_cache(root)
            if cached:
                with self.storage_lock:
                    if self.root == root and self.storage is None:
                        self.storage = cached
                        if not self.storage_running:
                            self.storage_state = {"phase": "ready", "done": 0, "message": "就绪"}
                        state = dict(self.storage_state)
                data = cached
        if data is None and not running:
            self._start_storage(root)
            state = {"phase": "scanning", "done": 0, "message": "正在统计目录占用…"}
        elif data is not None and not running:
            state = {"phase": "ready", "done": 0, "message": "就绪"}
        return {"configured": True, "root": root, "state": state, "data": data}

    def abs(self, it):
        return os.path.join(self.root, it["r"].replace("/", os.sep))

    def poster_abs(self, it):
        return os.path.join(self.root, it.get("pr", it["r"]).replace("/", os.sep))

    def item(self, iid):
        return self.by_id.get(iid)

    def delete_items(self, ids):
        """把选中的媒体（视频 + 同名封面/缩略图）或文件移动到项目下的 .trash，可手动恢复。"""
        trash = os.path.join(TRASH_DIR, time.strftime("%Y%m%d-%H%M%S"))
        root_real = os.path.realpath(self.root)
        moved = 0
        groups = set()
        missing = 0
        errors = []
        for iid in ids:
            it = self.by_id.get(iid)
            if not it:
                missing += 1
                continue
            primary = self.abs(it)
            folder = os.path.dirname(primary)
            folder_real = os.path.realpath(folder)
            if folder_real != root_real and not folder_real.startswith(root_real + os.sep):
                errors.append("越界: %s" % it.get("r"))
                continue
            stem = os.path.splitext(os.path.basename(primary))[0]
            if stem.lower().endswith("_thumb"):
                stem = stem[:-6]
            prefix = stem.lower()
            try:
                if it.get("t") == "file":
                    names = [os.path.basename(primary)]
                else:
                    names = [
                        fn for fn in os.listdir(folder)
                        if fn.lower().startswith(prefix + ".")
                        or fn.lower().startswith(prefix + "_thumb.")
                    ]
            except OSError as e:
                errors.append(str(e))
                continue
            hit = 0
            for fn in names:
                src = os.path.join(folder, fn)
                if not os.path.isfile(src):
                    continue
                rel = os.path.relpath(src, self.root)
                dst = os.path.join(trash, rel)
                try:
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    shutil.move(src, dst)
                    moved += 1
                    hit += 1
                except Exception as e:
                    errors.append("%s: %s" % (fn, e))
            if hit:
                groups.add(it.get("r"))
            else:
                missing += 1
        if moved:
            self.invalidate_storage()
        return {
            "ok": True,
            "moved": moved,
            "items": len(groups),
            "missing": missing,
            "errors": errors[:10],
            "trash": trash if moved else "",
        }

    def warm(self):
        """后台预生成缩略图；目录切换或重新扫描后自动跟进新索引。"""
        last_ver = -1
        while True:
            try:
                with self.lock:
                    ver = self.version
                    items = list(self.index["items"])
                if not items:
                    time.sleep(1.0)
                    last_ver = ver
                    continue
                media = [it for it in items if it.get("t") != "file"]
                self.thumb_total = len(media)
                done = 0
                try:
                    for it in media:
                        if os.path.exists(thumb_path(it, 480)):
                            done += 1
                except Exception:
                    done = 0
                self.thumb_done = done
                last_ver = ver
                for it in media:
                    if self.version != last_ver:
                        break
                    if self.state.get("phase") == "scanning":
                        time.sleep(0.3)
                        continue
                    try:
                        if not os.path.exists(thumb_path(it, 480)):
                            ensure_thumb(it, 480, self.poster_abs(it))
                            self.thumb_done += 1
                    except Exception:
                        pass
                    time.sleep(0.02)
                time.sleep(0.4)
            except Exception:
                traceback.print_exc()
                time.sleep(1.0)


APP = None


class Handler(BaseHTTPRequestHandler):
    server_version = "WeChatMedia/2.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    # ---------------- 工具 ----------------
    def _send(self, code, body=b"", ctype="text/plain; charset=utf-8", headers=None, gz=False):
        if gz and isinstance(body, bytes) and len(body) > 1024:
            body = gzip.compress(body, 5)
            headers = dict(headers or {})
            headers["Content-Encoding"] = "gzip"
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        gz = "gzip" in (self.headers.get("Accept-Encoding") or "")
        self._send(code, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}, gz)

    def _read_json(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if not n:
                return {}
            payload = json.loads(self.rfile.read(n).decode("utf-8"))
            return payload if isinstance(payload, dict) else {}
        except Exception:
            return {}

    def _file(self, path, ctype, cache=True, extra=None):
        try:
            st = os.stat(path)
            f = open(path, "rb")
        except OSError:
            self._send(404, b"missing")
            return
        with f:
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(st.st_size))
            self.send_header("Cache-Control",
                             "public, max-age=31536000, immutable" if cache else "no-cache, must-revalidate")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            shutil.copyfileobj(f, self.wfile, 256 * 1024)

    def _range_file(self, path):
        try:
            st = os.stat(path)
            f = open(path, "rb")
        except OSError:
            self._send(404, b"missing")
            return
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        rng = self.headers.get("Range")
        with f:
            if rng:
                m = re.match(r"bytes=(\d*)-(\d*)", rng)
                start, end = 0, st.st_size - 1
                if m:
                    if m.group(1):
                        start = int(m.group(1))
                    if m.group(2):
                        end = int(m.group(2))
                if start >= st.st_size:
                    self._send(416, b"", headers={"Content-Range": "bytes */%d" % st.st_size})
                    return
                end = min(end, st.st_size - 1)
                length = end - start + 1
                self.send_response(206)
                self.send_header("Content-Type", ctype)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, st.st_size))
                self.send_header("Content-Length", str(length))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                f.seek(start)
                remain = length
                while remain > 0:
                    chunk = f.read(min(512 * 1024, remain))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remain -= len(chunk)
            else:
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(st.st_size))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                shutil.copyfileobj(f, self.wfile, 512 * 1024)

    def _query(self):
        parsed = urllib.parse.urlparse(self.path)
        return parsed.path, urllib.parse.parse_qs(parsed.query)

    # ---------------- 路由 ----------------
    def do_GET(self):
        try:
            path, qs = self._query()
            if path == "/" or path == "/index.html":
                return self._static("index.html")
            if path.startswith("/api/"):
                return self._api(path, qs)
            if path.startswith("/static/"):
                return self._static(path[len("/static/"):])
            self._send(404, b"not found")
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            traceback.print_exc()
            try:
                self._send(500, b"error")
            except Exception:
                pass

    def do_POST(self):
        path, qs = self._query()
        if path == "/api/rescan":
            if not APP.root:
                return self._json({"ok": False, "error": "请先选择微信文件夹"}, 400)
            APP.invalidate_storage()
            threading.Thread(target=APP.rescan, kwargs={"reason": "manual"}, daemon=True).start()
            return self._json({"ok": True})
        if path == "/api/root":
            payload = self._read_json()
            p = (payload.get("path") or "").strip().strip('"').strip("'")
            if not p or not os.path.isdir(p):
                return self._json({"ok": False, "error": "目录不存在：" + (p or "（空）")}, 400)
            p = os.path.abspath(p)
            try:
                scope = APP.set_root(p)
            except Exception as e:
                traceback.print_exc()
                return self._json({"ok": False, "error": str(e)}, 500)
            return self._json({"ok": True, "root": p, "scope": scope})
        if path == "/api/delete":
            if not APP.root:
                return self._json({"ok": False, "error": "请先选择微信文件夹"}, 400)
            payload = self._read_json()
            ids = payload.get("ids")
            if not isinstance(ids, list) or not ids:
                return self._json({"ok": False, "error": "没有待删除的项目"}, 400)
            ids = [str(x) for x in ids][:5000]
            res = APP.delete_items(ids)
            if res["moved"]:
                threading.Thread(target=APP.rescan, kwargs={"reason": "after-delete"}, daemon=True).start()
            return self._json(res)
        self._send(404, b"not found")

    def _static(self, name):
        name = os.path.normpath(name).lstrip("\\/")
        full = os.path.join(WEB_DIR, name.replace("/", os.sep))
        if not os.path.abspath(full).startswith(os.path.abspath(WEB_DIR)) or not os.path.exists(full):
            return self._send(404, b"not found")
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith("javascript") or ctype == "application/json":
            ctype += "; charset=utf-8"
        self._file(full, ctype, cache=False)

    def _api(self, path, qs):
        iid = (qs.get("id") or [""])[0]
        if path == "/api/data":
            with APP.lock:
                summary = dict(APP.summary)
                items = APP.index["items"]
                ver = APP.version
                configured = bool(APP.root)
                root = APP.root or ""
                scope = dict(APP.scope) if APP.scope else None
            summary["version"] = ver
            summary["items"] = items
            summary["configured"] = configured
            summary["root"] = root
            summary["scope"] = scope
            return self._json(summary)

        if path == "/api/status":
            return self._json({
                "state": APP.state,
                "thumbs": {"done": APP.thumb_done, "total": APP.thumb_total},
                "version": APP.version,
                "configured": bool(APP.root),
                "root": APP.root or "",
                "scope": APP.scope,
            })

        if path == "/api/storage":
            refresh = (qs.get("refresh") or [""])[0] in ("1", "true", "yes")
            try:
                res = APP.storage_snapshot(refresh=bool(refresh))
            except Exception:
                traceback.print_exc()
                return self._json({
                    "configured": bool(APP.root), "root": APP.root or "",
                    "state": {"phase": "error", "done": 0, "message": "统计失败"},
                    "data": None,
                }, 500)
            return self._json(res)

        if path == "/api/suggest":
            try:
                cands = detect_suggestions()
            except Exception:
                traceback.print_exc()
                cands = []
            return self._json({"ok": True, "candidates": cands})

        if path == "/api/browse":
            p = (qs.get("path") or [""])[0]
            res = browse_dir(p)
            return self._json(res, 200 if res.get("ok") else 400)

        if path == "/api/thumb":
            it = APP.item(iid)
            if not it or it.get("t") == "file":
                return self._send(404, b"no item")
            w = int((qs.get("w") or ["480"])[0])
            w = max(120, min(1200, w))
            tp = ensure_thumb(it, w, APP.poster_abs(it))
            if not tp:
                return self._send(404, b"no thumb")
            return self._file(tp, "image/webp")

        if path == "/api/raw":
            it = APP.item(iid)
            fp = APP.abs(it) if it else ""
            if not it or not os.path.exists(fp):
                return self._send(404, b"no item")
            return self._file(fp, mimetypes.guess_type(fp)[0] or "application/octet-stream")

        if path == "/api/media":
            it = APP.item(iid)
            fp = APP.abs(it) if it else ""
            if not it or not os.path.exists(fp):
                return self._send(404, b"no item")
            return self._range_file(fp)

        if path == "/api/open":
            it = APP.item(iid)
            if not it:
                return self._send(404, b"no item")
            subprocess.Popen('explorer /select,"%s"' % APP.abs(it), shell=False)
            return self._json({"ok": True})

        if path == "/api/path":
            it = APP.item(iid)
            if not it:
                return self._send(404, b"no item")
            return self._json({"path": APP.abs(it)})

        if path == "/api/play":
            it = APP.item(iid)
            if not it:
                return self._send(404, b"no item")
            fp = APP.abs(it)
            if sys.platform == "win32":
                os.startfile(fp)  # noqa
            else:
                subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", fp])
            return self._json({"ok": True})

        if path == "/api/reveal-root":
            if not APP.root:
                return self._json({"ok": False, "error": "尚未选择目录"}, 400)
            subprocess.Popen('explorer "%s"' % APP.root, shell=False)
            return self._json({"ok": True})

        if path == "/api/trash":
            try:
                os.makedirs(TRASH_DIR, exist_ok=True)
            except Exception:
                pass
            subprocess.Popen('explorer "%s"' % TRASH_DIR, shell=False)
            return self._json({"ok": True, "path": TRASH_DIR})

        if path == "/api/clear-cache":
            removed = 0
            try:
                if os.path.isdir(THUMB_DIR):
                    for fn in os.listdir(THUMB_DIR):
                        try:
                            os.remove(os.path.join(THUMB_DIR, fn))
                            removed += 1
                        except OSError:
                            pass
            except Exception:
                pass
            return self._json({"ok": True, "removed": removed})

        self._send(404, b"unknown api")


def pick_root(cli_root):
    if cli_root:
        return cli_root
    r = load_config().get("root")
    if r and os.path.isdir(r):
        return r
    return None


def port_open(port):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.3)
    try:
        return s.connect_ex(("127.0.0.1", port)) == 0
    finally:
        s.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=None)
    ap.add_argument("--port", type=int, default=8777)
    ap.add_argument("--scan", action="store_true")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--no-warm", action="store_true")
    args = ap.parse_args()

    root = pick_root(args.root)
    if root:
        root = os.path.abspath(root)
        if not os.path.isdir(root):
            print("[错误] 找不到目录:", root)
            sys.exit(1)
    os.makedirs(THUMB_DIR, exist_ok=True)

    global APP
    APP = App(root, forced=bool(args.root))

    if args.scan:
        if not root:
            print("尚未配置目录，请先用 --root 指定微信文件夹。")
            sys.exit(1)
        t0 = time.time()
        sc = resolve_scope(root)
        idx = scan(root, sc.get("subpaths"))
        s = build_summary(idx)
        print(json.dumps({k: v for k, v in s.items() if k != "months"}, ensure_ascii=False, indent=2))
        print("检索范围:", sc["label"])
        print("耗时 %.2fs，月份 %d 个" % (time.time() - t0, len(s["months"])))
        return

    if port_open(args.port):
        print("端口 %d 已被占用，直接打开已有服务。" % args.port)
        if not args.no_browser:
            webbrowser.open("http://127.0.0.1:%d/" % args.port)
        return

    print("=" * 56)
    print(" 微信媒体库检索与空间分析工具")
    print(" WeChat Media Library & Storage Analyzer")
    print(" 目录:", root or "（未选择，请在网页中选择微信文件夹）")
    print("=" * 56)

    httpd = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    httpd.daemon_threads = True

    # 有缓存时先秒开页面，再在后台增量刷新索引
    APP.bootstrap()
    if root and APP.scope:
        print("检索范围:", APP.scope["label"])
    if APP.summary["total"]:
        print("已载入缓存索引: %d 项" % APP.summary["total"])

    if not args.no_warm:
        threading.Thread(target=APP.warm, daemon=True).start()

    url = "http://127.0.0.1:%d/" % args.port
    print("服务已启动:", url)
    print("关闭此窗口即可停止服务。")
    if not args.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")


if __name__ == "__main__":
    main()
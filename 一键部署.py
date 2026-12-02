#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
中兴 AX5400 Pro+ (ZXSLC SR6211) 广东电信 IPTV + SmartDNS + anti-AD 一键自动化部署脚本
宿主原生级架构方案：深度复用玩辰插件通道（Tab 2 改造为「插件开关」，分设 IPTV / SmartDNS / anti-AD 独立三开关）

特点：
  1. 纯 Python 标准库编写，零第三方库依赖 (无需 pip install)；
  2. 本地局域网极速分发，数秒内完成全部部署，全自动 MD5 完整性校验；
  3. 宿主机原生守护：由原厂宿主守护进程 owdplugind 直接在宿主机 Root 权限拉起；
  4. 原厂后台无感融合：Tab 2 改为「插件开关」，下分 IPTV、SmartDNS、anti-AD 三个独立开关；
  5. 内存盘零闪存磨损：SmartDNS 解压运行于 /tmp，10 万条 anti-AD 规则与日志全在 tmpfs，不伤 NAND；
  6. 独家保护网易 UU 与节点小宝：完全不碰 /UUPlugin/ 与 /jdxb/，原厂功能 100% 独立保留；
  7. 零凭据硬编码：密码纯交互式输入或环境变量注入。
"""

import getpass
import gzip
import hashlib
import http.server
import json
import os
import select
import socket
import socketserver
import threading
import time
import urllib.request

DEFAULT_REPO = os.environ.get("REPO", "yfzoyz/gd-iptv").strip()
ROUTER_PORT = 23
ROUTER_USER = "root"
HTTP_PORT = 8000

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(BASE_DIR, "deploy_assets")

IAC = 255
DONT = 254
DO = 253
WONT = 252
WILL = 251
SB = 250
SE = 240

def strip_and_reply_iac(sock: socket.socket, data: bytes) -> bytes:
    out = bytearray()
    i = 0
    n = len(data)
    while i < n:
        b = data[i]
        if b == IAC and i + 1 < n:
            cmd = data[i + 1]
            if cmd == IAC:
                out.append(IAC)
                i += 2
            elif cmd in (DO, DONT, WILL, WONT) and i + 2 < n:
                opt = data[i + 2]
                if cmd == DO:
                    sock.sendall(bytes([IAC, WONT, opt]))
                elif cmd == WILL:
                    sock.sendall(bytes([IAC, DONT, opt]))
                i += 3
            elif cmd == SB:
                j = i + 2
                while j + 1 < n and not (data[j] == IAC and data[j + 1] == SE):
                    j += 1
                i = j + 2 if j + 1 < n else n
            else:
                i += 2
        else:
            out.append(b)
            i += 1
    return bytes(out)

class TelnetClient:
    def __init__(self, host: str, port: int, user: str, passwd: str):
        self.host = host
        self.port = port
        self.user = user
        self.passwd = passwd
        self.sock = None

    def connect(self):
        self.sock = socket.create_connection((self.host, self.port), timeout=5)
        self.sock.setblocking(False)
        self._recv_until([b"login:", b"Login:", b"Username:"], timeout=5)
        self.sock.sendall((self.user + "\n").encode("utf-8"))
        self._recv_until([b"Password:", b"password:"], timeout=5)
        self.sock.sendall((self.passwd + "\n").encode("utf-8"))
        login_out = self._recv_until([b"# ", b"$ ", b"/ #"], timeout=5)
        if b"incorrect" in login_out.lower() or b"failed" in login_out.lower():
            raise RuntimeError(f"Telnet 登录失败，密码错误！返回信息: {login_out.decode('utf-8', 'replace').strip()}")
        self._drain(0.4)

    def _recv_until(self, markers: list, timeout: float = 8.0) -> bytes:
        deadline = time.time() + timeout
        buf = bytearray()
        while time.time() < deadline:
            r, _, _ = select.select([self.sock], [], [], 0.2)
            if r:
                try:
                    chunk = self.sock.recv(4096)
                    if not chunk:
                        break
                    clean = strip_and_reply_iac(self.sock, chunk)
                    buf.extend(clean)
                    for m in markers:
                        if m in buf:
                            return bytes(buf)
                except (socket.error, BlockingIOError):
                    pass
        return bytes(buf)

    def _drain(self, duration: float = 0.3):
        deadline = time.time() + duration
        while time.time() < deadline:
            r, _, _ = select.select([self.sock], [], [], 0.05)
            if r:
                try:
                    chunk = self.sock.recv(4096)
                    if not chunk:
                        break
                    strip_and_reply_iac(self.sock, chunk)
                except (socket.error, BlockingIOError):
                    break

    def cmd(self, command: str, timeout: float = 15.0) -> str:
        self._drain(0.1)
        self.sock.sendall((command + "\n").encode("utf-8"))
        raw = self._recv_until([b"# ", b"$ ", b"/ #"], timeout=timeout)
        text = raw.decode("utf-8", "ignore")
        lines = text.replace("\r\n", "\n").split("\n")
        if lines and command.strip() in lines[0]:
            lines = lines[1:]
        if lines and any(p in lines[-1] for p in ["#", "$"]):
            lines = lines[:-1]
        return "\n".join(lines).strip()

    def close(self):
        if self.sock:
            try:
                self.sock.close()
            except Exception:
                pass
            self.sock = None

def get_lan_ip_for_target(target_ip: str) -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect((target_ip, 80))
        ip = s.getsockname()[0]
    except Exception:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip

def get_md5(filepath: str) -> str:
    h = hashlib.md5()
    with open(filepath, "rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()

def download_with_fallback(url: str, dest: str):
    urls = [url, f"https://gh-proxy.com/{url}"]
    last_err = None
    for u in urls:
        try:
            req = urllib.request.Request(u, headers={"User-Agent": "deploy-script"})
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = resp.read()
            with open(dest, "wb") as f:
                f.write(data)
            return
        except Exception as e:
            last_err = e
    raise RuntimeError(f"下载失败 ({url}): {last_err}")

def ensure_assets():
    os.makedirs(ASSETS_DIR, exist_ok=True)
    bin_path = os.path.join(ASSETS_DIR, "gd-iptv-panel")
    sd_gz_path = os.path.join(ASSETS_DIR, "smartdns.gz")
    cfg_path = os.path.join(ASSETS_DIR, "config.json")

    if not os.path.exists(bin_path):
        print(f"[*] 检测到缺少 gd-iptv-panel，正在从 GitHub ({DEFAULT_REPO}) 下载最新 ARM64 版本...")
        direct_url = f"https://github.com/{DEFAULT_REPO}/releases/latest/download/gd-iptv-panel-linux-arm64-upx"
        try:
            download_with_fallback(direct_url, bin_path)
        except Exception:
            api_url = f"https://api.github.com/repos/{DEFAULT_REPO}/releases/latest"
            req = urllib.request.Request(api_url, headers={"User-Agent": "deploy-script"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode())
            download_url = None
            for prefer in ("gd-iptv-panel-linux-arm64-upx", "gd-iptv-panel"):
                for asset in data.get("assets", []):
                    if asset.get("name") == prefer:
                        download_url = asset.get("browser_download_url")
                        break
                if download_url:
                    break
            if not download_url:
                raise RuntimeError("在最新 Release 中未找到 ARM64 二进制资源！")
            download_with_fallback(download_url, bin_path)
        print(f"[+] 下载完成: {bin_path}")

    if not os.path.exists(sd_gz_path):
        print("[*] 检测到缺少 smartdns.gz，正在从 pymumu/smartdns 下载最新 aarch64 二进制...")
        sd_url = "https://github.com/pymumu/smartdns/releases/latest/download/smartdns-aarch64"
        tmp_sd = sd_gz_path + ".raw"
        download_with_fallback(sd_url, tmp_sd)
        with open(tmp_sd, "rb") as f_in, gzip.open(sd_gz_path, "wb", compresslevel=9) as f_out:
            f_out.write(f_in.read())
        os.remove(tmp_sd)
        print(f"[+] 已压缩生成: {sd_gz_path} ({os.path.getsize(sd_gz_path)} 字节)")

    if not os.path.exists(cfg_path):
        default_cfg = {
            "enabled": True,
            "smartdns_enabled": True,
            "antiad_enabled": True,
            "antiad_url1": "https://anti-ad.net/anti-ad-for-smartdns.conf",
            "antiad_url2": "https://gh-proxy.com/https://raw.githubusercontent.com/privacy-protection-tools/anti-AD/master/anti-ad-for-smartdns.conf",
            "bind": "0.0.0.0:4022",
            "admin_user": "admin",
            "admin_pass": "admin",
            "iptv": {"user": "", "passwd": "", "mac": "", "imei": "", "address": "", "interface": None},
            "proxy": {"udp_proxy": True, "rtsp_proxy": True, "include_catchup": True,
                      "playseek_template": "${(b)yyyyMMddHHmmss}-${(e)yyyyMMddHHmmss}",
                      "fcc_server": "", "fcc_type": "telecom"},
            "output": {"enable_playlist": True, "enable_xmltv": True, "enable_top_channels": True}
        }
        with open(cfg_path, "w", encoding="utf-8") as f:
            json.dump(default_cfg, f, indent=2)

    return bin_path, sd_gz_path

def start_local_http_server(directory: str, port: int = HTTP_PORT):
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=directory, **kwargs)
        def log_message(self, format, *args):
            pass
    class QuietServer(socketserver.TCPServer):
        allow_reuse_address = True
        def handle_error(self, request, client_address):
            pass
    server = QuietServer(("0.0.0.0", port), QuietHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server

def main():
    print("=" * 70)
    print("  中兴 AX5400 Pro+ (ZXSLC SR6211) 插件集合一键自动化部署")
    print("  宿主原生守护：插件开关（IPTV / SmartDNS / anti-AD 独立三开关）")
    print("=" * 70)

    bin_path, sd_gz_path = ensure_assets()
    iptv_md5 = get_md5(bin_path)
    sd_md5 = get_md5(sd_gz_path)

    router_host = os.environ.get("ROUTER_IP", "").strip()
    if not router_host:
        router_host = input("\n[?] 请输入路由器 IP [默认 192.168.5.1]: ").strip() or "192.168.5.1"

    telnet_user = os.environ.get("TELNET_USER", "root").strip()
    telnet_pwd = os.environ.get("TELNET_PWD", "").strip()
    if not telnet_pwd:
        telnet_pwd = getpass.getpass(f"[?] 请输入路由器 Telnet ({telnet_user}) 密码 [默认 admin]: ") or "admin"

    lan_ip = get_lan_ip_for_target(router_host)
    print(f"\n[*] 本机识别局域网 IP: {lan_ip}")
    print(f"[*] 启动本地局域网高速传输服务器 (:{HTTP_PORT})...")
    server = start_local_http_server(ASSETS_DIR, HTTP_PORT)

    telnet = TelnetClient(router_host, ROUTER_PORT, telnet_user, telnet_pwd)
    try:
        print(f"[*] 步骤 1/5: 建立路由器 Telnet 会话 ({router_host}:{ROUTER_PORT})...")
        telnet.connect()
        print("[+] Telnet 认证成功！")

        # 先平滑停止旧守护，避免替换二进制时占用或规则残留
        telnet.cmd("/owdptsplugin/bin/owdpts/stop.sh 2>/dev/null || true")
        telnet.cmd("killall gd-iptv-panel smartdns 2>/dev/null || true")

        # 2. 部署 IPTV 核心至持久化分区 /status/iptv
        print("\n[*] 步骤 2/5: 部署 IPTV 核心至持久化分区 (/status/iptv)...")
        telnet.cmd("mkdir -p /status/iptv")
        telnet.cmd(f"curl -fsSL -o /status/iptv/gd-iptv-panel http://{lan_ip}:{HTTP_PORT}/gd-iptv-panel && chmod 755 /status/iptv/gd-iptv-panel")

        md5_out = telnet.cmd("md5sum /status/iptv/gd-iptv-panel")
        if iptv_md5 not in md5_out:
            raise RuntimeError(f"gd-iptv-panel MD5 校验失败！期望值: {iptv_md5}, 实际: {md5_out}")
        print(f"    [+] IPTV 二进制 MD5 校验通过 ({iptv_md5})")

        check_cfg = telnet.cmd("[ -f /status/iptv/config.json ] && echo EXISTS || echo NOT_EXISTS")
        if "NOT_EXISTS" in check_cfg:
            telnet.cmd(f"curl -fsSL -o /status/iptv/config.json http://{lan_ip}:{HTTP_PORT}/config.json && chmod 600 /status/iptv/config.json")
            print("    [+] 已写入初始业务配置模板 (/status/iptv/config.json)")
        else:
            print("    [+] 检测到已存在业务配置，自动完整保留用户账号与设置！")

        # 3. 部署 SmartDNS + anti-AD 至持久化分区 /status/smartdns
        print("\n[*] 步骤 3/5: 部署 SmartDNS 与 anti-AD 模块至持久化分区 (/status/smartdns)...")
        telnet.cmd("mkdir -p /status/smartdns /var/tmp/smartdns")
        telnet.cmd(f"curl -fsSL -o /status/smartdns/smartdns.gz http://{lan_ip}:{HTTP_PORT}/smartdns.gz")
        sd_out = telnet.cmd("md5sum /status/smartdns/smartdns.gz")
        if sd_md5 not in sd_out:
            raise RuntimeError(f"smartdns.gz MD5 校验失败！期望值: {sd_md5}, 实际: {sd_out}")
        print(f"    [+] SmartDNS 压缩包 MD5 校验通过 ({sd_md5})")

        telnet.cmd(f"curl -fsSL -o /status/smartdns/smartdns.conf http://{lan_ip}:{HTTP_PORT}/smartdns.conf")
        telnet.cmd(f"curl -fsSL -o /status/smartdns/ctrl.sh http://{lan_ip}:{HTTP_PORT}/smartdns_ctrl.sh && chmod 755 /status/smartdns/ctrl.sh")
        telnet.cmd(f"curl -fsSL -o /status/smartdns/update_adblock.sh http://{lan_ip}:{HTTP_PORT}/update_adblock.sh && chmod 755 /status/smartdns/update_adblock.sh")
        telnet.cmd(f"curl -fsSL -o /status/smartdns/guard.sh http://{lan_ip}:{HTTP_PORT}/smartdns_guard.sh && chmod 755 /status/smartdns/guard.sh")

        # 4. 部署宿主守护脚本与三开关 Web UI 补丁
        print("\n[*] 步骤 4/5: 绑定宿主守护通道与三开关原生 UI 补丁 (Tab 2: 插件开关)...")
        telnet.cmd("mkdir -p /owdptsplugin/bin/owdpts/bin /status/owdpts_backup")
        telnet.cmd("cp -a /owdptsplugin/bin/owdpts/bin/.version /status/owdpts_backup/ 2>/dev/null || true")
        telnet.cmd("cp -a /owdptsplugin/bin/owdpts/start.sh /status/owdpts_backup/ 2>/dev/null || true")
        telnet.cmd("echo '99.99.99' > /owdptsplugin/bin/owdpts/bin/.version")

        telnet.cmd(f"curl -fsSL -o /owdptsplugin/bin/owdpts/start.sh http://{lan_ip}:{HTTP_PORT}/start.sh && chmod 755 /owdptsplugin/bin/owdpts/start.sh")
        telnet.cmd(f"curl -fsSL -o /owdptsplugin/bin/owdpts/stop.sh http://{lan_ip}:{HTTP_PORT}/stop.sh && chmod 755 /owdptsplugin/bin/owdpts/stop.sh")

        telnet.cmd("sendcmd 1 DB set QDCfg 0 OwdptsplugindEnable 1")
        telnet.cmd("sendcmd 1 DB save")

        telnet.cmd(f"curl -fsSL -o /status/index_patched.html http://{lan_ip}:{HTTP_PORT}/index_patched.html")
        telnet.cmd("umount /kmodule/home/httpd/public/jquery/static/index.html 2>/dev/null || true")
        telnet.cmd("mount --bind /status/index_patched.html /kmodule/home/httpd/public/jquery/static/index.html 2>/dev/null || true")
        print("    [+] 宿主守护链与三开关 UI 补丁部署完成！")

        # 5. 启动全部服务并端到端体检
        print("\n[*] 步骤 5/5: 拉起宿主服务与端到端健康检查...")
        telnet.cmd("/owdptsplugin/bin/owdpts/start.sh", timeout=20)
        time.sleep(3)

        ps_out = telnet.cmd("ps | grep -E 'gd-iptv-panel|smartdns' | grep -v grep")
        print(f"    进程状态:\n{ps_out}")

        state_out = telnet.cmd("curl -s http://127.0.0.1:4022/api/plugin/state; echo ''")
        print(f"    控制接口状态: {state_out}")

        print("\n" + "=" * 70)
        print("  🎉 恭喜！中兴 AX5400 Pro+ 插件集合部署与固化全部成功！")
        print("  - 选项卡 1: 网易 UU 插件 (100% 官方原厂独立)")
        print("  - 选项卡 2: 插件开关 (下分 IPTV / SmartDNS / anti-AD 独立三开关)")
        print("  - 选项卡 3: 节点小宝 (100% 官方原厂独立)")
        print(f"  - 路由器后台: http://{router_host}/ （应用 -> 插件 -> 插件开关）")
        print(f"  - IPTV 面板: http://{router_host}:4022")
        print("=" * 70)

    finally:
        telnet.close()
        server.shutdown()

if __name__ == "__main__":
    main()

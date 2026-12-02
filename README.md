# gd-iptv-panel

广东电信 IPTV 播放列表 + EPG + 内置 RTSP/UDP 代理面板，**专为低资源路由器（OpenWrt / ARM / x86）优化重构**。

- **极致轻量单二进制**：基于 `hyper` 1.x + 单线程 Tokio 运行时，无 `actix-web` / `reqwest` / `rustls` / `xml-rs` / `chrono` / `regex` 等重型依赖。
- **超低资源占用**：静态 musl 二进制体积小、单线程常驻低内存、EPG 流式输出（不整包缓存到内存）、支持 OpenWrt tmpfs 图标缓存不伤闪存。
- **开箱即用**：内置 UDP 组播（`/rtp/`）与 RTSP（`/rtsp/`）代理，支持出站网卡/VLAN 绑定，无需额外部署 `rtp2httpd`。

| 服务 | 地址 |
|---|---|
| 配置面板 | `http://<host>:4022/` |
| 播放列表 | `http://<host>:4022/playlist` |
| EPG (XMLTV) | `http://<host>:4022/xmltv` |

---

## 一、前置条件

- IPTV 账号需已由机顶盒注册并绑定真实 MAC。
- 部署设备（路由器 / 旁路由 / Linux 主机）需能访问 IPTV 专网并接收 IGMP 组播。
- 支持架构：`linux/amd64`、`linux/arm64`、`linux/armv7`（全静态 musl 二进制，无 glibc 依赖）。

---

## 二、安装部署

### 方式 A：一键脚本（自动识别 OpenWrt `procd` 与 `systemd`）

```sh
curl -fsSL https://raw.githubusercontent.com/yfzoyz/gd-iptv/main/install.sh | sh
```

常用管理命令：

```sh
./install.sh upgrade     # 升级（失败自动回滚）
./install.sh restart     # 重启
./install.sh status      # 状态
./install.sh logs        # 实时日志
./install.sh uninstall   # 卸载
```

> 在 OpenWrt 上，脚本会自动生成 `/etc/init.d/gd-iptv-panel`（procd），并将日志指向 `/tmp`（内存盘），避免频繁写入路由器闪存。

---

### 方式 B：ZXSLC SR6211 / 中兴 AX5400 Pro+ 路由器（ARM64 / Linux 4.1.25 / 宿主原生级自动化）

针对中兴 AX5400 Pro+（ZXSLC SR6211），提供纯 Python 零依赖的 Windows **一键自动化部署程序（终极方案：宿主原生守护 · 复用玩辰插件通道为「插件开关」，独立控制 IPTV + SmartDNS + anti-AD）**：

#### 1. 核心架构与底层运行原理

中兴 AX5400 Pro+ 采用中兴自研微内核固件架构（非标准 OpenWrt），无 `procd` 或 `/etc/init.d/`，且根分区 `/dev/root`（MTD8）为只读且 100% 占满（ENOSPC 无法写入）。本项目通过深入逆向固件后台守护链与持久化 Flash 机制，实现了真正的**宿主机 Root 原生自启与无感融合**：

```mermaid
flowchart TD
    subgraph 宿主开机自启链 Host Boot Chain
        INIT["开机 /etc/init.norm"] --> PC["核心管控进程 pc"]
        PC --> OWD["宿主守护进程 /kmodule/bin/owdplugind"]
        OWD -->|"读取 QDCfg 表<br/>OwdptsplugindEnable=1"| VER{"版本比对<br/>.version=99.99.99 > 2.3.16"}
        VER -->|"阻断原厂覆写"| START["/owdptsplugin/bin/owdpts/start.sh"]
        START --> MNT["mount --bind /status/index_patched.html<br/>至 /kmodule/.../index.html"]
        START --> IPTV["宿主机常驻服务<br/>/status/iptv/gd-iptv-panel :4022"]
        START --> SD["按开关配置解压至 /tmp/smartdns<br/>监听 :6053 + 加载 /var/tmp anti-AD 规则"]
        SD --> FW["iptables :53 -> :6053 & ip6tables REJECT :53"]
    end

    subgraph 原厂 Web 后台 Web Management UI
        MNT --> HTTPD["原厂 httpd 服务"]
        HTTPD --> PANE1["选项卡 1: 网易 UU 插件 (100% 原厂未动)"]
        HTTPD --> PANE2["选项卡 2: 插件开关 (独立控制 IPTV / SmartDNS / anti-AD)"]
        HTTPD --> PANE3["选项卡 3: 节点小宝 (100% 原厂未动)"]
    end
```

##### 原理解析要点：
1. **彻底规避容器隔离陷阱**：
   原厂「节点小宝」运行在独立 LXC 容器内（独立 Mount Namespace），容器内的挂载对宿主机的 `httpd` 隐形，导致重启后前端 UI 补丁必然回弹。而「玩辰插件」（`owdpts`）的守护进程 `owdplugind`（PID 1894，PPID 825）**直接运行在宿主机的全局根命名空间**中，具备执行全局 `mount --bind` 与配置 `iptables`/`ip6tables` 的最高特权。
2. **「插件开关」三合一原生联动**：
   将原厂后台 Tab 2 改造成**「插件开关」**（Element UI 原生配色、黑色提示文本与模块分割线），内部拆分出三个独立开关并由 `:4022` 宿主 API 统一持久化与实时热切换：
   - **IPTV**：控制播放列表、EPG 与 RTSP/UDP 组播代理启停，开启后提供设置页面直达链接；
   - **SmartDNS**：控制 `smartdns`（`:6053` UDP + TCP 监听，并发测速优选 `223.5.5.5` / `119.29.29.29` / `114.114.114.114` 与 DoT `223.6.6.6` / `1.12.12.12`）及 `br0:53` DNS 透明重定向（含 `ip6tables` 快速 REJECT 防 IPv6 DNS 绕过），关闭时自动清理规则并还原原厂 `dnsmasq`；
   - **anti-AD**：控制是否加载 ~10 万条中文区/电视盒子/App 去广告规则（`anti-ad-for-smartdns.conf`，仅支持 SmartDNS `address /domain/...` 格式）；开关下方内置**规则链接 1（主用）** 与 **规则链接 2（备用）** 编辑框，采用主备容灾机制（链接 1 失效或超时时自动切换链接 2，不会合并叠加；留空链接 2 可使用单链接），支持一键更新及 24 小时后台自动刷新。
3. **版本防覆盖锁 & 开机 PPPoE 快速自愈**：
   - 固件开机时会检测 `/owdptsplugin/bin/owdpts/bin/.version` 是否小于 `/etc/owdpts/bin/.version`（`2.3.16`）。我们将持久化分区内的版本号锁定为 `99.99.99`，原厂开机解包逻辑自动判定为最新，**彻底终身杜绝原厂固件解包覆盖自定义脚本**；
   - 针对刚通电开机时 WAN 口 PPPoE 尚未拨通的情况，守护进程 `/status/smartdns/guard.sh`（单实例防重入）会以 **20 秒间隔快速重试拉取 anti-AD 规则**直至成功加载，随后转为每 60 秒巡检一次服务与防火墙规则、每 24 小时自动更新一次规则。
4. **安全持久化与零闪存磨损架构**：
   - `/status`（MTD11，5MB JFFS2 rw）：存放 `gd-iptv-panel`（~569KB UPX）、压缩版 `smartdns.gz`（~2.13MB）、`smartdns.conf`、控制脚本及 `index_patched.html`；
   - `/owdptsplugin/bin`（MTD10，640KB JFFS2 rw）：存放宿主自启与守护脚本；
   - `/tmp` 与 `/var/tmp`（tmpfs 内存盘）：`smartdns` 解压运行时程序、约 3MB 的 `anti-ad.conf` 规则、日志与 PID 全部落在内存盘，**实现日常运行对 NAND Flash 零写入磨损**。
5. **互不干扰的三权分立**：
   - **网易 UU 插件**：位于 `/UUPlugin/`（MTD9），完全独立，分毫不碰；
   - **插件开关（IPTV / SmartDNS / anti-AD）**：接管选项卡 2，三个功能各自独立开关；
   - **节点小宝**：位于 `/jdxb/`（MTD15），100% 官方原厂 `start.sh`。

---

#### 2. 一键极速部署步骤

1. 在电脑端直接双击运行 `一键部署.bat`（或 `python 一键部署.py`）；
2. 脚本将自动获取最新 ARM64 二进制（`gd-iptv-panel-linux-arm64-upx`）与最新 `smartdns-aarch64`（内置 `gh-proxy.com` 镜像回退），连接路由器 Telnet 完成下发、MD5 完整性校验、持久化写入与宿主守护链绑定；
3. 部署完成后，打开路由器管理页面（应用 -> 插件 -> **插件开关**），即可独立控制 **IPTV**、**SmartDNS** 与 **anti-AD** 三个开关。

#### 3. 路由器固件重置后的快速恢复

- 第一步：登录路由器后台「系统管理」->「备份与恢复」->「恢复配置」，上传包含 Telnet 激活的配置备份包（`config.bin`），等待 1 分钟重启；
- 第二步：双击运行 `一键部署.bat`，脚本将自动完成全套服务的全自动复原与固化（若 `/status/iptv/config.json` 仍存在则自动保留原有业务配置）。

#### 4. 生效验证与旁路由分流说明

- **SmartDNS 生效验证**：
  - 点击界面内的「网易 DNS 检测」或「DNSLeakTest」，或终端连续两次执行 `nslookup www.baidu.com`（命中缓存后延迟降至 1~2ms）；
  - 路由器终端执行 `iptables -t nat -L PREROUTING -n -v` 可实时观察 `br0 dpt:53 -> redir ports 6053` 命中包数与字节数。
- **anti-AD 拦截验证**：
  - 终端执行 `nslookup ad.doubleclick.net`，返回找不到主机（`NXDOMAIN` / `rcode=3`）即拦截生效；界面亦提供广告拦截测试站快捷入口。
  - **旁路由环境提示**：anti-AD 专注中文区、国内 App 与电视盒子广告屏蔽。若局域网存在旁路由将境外域名分流给代理 DNS（如 `1.1.1.1`），则国内直连设备/域名走主路由 `192.168.1.2`（享受 SmartDNS + anti-AD），境外域名将由旁路由规则各自处理。

---

### 方式 C：独立 Linux / 树莓派等手工运行

```sh
/usr/bin/gd-iptv-panel -c /etc/gd-iptv-panel/config.json
```

### 方式 D：Docker（基于 `scratch` 极简镜像）

```bash
docker run -d \
  --name gd-iptv-panel \
  --network host \
  --restart unless-stopped \
  -v ./data:/data \
  ghcr.io/yfzoyz/gd-iptv-panel:latest
```

---

## 三、首次配置

打开 `http://<路由器IP>:4022/`，默认账号密码均为 `admin`。

1. **面板登录**：建议修改默认密码。
2. **IPTV 账号认证**：填写 `UserID`、密码、机顶盒 `MAC`；路由器多口 / VLAN 环境可在「出站网卡」填写 IPTV 接口名（如 `eth0.41`、`br-iptv`），认证、RTSP 与 IGMP 组播都会绑定到该接口。
3. **内置代理**：
   - 直播勾选 **UDP 组播代理**（走 `/rtp/`）
   - 回看勾选 **RTSP 代理 + 生成时移回看**
   - 按需填写当地 FCC 服务器地址（`IP:端口`）
4. 点击 **保存配置**，可用 **测试 IPTV 连接** 验证认证与频道数量。
5. 将 `http://<路由器IP>:4022/playlist` 导入播放器（TiviMate / VLC / PotPlayer / Kodi），EPG 会通过 `#EXTM3U x-tvg-url` 自动加载。

---

## 四、命令行参数

```text
gd-iptv-panel [选项]

  -c, --config <PATH>      配置文件路径 [默认: $IPTV_CONFIG 或 ./config.json]
  -b, --bind <ADDR>        监听地址（覆盖配置文件）
  -p, --pidfile <PATH>     PID 文件路径（适用于无 systemd 的嵌入式路由器）
      --healthcheck [ADDR] 健康检查（用于 Docker 容器）
  -V, --version            显示版本
  -h, --help               显示帮助
```

---

## 五、API 列表

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET | `/` | ❌ | Web 配置面板（插件关闭时显示停用提示） |
| POST | `/api/login` | ❌ | 登录获取 Token |
| POST | `/api/logout` | ✅ | 注销当前 Token |
| GET | `/api/auth-check` | ❌ | 校验 Token |
| GET | `/api/config` | ✅ | 读取配置 |
| POST | `/api/config` | ✅ | 保存配置 |
| GET | `/api/status` | ✅ | 服务状态与基础统计 |
| POST | `/api/test` | ✅ | 测试 IPTV 认证并返回频道数 |
| GET | `/api/plugin/state` | ❌ | 供路由器原生管理页查询三开关与服务状态 |
| POST | `/api/plugin/services` | ❌ | 供路由器原生管理页提交 IPTV / SmartDNS / anti-AD 开关 |
| POST | `/api/plugin/antiad-update` | ❌ | 后台触发刷新 anti-AD 去广告规则 |
| POST | `/api/plugin/enable`| ❌ | 供路由器原生管理页提交开启 IPTV（兼容接口） |
| POST | `/api/plugin/disable`| ❌ | 供路由器原生管理页提交关闭 IPTV（兼容接口） |
| GET | `/playlist` | ❌ | M3U 播放列表 |
| GET | `/xmltv` | ❌ | 流式 XMLTV EPG |
| GET | `/rtsp/{tail}` | ❌ | RTSP 直播/回看代理 |
| GET | `/rtp/{addr}` | ❌ | UDP 组播代理 |

---

## 六、源码构建

```bash
cargo test
cargo build --release --target x86_64-unknown-linux-musl
```

---

## 七、免责声明

仅供个人学习研究使用，请遵守当地法律法规和运营商服务条款。

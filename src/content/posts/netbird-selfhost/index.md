---
title: "自架 NetBird：不用再切換一堆 WireGuard"
pubDate: 2026-12-10
heroImage: "hero.png"
description: "用 NetBird 自架一套 WireGuard Mesh VPN，從 DNS、開 Port、跑安裝腳本，到 Access Control 跟 Networks，把不該對外的服務收進內網"
tags: ["NetBird", "WireGuard", "VPN", "Network", "Self-hosted"]
category: "Network"
draft: true
---

# 前言

我自己有好幾台 PVE，每台前面都會用 OPNsense 或 OpenWrt 做 NAT，再順便設一組 WireGuard，讓我的 Mac 或其他裝置可以連回去

大部分的機器要管理的時候再連上就好，但有少數幾台我會希望它一直保持連線

像是我最近開了一台 dev space，把我所有的專案都放在上面，再讓 Claude Code 在上面操作

這樣 Claude Code 碰不到我的本機，比較安全，又可以讓它一直保持運行

但問題來了，每次要用 dev space 都要重新連一次 VPN，等一下要用另一台機器，又要再連另一組 VPN

這樣來來回回切換，真的讓人很煩躁

那乾脆一直連著不就好了？也不行，長期掛著 VPN 的話，到了某些地方的 WiFi 又會跟對方的 LAN IP 撞在一起

直到某次看到朋友跟我差不多的 workflow，一樣是好幾台機器連來連去，但他的 menu bar 上一個 WireGuard 的 icon 都沒有，我才認識到 NetBird

NetBird 底層一樣是 WireGuard，但每台機器只要裝一個 Client、連一次，就能照你設定的規則跟網路裡的其他機器互通，不用再一組一組切換

而且每台機器拿到的是 `100.64.0.0/10` 裡的 IP，比較不會跟外面 WiFi 常見的 `192.168.x.x` 撞在一起

# NetBird 是什麼

[NetBird](https://netbird.io/) 是一套基於 WireGuard 的 Overlay / Mesh VPN，跟 Tailscale 是同一類東西，但**控制平面可以完整自架**，而且有官方的 Web Dashboard

寫這篇的時候最新版是 [v0.85.0](https://github.com/netbirdio/netbird/releases/tag/v0.85.0)

## 架構

自架版本現在只有三個容器：

| 容器             | 負責的事                                        |
| ---------------- | ----------------------------------------------- |
| `netbird-server` | Management + Signal + Relay + STUN 全部包在一起 |
| `dashboard`      | Web 管理介面                                    |
| `traefik`        | Reverse Proxy，順便處理 Let's Encrypt 憑證      |

`netbird-server` 裡面的元件分工大概是這樣：

- **Management**：中央大腦，管理 Peer、群組、存取規則、DNS，並把設定推給每台機器，預設會從 `100.64.0.0/10` 幫每台 Peer 分一個 IP
- **Signal**：讓 Peer 之間交換「我可以從哪裡被連到」的資訊，訊息是端對端加密的，**不存資料，也不經手流量**
- **Relay**：兩台機器真的打不通的時候才用的中繼，走 QUIC（UDP），被擋就退回 WebSocket（TCP 443），流量一樣是 WireGuard 加密，Relay 看不到內容
- **STUN**：讓 Peer 知道自己在 NAT 外面長什麼樣子（公網 IP:Port）
- **內建 IdP**：登入用的身分驗證，現在預設內建 Dex，不用再另外架 Zitadel 或 Keycloak

<div class="info">如果你看過比較舊的 NetBird 教學，會看到五個容器、Coturn、一堆 33073、10000 之類的 Port，那些都是舊架構，現在不需要了</div>

<div class="warning">TODO：放一張架構圖（Peer ↔ netbird-server ↔ Peer，以及 P2P / Relay 兩條路）</div>

## 兩台機器是怎麼連上的

NetBird 用的是 ICE，跟 WebRTC 是同一套概念：

1. 每台 Peer 收集自己可以被連到的位址：本機網卡 IP、透過 STUN 查到的公網 IP:Port、Relay
2. 透過 Signal 把這些位址加密交換給對方
3. 由近到遠一組一組試：同網段直連 → 打洞（UDP Hole Punching）→ 最後才走 Relay
4. 第一組通的就拿來建 WireGuard 通道

所以大部分情況下流量是 **P2P 直連**，不會經過 Server；只有在兩邊都在對稱型 NAT、CGNAT，或是 UDP 被擋的網路裡，才會落到 Relay

## 順便聊一下 CGNAT

上面一直出現 CGNAT，這邊稍微解釋一下

CGNAT（Carrier-Grade NAT）就是 ISP 那端再多做一層 NAT，因為 IPv4 不夠用，ISP 會讓很多用戶共用同一個公網 IP，所以你家路由器 WAN 拿到的其實不是公網 IP，而是 ISP 內部的位址

```text
你的電腦       192.168.1.10
  → 家裡路由器 NAT（WAN：100.64.12.34）
  → ISP 的 CGNAT（公網 IP，跟很多人共用）
  → 網際網路
```

手機的行動網路大多都是這樣，有些家用寬頻也是

<div class="info">NetBird 分給每台 Peer 的 IP 也在 100.64.0.0/10，因為這段本來就是 RFC 6598 保留給 CGNAT 用的共用位址，Tailscale 也是用這段</div>

### 對 NetBird 的影響

- **Client 在 CGNAT 後面**：沒問題，Client 只需要往外連，頂多打洞比較容易失敗、改走 Relay，延遲高一點；官方也說兩邊都在 CGNAT 或對稱型 NAT 後面的時候，走 Relay 是預期內的結果
- **Server 在 CGNAT 後面**：這就不行了，Server 需要讓外面直接連進 TCP 443 跟 UDP 3478，但 CGNAT 是 ISP 的設備，你沒辦法在上面做 Port Forward，所以只能跟 ISP 申請公網 IP，或是把 Server 架在有公網 IP 的 VPS 上

## 跟其他方案比一下

| 方案      | 控制平面能自架嗎                          | Web UI         | 連線方式                         |
| --------- | ----------------------------------------- | -------------- | -------------------------------- |
| NetBird   | 可以，Community Edition 免費              | 官方 Dashboard | P2P 打洞，失敗走 Relay           |
| Tailscale | 不行，協調伺服器是官方代管（DERP 可自架） | 官方代管       | P2P 打洞，失敗走 DERP            |
| Headscale | 可以，Tailscale 控制伺服器的開源實作      | 只有社群專案   | 用 Tailscale Client              |
| WireGuard | 沒有控制平面，金鑰要自己發                | 無             | 沒有打洞，要自己處理 NAT         |
| OpenVPN   | Server 本身就是自架                       | 社群版沒有     | 全部連回 Server（Hub-and-Spoke） |

授權的部分，NetBird 的 Client 是 BSD-3，Server 端元件（management、signal、relay 等）從 v0.53.0 開始改成 AGPL-3.0，詳細可以看 [LICENSE](https://github.com/netbirdio/netbird/blob/main/LICENSE)

<div class="warning">TODO：補一句你自己選 NetBird 的關鍵原因</div>

# 環境介紹

<div class="warning">TODO：填你的實際環境</div>

- Server
  - 放在哪裡（VPS / 學校機房 / Proxmox VM）
  - OS
  - 規格（官方建議至少 1 CPU / 2GB RAM）
- 網域：`netbird.example.com`（以下都用這個當範例）
- Client
  - 例如 MacBook、Linux 伺服器、Proxmox 主機

# 自架教學

## 1. 準備 Server

需要的東西：

- 一台有**公網 IP** 的 Linux 機器（至少 1 CPU / 2GB RAM）
- Docker 加上 Docker Compose v2
- `jq` 跟 `curl`

```bash
sudo apt install -y jq curl
```

Docker 照[官方文件](https://docs.docker.com/engine/install/)裝就好

<div class="warning">Server 本身不能在 CGNAT 後面，TCP 443 跟 UDP 3478 都要能從外面直接連到</div>

## 2. 設定 DNS

在跑安裝腳本**之前**，先把網域指到 Server：

| Type | Name      | Content          |
| ---- | --------- | ---------------- |
| A    | `netbird` | Server 的公網 IP |

如果網域放在 Cloudflare，記得設成 **DNS only**（灰色雲朵），不要開 Proxy，不然 UDP 跟 gRPC 都會出問題

## 3. 開 Port

| Port | 協定 | 用途                                               |
| ---- | ---- | -------------------------------------------------- |
| 443  | TCP  | Dashboard、API、gRPC、Relay（WebSocket）全部走這裡 |
| 3478 | UDP  | STUN，**不能**經過 HTTP Reverse Proxy              |

TCP 80 不需要對外開，Let's Encrypt 是走 443 驗證的，但主機上的 80 要空著，因為 Traefik 會綁它

<div class="info">雲端主機記得除了作業系統的防火牆，也要檢查雲端商自己的 Security Group / Firewall，像 Oracle Cloud 的映像檔預設 iptables 會擋 UDP 3478</div>

## 4. 跑安裝腳本

```bash
mkdir ~/netbird && cd ~/netbird
curl -fsSL https://github.com/netbirdio/netbird/releases/latest/download/getting-started.sh | bash
```

腳本會問你網域、Let's Encrypt 用的 Email，還有要用哪種 Reverse Proxy：

- `0`：內建 Traefik（預設，沒有特別需求選這個就好）
- `1`：既有的 Traefik
- `2`：Nginx
- `3`：Nginx Proxy Manager
- `4`：Caddy
- `5`：手動設定

如果想要一行跑完，不想互動，也可以用環境變數：

```bash
export NETBIRD_DOMAIN=netbird.example.com
export NETBIRD_LETSENCRYPT_EMAIL=you@example.com
export NETBIRD_NON_INTERACTIVE=true
curl -fsSL https://github.com/netbirdio/netbird/releases/latest/download/getting-started.sh | bash
```

跑完之後目錄裡會有這些檔案：

| 檔案                 | 說明                                        |
| -------------------- | ------------------------------------------- |
| `docker-compose.yml` | 所有服務的 Compose 設定                     |
| `config.yaml`        | Server 設定（取代舊版的 `management.json`） |
| `dashboard.env`      | Dashboard 的環境變數                        |

資料（預設是 SQLite）、金鑰跟 IdP 的資料庫都放在 `netbird_data` 這個 Docker Volume 裡，備份的時候記得帶上

<div class="warning">TODO：放腳本跑完的畫面截圖，以及你選了哪個 Reverse Proxy、為什麼</div>

## 5. 建立管理員帳號

剛裝好的時候系統裡一個使用者都沒有，打開 `https://netbird.example.com` 會自動跳到 `/setup`

填 Email、名稱、密碼，按下 **Create Account** 就完成了，這個頁面只有在系統還沒有任何使用者的時候才進得去

<div class="warning">TODO：放 /setup 跟登入後 Dashboard 的截圖</div>

## 6. 安裝 Client，加入網路

### 產生 Setup Key

伺服器、NAS 這類不方便開瀏覽器登入的機器，用 Setup Key 加入會比較方便

在 Dashboard 的 **Setup Keys** 新增一把，有幾種類型：

- **One-off**：只能用一次，官方建議盡量用這種
- **Reusable**：可以重複使用，建議設使用次數上限
- **Ephemeral**：用它加入的 Peer 離線超過 10 分鐘會被自動刪掉，適合 CI 或容器

另外可以設定 **Auto-assigned groups**，用這把 Key 加入的機器會自動被放進指定群組，後面設存取規則會很方便

Key 只會顯示一次，記得先複製起來

### 安裝 Client

Linux：

```bash
curl -fsSL https://pkgs.netbird.io/install.sh | sh
```

macOS：

```bash
# 只要 CLI
brew install netbirdio/tap/netbird
sudo netbird service install
sudo netbird service start

# 要 GUI
brew install --cask netbirdio/tap/netbird-ui
```

Windows 直接到 [pkgs.netbird.io/windows/x64](https://pkgs.netbird.io/windows/x64) 下載安裝檔

### 連到自己的 Server

```bash
sudo netbird up \
  --management-url https://netbird.example.com:443 \
  --setup-key <你的 Setup Key>
```

不帶 `--setup-key` 的話會改成跳出瀏覽器登入，個人電腦用這個就好

<div class="info">官方各平台安裝頁的自架範例還寫著 http://localhost:33073，那是舊架構的寫法，現在要填你自己的網域加 :443</div>

連上之後可以用 `status` 看狀態：

```bash
netbird status -d
```

`-d` 會列出每台 Peer 是 **P2P** 還是 **Relayed**，以及打洞用的候選位址，連線怪怪的時候先看這個

<div class="warning">TODO：放 netbird status -d 的輸出（記得遮掉公網 IP）</div>

## 7. 設定 Access Control

這步**很重要**

NetBird 新帳號預設會有一條 **Default** Policy：`All ↔ All`，所有協定全開，也就是任何加入網路的機器都可以連到任何其他機器

這樣跟零信任完全背道而馳，官方也明講建議刪掉

NetBird 的 Policy 只有 Allow，沒有 Deny，所以刪掉 Default 之後就會變成「沒有規則允許的就全部不通」

建議的順序：

1. 先把機器分群組，例如 `admins`（管理者的電腦）、`servers`（被管理的伺服器）
2. 建立需要的 Policy，例如 `admins → servers`，只開 TCP 22 和 8006
3. 確認連得到
4. **最後**才刪掉 Default Policy

<div class="warning">先建好新規則再刪 Default，不然一刪下去所有 Peer 會瞬間全部斷線</div>

<div class="warning">TODO：寫你實際的群組跟 Policy 規劃，附 Dashboard 截圖</div>

## 8. 用 Networks 連到整個內網

到這邊為止，只有裝了 NetBird Client 的機器才互相連得到

但很多時候內網裡的東西沒辦法、也不想每台都裝 Client，像是 Proxmox 底下的 VM、印表機、交換器的管理介面，這時候就用 **Networks**

<div class="info">舊版的 Network Routes 已經被標成 Deprecated，除了 Exit Node 以外，新的設定都改用 Networks</div>

概念是挑一台內網裡常開的機器當 **Routing Peer**，其他人要連內網的流量都由它轉進去：

1. 在 Dashboard 新增一個 **Network**，例如 `lab`
2. 新增 **Resource**，可以是單一 IP、網段（例如 `192.168.1.0/24`）或網域，並放進一個 Resource Group
3. 建立 Policy：`admins → 那個 Resource Group`
4. 在內網那台常開的機器上用 Setup Key 跑 `netbird up`，再到 Network 裡按 **Add Routing Peer** 指派它

Masquerade 預設是開的，Routing Peer 會把來源位址換成自己的內網 IP，所以內網裡的其他機器**不用做任何設定**

Client 端可以這樣確認拿到了哪些網段：

```bash
netbird networks list
```

<div class="info">Networks 的 Resource 不會自動算進 All 群組，沒有 Policy 允許就誰都連不到，這點跟舊的 Routes 預設繞過 Access Control 不一樣</div>

<div class="warning">TODO：寫你的 Routing Peer 放在哪、Resource 怎麼切，附截圖</div>

## 9. 其他值得開的功能

- **DNS**：每台 Peer 會自動拿到一個名字，自架版預設網域是 `netbird.selfhosted`，可以直接用名字連；但在 macOS / Windows 上要先在 DNS → Nameservers 設好，名字才解析得到
- **Posture Checks**：可以要求 Client 版本、作業系統版本、所在國家等條件，掛在 Policy 上，不符合就不給連
- **NetBird SSH**：Client 內建的 SSH Server，用 IdP 登入取代 SSH Key，要在 Peer 端加 `--allow-server-ssh`，Policy 的協定選 `NetBird SSH`

<div class="warning">TODO：有用到的再展開，沒用到的可以刪掉這段</div>

# 升級與維護

升級**不是**重跑安裝腳本（目錄裡有 `config.yaml` 的話腳本也會拒絕執行），而是：

```bash
cd ~/netbird
# 先備份，也先看一下 Release Notes
docker compose pull netbird-server dashboard
docker compose up -d --force-recreate netbird-server dashboard
```

Dashboard 左下角有新版本的時候會提示

如果你是 v0.65 以前用五個容器架的舊部署，要先照[官方遷移文件](https://docs.netbird.io/selfhosted/migration/combined-container)搬到新架構

# 踩坑紀錄

<div class="warning">TODO：寫你自己真的遇到的問題，下面是官方文件列的常見狀況，留下有遇到的就好</div>

- **憑證一直簽不下來**：大多是 TCP 443 從外面連不進來，開 80 沒有用；也確認 DNS 已經生效
- **一直走 Relay**：兩邊都在對稱型 NAT / CGNAT 後面，或是網路擋 UDP（很多學校、公司網路都會），這是預期內的，連得上只是延遲比較高，官方不建議為了 P2P 硬開 Port Forward
- **Status 顯示 Connected 但 Ping 不到**：檢查 UFW / firewalld 有沒有擋 `wt0` 這張網卡（macOS 上是 `utun100`）
- **Server 跟部分 Peer 在同一個內網**：需要 Hairpin NAT 或 Split DNS，不然內網的 Peer 可能連不到 Server，參考[官方說明](https://docs.netbird.io/selfhosted/maintenance/scaling/hairpin-nat-and-split-dns)
- **自己的 Reverse Proxy**：要支援 HTTP/2 + gRPC 和 WebSocket，Timeout 要拉很長，並且設定 `NETBIRD_TRUSTED_PEERS`

# 結語

<div class="warning">TODO：寫用下來的心得、之後還想做什麼（例如帳號分級、HA、搭配防火牆規則）</div>

> 參考資料
>
> - [NetBird 官方文件](https://docs.netbird.io/)
> - [Self-hosting Quickstart](https://docs.netbird.io/selfhosted/selfhosted-quickstart)
> - [Understanding NAT and Connectivity](https://docs.netbird.io/about-netbird/understanding-nat-and-connectivity)
> - [Access Control](https://docs.netbird.io/manage/access-control)
> - [Networks](https://docs.netbird.io/manage/networks)

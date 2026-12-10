---
title: "自架 NetBird：不用再切換一堆 WireGuard"
pubDate: 2026-12-10
heroImage: "hero.png"
description: "好幾台 PVE 各一組 WireGuard，切來切去太煩，最後改用自架 NetBird，記錄從架設、加入機器到設定 Access Control 的過程"
tags: ["NetBird", "WireGuard", "VPN", "Network", "Self-hosted"]
category: "Network"
draft: false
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

NetBird 底層一樣是 WireGuard，但每台機器只要裝一個 Client、連一次，就能照你設定的規則跟網路裡的其他機器互通，而且拿到的是 `100.64.0.0/10` 裡的 IP，比較不會跟外面 WiFi 常見的 `192.168.x.x` 撞在一起

# NetBird 是什麼

[NetBird](https://netbird.io/) 是基於 WireGuard 的 Mesh VPN，跟 Tailscale 同一類，但**控制平面可以完整自架**，也有官方的 Web Dashboard（寫這篇時最新版是 [v0.85.0](https://github.com/netbirdio/netbird/releases/tag/v0.85.0)）

自架只需要三個容器：

| 容器             | 負責的事                                          |
| ---------------- | ------------------------------------------------- |
| `netbird-server` | Management、Signal、Relay、STUN、登入（內建 Dex） |
| `dashboard`      | Web 管理介面                                      |
| `traefik`        | Reverse Proxy 跟 Let's Encrypt 憑證               |

Server 只負責「介紹大家認識」：Peer 透過它交換彼此的位址，接著直接打洞建立 WireGuard 通道，流量**不經過 Server**；只有打不通的時候才改走 Relay，而且流量一樣是 WireGuard 加密，Relay 看不到內容

<div class="info">舊教學裡的五個容器、Coturn、33073 / 10000 這些 Port 都是舊架構，現在不需要了</div>

![NetBird 架構：Peer 之間 P2P 直連，netbird-server 只負責控制平面，打不通時才走 Relay](architecture.webp)

## 順便聊一下 CGNAT

CGNAT（Carrier-Grade NAT）是 ISP 那端再多做一層 NAT，讓很多用戶共用同一個公網 IP，手機網路大多是這樣，有些家用寬頻也是

- **Client 在 CGNAT 後面**：沒問題，只是比較容易打洞失敗、改走 Relay，延遲高一點
- **Server 在 CGNAT 後面**：不行，Server 要讓外面直接連進 TCP 443 跟 UDP 3478，CGNAT 上沒辦法做 Port Forward，只能跟 ISP 申請公網 IP、改架在 VPS 上，或是乾脆不自架，直接用官方的 [NetBird Cloud](https://netbird.io/)

<div class="info">NetBird 分給 Peer 的 100.64.0.0/10 其實就是 RFC 6598 保留給 CGNAT 的共用位址，Tailscale 也是用這段</div>

## 為什麼不用其他方案

| 方案      | 控制平面能自架嗎                     | Web UI         | 打不通的時候     |
| --------- | ------------------------------------ | -------------- | ---------------- |
| NetBird   | 可以，Community Edition 免費         | 官方 Dashboard | 走自己架的 Relay |
| Tailscale | 不行，官方代管（DERP 可自架）        | 官方代管       | 走 DERP          |
| Headscale | 可以，Tailscale 控制伺服器的開源實作 | 只有社群專案   | 走 DERP          |
| WireGuard | 沒有控制平面，金鑰跟設定都要自己發   | 無             | 沒有，要自己處理 |

我最後選 NetBird 主要是兩個原因：

- **延遲**：能 P2P 直連的時候，NetBird 跟 Tailscale 其實差不多；但需要走 Relay 的時候，NetBird 的 Relay 就架在自己這邊，不用繞到 Tailscale 的 DERP 節點，延遲低很多
- **自己管理**：整套都在自己手上，不會被方案綁住

# 環境介紹

NetBird Server 是跑在我其中一台 PVE 上的 VM：

- OS：Debian 13
- CPU：1 vCPU
- RAM：2 GiB
- Disk：20 GiB

剛好就是官方建議的最低規格，跑了幾天下來 CPU 幾乎沒在用（不到 2%），記憶體在 PVE 上看大概佔了八成，所以 2GB 不太建議再往下砍

以下網域都用 `netbird.example.com` 當範例

# 怎麼架設

## 1. 準備工作

- 一台有**公網 IP** 的 Linux 機器，至少 1 CPU / 2GB RAM
- 裝好 [Docker](https://docs.docker.com/engine/install/)（含 Compose v2）跟 `jq`、`curl`
- DNS 新增一筆 A 紀錄 `netbird` 指到 Server，用 Cloudflare 的話要設成 **DNS only**（灰色雲朵）
- 對外開 **TCP 443** 跟 **UDP 3478**，雲端主機記得連 Security Group 一起開

<div class="info">TCP 80 不用對外開，Let's Encrypt 走 443 驗證，但主機上的 80 要空著給 Traefik</div>

<div class="tip">沒有公網 IP 的話，也可以不自架 Server，直接用官方的 NetBird Cloud：控制平面跟 Relay 由官方代管，Client 照樣裝，netbird up 不用帶 --management-url，預設就會連到官方</div>

## 2. 跑安裝腳本

```bash
mkdir ~/netbird && cd ~/netbird
curl -fsSL https://github.com/netbirdio/netbird/releases/latest/download/getting-started.sh | bash
```

照提示填網域、Let's Encrypt 的 Email，Reverse Proxy 沒有特別需求就選 `0`（內建 Traefik）

跑完會產生 `docker-compose.yml`、`config.yaml` 跟 `dashboard.env`，資料都在 `netbird_data` 這個 Docker Volume，備份記得帶上

接著打開 `https://netbird.example.com`，會自動跳到 `/setup` 建立第一個管理員帳號

![NetBird 的 /setup 頁面，填入名稱、Email、密碼建立第一個管理員](setup.png)

_圖片來源：[NetBird 官方文件 Self-hosting Quickstart](https://docs.netbird.io/selfhosted/selfhosted-quickstart)_

建立完登入之後，就會看到 Dashboard，左邊是 Peers、Groups、Access Control、Network Routing 這些功能，後面的設定都在這裡完成

![NetBird Dashboard 的 Peers 頁面，列出每台機器的名稱、NetBird IP 跟所屬群組](dashboard-peers.png)

_圖片來源：[NetBird 官方文件 Browser Client](https://docs.netbird.io/manage/peers/browser-client)_

## 3. 加入機器

在 Dashboard 的 **Settings → Setup Keys** 新增一把 Key，建議選 **One-off**（只能用一次），並設定 **Auto-assigned groups**，讓用這把 Key 加入的機器自動進到指定群組

安裝 Client：

```bash
# Linux
curl -fsSL https://pkgs.netbird.io/install.sh | sh

# macOS（GUI 版改用 brew install --cask netbirdio/tap/netbird-ui）
brew install netbirdio/tap/netbird
sudo netbird service install && sudo netbird service start
```

連到自己的 Server：

```bash
sudo netbird up \
  --management-url https://netbird.example.com:443 \
  --setup-key <你的 Setup Key>
```

個人電腦可以不帶 `--setup-key`，改用瀏覽器登入

<div class="info">官方安裝頁的自架範例還是舊的 http://localhost:33073，要改成自己的網域加 :443</div>

用 `netbird status -d` 可以看到每台 Peer 是 **P2P** 還是 **Relayed**，連線怪怪的時候先看這個

```text
$ netbird status -d
Peers detail:
 deploy-panel.netbird.selfhosted:
  NetBird IP: 100.64.0.13
  Status: Connected
  -- detail --
  Connection type: P2P
  ICE candidate (Local/Remote): srflx/prflx
  ICE candidate endpoints (Local/Remote): <公網 IP>:51820/<公網 IP>:51820
  Relay server address: rels://netbird.example.com:443
  Last WireGuard handshake: 1 minute, 35 seconds ago
  Transfer status (received/sent) 16.4 KiB/26.4 KiB
  Latency: 10.444554ms

 dev-space.netbird.selfhosted:
  NetBird IP: 100.64.0.12
  Status: Idle
  -- detail --
  Connection type: -
  ...

Management: Connected to https://netbird.example.com:443
Signal: Connected to https://netbird.example.com:443
Relays:
  [stun:netbird.example.com:3478] is Available
  [rels://netbird.example.com:443] is Available via ws
FQDN: laptop.netbird.selfhosted
NetBird IP: 100.64.0.11/16
Lazy connection: true
Peers count: 1/4 Connected
```

- **Connection type: P2P**：跟這台是直連，`srflx` 代表是透過 STUN 打洞拿到的公網位址；如果顯示 `Relayed` 就是走 Relay
- **Status: Idle**：開了 Lazy connection 的話，沒在用的 Peer 不會先建通道，有流量才會連上，所以 Idle 不是斷線
- **最下面**：Management、Signal 都 Connected，STUN（3478）跟 Relay（443）都 Available，代表 Server 的 Port 都有開好

## 4. 設定 Access Control

NetBird 預設有一條 **Default** Policy：`All ↔ All`，所有機器互相全通，官方也建議刪掉

Policy 只有 Allow 沒有 Deny，所以刪掉 Default 之後，沒有規則允許的就全部不通：

1. 把機器分群組，例如 `admins`（自己的電腦）、`servers`
2. 建立需要的 Policy，例如 `admins → servers`，只開 TCP 22 和 8006
3. 確認連得到之後，**最後**才刪掉 Default

<div class="warning">一定要先建好新規則再刪 Default，不然所有 Peer 會瞬間全部斷線</div>

## 5. 用 Networks 連到整個內網

交換器、印表機、NAS 管理介面這類設備，沒辦法裝 Client，這時候就用 **Networks**：挑一台內網裡常開的機器當 **Routing Peer**，流量由它轉進內網

1. 新增一個 **Network**，例如 `lab`
2. 新增 **Resource**（單一 IP、網段如 `192.168.1.0/24` 或網域），放進一個 Resource Group
3. 建立 Policy：`admins → 那個 Resource Group`
4. 在內網那台機器跑 `netbird up`，再到 Network 裡按 **Add Routing Peer** 指派它

Routing Peer 預設會做 Masquerade，內網其他機器**不用做任何設定**

<div class="info">舊的 Network Routes 已經 Deprecated，新設定都用 Networks；而且 Networks 沒有 Policy 允許就誰都連不到，比較安全</div>

## 6. 更多用途

如果有在用 Coolify、Komodo、Zeabur OSS 這類自架部署面板，也可以把面板跟伺服器都加進 NetBird，分好群組、用 Policy 控制誰能連誰，管理用的連線都走 NetBird IP

這樣公網上就不用再開 SSH 或面板的 Port，被掃描、被爆破的風險少很多

# 參考資料

- [NetBird 官方文件](https://docs.netbird.io/)
- [Self-hosting Quickstart](https://docs.netbird.io/selfhosted/selfhosted-quickstart)
- [Understanding NAT and Connectivity](https://docs.netbird.io/about-netbird/understanding-nat-and-connectivity)

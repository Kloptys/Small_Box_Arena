# Small-Box Arena — Sunucu Kurulumu

Proje aynı kod tabanından iki ayrı servis olarak çalışır:
- **WebSocket sitesi:** `PORT=3001` (`TRANSPORT_MODE=ws`)
- **WebRTC sitesi:** `PORT=3002` (`TRANSPORT_MODE=webrtc`, UDP `40000–40100`)

---

## 1. Gereksinim ve Bağımlılık Kurulumu

Sunucuda **Node.js 20+** kurulu olmalıdır. Dosyaları sunucuya çıkardıktan sonra (`node_modules` Linux'a özel derleneceği için) proje klasöründe şu komutu çalıştırın:

```bash
cd /opt/small-box-arena
npm install
```

---

## 2. Açılması Gereken Portlar

Hem sunucu güvenlik duvarında (UFW) hem de VPS panelindeki Firewall/Security Group ayarlarında şu portların açık olması gerekir:

- **TCP `80` ve `443`** (Nginx üzerinden yayınlanacaksa) — veya doğrudan erişim için **TCP `3001` ve `3002`**
- **UDP `40000–40100`** *(WebRTC sitesi için zorunludur)*

UFW kullanılıyorsa:
```bash
chmod +x deploy/ufw-firewall.sh
sudo ./deploy/ufw-firewall.sh
```

---

## 3. Sunucuları Başlatma

### Seçenek A — Doğrudan Çalıştırma (Örn. `tmux` / `screen` / `pm2`)
```bash
# Site 1: WebSocket (Port 3001)
npm run start:ws

# Site 2: WebRTC (Port 3002)
npm run start:webrtc
```

### Seçenek B — `systemd` ile Arka Plan Servisi Olarak Çalıştırma
Dosyaları `/opt/small-box-arena` dizinine koyduysanız (farklı dizinse `.service` dosyalarındaki `WorkingDirectory` ve gerekirse `which node` sonucuna göre `ExecStart` satırlarını düzenleyin):

```bash
sudo cp deploy/systemd/smallbox-ws.service /etc/systemd/system/
sudo cp deploy/systemd/smallbox-webrtc.service /etc/systemd/system/

sudo systemctl daemon-reload
sudo systemctl enable --now smallbox-ws smallbox-webrtc
sudo systemctl status smallbox-ws smallbox-webrtc --no-pager
```

---

## 4. Nginx Ters Vekil (İsteğe Bağlı)

İki siteyi Nginx arkasından yayınlamak için `deploy/nginx-dual-sites.conf` dosyasını şablon olarak kullanabilirsiniz. Dikkat edilmesi gereken tek nokta `/ws` konumunda WebSocket `Upgrade` başlıklarının tanımlı olmasıdır (şablonda hazırdır).

---

## 5. Ortam Değişkenleri

| Değişken | Varsayılan | Açıklama |
| :--- | :--- | :--- |
| `TRANSPORT_MODE` | `ws` | `ws` veya `webrtc` |
| `PORT` | `3000` | HTTP + WebSocket portu (`3001` / `3002`) |
| `UDP_PORT_MIN` | `40000` | WebRTC UDP port aralığı başlangıcı |
| `UDP_PORT_MAX` | `40100` | WebRTC UDP port aralığı bitişi |
| `STUN_SERVERS` | `stun:stun.l.google.com:19302` | Virgülle ayrılmış STUN sunucusu |

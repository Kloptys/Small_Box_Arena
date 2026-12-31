# Small-Box Arena

![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white)
![Transport](https://img.shields.io/badge/Transport-WebSocket%20(TCP)%20vs.%20WebRTC%20(UDP)-3b82f6)
![Tick Rate](https://img.shields.io/badge/Authoritative%20Server-60%20Hz-10b981)
![Tests](https://img.shields.io/badge/Automated%20Tests-8%2F8%20Passing-22c55e)

Small-Box Arena, Başkent Üniversitesi Bilgisayar Mühendisliği Bölümü BİL499 Bilgisayar Ağları dersi kapsamında Grup 11 tarafından geliştirilen, tarayıcı tabanlı çok oyunculu bir gerçek zamanlı aksiyon platformudur. Aynı 60 Hz otoriter Node.js sunucu mantığı ve ortak 2B fizik motoru iki ayrı taşıma katmanıyla ayağa kalkar: biri güvenilir ve sıralı TCP tabanlı **WebSocket** (`PORT=3001`), diğeri sıralamasız ve yeniden iletimsiz UDP tabanlı **WebRTC DataChannel** (`PORT=3002`, UDP `40000–40100`). Amaç, yapay gecikme ve paket kaybı altında TCP satır başı tıkanıklığı (Head-of-Line blocking) ile UDP paket kaybı toleransını aynı oyun üzerinde birebir ölçmektir.

## Ekran Görüntüleri

| Lobi ve Oyun Seçim Menüsü | Canlı Oyun Arenası ve `F3` Ağ Tanılama Katmanı |
| :---: | :---: |
| ![Ana Menü](docs/main_menu.png) | ![Oyun İçi ve F3 Telemetri](docs/in_game.png) |

## Proje Ekibi ve Modül Sorumlulukları

| Ekip Üyesi | Ana Sorumluluk Alanı |
| :--- | :--- |
| **Berke Arslan** | Çift Taşıma Katmanı Mimarisi (**WebSocket TCP** vs. **WebRTC UDP DataChannel**) ve VPS Sunucu Dağıtımı (`Nginx`, `systemd`, `UFW`) |
| **Çağan Kırmızı** | İstemci Tarafı Tahmin (*Client-Side Prediction*), Sunucu Uzlaştırması ve 250 ms Gecikme Telafisi (*Lag Compensation*) |
| **Emre Eken** | 60 Hz Otoriter Oyun Sunucusu Döngüsü, Oda Yönetimi ve Ortak Fizik Çekirdeği |
| **Mert Cimbar** | Uzak Varlık Enterpolasyonu (*Hermite Interpolation*), HTML5 Canvas Çizimi ve Ses/Efekt Sistemi |
| **Furkan Çelik** | Ağ Emülasyonu (`tc netem`), `F3` Canlı Telemetri Katmanı ve Deneysel Performans Analizi |
| **Selin Koç** | *Symmetry Clash* Oyun Mekaniği, Lobi Arayüzü (UI/UX) ve Wireshark / Bant Genişliği Analizi |

## Depo belgeleri

Projeyi ilk kez inceleyen herkes aşağıdaki belgelerden tüm mimariye, geliştirme geçmişine, test bulgularına ve resmi proje kapsamına ulaşabilir:

- [docs/PROJE_ANLATIMI.md](docs/PROJE_ANLATIMI.md): Sistem mimarisi, uygulama katmanı protokolü, gecikme azaltma yığını, üç oyunun kuralları, `F3` tanılama katmanı, `netem`/Wireshark ölçüm planı ve ekip iş bölümü.
- [docs/SOHBET_OZETI.md](docs/SOHBET_OZETI.md): Eski `NeonGame_v6` kod tabanından yayına hazır `Small_Box_Arena` sürümüne kadar alınan tüm tasarım kararlarının, hata düzeltmelerinin ve ön-yayın kod incelemesinin kronolojik özeti.
- [docs/Group11_Small-Box-Arena.pdf](docs/Group11_Small-Box-Arena.pdf): Revize BİL499 dönem projesi öneri formu.
- [docs/TEST_VE_SONUCLAR_RAPORU.pdf](docs/TEST_VE_SONUCLAR_RAPORU.pdf) ([Markdown](docs/TEST_VE_SONUCLAR_RAPORU.md)): Otomatik mimari/regresyon testleri, canlı VPS `tc netem` deneyleri ve Wireshark incelemelerini içeren ayrıntılı test ve sonuç raporu.
- [docs/EKIP_GOREV_VE_DOSYA_REHBERI.pdf](docs/EKIP_GOREV_VE_DOSYA_REHBERI.pdf) ([Markdown](docs/EKIP_GOREV_VE_DOSYA_REHBERI.md)): Proje ekibinin görev paylaşımı ve dosya bazlı sorumluluk rehberi.

## Deney Verileri ve Wireshark Arşivi

Otomatik testler (`npm test`) dışında canlı VPS `tc netem` testleri sırasında kaydedilen ham tarayıcı telemetri dosyalarını (`.csv`), Wireshark paket yakalamalarını (`.pcapng`) ve analiz grafiklerini içeren `test&wireshark` arşivi, dosya boyutunun GitHub deposu için büyük olması nedeniyle bu depoya doğrudan eklenmemiştir.

- **Ham Test ve Wireshark Arşivi (Google Drive):** [test&wireshark Arşivini İndir](https://drive.google.com/file/d/1A3tEEtPvU0R4FEEzXEjxmcFCys503xXL/view?usp=sharing)
- **Depo İçi Özet ve Yorumlar:** Bu arşive ait tüm deney tabloları, görsel grafikler ve teknik yorumlar için [docs/TEST_VE_SONUCLAR_RAPORU.pdf](docs/TEST_VE_SONUCLAR_RAPORU.pdf) belgesine bakabilirsiniz.

## Dizin yapısı

```text
Small_Box_Arena/
├── docs/                   # Proje anlatımı, öneri PDF'i, test/ekip raporları ve ekran görüntüleri
├── shared/                 # Sunucu ve tarayıcının ortak kullandığı sabitler, protokol ve 60 Hz fizik
│   └── physics/            # bumpersPhysics.js, symmetryPhysics.js, showdownPhysics.js
├── server/                 # Otoriter Node.js sunucusu (gameLoop, roomManager, lagCompensator)
│   ├── sessions/           # Oyun oturumu yöneticileri
│   └── transports/         # WebSocket (TCP) ve WebRTC DataChannel (UDP) taşıma katmanları
├── public/                 # Tarayıcı istemcisi, lobi arayüzü, HTML5 Canvas çizimi ve F3 tanılama
│   └── js/
│       ├── games/          # Sumo Bumpers, Symmetry Clash ve Arena Showdown istemcileri
│       └── net/            # predictor, interpolator, transportClient, diagnostics
├── deploy/                 # Nginx çift site şablonu, UFW betiği ve systemd servis birimleri
├── scripts/                # Linux tc netem (yerel/VPS) ve tcpdump/Wireshark yakalama betikleri
├── tests/                  # 8 aşamalı uçtan uca mimari ve regresyon test paketi
├── package.json            # Yalnızca 3 üretim bağımlılığı: express, ws, node-datachannel
└── package-lock.json
```

## Hızlı kurulum ve çalıştırma

Sunucuda veya yerel makinede **Node.js 20+** bulunmalıdır. `node-datachannel` yerel (native) ikili bileşen içerdiğinden bağımlılıkların hedef işletim sisteminde kurulması gerekir:

```bash
npm ci
```

İki siteyi yerel ortamda yan yana test etmek için ayrı terminallerde şu komutlar çalıştırılır:

```bash
# Site 1: WebSocket (TCP) -> http://localhost:3001
npm run start:ws

# Site 2: WebRTC DataChannel (UDP) -> http://localhost:3002
npm run start:webrtc
```

Tüm 8 mimari, protokol ve regresyon testini çalıştırmak için:

```bash
npm test
```

## Sunucu (VPS) dağıtımı

### 1. Açılması gereken portlar

Hem işletim sistemi güvenlik duvarında (UFW) hem VPS panelindeki harici güvenlik duvarında aşağıdaki portların açık olması şarttır:

- **TCP `80` ve `443`** (Nginx ters vekili kullanılıyorsa) ya da doğrudan erişimde **TCP `3001` ve `3002`**.
- **UDP `40000–40100`** (WebRTC DataChannel akışı için zorunlu; kapalı kalırsa sinyalleşme çalışır ama oyun verisi akmaz).

UFW kurulumu için depo içindeki betik kullanılabilir:

```bash
chmod +x deploy/ufw-firewall.sh
sudo ./deploy/ufw-firewall.sh
```

### 2. `systemd` ile arka plan servisi

Servis dosyaları güvenliği korumak için root yerine `smallbox` kullanıcısıyla çalışacak biçimde tanımlıdır. Projeyi `/opt/small-box-arena` dizinine kurup servis kullanıcısını oluşturun:

```bash
sudo useradd --system --no-create-home --shell /usr/sbin/nologin smallbox
sudo chown -R smallbox:smallbox /opt/small-box-arena

sudo cp deploy/systemd/smallbox-ws.service /etc/systemd/system/
sudo cp deploy/systemd/smallbox-webrtc.service /etc/systemd/system/

sudo systemctl daemon-reload
sudo systemctl enable --now smallbox-ws smallbox-webrtc
sudo systemctl status smallbox-ws smallbox-webrtc --no-pager
```

Node ikilisi `/usr/bin/node` dışında bir yoldaysa (`which node` ile kontrol edin) `.service` dosyalarındaki `ExecStart` satırını güncelleyin.

### 3. Nginx ters vekili

İki siteyi alan adı ve TLS arkasından sunmak için `deploy/nginx-dual-sites.conf` dosyası doğrudan şablon alınabilir. Şablonda `/ws` konumu için WebSocket `Upgrade` başlıkları ile `tcp_nodelay on` ayarı hazırdır. WebRTC sitesinde Nginx yalnızca HTTP dosyalarını ve `/ws` sinyalleşmesini aktarır; oyun paketleri tarayıcı ile Node.js arasında doğrudan UDP `40000–40100` portlarından geçer.

## Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
| :--- | :--- | :--- |
| `TRANSPORT_MODE` | `ws` | Taşıma katmanı seçimi (`ws` veya `webrtc`) |
| `PORT` | `3000` | HTTP ve WebSocket dinleme portu (`3001` / `3002`) |
| `UDP_PORT_MIN` | `40000` | WebRTC UDP port aralığı alt sınırı |
| `UDP_PORT_MAX` | `40100` | WebRTC UDP port aralığı üst sınırı |
| `STUN_SERVERS` | `stun:stun.l.google.com:19302` | Virgülle ayrılmış STUN sunucusu listesi |

## Geliştirici tanılama ekranı

Oyun arayüzü son kullanıcı için sade tutulur. Ağ ölçümlerini görmek veya deney verisi toplamak için tarayıcıda **`F3`** tuşuna basıldığında gizli tanılama paneli açılır. Bu panelde aktif taşıma türü, sunucu tick numarası, RTT, Jitter, saniyedeki KB ve paket sayısı, dakikadaki mutabakat düzeltme (snap) sayısı, girişten ekrana gecikme (Input-to-Render) ve `CSV` kayıt/dışa aktarma düğmesi yer alır.

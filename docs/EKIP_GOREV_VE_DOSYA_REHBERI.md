# Small-Box Arena — Ekip Görev Dağılımı, Yapılan İşler ve Dosya/Belge Rehberi

Bu rehber; Başkent Üniversitesi Bilgisayar Mühendisliği Bölümü **BİL499 Bilgisayar Ağları** dersi dönem projesi olan **Small-Box Arena** (Grup 11) kapsamında her ekip üyesinin projede üstlendiği sorumlulukları, gerçekleştirdiği mühendislik çalışmalarını, katkı verdiği/yazdığı tüm kaynak kodları, ağ betiklerini, dağıtım yapılandırmalarını, deneysel veri/grafik çıktılarını ve proje belgelerini eksiksiz biçimde dokümante eder.

> **Kapsam Notu:** Bu belge yalnızca aktif çalışma sürümündeki gerçek mimariyi, kod tabanını, testleri ve dokümanları esas alır. Dosyaların içindeki işlevler satır satır kod alıntısı yapılmadan kavramsal ve teknik ayrıntılarıyla açıklanmıştır.

---

## Bölüm 1: Proje Ekibi Genel Bakış ve Mimari İş Bölümü Haritası

**Small-Box Arena**, tarayıcı üzerinde çalışan `60 Hz` sabit adımlı otoriter Node.js oyun sunucusu ile istemci tarafı gecikme azaltma yığınını (Prediction, Reconciliation, Hermite Interpolation, `250 ms` Server Lag Compensation) birleştirerek TCP tabanlı **WebSocket** (`ws`) ve UDP tabanlı **WebRTC DataChannel** (`node-datachannel`) taşıma katmanlarını aynı oyun mekanikleri üzerinde deneysel olarak kıyaslayan bir ağ platformudur.

Altı kişilik proje ekibi, her üyenin **hem çekirdek bir bilgisayar ağları/sistem modülüne hem de somut bir oyun, arayüz veya altyapı çıktısına** sahip olması ilkesiyle görev bölüşümü yapmıştır:

| Sıra | Ekip Üyesi | Öğrenci No | Ana Sorumluluk Modülü | Birincil Dosyalar | Ortak / Desteklenen Dosyalar |
| :---: | :--- | :---: | :--- | :--- | :--- |
| **1** | **Çağan Kırmızı** | `22296636` | Client-Side Prediction, Server Reconciliation ve Lag Compensation | `predictor.js`, `lagCompensator.js` | `bumpersSession.js`, `symmetrySession.js`, `bumpersPhysics.js`, `symmetryPhysics.js`, 3 oyun istemcisi, `verify_architecture.js` |
| **2** | **Emre Eken** | `22295682` | Otoriter Sunucu, 60 Hz Tick Döngüsü, Oda Yönetimi ve Ortak Fizik | `gameLoop.js`, `roomManager.js`, `index.js`, `bumpersPhysics.js`, `showdownPhysics.js`, `bumpersSession.js`, `arcadeSession.js` | `math2d.js`, `constants.js`, `protocol.js`, `package.json`, `SOHBET_OZETI.md`, `verify_architecture.js` |
| **3** | **Berke Arslan** | `22394445` | Çift Taşıma Katmanı (WebSocket vs. WebRTC) ve VPS Dağıtımı | `transportInterface.js`, `wsTransport.js`, `webrtcTransport.js`, `transportClient.js`, `deploy/*` | `server/index.js`, `shared/protocol.js`, `README.md`, `verify_architecture.js` |
| **4** | **Mert Cimbar** | `22295115` | Uzak Varlık Enterpolasyonu (Hermite) ve HTML5 Canvas İstemci Çizimi | `interpolator.js`, `sumoBumpersClient.js`, `showdownClient.js`, `particles.js`, `audio.js`, `dvd_logo.png` | `shared/math2d.js`, `main.js`, `in_game.png`, `verify_architecture.js` |
| **5** | **Furkan Çelik** | `22393837` | Ağ Emülasyonu (`tc netem`) ve Oynanış / Telemetri Profilleme | `netem-local.sh`, `netem-vps.sh`, `diagnostics.js`, `37` CSV deney kaydı, `summary_metrics.md`, `01` ve `03` grafikleri | `index.html`, `main.js`, `in_game.png`, test ve final raporları |
| **6** | **Selin Koç** | `22396809` | `Symmetry Clash` Oyunu, Lobi Arayüzü (UI/UX) ve Wireshark / Bant Genişliği Analizi | `symmetryPhysics.js`, `symmetrySession.js`, `symmetryClashClient.js`, `index.html`, `index.css`, `main.js`, `capture-traffic.sh`, `28` `.pcapng`, `02` grafiği | `diagnostics.js`, `main_menu.png`, `ws_loss5_1.png`, `wrtc_loss5_1.png`, `verify_architecture.js` |

### Katmanlı Sistem Mimarisi ve Kişi Bazlı Modül Sahipliği

```mermaid
flowchart TB
    subgraph PUBLIC["İstemci Katmanı — public/ (Tarayıcı)"]
        UI["Lobi Arayüzü ve Stil: index.html, index.css, main.js — Selin Koç"]
        CANVAS["Oyun İstemcileri ve Efekt: sumoBumpersClient, showdownClient, particles, audio — Mert Cimbar"]
        SYMCLI["Symmetry Clash İstemcisi: symmetryClashClient.js — Selin Koç"]
        PRED["Yerel Tahmin ve Uzlaştırma: predictor.js — Çağan Kırmızı"]
        INTERP["Uzak Enterpolasyon: interpolator.js — Mert Cimbar"]
        TCLI["Birleşik Taşıma İstemcisi: transportClient.js — Berke Arslan"]
        DIAG["F3 Telemetri ve Bant Genişliği: diagnostics.js — Furkan Çelik ve Selin Koç"]
    end

    subgraph SHARED["İzomorfik Ortak Katman — shared/"]
        SH_CORE["Sabitler, Protokol, 2B Matematik: constants.js, protocol.js, math2d.js — Emre Eken ve Ekip"]
        SH_PHY1["Bumpers ve Showdown Fiziği: bumpersPhysics.js, showdownPhysics.js — Emre Eken (+ LagComp Çağan Kırmızı)"]
        SH_PHY2["Symmetry Fiziği: symmetryPhysics.js — Selin Koç (+ LagComp Çağan Kırmızı)"]
    end

    subgraph SERVER["Otoriter Sunucu Katmanı — server/ (Node.js 60 Hz)"]
        LOOP["Sabit 60 Hz Döngü ve Giriş: gameLoop.js, index.js — Emre Eken"]
        ROOM["Oda ve Rol Yöneticisi: roomManager.js — Emre Eken"]
        SESS["Oturumlar: bumpersSession, arcadeSession (Emre Eken) & symmetrySession (Selin Koç)"]
        LAG["250 ms Durum Geri Sarma: lagCompensator.js — Çağan Kırmızı"]
        TRANS["Çift Taşıma: transportInterface, wsTransport, webrtcTransport — Berke Arslan"]
    end

    subgraph OPS["Altyapı, Emülasyon, Test ve Analiz"]
        DEPLOY["VPS Dağıtımı: deploy/ (Nginx, UFW, systemd) — Berke Arslan"]
        NETEM["tc netem ve CSV Deneyleri: scripts/netem-*.sh, 37 CSV — Furkan Çelik"]
        PCAP["Wireshark / tcpdump: capture-traffic.sh, 28 pcapng — Selin Koç"]
        AUTO["8 Aşamalı Otomatik Test: tests/verify_architecture.js — Tüm Ekip Ortak"]
    end

    UI --> CANVAS & SYMCLI & TCLI
    CANVAS --> PRED & INTERP & DIAG
    SYMCLI --> PRED & INTERP & DIAG
    PRED <--> SH_PHY1 & SH_PHY2
    TCLI <-->|"WS (TCP 3101) veya WebRTC DTLS/UDP (40000-40030)"| TRANS
    TRANS <--> ROOM
    ROOM --> LOOP & SESS
    SESS <--> SH_PHY1 & SH_PHY2 & LAG
    OPS --- SERVER & TCLI
```

### Tek Bir 60 Hz (`16.67 ms`) Oyun Kare Döngüsünde Modül Etkileşimi

```mermaid
sequenceDiagram
    participant Input as "InputController & UI (Mert / Selin)"
    participant Pred as "ClientPredictor (Çağan)"
    participant NetC as "TransportClient (Berke)"
    participant NetS as "WS / WebRTC Server (Berke)"
    participant Auth as "GameLoop, RoomManager & Physics (Emre)"
    participant Lag as "LagCompensator (Çağan)"
    participant View as "Interpolator & Canvas (Mert)"
    participant Meas as "F3 Diagnostics & Wireshark (Furkan / Selin)"

    Input->>Pred: "Tuş bitmaskesi & fare aim örneklenir (inputToRenderMs başlar)"
    Pred->>Pred: "Monotonik seq artar; yerel fizik hemen uygulanır (128 tick tampon)"
    Pred->>NetC: "Son 6 yedekli girdi (CLIENT_INPUT) + varsa ACTION_EVENT (viewTime)"
    NetC->>NetS: "WebSocket TCP 3101 veya UDP DataChannel (40000-40030)"
    NetS->>Auth: "16 KB & 240 pps güvenlik süzgecinden geçip oturum kuyruğuna girer"
    Auth->>Auth: "60 Hz sabit adımda girişler yürütülür ve fizik güncellenir"
    Auth->>Lag: "Eşleşen seq sonrası ACTION_EVENT için 250 ms geçmişe geri sarılır"
    Lag-->>Auth: "Alt-tick enterpolasyonla temas doğrulanır (lagCompDashHit / ShotHit)"
    Auth->>NetS: "SERVER_SNAPSHOT (matchId, tick, ack, varlıklar) yayınlanır"
    NetS-->>NetC: "Gelen paketler wireshark (.pcapng) ve diagnostics ile kaydedilir"
    NetC->>Pred: "lastAuthTick kapısından geçen paketle ackSeq uzlaştırması (>2.5 px snap)"
    NetC->>View: "Hafif sırasız paketler dahi Hermite Interpolator (75 ms) tamponunu besler"
    View->>Meas: "Canvas 800x500 çizilir; I2R, RTT, Jitter, KB/s, pps, snaps/dk kaydedilir"
```

---

## Bölüm 2: Çağan Kırmızı (`22296636`)

### 2.1. Kişi Adı Soyadı ve Sorumluluk Özeti

- **Adı Soyadı:** Çağan Kırmızı (`22296636`)
- **Ana Modül:** İstemci Tarafı Tahmin (`Client-Side Prediction`), Sunucu Uzlaştırması (`Server Reconciliation`) ve Sunucu Tarafı Gecikme Telafisi (`Lag Compensation Engine`)
- **Sorumluluk Özeti Tablosu:**

| Tür | Dosya / Belge | Katkı Düzeyi | Temel Rolü |
| :--- | :--- | :---: | :--- |
| Kod | [predictor.js](../public/js/net/predictor.js) | **Birincil Sahip** | Yerel tahmin, 6 yedekli girdi penceresi, monotonik `seq`, rollback-replay uzlaştırma |
| Kod | [lagCompensator.js](../server/lagCompensator.js) | **Birincil Sahip** | 250 ms (`20 tick`) durum geçmişi halkası ve `viewTime` alt-tick geri sarma |
| Kod | [bumpersPhysics.js](../shared/physics/bumpersPhysics.js) | **Ortak Geliştirici** | `validateAndApplyBumpersDash` geri sarma doğrulaması, 72 px süpürme ve anti-cheat |
| Kod | [bumpersSession.js](../server/sessions/bumpersSession.js) | **Ortak Geliştirici** | `ACTION_EVENT` / `CLIENT_INPUT` sıralama yarışı kuyruğu (`pendingDashEvents`) |
| Kod | [symmetryPhysics.js](../shared/physics/symmetryPhysics.js) | **Ortak Geliştirici** | `compensateSymmetryShot` mermi gecikme telafisi ileri sarma mantığı |
| Kod | [symmetrySession.js](../server/sessions/symmetrySession.js) | **Ortak Geliştirici** | `pendingShots` ile ateşleme `seq` eşleştirme ve gecikme telafisi tetikleme |
| Kod | [sumoBumpersClient.js](../public/js/games/sumoBumpersClient.js), [symmetryClashClient.js](../public/js/games/symmetryClashClient.js), [showdownClient.js](../public/js/games/showdownClient.js) | **Ortak Geliştirici** | Tahmin, uzlaştırma, `lastAuthTick` sırasız UDP koruması ve `ACTION_EVENT` gönderimi |
| Kod | [constants.js](../shared/constants.js), [protocol.js](../shared/protocol.js), [diagnostics.js](../public/js/net/diagnostics.js) | **Ortak Katkı** | Tahmin/uzlaştırma/rewind sabitleri, `ACTION_EVENT` paket şeması, `lagCompHits` sayımı |
| Test | [verify_architecture.js](../tests/verify_architecture.js) | **Ortak Yazar** | Test `[1/8]`, `[3/8]` (dash sync & hold-key anti-cheat) ve `[8/8]` (lag-comp & snap) |
| Belge | [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx), [TEST_VE_SONUCLAR_RAPORU.md](TEST_VE_SONUCLAR_RAPORU.md) | **Ortak Yazar** | Bölüm 3.2/4 senkronizasyon mimarisi, Bölüm III/V.C analizleri ve test yorumları |

### 2.2. Projede Yaptığı İşlerin Genel Tanımı

Otoriter sunucu mimarisinde tüm çarpışma ve hareket kararları sunucuda (`185.124.84.69`) alındığı için, ham bir istemci tuşa bastıktan sonra paketin sunucuya gidip onaylanarak geri dönmesini (`50 ms` ile `300+ ms` RTT) bekleseydi oyun ağırlaşır ve kontrol tepkisi bozulurdu. Çağan Kırmızı, platformun **ağ gecikmesini kullanıcıdan gizleyen temel senkronizasyon katmanlarını** tasarlamış ve kodlamıştır.

İlk olarak istemci tarafında sıfır gecikmeli yerel fizik tahmini ile tek yönlü UDP kayıplarına dirençli 6'lı yedekli girdi penceresini kurmuş; sunucudan gelen onay (`ack`) sonrasında deterministik geri sarma ve yeniden oynatma (`rollback & replay`) mekanizmasını inşa etmiştir. İkinci olarak hızlı temaslarda (`Sumo Bumpers` dash itişi ve `Symmetry Clash` mermi ateşlemesi) *"ekranımda tam vurdum ama sunucuda ıskaladı"* adaletsizliğini önleyen `250 ms` derinlikli sunucu geri sarma (`Lag Compensation`) motorunu geliştirmiş; aynı zamanda basılı tuşla ücretsiz darbe alınmasını engelleyen anti-cheat kontrollerini ve sırasız WebRTC snapshot'larının yerel oyuncuyu geri atmasını önleyen kapıları eklemiştir.

### 2.3. Yaptığı İşlerin Ayrı Ayrı Detaylı Açıklamaları

1. **`60 Hz` Yerel Girdi Tahmini ve `6` Tick Yedekli Girdi Paketleme:** İstemcinin tuşa bastığı anda sunucunun yanıtını beklemeden aynı paylaşımlı fizik fonksiyonuyla yerel karakteri ilerletmesini sağlamıştır (`public/js/net/predictor.js`). Her tahmin adımı `PREDICTION_BUFFER_SIZE = 128` kapasiteli geçmiş tamponuna yazılır ve ağa gönderilen her `CLIENT_INPUT` paketinin içine onaylanmamış son `REDUNDANT_INPUT_COUNT = 6` girdi (`shared/constants.js`, `shared/protocol.js`) eklenir. Böylece WebRTC UDP kanalında tekil bir paket düşse bile bir sonraki `16.67 ms` karesinde önceki girdiler eksiksiz taşınır.
2. **Sayfa Ömrü Boyunca Monotonik `seqCounter` Yönetimi:** Raund bitişlerinde veya host tarafından maç yeniden başlatıldığında (`restartMatch`) yerel tahmin geçmişinin sıfırlanmasına rağmen girdi sıra numarasının (`seq`) sıfırlanmamasını sağlayan `seqCounter` enjeksiyonunu tasarlamıştır (`public/js/net/predictor.js`, `public/js/main.js`). Bu sayede sunucu `lastQueuedSeq` karşılaştırmasında yeni raund girdilerini eski sanıp atmaz ve oyuncu kontrolünü hiç kaybetmez.
3. **Sunucu Uzlaştırması (`Rollback & Replay`) ve Yumuşak/Sert Düzeltme Ayrımı:** Sunucudan `SERVER_SNAPSHOT` ulaştığında `ack[localSlot]` numarasına kadar olan geçmiş kayıtlarını silip karakteri sunucunun kesin konumuna çeken, ardından henüz onaylanmamış girdileri sırayla yeniden simüle eden döngüyü yazmıştır (`public/js/net/predictor.js`). Yeniden oynatma sonrası oluşan fark `RECONCILE_SNAP_THRESHOLD = 2.5 px` üstündeyse anlık düzeltme uygulanarak `diagnostics.recordReconciliationSnap` tetiklenir; `0.05–2.5 px` arası küçük sapmalar ise `RECONCILE_SMOOTH_FACTOR = 0.35` oranında yumuşatılır. Ayrıca raund sonu dondurma veya elenme durumlarında (`countSnap = false`) sahte snap sayılması engellenmiştir.
4. **Sırasız WebRTC UDP Akışında Eski Snapshot Koruması:** Güvenilmez/sırasız WebRTC kanalında ağ sapması nedeniyle daha yeni bir kareden (`packet.tick > lastAuthTick`) sonra ulaşan gecikmiş paketlerin yerel tahmin ve uzlaştırmayı geçmişe çekmemesi için üç oyun istemcisinde (`sumoBumpersClient.js`, `symmetryClashClient.js`, `showdownClient.js`) `packet.tick <= this.lastAuthTick` korumasını ve `diagnostics.js` içinde monotonik `serverTick` filtresini uygulamıştır.
5. **`250 ms` Sunucu Durum Geri Sarma Motoru (`LagCompensator`):** Sunucuda her `60 Hz` tick sonunda tüm oyuncuların konum, hız, yarıçap ve aktiflik durumlarını `LAG_COMP_HISTORY_TICKS = 20` uzunluğundaki tamponda saklayan ve istemcinin `ACTION_EVENT` içinde bildirdiği `viewTime` zamanına `[now - 250 ms, now]` sınırları içinde alt-tick doğrusal enterpolasyonla (`lerp`) geri saran sınıfı oluşturmuştur (`server/lagCompensator.js`, `shared/constants.js`).
6. **`Sumo Bumpers` Dash Sıralama Yarışı Çözümü ve Hold-Key Anti-Cheat Kilidi:** Gerçek ağ koşullarında `ACTION_EVENT` paketinin eşleşen `CLIENT_INPUT (seq)` paketinden önce sunucuya ulaşabilmesi nedeniyle `BumpersSession` içinde dash olaylarını anında işlemek yerine `pendingDashEvents` kuyruğunda bekletip (en fazla 6 tick) eşleşen `seq` fizik adımında yürütüldükten hemen sonra değerlendiren yapıyı kurmuştur (`server/sessions/bumpersSession.js`). Ardından `validateAndApplyBumpersDash` fonksiyonunda `DASH_SWEEP_RANGE = 72 px` doğru parçası mesafe kontrolü (`pointToSegmentDist`), `lastBoostTick` (`<= 15 tick`) ve `lastLagCompBoostTick` kilitleriyle tuşu basılı tutup enerji harcamadan art arda vuruş yapma hilesini kapatmıştır (`shared/physics/bumpersPhysics.js`).
7. **`Symmetry Clash` Mermilerinde Gecikme Telafisi (`compensateSymmetryShot`):** Mermi ateşlendiğinde nişancının `viewTime` gecikmesini hesaplayıp yeni doğan mermiyi maksimum `250 ms` sınırı içinde geri sarılmış rakip konumlarına karşı adım adım ilerleten, vuruş gerçekleşmezse mermiyi normal canlı uçuşuna bırakan telafi mantığını geliştirmiştir (`shared/physics/symmetryPhysics.js`, `server/sessions/symmetrySession.js`).
8. **Otomatik Doğrulama ve Regresyon Senaryoları:** Tahmin, uzlaştırma, sırasız WebRTC snapshot koruması, dash sıralama yarışı, basılı tuş anti-cheat koruması, raund sonu sıfır snap doğrulaması ve `Symmetry Clash` lag compensation testlerini yazmıştır (`tests/verify_architecture.js`).

### 2.4. Yazdığı ve Katkı Verdiği Kod Dosyaları, Betikler ve Belgelerin Detaylı Açıklaması

- **[public/js/net/predictor.js](../public/js/net/predictor.js):** İstemci tarafı tahmin ve uzlaştırma sınıfını (`ClientPredictor`) içerir. Yerel girdileri anlık uygular, son `6` onaylanmamış girdiyi çıkarır, `128` elemanlı geçmiş tamponunu yönetir, sunucu `ackSeq` sonrası deterministik yeniden oynatma yapar, `2.5 px` üstünde sert snap ve altında `0.35` yumuşatma uygular ve `reset()` çağrısında `seq` sayacını korur.
- **[server/lagCompensator.js](../server/lagCompensator.js):** Sunucu tarafı `LagCompensator` sınıfını barındırır. `20` tick'lik (`~250 ms`) varlık durumu halkasını yönetir, `record` ile kare sonu derin kopya alır, `getRewoundEntities` ile `viewTime` zaman damgasını çevreleyen iki sunucu karesi arasında alt-tick enterpolasyon yaparak geçmiş dünya durumunu döndürür ve `totalChecks` / `acceptedHits` / `rejectedHits` istatistiklerini tutar.
- **[shared/physics/bumpersPhysics.js](../shared/physics/bumpersPhysics.js):** `validateAndApplyBumpersDash` doğrulama motoru eklenmiştir. Gerçek bir dash başlatılıp başlatılmadığını (`lastBoostTick`), aynı boost için ikinci kez telafi istenip istenmediğini (`lastLagCompBoostTick`) ve `DASH_SWEEP_RANGE = 72 px` süpürme menzilinde rakiple temas olup olmadığını kontrol ederek onaylanan darbelerde otoriter hız itkisi uygular.
- **[server/sessions/bumpersSession.js](../server/sessions/bumpersSession.js):** `pendingDashEvents` kuyruğu eklenerek `ACTION_EVENT` mesajlarının ilgili `seq` numaralı `CLIENT_INPUT` işlendikten hemen sonra `LagCompensator` üzerinden doğrulanması ve `lagCompDashHit` olayının yayına eklenmesi sağlanmıştır.
- **[shared/physics/symmetryPhysics.js](../shared/physics/symmetryPhysics.js) ve [server/sessions/symmetrySession.js](../server/sessions/symmetrySession.js):** `pendingShots` eşleştirmesi ve `compensateSymmetryShot` fonksiyonuyla `Symmetry Clash` mermilerinin ateşleyici gecikmesi kadar geri sarılmış rakiplere karşı doğrulanması sağlanmıştır.
- **[sumoBumpersClient.js](../public/js/games/sumoBumpersClient.js), [symmetryClashClient.js](../public/js/games/symmetryClashClient.js) ve [showdownClient.js](../public/js/games/showdownClient.js):** Her oyun istemcisine `ClientPredictor` entegrasyonu, raund bitişi `countSnap` kontrolü, `lastAuthTick` sırasız UDP koruması ve `ACTION_EVENT` (`dash`/`shoot`) paket gönderimi kazandırılmıştır.
- **[tests/verify_architecture.js](../tests/verify_architecture.js):** Test `[1/8]`, Test `[3/8]` (dash sync + anti-cheat) ve Test `[8/8]` (raund sonu snap + `Symmetry Clash` lag compensation) bölümleri hazırlanıp doğrulanmıştır.
- **Belgeler:** [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf) (Bölüm 3.2 & Bölüm 7), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md) (Bölüm 4), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx) (Section III) ve [TEST_VE_SONUCLAR_RAPORU.md](TEST_VE_SONUCLAR_RAPORU.md) belgelerindeki tahmin, uzlaştırma ve geri sarma mimarisi ile `lagCompHits` bulguları yazılmıştır.

---

## Bölüm 3: Emre Eken (`22295682`)

### 3.1. Kişi Adı Soyadı ve Sorumluluk Özeti

- **Adı Soyadı:** Emre Eken (`22295682`)
- **Ana Modül:** Otoriter Sunucu Çekirdeği, `60 Hz` Sabit Tick Zamanlayıcısı, Oda Yaşam Döngüsü ve Paylaşılan Deterministik Oyun Fiziği (`Sumo Bumpers` & `Arena Showdown`)
- **Sorumluluk Özeti Tablosu:**

| Tür | Dosya / Belge | Katkı Düzeyi | Temel Rolü |
| :--- | :--- | :---: | :--- |
| Kod | [gameLoop.js](../server/gameLoop.js) | **Birincil Sahip** | Drift-telafili `60 Hz` (`16.67 ms`) sabit zamanlayıcı ve `nowMs()` saat hizalaması |
| Kod | [roomManager.js](../server/roomManager.js) | **Birincil Sahip** | Oda oluşturma, renk/spectator rol yönetimi, `matchId`, host kontrolleri ve `60 Hz` yayın |
| Kod | [server/index.js](../server/index.js) | **Birincil Sahip** | Express HTTP sunucusu, `/shared` statik sunumu, `/api/info` ve CLI başlatıcı |
| Kod | [bumpersPhysics.js](../shared/physics/bumpersPhysics.js), [bumpersSession.js](../server/sessions/bumpersSession.js) | **Birincil Sahip** | Birincil kıyaslama oyunu Sumo Bumpers deterministik fiziği ve sunucu oturumu |
| Kod | [showdownPhysics.js](../shared/physics/showdownPhysics.js), [arcadeSession.js](../server/sessions/arcadeSession.js) | **Birincil Sahip** | Arena Showdown (2P hava hokeyi) fiziği, modları ve sunucu oturum sarmalayıcısı |
| Kod | [constants.js](../shared/constants.js), [math2d.js](../shared/math2d.js), [protocol.js](../shared/protocol.js) | **Birincil / Ortak** | `800x500` arena/ağ sabitleri, `Vector2D`/nicemleme matematiği, JSON paket şemaları |
| Yapılandırma | [package.json](../package.json), `package-lock.json` | **Birincil Sahip** | ESM proje yapılandırması, `start:ws`, `start:webrtc`, `test` betikleri ve `3` bağımlılık |
| Test | [verify_architecture.js](../tests/verify_architecture.js) | **Ortak Yazar** | Test `[6/8]` ve Test `[7/8]` (oda kilitleri, `restartMatch`, saat kayması, DoS koruması) |
| Belge | [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md), [SOHBET_OZETI.md](SOHBET_OZETI.md), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx), [TEST_VE_SONUCLAR_RAPORU.md](TEST_VE_SONUCLAR_RAPORU.md) | **Ortak Yazar** | Sunucu mimarisi, oyun kuralları, güvenlik sertleştirmesi ve geliştirme geçmişi belgeleri |

### 3.2. Projede Yaptığı İşlerin Genel Tanımı

Emre Eken, **Small-Box Arena** platformunun **otoriter sunucu beynini ve paylaşılan deterministik simülasyon çekirdeğini** inşa etmiştir. Önce sunucu ile tarayıcının tek bir fizik kaynağını (`/shared`) ortaklaşa çalıştırabilmesi için sıfır-DOM bağımlılıklı matematik, sabit ve protokol katmanını kurgulamıştır. Ardından tek bir sunucu kod tabanının hem WebSocket hem WebRTC üzerinden `16.6667 ms` periyotla kararlı biçimde çalışmasını sağlayan `AuthoritativeGameLoop`, oda yaşam döngüsü yöneticisi (`RoomManager`) ve girdi kuyruğu sönümleme mantığını geliştirmiştir.

Ayrıca projenin tüm nicel ağ ölçümlerinde temel kıyaslama oyunu olarak kullanılan **Sumo Bumpers**'ın ve 2 oyunculu **Arena Showdown** hava hokeyi oyununun sunucu-istemci paylaşımlı fizik kurallarını ve isteğe bağlı oyun modlarını (`Turbo`, `Oil Ring`, `Chaos Size`, `Black Hole`, `Air Table`, `DVD Disc`, `Pinball Bumpers`) kodlamıştır. Yayın öncesi güvenlik denetiminde ise prototype-pollution engelleme, bozuk girdi temizliği, saat kayması telafisi ve `matchId` kararlılığı sertleştirmelerini gerçekleştirmiştir.

### 3.3. Yaptığı İşlerin Ayrı Ayrı Detaylı Açıklamaları

1. **Kayma Telafili `60 Hz` Sabit Adımlı Döngü (`AuthoritativeGameLoop`):** İşletim sistemi veya çöp toplayıcı kaynaklı kısa duraklamalarda `accumulator` birikimini `250 ms` ile sınırlayarak ölüm sarmalını önlemiş; her tick'in yayın zaman damgasını (`tickServerTime`) sabit artış yerine gerçek monotonik `nowMs()` saatine hizalayarak `PONG` ile `SERVER_SNAPSHOT` saatleri arasında kalıcı kayma oluşmamasını sağlamıştır (`server/gameLoop.js`).
2. **Express Giriş Noktası ve İzomorfik Modül Sunumu:** `shared/` klasörünü doğrudan tarayıcıya `/shared` yolundan servis ederek sunucu ve istemcinin birebir aynı ES Module dosyalarını çalıştırmasını sağlamış; `--transport` / `TRANSPORT_MODE` argümanıyla `ws` veya `webrtc` sunucu sınıfını başlatan fabrika fonksiyonunu (`createSmallBoxServer`) ve `/api/info` meta uç noktasını yazmıştır (`server/index.js`, `package.json`).
3. **Oda, Rol, İzleyici ve `matchId` Yönetimi (`RoomManager`):** Çakışmasız `4` haneli oda kodları üreten, lobi kapasitesini `MAX_LOBBY_MEMBERS = 8` ile sınırlandıran, ilk `4` oyuncuya renk slotları (`p1..p4`) ve fazlalara veya maç sürerken katılanlara `spectator` rolü atayan yöneticiyi kodlamıştır (`server/roomManager.js`). Maç kontrolünün yalnızca hostta olmasını (`HOST_ONLY`), oyunların minimum/maksimum oyuncu sınırlarını (`NOT_ENOUGH_PLAYERS`, `TOO_MANY_PLAYERS`), host ayrıldığında otomatik devri ve maç ortası izleyici giriş/çıkışlarında oyunu sıfırlamayan `matchId` takibini uygulamıştır.
4. **Girdi Kuyruğu Sıralama, Taşma Sönümleme ve Çökme Koruması:** İstemciden `CLIENT_INPUT` ile gelen `6` yedekli girdiyi `seq` sırasına sokup `lastQueuedSeq` üzerindekileri kuyruğa alan, ani paket patlamalarında kuyruk boyutunu `<= 5` öğeyle sınırlarken `ACTION` bitmaskesini (`16`) kaybetmeden birleştiren mekanizmayı geliştirmiştir (`bumpersSession.js`, `arcadeSession.js`, `symmetrySession.js`). Ayrıca `Object.hasOwn` ile `"constructor"` / `"__proto__"` saldırılarını, bozuk `inputs` dizilerini ve `handlePacket` istisnalarını güvenli biçimde ele almıştır.
5. **İzomorfik 2B Matematik, Sabitler ve Protokol Şeması:** `Vector2D` vektör sınıfını, JSON bant genişliğini düşüren `round2`/`round3` nicemleyicilerini, tüm oyun/ağ sabitlerini (`GAMES_CATALOG`, `INPUT_BITS`, `TICK_RATE = 60`), bitmask bayraklarını ve tüm uygulama katmanı paket kurucularını/ayrıştırıcısını (`safeParsePacket`) tasarlamıştır (`shared/math2d.js`, `shared/constants.js`, `shared/protocol.js`).
6. **Birincil Kıyaslama Oyunu `Sumo Bumpers` Fiziği ve Oturumu:** Dairesel araçların ivme/sürtünme hareketini, tek-atımlık boost mekaniğini (`35` enerji tüketimi, tick başı `0.35` yenilenme, `12` tick itiş), elastik çember-çember çarpışma fiziğini, `180` tick sonra `230 px`'den `75 px`'e daralan ringi, 5 raundluk kazanma mantığını ve `Turbo`, `Lunar/Oil Ring`, `Chaos Size`, `Black Hole` modlarını kodlamıştır (`shared/physics/bumpersPhysics.js`, `server/sessions/bumpersSession.js`).
7. **`Arena Showdown` Hava Hokeyi Fiziği ve `ArcadeSession` Sarmalayıcısı:** Sol/sağ yarı saha kısıtlı raket kontrolünü, `Power Strike` vuruş penceresini, disk sekme/duvar/kale mantığını (`5` gol galibiyeti), `Air Table`, `Chaos Size`, `DVD Disc` ve `Pinball Bumpers` engellerini yazmıştır (`shared/physics/showdownPhysics.js`, `server/sessions/arcadeSession.js`).
8. **Otomatik Yaşam Döngüsü, Saat ve Güvenlik Testleri:** `AuthoritativeGameLoop` `400 ms` donma testi, `RESTART_MATCH` / `roundReset` monotonik kontrol testleri, `HOST_ONLY` / `TOO_MANY_PLAYERS` / izleyici akışı ve prototype-pollution + bozuk paket dayanıklılık testlerini yazmıştır (`tests/verify_architecture.js`).

### 3.4. Yazdığı ve Katkı Verdiği Kod Dosyaları, Betikler ve Belgelerin Detaylı Açıklaması

- **[server/gameLoop.js](../server/gameLoop.js):** `AuthoritativeGameLoop` sınıfını içerir. `16.6667 ms` sabit adımlı biriktirici (`accumulator`), `250 ms` maksimum adım sınırı ve gerçek `nowMs()` saatine kilitlenen `tickServerTime` hesaplamasıyla sunucu simülasyonunu sürdürür.
- **[server/roomManager.js](../server/roomManager.js):** Tüm çok oyunculu oda yaşam döngüsünü yönetir; `JOIN_ROOM`, `CLAIM_ROLE`, `START_MATCH`, `RESTART_MATCH`, `EXIT_MATCH`, `CLIENT_INPUT`, `ACTION_EVENT` ve `PING` paketlerini yönlendirir, `60 Hz` `tickAllRooms` döngüsünde hem aktif oyunculara hem izleyicilere snapshot gönderir.
- **[server/index.js](../server/index.js):** `createSmallBoxServer` fabrikasını sağlar; Express üzerinden `/shared` ve `public` dizinlerini sunar, `/api/info` JSON bilgisini döner, `ws` veya `webrtc` taşıma sunucusunu başlatır ve unhandled packet rejection yakalayıcısı içerir.
- **[shared/physics/bumpersPhysics.js](../shared/physics/bumpersPhysics.js) & [server/sessions/bumpersSession.js](../server/sessions/bumpersSession.js):** `Sumo Bumpers` oyununun `60 Hz` deterministik tekil varlık hareketi (`stepBumperEntity`), çiftler arası elastik çarpışma (`resolveBumpersPairCollision`), ring daralması/elenmesi (`stepBumpersWorld`), anlık JSON snapshot serileştirmesi ve sunucu oturum kuyruk yönetimini barındırır.
- **[shared/physics/showdownPhysics.js](../shared/physics/showdownPhysics.js) & [server/sessions/arcadeSession.js](../server/sessions/arcadeSession.js):** `Arena Showdown` oyununun saha bölgeleri (`getShowdownZones`), raket/disk fiziği, pinball tamponları, kale/duvar çarpışmaları ve oturum sarmalayıcısını (`GAME_DRIVERS` `Object.hasOwn` korumalı) içerir.
- **[shared/math2d.js](../shared/math2d.js), [shared/constants.js](../shared/constants.js) ve [shared/protocol.js](../shared/protocol.js):** `Vector2D`, `round2`/`round3`, `pointToSegmentDist`, `800 x 500` arena/oyuncu/ağ sabitleri, `GAMES_CATALOG`, `INPUT_BITS` ve tüm JSON paket builder + `safeParsePacket` doğrulayıcılarını tanımlar.
- **[package.json](../package.json):** Yalnızca 3 üretim bağımlılığı (`express`, `ws`, `node-datachannel`) ile `start`, `start:ws`, `start:webrtc` ve `test` komutlarını tanımlar.
- **Belgeler:** [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md), [SOHBET_OZETI.md](SOHBET_OZETI.md) (yayın öncesi sertleştirme ve sadeleştirme kararları tablosu), [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx) ve [TEST_VE_SONUCLAR_RAPORU.md](TEST_VE_SONUCLAR_RAPORU.md).

---

## Bölüm 4: Berke Arslan (`22394445`)

### 4.1. Kişi Adı Soyadı ve Sorumluluk Özeti

- **Adı Soyadı:** Berke Arslan (`22394445`)
- **Ana Modül:** Çift Taşıma Katmanı (`WebSocket/TCP` vs. `WebRTC DataChannel/UDP`) ve Bulut VPS Dağıtım Altyapısı
- **Sorumluluk Özeti Tablosu:**

| Tür | Dosya / Belge | Katkı Düzeyi | Temel Rolü |
| :--- | :--- | :---: | :--- |
| Kod | [transportInterface.js](../server/transports/transportInterface.js) | **Birincil Sahip** | Ortak `ServerClientConnection` soyutlaması, `16 KB` boyut ve `240/600 pps` hız koruması |
| Kod | [wsTransport.js](../server/transports/wsTransport.js) | **Birincil Sahip** | WebSocket (TCP) sunucu taşıma hattı (`/ws`) |
| Kod | [webrtcTransport.js](../server/transports/webrtcTransport.js) | **Birincil Sahip** | `node-datachannel` WebRTC (UDP) uç noktası, SDP/ICE sinyalleşmesi ve `40000–40100` portları |
| Kod | [transportClient.js](../public/js/net/transportClient.js) | **Birincil Sahip** | Birleşik tarayıcı taşıma istemcisi (`/api/info`, WS + `RTCPeerConnection` + `matchId` filtresi) |
| Yapılandırma | [nginx-dual-sites.conf](../deploy/nginx-dual-sites.conf) | **Birincil Sahip** | İki site için TLS + WebSocket Upgrade (`tcp_nodelay on`) Nginx ters vekil şablonu |
| Betik | [ufw-firewall.sh](../deploy/ufw-firewall.sh) | **Birincil Sahip** | VPS UFW güvenlik duvarı kuralları (TCP `22/80/443`, UDP `40000:40100`) |
| Yapılandırma | [smallbox-ws.service](../deploy/systemd/smallbox-ws.service), [smallbox-webrtc.service](../deploy/systemd/smallbox-webrtc.service) | **Birincil Sahip** | `User=smallbox` yetkisiyle ayrıştırılmış iki üretim `systemd` servis tanımı |
| Kod / Test | [server/index.js](../server/index.js), [shared/protocol.js](../shared/protocol.js), [verify_architecture.js](../tests/verify_architecture.js) | **Ortak Geliştirici** | `TRANSPORT_MODE` anahtarlama, `RTC_SIGNAL` yönlendirme, Test `[4/8]` ve `[5/8]` |
| Belge | [README.md](../README.md), [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx) | **Ortak Yazar** | Kurulum/dağıtım kılavuzu, Bölüm 3.3 çift taşıma mimarisi ve TURN hariç tutma gerekçesi |

### 4.2. Projede Yaptığı İşlerin Genel Tanımı

Berke Arslan, projenin temel deneysel karşılaştırmasını mümkün kılan **ikili taşıma (dual-transport) ağ katmanını ve canlı Ubuntu VPS dağıtımını** baştan sona kurmuştur. Oyun mantığının ve fizik kodlarının tek satır bile değişmeden hem güvenilir/sıralı **WebSocket (TCP)** hem de sırasız/güvenilmez **WebRTC DataChannel (UDP)** üzerinden çalışabilmesi için istemci ve sunucu tarafında ortak bir taşıma arayüzü tasarlamıştır.

Sunucu tarafında `node-datachannel` kütüphanesini doğrudan Node.js içine gömerek sunucuyu bir WebRTC uç noktasına dönüştürmüş, UDP trafik akışını bozan Head-of-Line blokajını kaldırmak için `unordered: true, maxPacketLifeTime: 40` kanal ayarlarını yapılandırmıştır. Ayrıca iki sitenin canlı VPS üzerinde yalıtılmış biçimde yayınlanması için Nginx TLS/WebSocket vekil ayarlarını, UFW port izinlerini (özellikle `UDP 40000–40100`), root-olmayan `systemd` servislerini ve paket taşması (`16 KB`, `600 pps`) korumasını hazırlamıştır.

### 4.3. Yaptığı İşlerin Ayrı Ayrı Detaylı Açıklamaları

1. **Ortak Taşıma Soyutlaması ve Hız/Boyut Güvenliği (`ServerClientConnection`):** Üst katmandaki `RoomManager`'ın alttaki protokolü bilmeden `sendControl` ve `sendGame` çağrıları yapabilmesini sağlayan temel sınıfı yazmıştır (`server/transports/transportInterface.js`). Bağlantı başına `MAX_WS_PAYLOAD_BYTES = 16 KB` boyut tavanı, `1` saniyelik kayan pencerede `240 pps` üstü sessiz düşürme (`drop`) ve `600 pps` aşımında bağlantı kesme (`disconnect`) korumalarını uygulamıştır.
2. **WebSocket (TCP) Sunucu Hattı (`WsTransportServer`):** `/ws` yolu üzerinde `ws` sunucusunu kurarak hem kontrol hem gerçek zamanlı oyun paketlerini güvenilir ve sıralı TCP akışı üzerinden işlemiş, bağlantı kopmalarını ve hatalı paketleri güvenli biçimde yönetmiştir (`server/transports/wsTransport.js`).
3. **WebRTC DataChannel (UDP) Sunucu Uç Noktası (`WebRtcTransportServer`):** `node-datachannel` ile her oyuncu için `PeerConnection` oluşturmuş, `UDP_PORT_MIN = 40000` ve `UDP_PORT_MAX = 40100` sabit port aralığını bağlamış ve `ordered: false, maxPacketLifeTime: 40` ayarlı `'game'` DataChannel kanalını açmıştır (`server/transports/webrtcTransport.js`). WebSocket sinyalleşmesi (`ROOM_STATE` içinde SDP `offer` + `RTC_SIGNAL` üzerinden `answer` ve ICE adayları) sırasında `ROOM_STATE` gönderilmeden önce üretilen yerel ICE adaylarını `pendingLocalCandidates` içinde tamponlayıp el sıkışma sırasını garanti altına almıştır. Ayrıca saf TCP vs. UDP kıyası bozulmasın diye TURN röle sunucusu bilinçli olarak hariç tutulmuştur.
4. **Birleşik Tarayıcı Taşıma İstemcisi (`TransportClient`):** Sayfa açılırken `/api/info` üzerinden sitenin `ws` veya `webrtc` modunu ve STUN bilgisini otomatik öğrenen, kontrol paketlerini (`isControlPacket`) daima WebSocket'ten gönderen, WebRTC modunda ise tarayıcı `RTCPeerConnection` + `ondatachannel` kurup oyun trafiğini UDP DataChannel'a geçiren ve `500 ms` aralıklı `PING` döngüsünü işleten istemci sınıfını geliştirmiştir (`public/js/net/transportClient.js`). Eski maçtan geç gelen UDP snapshot'larını düşüren `packet.matchId !== this.matchId` kapısı da bu katmanda yer alır.
5. **VPS Dağıtımı, Nginx Ters Vekil, UFW ve `systemd` Servisleri:** Çift site barındırma için HTTP/2 TLS + `/ws` WebSocket Upgrade (`tcp_nodelay on`) Nginx yapılandırmasını (`deploy/nginx-dual-sites.conf`), `22/tcp`, `80/tcp`, `443/tcp` ve `40000:40100/udp` portlarını açan güvenlik duvarı betiğini (`deploy/ufw-firewall.sh`) ve root yerine kısıtlı `smallbox` kullanıcısıyla çalışan iki `systemd` servis birimini (`smallbox-ws.service`, `smallbox-webrtc.service`) oluşturmuştur.
6. **Canlı Taşıma Entegrasyon Testleri:** Yerel portlar (`port: 0`) üzerinde gerçek `ws` ve `node-datachannel` istemcileri bağlayarak `60 Hz` `SERVER_SNAPSHOT`, `PING`/`PONG` ve `ack` akışlarını doğrulayan Test `[4/8]` ve Test `[5/8]` senaryolarını hazırlamıştır (`tests/verify_architecture.js`).

### 4.4. Yazdığı ve Katkı Verdiği Kod Dosyaları, Betikler ve Belgelerin Detaylı Açıklaması

- **[server/transports/transportInterface.js](../server/transports/transportInterface.js):** `ServerClientConnection` temel sınıfını ve `MAX_WS_PAYLOAD_BYTES` (`16 KB`), `MAX_INCOMING_PKTS_PER_SEC` (`240`), `ABUSE_DISCONNECT_PKTS_PER_SEC` (`600`) güvenlik sabitlerini içerir; her iki taşıma sınıfının ortak sözleşmesini belirler.
- **[server/transports/wsTransport.js](../server/transports/wsTransport.js):** `WsTransportServer` sınıfıyla `/ws` WebSocket uç noktasını yönetir; gelen tampondaki bayt uzunluğunu ölçer, hız/boyut denetimini çalıştırır ve ayrıştırılan JSON paketlerini `RoomManager`'a iletir.
- **[server/transports/webrtcTransport.js](../server/transports/webrtcTransport.js):** `WebRtcTransportServer` ve `WebRtcClientConnection` sınıflarını barındırır. STUN sunucusu ve sabit `UDP 40000–40100` portlarıyla SDP teklifi üretir, erken ICE adaylarını sıralar, sırasız/tekrar-iletimsiz DataChannel üzerinden `CLIENT_INPUT`, `SERVER_SNAPSHOT`, `ACTION_EVENT` ve `PING`/`PONG` trafiğini geçirir.
- **[public/js/net/transportClient.js](../public/js/net/transportClient.js):** Tarayıcı tarafındaki tek ağ kapısıdır (`TransportClient`). `/api/info` sorgusu, WebSocket bağlantısı, WebRTC teklif/cevap kurulumu, bekleyen uzak ICE aday kuyruğu, kanal durum bildirimleri (`WS OPEN (TCP)` / `DATACHANNEL (UDP)`), `matchId` snapshot filtresi ve temiz bağlantı kapatma mantığını içerir.
- **[deploy/nginx-dual-sites.conf](../deploy/nginx-dual-sites.conf):** İki ayrı alan adı/site için Nginx SSL/HTTP2 ters vekil ayarlarını, uzun ömürlü WebSocket zaman aşımlarını (`3600s`) ve Nagle algoritmasını kapatan `tcp_nodelay on` direktifini tanımlar.
- **[deploy/ufw-firewall.sh](../deploy/ufw-firewall.sh):** Linux UFW üzerinde yalnızca SSH, HTTP/HTTPS ve WebRTC UDP (`40000:40100/udp`) portlarını açan kurulum betiğidir.
- **[deploy/systemd/smallbox-ws.service](../deploy/systemd/smallbox-ws.service) & [deploy/systemd/smallbox-webrtc.service](../deploy/systemd/smallbox-webrtc.service):** Üretim sunucusunda `smallbox` sistem kullanıcısı altında `TRANSPORT_MODE=ws` (`PORT=3001`) ve `TRANSPORT_MODE=webrtc` (`PORT=3002`, `UDP_PORT_MIN=40000`, `UDP_PORT_MAX=40100`, `STUN_SERVERS`) servislerini otomatik başlatır.
- **[README.md](../README.md):** Kurulum (`npm ci`), yerel/VPS çalıştırma, açılacak portlar, UFW/`systemd`/Nginx dağıtım adımları ve ortam değişkenleri tablosu belgelenmiştir.
- **Belgeler:** [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf) (Bölüm 3.3), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md) (Bölüm 2.2 ve 7), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx) (Section IV.A) ve [TEST_VE_SONUCLAR_RAPORU.md](TEST_VE_SONUCLAR_RAPORU.md).

---

## Bölüm 5: Mert Cimbar (`22295115`)

### 5.1. Kişi Adı Soyadı ve Sorumluluk Özeti

- **Adı Soyadı:** Mert Cimbar (`22295115`)
- **Ana Modül:** Uzak Varlık Enterpolasyonu (`Entity Interpolation`), Görsel Yumuşatma ve HTML5 Canvas Oyun İstemcileri / İşitsel-Görsel Geri Bildirim
- **Sorumluluk Özeti Tablosu:**

| Tür | Dosya / Belge | Katkı Düzeyi | Temel Rolü |
| :--- | :--- | :---: | :--- |
| Kod | [interpolator.js](../public/js/net/interpolator.js) | **Birincil Sahip** | `50–100 ms` (`75 ms` varsayılan) snapshot tamponu ve kübik Hermite ara değerleme |
| Kod | [sumoBumpersClient.js](../public/js/games/sumoBumpersClient.js) | **Birincil Sahip** | `Sumo Bumpers` Canvas çizimi, ring daralma görseli, boost barı ve `Spectator` çizimi |
| Kod | [showdownClient.js](../public/js/games/showdownClient.js) | **Birincil Sahip** | `Arena Showdown` hava hokeyi Canvas çizimi, kale/pinball/DVD disk görselleştirmesi |
| Kod | [particles.js](../public/js/particles.js) | **Birincil Sahip** | `InputController` (klavye + gamepad), `ParticleSystem` efektleri ve ekran sarsıntısı |
| Kod | [audio.js](../public/js/audio.js) | **Birincil Sahip** | Web Audio API prosedürel retro ses sentezleyicisi ve ses seviyesi/susturma kontrolü |
| Görsel | [dvd_logo.png](../public/dvd_logo.png) | **Birincil Sahip** | `Arena Showdown` `DVD Disc` oyun modu disk görseli |
| Kod | [math2d.js](../shared/math2d.js), [main.js](../public/js/main.js), [index.css](../public/index.css) | **Ortak Geliştirici** | `hermite`/`lerpAngle`, yüksek-DPI Canvas `startLoop`, `F3` interp kaydırıcı, `@keyframes` sarsıntı |
| Test / Görsel | [verify_architecture.js](../tests/verify_architecture.js), [in_game.png](in_game.png) | **Ortak Yazar** | Test `[2/8]` (Hermite enterpolasyon) ve canlı oyun içi arena görseli |
| Belge | [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx) | **Ortak Yazar** | Uzak varlık enterpolasyonu, Hermite yumuşatma ve tarayıcı çizim hattı açıklamaları |

### 5.2. Projede Yaptığı İşlerin Genel Tanımı

Gerçek zamanlı ağ oyunlarında yerel oyuncu tahmin edilerek çizilirken, diğer oyuncuların (`remote peers`) konumları yalnızca ağ üzerinden düzensiz aralıklarla gelen `SERVER_SNAPSHOT` paketlerinden öğrenilir. Bu paketler doğrudan ekrana çizilseydi rakipler jitter ve kayıp anlarında titreyerek veya zıplayarak hareket ederdi. Mert Cimbar, bu sorunu çözen **uzak varlık enterpolasyon motorunu (`EntityInterpolator`) ve platformun HTML5 Canvas görsel/işitsel istemci deneyimini** geliştirmiştir.

Uzak oyuncuların zaman çizelgesini sunucu saatine göre `50–100 ms` geride (`75 ms` varsayılan) tutarak kübik Hermite eğrileriyle konum ve hızları pürüzsüzleştirmiş; sırasız WebRTC paketlerini tampon içinde `tick` sırasına dizmiştir. Buna paralel olarak **Sumo Bumpers** ve **Arena Showdown** istemcilerinin `800 x 500` sanal saha çizimlerini, klavye/gamepad girdi toplayıcısını, parçacık/ekran sarsıntısı efektlerini ve harici ses dosyasına ihtiyaç duymayan Web Audio sentezleyicisini üretmiştir.

### 5.3. Yaptığı İşlerin Ayrı Ayrı Detaylı Açıklamaları

1. **Uzak Varlık Halka Tamponu ve `50–100 ms` Gecikme Penceresi (`EntityInterpolator`):** En fazla `SNAPSHOT_BUFFER_SIZE = 60` kare tutan sıralı bir snapshot tamponu geliştirmiştir (`public/js/net/interpolator.js`, `shared/constants.js`). `F3` panelindeki kaydırıcıyla anlık olarak `50 ms` ile `100 ms` arasına çekilebilen `delayMs` değerini ve sunucunun monotonik zamanına kilitlenen `viewTime = referenceNow - delayMs` penceresini kurgulamıştır. WebRTC üzerinde hafif sırasız gelen paketler `tick` sırasına dizilerek tampona yerleştirilir.
2. **Kübik Hermite Yumuşatma, Sıçrama Koruması ve Kısa Ölü Hesaplama:** İki çevreleyen snapshot (`s0 <= viewTime <= s1`) arasında `shared/math2d.js` içindeki `hermite` fonksiyonuyla hem konumları (`x, y`) hem de hızları (`vx, vy`) kullanarak eğrisel ara değerleme yapmıştır (`public/js/net/interpolator.js`). Açısal değerler için en kısa yol `lerpAngle` kullanmış; raund başı/ışınlanma gibi `> 180 px` ani zıplamalarda yanlış savrulmayı önlemek için ara değerlemeyi atlamıştır. Kısa gecikme patlamalarında ise paket açlığını gizlemek amacıyla hız vektörü yönünde en fazla `2 tick` (`~33 ms`) sınırlı ölü hesaplama (dead-reckoning extrapolation) eklemiştir.
3. **`Sumo Bumpers` Canvas İstemci Çizimi (`SumoBumpersClient`):** `800 x 500` sanal koordinat uzayında dairesel arenayı, `180` tick sonrası kırmızı/amber yanıp sönen daralma halkasını, Karadelik (`Black Hole`) çekim darbesini, kalkan genişlemesini, boost enerji çubuğunu ve iz bırakan parçacıkları çizen istemciyi geliştirmiştir (`public/js/games/sumoBumpersClient.js`). İzleyici (`Spectator`) bağlandığında kendi yerel tahmini olmadan tüm oyuncuları pürüzsüz enterpole eden çizim akışını da sağlamıştır.
4. **`Arena Showdown` Canvas İstemcisi (`ShowdownClient`):** İki kişilik hava hokeyi sahasını, kale ağızlıklarını, `Power Strike` parlama efektini, opsiyonel `Pinball Bumpers` sabit engellerini ve duvar/raket her temasında palet rengi değişen `DVD Disc` (`public/dvd_logo.png`) diskini çizen istemciyi yazmıştır (`public/js/games/showdownClient.js`).
5. **Birleşik Girdi Toplayıcısı (`InputController`), Parçacık Sistemi ve Ekran Sarsıntısı:** `WASD`, ok tuşları ve `Space`/`Enter` kontrollerini tek 5 bitlik tam sayı bitmaskesine örnekleyen, oyun etkinken sayfa kaydırmasını engelleyen (`preventDefault`), pencere odağı kaybolduğunda tuş kilidini temizleyen ve bağlı Gamepad eksenlerini okuyan kontrolcüyü yazmıştır (`public/js/particles.js`). Ayrıca `Input-to-Render` ölçümü için `lastInputEventPerfMs` zaman damgasını kaydetmiş; boost/patlama/gol anları için `ParticleSystem` ve CSS `@keyframes screenShake` tetikleyen `triggerScreenShake` yardımcısını geliştirmiştir (`public/index.css`).
6. **Prosedürel Web Audio Sentezleyicisi (`RetroAudioSynth`):** Harici `.mp3`/`.wav` dosyası yüklemeden tarayıcı içinde osilatör ve beyaz gürültü süzgeçleriyle (`lowpass`) menü tıklama, çarpışma, boost, gol, patlama ve zafer melodileri üreten ses motorunu geliştirmiştir (`public/js/audio.js`). Chrome autoplay kısıtlamasına takılmamak için kullanıcı ilk tıklama/tuş basışında `AudioContext` kilidini senkron biçimde açacak şekilde tasarlanmıştır.
7. **Yüksek-DPI Canvas Döngüsü ve Enterpolasyon Testi:** `public/js/main.js` içindeki `startLoop` fonksiyonunda ekran çözünürlüğüne (`devicePixelRatio`) göre Canvas ölçeklemesini, sabit `60 Hz` `tick()` + `render()` döngüsünü ve `F3` üzerinden `interpolator.setDelayMs()` bağlantısını kurmuştur. Ayrıca `tests/verify_architecture.js` içinde Test `[2/8]` Hermite enterpolasyon doğrulamasını hazırlamıştır.

### 5.4. Yazdığı ve Katkı Verdiği Kod Dosyaları, Betikler ve Belgelerin Detaylı Açıklaması

- **[public/js/net/interpolator.js](../public/js/net/interpolator.js):** `EntityInterpolator` sınıfını içerir. Snapshot kuyruğunu tick sırasına göre sıralar, `50–100 ms` `delayMs` sınırını korur, `hermite` ve `lerpAngle` ile uzaktaki varlıkları yumuşak örnekler, `> 180 px` raund sıfırlamalarında sıçramayı kapatır ve `<= 2 tick` ölü hesaplama yapar.
- **[public/js/games/sumoBumpersClient.js](../public/js/games/sumoBumpersClient.js):** `Sumo Bumpers` oyununun tarayıcı tarafı tam motorudur. Yerel oyuncu tahminini, uzak oyuncu enterpolasyonunu, `lagCompDashHit` dahil tüm görsel/işitsel olayları ve `RING SHRINKING` / boost barı / skor filigranı çizimlerini yürütür.
- **[public/js/games/showdownClient.js](../public/js/games/showdownClient.js) & [public/dvd_logo.png](../public/dvd_logo.png):** `Arena Showdown` istemcisidir; hava hokeyi sahası, raket/disk enterpolasyonu, pinball tamponları ve `dvd_logo.png` görselli renk değiştiren disk çizimini gerçekleştirir.
- **[public/js/particles.js](../public/js/particles.js):** `InputController` (klavye, odak koruması, gamepad okuma, I2R zaman kaydı), `Particle` / `ParticleSystem` (patlama ve egzoz izi efektleri) ve `triggerScreenShake` modüllerini barındırır.
- **[public/js/audio.js](../public/js/audio.js):** `RetroAudioSynth` tekil (`singleton`) ses motorunu sağlar; ses seviyesi kaydırıcısı (`setVolume`), sessize alma (`toggleMute`) ve oyun içi tüm prosedürel ses efektlerini yönetir.
- **[shared/math2d.js](../shared/math2d.js):** Kübik Hermite eğri fonksiyonu (`hermite`), doğrusal (`lerp`) ve en kısa açısal (`lerpAngle`) ara değerleme yardımcıları sağlanmıştır.
- **[docs/in_game.png](in_game.png):** `Sumo Bumpers` canlı maç sahnesini ve sağ üstteki gizli `F3` tanılama penceresini belgeleyen ekran görüntüsüdür:

![Canlı Sumo Bumpers Oyunu ve F3 Ağ Tanılama HUD'u](in_game.png)

- **Belgeler:** [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf) (Bölüm 3.2 Entity Interpolation & Bölüm 7), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md) (Bölüm 4 & Bölüm 5.1/5.3) ve [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx) (Section II & Section III.B).

---

## Bölüm 6: Furkan Çelik (`22393837`)

### 6.1. Kişi Adı Soyadı ve Sorumluluk Özeti

- **Adı Soyadı:** Furkan Çelik (`22393837`)
- **Ana Modül:** Linux `tc netem` Ağ Emülasyonu, Geliştirici Tanılama HUD'u (`F3` / CSV Kaydedici) ve Oynanış Performansı Profilleme
- **Sorumluluk Özeti Tablosu:**

| Tür | Dosya / Belge | Katkı Düzeyi | Temel Rolü |
| :--- | :--- | :---: | :--- |
| Betik | [netem-local.sh](../scripts/netem-local.sh) | **Birincil Sahip** | Yerel loopback (`lo`) üzerinde tek komutlu `tc netem` profil betiği |
| Betik | [netem-vps.sh](../scripts/netem-vps.sh) | **Birincil Sahip** | Canlı VPS (`eth0`) üzerinde SSH (`port 22`) hariç `prio`+`u32` korumalı `tc netem` betiği |
| Kod | [diagnostics.js](../public/js/net/diagnostics.js) | **Birincil / Ortak** | `F3` EMA RTT, RFC 3550 Jitter, saat farkı, `snapsPerMin`, `I2R` ve CSV dışa aktarıcı |
| Kod | [index.html](../public/index.html), [main.js](../public/js/main.js) | **Ortak Katkı** | `#diagnostics-overlay` arayüz alanları, `F3` kısayolu ve `START/STOP CSV LOG` düğmesi |
| Veri | [Socket/*.csv](../test&wireshark/Socket/smallbox_ws_bumpers_loss5_1.csv) (`19` CSV), [RTC/*.csv](../test&wireshark/RTC/smallbox_webrtc_bumpers_loss5_1.csv) (`18` CSV) | **Birincil Sahip** | 6 senaryo × 2 taşıma + çoklu oyun baseline için toplam `37` gerçek `F3` CSV oturum verisi |
| Grafik / Özet | [summary_metrics.md](../test&wireshark/charts/summary_metrics.md), [01_rtt_jitter_comparison.png](../test&wireshark/charts/01_rtt_jitter_comparison.png), [03_bandwidth_and_playability.png](../test&wireshark/charts/03_bandwidth_and_playability.png) | **Birincil Sahip** | İstatistiksel CSV analizi, RTT/Jitter ve Bant Genişliği/Snaps karşılaştırma grafikleri |
| Belge | [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx), [TEST_VE_SONUCLAR_RAPORU.md](TEST_VE_SONUCLAR_RAPORU.md) | **Ortak Yazar** | Bölüm 5.1/8 `tc netem` metodolojisi ve canlı VPS nicel sonuç analizleri |

### 6.2. Projede Yaptığı İşlerin Genel Tanımı

Furkan Çelik, geliştirilen gecikme azaltma yığınının ve WebSocket ile WebRTC arasındaki mimari farkların **gerçek ağ koşulları altında ölçülebilir, tekrarlanabilir ve güvenli biçimde denenmesinden** sorumludur. Kontrollü gecikme, normal dağılımlı titreşim (jitter) ve paket kaybı senaryolarını enjekte edebilmek için hem yerel Linux arayüzü (`lo`) hem de canlı Ubuntu VPS (`eth0`, `185.124.84.69`) için `tc netem` otomasyon betiklerini hazırlamıştır.

Özellikle canlı VPS üzerinde yapılan testlerde SSH oturumunun (`TCP 22`) bozulmadan ayakta kalması ve deney sırasında erişim kesilirse sunucunun kilitlenmemesi için `prio` + `u32` trafik sınıflandırması ile `300` saniyelik güvenlik geri alma mekanizmasını tasarlamıştır. İstemci tarafında ise canlı maç oynanırken `F3` tuşuyla açılan tanılama penceresinden `1 Hz` CSV zaman serileri toplayan `NetworkDiagnostics` altyapısını kurmuş, **37 farklı CSV deney dosyasını** kaydetmiş ve tüm nicel oynanış metriklerini (`RTT`, `Jitter`, `snaps/dk`, `Input-to-Render`, `lagCompHits`) grafik ve tablolara dönüştürmüştür.

### 6.3. Yaptığı İşlerin Ayrı Ayrı Detaylı Açıklamaları

1. **Yerel Linux Loopback (`lo`) `tc netem` Otomasyon Betiği:** Geliştirme sürecinde tek makine üzerinde çift tarayıcıyla ön testlerin yapılabilmesi için `50ms` (`±5 ms`), `150ms` (`±10 ms`), `300ms` (`±15 ms`), `loss5` (`%5`), `150ms-loss5`, `custom` ve `reset`/`status` komutlarını sunan kabuk betiğini yazmıştır (`scripts/netem-local.sh`).
2. **SSH Korumalı Canlı VPS `tc netem` Betiği:** Gerçek bulut sunucusu üzerinde çıkış trafiğine (`eth0`) bozulma enjekte ederken yönetim bağlantısını korumak için 3 bantlı `prio` kuyruk disiplini kurmuştur (`scripts/netem-vps.sh`). `TCP port 22` (kaynak ve hedef) trafiği `u32` filtreleriyle `1:1` (`pfifo_fast`, sıfır yapay gecikme) bandına ayrılmış; oyun trafiği `1:3` bandındaki `netem` kuyruğuna yönlendirilmiştir. Ek olarak unutulan bir kuralın sunucuyu kilitlememesi için arka planda `AUTO_REVERT_SEC=300` otomatik temizleme bekçisi (`watchdog`) eklenmiştir.
3. **İstemci `F3` Telemetri ve `1 Hz` CSV Deney Kaydedicisi (`NetworkDiagnostics`):** Her `500 ms` `PING`/`PONG` döngüsünden EMA RTT (`0.7 * eski + 0.3 * yeni`) ve RFC 3550 düzeltilmiş jitter hesaplayan, sunucu ile istemci arasındaki saat farkını (`clockOffsetMs`) kademeli izleyen, son 60 saniyede `> 2.5 px` sert düzeltmeleri (`snapsPerMin`) tutan ve tuşa basımdan ekrana çizime kadar geçen `inputToRenderMs` gecikmesini ölçen modülü geliştirmiştir (`public/js/net/diagnostics.js`). `START CSV LOG` / `STOP & EXPORT CSV` akışıyla her denemeyi `# summary:` başlığı ve 1 saniyelik zaman serisi olarak tarayıcıdan indirilebilir CSV haline getirmiştir (`public/index.html`, `public/js/main.js`).
4. **Canlı VPS 6 Senaryo × 2 Taşıma Deneylerinin Yürütülmesi (`37` CSV Dosyası):** Ubuntu VPS (`185.124.84.69`) üzerinde her seferinde tek site aktif olacak biçimde `Sumo Bumpers` üzerinde `Baseline`, `50 ms`, `150 ms`, `%5 Kayıp`, `300 ms` ve `150 ms + %5` profillerini hem WebSocket (`smallbox-ws`) hem WebRTC (`smallbox-webrtc`) üzerinde tekrarlı oturumlarla yürütmüştür (`test&wireshark/Socket/` içinde `19`, `test&wireshark/RTC/` içinde `18` CSV). Ayrıca `Arena Showdown` ve `Symmetry Clash` için baseline tutarlılık oturumlarını kaydetmiştir.
5. **Deney Verilerinin İstatistiksel Analizi ve Karşılaştırma Grafikleri:** Tüm CSV oturumlarını aktif `60 Hz` aralıklarına (`rxPps >= 30`, `txPps >= 30`) göre ayıklayarak medyan/ortalama RTT, medyan jitter, `snaps/dk`, `I2R` (`7.94–12.58 ms`) ve `300 ms` / `150 ms + %5` altında gözlenen `node-datachannel` SCTP kuyruk şişmesi bulgularını özetlemiş; lineer/log ölçekli karşılaştırma grafiklerini üretmiştir (`test&wireshark/charts/summary_metrics.md`, `01_rtt_jitter_comparison.png`, `03_bandwidth_and_playability.png`).

### 6.4. Yazdığı ve Katkı Verdiği Kod Dosyaları, Betikler ve Belgelerin Detaylı Açıklaması

- **[scripts/netem-local.sh](../scripts/netem-local.sh):** Yerel Linux `lo` arayüzüne `tc qdisc` normal dağılımlı gecikme ve paket kaybı profillerini uygulayan ve sıfırlayan betiktir.
- **[scripts/netem-vps.sh](../scripts/netem-vps.sh):** Canlı VPS `eth0` çıkış arayüzüne `prio` + `u32` port `22` (SSH) istisnalı `tc netem` profilleri (`50ms`, `150ms`, `300ms`, `loss5`, `150ms-loss5`, `reset`, `status`) ve 300 saniyelik otomatik sıfırlama zamanlayıcısı uygulayan betiktir.
- **[public/js/net/diagnostics.js](../public/js/net/diagnostics.js):** `NetworkDiagnostics` sınıfını barındırır. `onPong` (EMA RTT, RFC 3550 Jitter, `clockOffsetMs`), `recordReconciliationSnap` / `getSnapsPerMinute`, `recordInputRendered`, `startTrialRecording` ve `# summary: transport=..., durationSec=..., totalSnaps=..., lagCompHits=...` üst verili CSV üreticisi (`stopAndExportTrialCsv`) bu dosyadadır.
- **[test&wireshark/Socket/](../test&wireshark/Socket/smallbox_ws_bumpers_loss5_1.csv) (`19` CSV) ve [test&wireshark/RTC/](../test&wireshark/RTC/smallbox_webrtc_bumpers_loss5_1.csv) (`18` CSV):**
  - *WebSocket CSV Grubu (`19` dosya):* 2 `Baseline` (`1796376330590`, `1796376454020`), 2 `50ms` (`_1..2`), 3 `150ms` (`_1..3`), 3 `loss5` (`_1..3`), 3 `300ms` (`_1..3`), 3 `loss5-150ms` (`_1..3`), 2 `Arena Showdown` (`1796375607546`, `1796375753487`) ve 1 `Symmetry Clash` (`1796376561891`).
  - *WebRTC CSV Grubu (`18` dosya):* 1 `Baseline` (`1796376110691`), 3 `50ms` (`_1..3`), 3 `150ms` (`_1..3`), 3 `loss5` (`_1..3`), 3 `300ms` (`_1..3`), 3 `loss5-150ms` (`_1..3`), 1 `Arena Showdown` (`1796376247092`) ve 1 `Symmetry Clash` (`1796375885004`).
- **[test&wireshark/charts/summary_metrics.md](../test&wireshark/charts/summary_metrics.md):** Tüm `Sumo Bumpers` denemelerinin birleştirilmiş 12 satırlık medyan/ortalama RTT, Jitter, `RX/TX KB/s`, `RX/TX pps`, `Snaps/min` ve `I2R` özet tablosudur.
- **[01_rtt_jitter_comparison.png](../test&wireshark/charts/01_rtt_jitter_comparison.png) ve [03_bandwidth_and_playability.png](../test&wireshark/charts/03_bandwidth_and_playability.png):** 6 senaryo boyunca RTT, jitter, bant genişliği ve dakikadaki snap sayısını görselleştiren grafiklerdir:

![6 Senaryo Boyunca Medyan RTT ve Jitter Karşılaştırması](../test&wireshark/charts/01_rtt_jitter_comparison.png)

![Oyuncu Başı Bant Genişliği ve Uzlaştırma Snap Sayısı Karşılaştırması](../test&wireshark/charts/03_bandwidth_and_playability.png)

- **Belgeler:** [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf) (Bölüm 5.1 & 5.2 oynanış metrikleri), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md) (Bölüm 8), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx) (Section IV.B & Section V) ve [TEST_VE_SONUCLAR_RAPORU.md](TEST_VE_SONUCLAR_RAPORU.md) (Bölüm 2, Bölüm 3, Bölüm 5).

---

## Bölüm 7: Selin Koç (`22396809`)

### 7.1. Kişi Adı Soyadı ve Sorumluluk Özeti

- **Adı Soyadı:** Selin Koç (`22396809`)
- **Ana Modül:** `Symmetry Clash` Oyunu (Paylaşımlı Fizik, Sunucu Oturumu ve İstemci), Çevrimiçi Lobi Arayüzü (UI/UX) ve Wireshark / Bant Genişliği Analizi
- **Sorumluluk Özeti Tablosu:**

| Tür | Dosya / Belge | Katkı Düzeyi | Temel Rolü |
| :--- | :--- | :---: | :--- |
| Kod | [symmetryPhysics.js](../shared/physics/symmetryPhysics.js), [symmetrySession.js](../server/sessions/symmetrySession.js) | **Birincil Sahip** | Altıgen arena yörünge fiziği, canlı hitbox mermi isabeti, 6-tick ölüm animasyonu ve oturum |
| Kod | [symmetryClashClient.js](../public/js/games/symmetryClashClient.js) | **Birincil Sahip** | Fare imleci radyal nişan, sol tık ateşleme, altıgen ve kalp (`♥`) Canvas çizimi |
| Arayüz / Stil | [index.html](../public/index.html), [index.css](../public/index.css) | **Birincil Sahip** | Lobi-only giriş, 4 renk + Spectator yan paneli, host modalları ve koyu arduvaz CSS |
| Kod | [main.js](../public/js/main.js) | **Birincil / Ortak** | `SmallBoxArenaApp` lobi akışı, renk seçimi, host kart kilitleme ve maç geçişleri |
| Kod | [diagnostics.js](../public/js/net/diagnostics.js), [math2d.js](../shared/math2d.js) | **Ortak Geliştirici** | `recordTx`/`recordRx` bant genişliği & pps profilleyicisi; `getHexRadius` altıgen geometrisi |
| Betik / Veri | [capture-traffic.sh](../scripts/capture-traffic.sh), `28` `.pcapng` yakalaması (`14` WS + `14` RTC) | **Birincil Sahip** | `tcpdump`/`tshark`/Wireshark paket yakalama, TCP HoL vs. UDP ve yeniden sıralama analizi |
| Grafik / Görsel | [main_menu.png](main_menu.png), [ws_loss5_1.png](../test&wireshark/charts/ws_loss5_1.png), [wrtc_loss5_1.png](../test&wireshark/charts/wrtc_loss5_1.png), [02_loss5_io_and_rtt.png](../test&wireshark/charts/02_loss5_io_and_rtt.png) | **Birincil Sahip** | Ana menü ekran görüntüsü, Wireshark filtre görüntüleri ve `%5` kayıp I/O zaman serisi grafiği |
| Test | [verify_architecture.js](../tests/verify_architecture.js) | **Ortak Yazar** | Test `[3/8]` (`Symmetry` hitbox/kaçınma/beraberlik) ve Test `[6/8]` (lobi/spectator akışı) |
| Belge | [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md), [SOHBET_OZETI.md](SOHBET_OZETI.md), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx), [TEST_VE_SONUCLAR_RAPORU.md](TEST_VE_SONUCLAR_RAPORU.md) | **Ortak Yazar** | `Symmetry Clash` ve lobi UI bölümleri ile Wireshark/`tshark`/bant genişliği analizleri |

### 7.2. Projede Yaptığı İşlerin Genel Tanımı

Selin Koç, projenin **ikincil zorunlu mermi tabanlı oyunu `Symmetry Clash`'i**, kullanıcıların oda kurup renk/izleyici seçtiği **çevrimiçi lobi arayüzü ile görsel tasarım sistemini (UI/UX)** ve iki taşıma katmanı arasındaki farkı paket seviyesinde ispatlayan **Wireshark/bant genişliği analiz hattını** geliştirmiştir.

Oyuncu tarafında tekil yerel modları ortadan kaldıran sade Host/Join akışını, 4 renkli slot + `Spectator` seçim mekanizmasını, misafirlerde ve uyumsuz oyuncu sayılarında kilitlenen oyun kartlarını ve koyu arduvaz (slate) renk paletli duyarlı arayüzü tasarlamıştır. `Symmetry Clash`'te mermilerin tıklama anında anlık ışın vuruşu yerine fiziksel olarak uçup yalnızca canlı hitbox temasında 6 tick'lik dışa savrulma animasyonuyla eleme yapmasını kodlamıştır. Ağ analizi tarafında ise `tcpdump`/Wireshark yakalama betiğini hazırlamış, **28 adet `.pcapng`** yakalaması alarak TCP yeniden iletim/Duplicate ACK/kayıp segment olaylarını (`ws_loss5`) UDP/DTLS akışıyla (`wrtc_loss5`) ve 3 oyunun `KB/s`–`pps` tüketimiyle karşılaştırmıştır.

### 7.3. Yaptığı İşlerin Ayrı Ayrı Detaylı Açıklamaları

1. **`Symmetry Clash` Altıgen Yörünge Fiziği ve Canlı Hitbox Mermi Mekaniği:** Çevresi daralan düzgün altıgen platform (`getHexRadius`, `195 px -> 55 px`) boyunca `A`/`D` yörünge hareketini, ateşleme geri tepmesi ve merkeze doğru yaylanmayı kodlamıştır (`shared/physics/symmetryPhysics.js`, `shared/math2d.js`). Mermilerin `10.5 px/tick` fiziksel hızla uçmasını, havada çarpışan mermilerin `clash` kıvılcımı üretmesini, yalnızca canlı hedefe (`PLAYER_HIT_RADIUS = 15 px`) çarpan mermilerin `6 tick` (`~100 ms`) dışa savrulma animasyonunu başlatıp ardından `1` can düşürmesini (`3` can, `75` tick yeniden doğuş ve dokunulmazlık) ve eş zamanlı elemede `winner = 'draw'` kararını uygulamıştır.
2. **`Symmetry Clash` Çevrimiçi İstemcisi (`SymmetryClashClient`):** Fare imlecine göre anlık nişan açısı (`mousemove`), sol tıkla ateşleme (`mousedown` + `queuedShotClick`), nişan kılavuz çizgisi, altıgen daralma sınırı, mermi izleri ve oyuncu adının yanında kalan can kalpleri (`♥`) ile temiz olay dinleyici sökümünü (`cleanup()`) geliştirmiştir (`public/js/games/symmetryClashClient.js`).
3. **Lobi-Odaklı Arayüz (`index.html`), Renk/Spectator Akışı ve Host Kilitleri (`main.js`):** İki ekranlı temiz akışı tasarlamıştır: (1) `Host a Lobby` ve otomatik ilerleyen/yapıştırma destekli 4 haneli `Join a Lobby` giriş ekranı; (2) sol sütunda **Blue / Red / Yellow / Green** renk seçimi, **Watch as Spectator** düğmesi, `Lobby Code` kopyalama ve `Disconnect` paneli; merkezde `Game Selection Menu` ve `Optional Modifiers` / `How to Play` modalları (`public/index.html`, `public/js/main.js`). Ayrıca host dışı kullanıcılarda `HOST ONLY` görünümünü, 2 kişilik `Arena Showdown` için 3 oyuncu varken `MAX 2 PLAYERS` kilidini (`Spectator`'a geçildiğinde otomatik açılır) ve `Match Draw!` zafer başlığını bağlamıştır.
4. **Koyu Arduvaz (Slate) Tasarım Sistemi (`index.css`):** Yoğun neon yerine koyu arduvaz arka plan (`#0f172a`, `#1e293b`), dört ana rengin açık/koyu tonları, `Space Grotesk` / `Inter` tipografisi, kart vurgu kenarlıkları, geniş ekran/tam ekran geçişleri ve `F3` geliştirici paneli stillerini içeren `1068` satırlık CSS katmanını yazmıştır (`public/index.css`).
5. **`tcpdump` / Wireshark Yakalama Betiği ve `28` `.pcapng` Paket Analizi:** Hem yerel hem VPS yakalamaları için BPF filtreli `capture-traffic.sh` betiğini ve Wireshark görüntüleme filtrelerini (`tcp.port == ... && (tcp.analysis.retransmission || tcp.analysis.duplicate_ack)` ve `udp.port >= 40000 && udp.port <= 40100`) hazırlamıştır (`scripts/capture-traffic.sh`). Canlı VPS deneylerinden **`14` WebSocket ve `14` WebRTC olmak üzere toplam `28` `.pcapng`** dosyası analiz edilmiş; `%5` paket kaybında WebSocket tarafında oturum başına `299–388` TCP kurtarma olayı (`93/107/86` Retx, `173/180/148` Dup ACK, `93/101/65` Lost Segment; CSV peak `50.96–233.59 ms`, ham `ack_rtt` max `241.7–728.5 ms`) karşısında WebRTC tarafında **`0`** TCP hatası görülmüştür. Ayrıca kayıpsız gecikme senaryolarındaki TCP yeniden iletimlerinin `tc netem` normal dağılımlı sapmasının yol açtığı paket yeniden sıralanmasından (*reordering*) kaynaklandığı ortaya konmuştur.
6. **Oyuncu Başı Bant Genişliği (`KB/s`) ve Paket Hızı (`pps`) Profilleme:** `diagnostics.js` içindeki `recordTx`, `recordRx` ve 1 saniyelik `_rollWindowIfNeeded` sayaçlarıyla hem 6 senaryo hem 3 oyun için trafik denetimi yapılmıştır (`Sumo Bumpers`: `~26.6–27.0 KB/s` RX, `~13.0–18.2 KB/s` TX; `Arena Showdown`: `~25.4–27.4 KB/s` RX; `Symmetry Clash`: aktif mermi dizisi serileştirmesi nedeniyle `33.69–35.56 KB/s` RX; sağlıklı tüm akışlarda `62.0 pps`).
7. **Otomatik `Symmetry Clash` ve Lobi Akışı Testleri:** Canlı hitbox ölümü, kaçan oyuncunun eski konumdan vurulmaması, `Match Draw` sonucu ve 3 oyunculu lobide `HOST_ONLY` / `TOO_MANY_PLAYERS` / `Spectator` açılımını sınayan Test `[3/8]` ve Test `[6/8]` senaryolarını yazmıştır (`tests/verify_architecture.js`).

### 7.4. Yazdığı ve Katkı Verdiği Kod Dosyaları, Betikler ve Belgelerin Detaylı Açıklaması

- **[shared/physics/symmetryPhysics.js](../shared/physics/symmetryPhysics.js) & [server/sessions/symmetrySession.js](../server/sessions/symmetrySession.js):** `Symmetry Clash` oyununun altıgen yörünge kinematiğini (`stepSymmetryEntity`), fiziksel mermi uçuşu ve `6` tick'lik ölüm animasyonunu (`stepSymmetryWorld`), mermi çarpışmalarını ve JSON snapshot serileştirmesini (`serializeSymmetrySnapshot`) içerir.
- **[public/js/games/symmetryClashClient.js](../public/js/games/symmetryClashClient.js):** `Symmetry Clash` istemcisidir; fare imleciyle radyal nişan, sol tıkla `ACTION_EVENT (shoot)` gönderimi, `lastAuthTick` sırasız UDP kapısı, altıgen platform/mermi/can kalpleri çizimi ve `cleanup()` olay temizliği burada yer alır.
- **[public/index.html](../public/index.html), [public/index.css](../public/index.css) ve [public/js/main.js](../public/js/main.js):** Tüm ön yüz iskeletini, tasarım sistemini ve `SmallBoxArenaApp` lobi/oyun denetleyicisini oluşturur; renk seçimi, izleyici dönüşümü, yalnızca-host oyun başlatma modalları, `Optional Modifiers` dinamik uyarlaması ve `F3` gizli tanılama penceresi burada bütünleştirilmiştir.
- **[scripts/capture-traffic.sh](../scripts/capture-traffic.sh):** `tcpdump` ile `ws` (TCP `3001`/`443`) veya `webrtc` (`3002` + `UDP 40000–40100`) yakalaması alır ve `capinfos` özetini basar.
- **[test&wireshark/Socket/wireshark/](../test&wireshark/Socket/wireshark/ws_loss5_1.pcapng) (`14` `.pcapng`) & [test&wireshark/RTC/wireshark/](../test&wireshark/RTC/wireshark/wrtc_loss5_1.pcapng) (`14` `.pcapng`):** Canlı VPS deneylerinin ham paket izleridir (`ws_50ms_1..2`, `ws_150ms_1..3`, `ws_loss5_1..3`, `ws_300ms_1..3`, `ws_loss5-150ms_1..3` ve `wrtc_50ms_1,3`, `wrtc_150ms_1..3`, `wrtc_loss5_1..3`, `wrtc_300ms_1..3`, `wrtc_loss5-150ms_1..3`).
- **Görseller & Grafikler ([main_menu.png](main_menu.png), [ws_loss5_1.png](../test&wireshark/charts/ws_loss5_1.png), [wrtc_loss5_1.png](../test&wireshark/charts/wrtc_loss5_1.png), [02_loss5_io_and_rtt.png](../test&wireshark/charts/02_loss5_io_and_rtt.png)):** Lobi ekranı, `%5` kayıp Wireshark ekran görüntüleri ve paket hızı/hata/RTT/jitter zaman serisi grafiğidir:

![Small-Box Arena Ana Menü, Renk Seçimi ve Üç Oyun Kataloğu](main_menu.png)

![Wireshark %5 Paket Kaybı — WebSocket TCP Yeniden İletim ve Duplicate ACK İzleri](../test&wireshark/charts/ws_loss5_1.png)

![Wireshark %5 Paket Kaybı — WebRTC DTLSv1/UDP Kesintisiz Akış İzleri](../test&wireshark/charts/wrtc_loss5_1.png)

![%5 Paket Kaybında Wireshark I/O Trafiği vs. Uygulama RTT ve Jitter Zaman Serisi](../test&wireshark/charts/02_loss5_io_and_rtt.png)

- **Belgeler:** [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf) (Bölüm 5.2 & Bölüm 6), [PROJE_ANLATIMI.md](PROJE_ANLATIMI.md) (Bölüm 5.2, Bölüm 6, Bölüm 8), [SOHBET_OZETI.md](SOHBET_OZETI.md), [Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx) (Section II, V.B, V.C) ve [TEST_VE_SONUCLAR_RAPORU.md](TEST_VE_SONUCLAR_RAPORU.md) (Bölüm 4 & Bölüm 5).

---

## Bölüm 8: Depodaki Tüm Dosyaların Tam İzlenebilirlik ve Sorumluluk Matrisi

Aşağıdaki tablo, aktif çalışma dizinindeki her dosyayı ve veri/görsel grubunu birincil sahibi ve ortak katkıcılarıyla birebir eşleştirir:

| Dosya / Klasör | Kategori | Birincil Sahip | Ortak Katkıcı | Kısa Görev Özeti |
| :--- | :--- | :--- | :--- | :--- |
| [shared/constants.js](../shared/constants.js) | Kod (Ortak) | Emre Eken | Çağan Kırmızı, Mert Cimbar | `60 Hz`, `800x500` arena, `6` yedekli girdi, `75 ms` interp, `250 ms` rewind ve oyun kataloğu sabitleri |
| [shared/math2d.js](../shared/math2d.js) | Kod (Ortak) | Emre Eken | Çağan Kırmızı, Mert Cimbar, Selin Koç | `Vector2D`, `round2`/`round3`, `hermite`, `lerp`, `lerpAngle`, `pointToSegmentDist`, `getHexRadius` |
| [shared/protocol.js](../shared/protocol.js) | Kod (Ortak) | Emre Eken | Berke Arslan, Çağan Kırmızı | 10 JSON paket tipi kurucuları, `isControlPacket` ayrımı ve `safeParsePacket` |
| [shared/physics/bumpersPhysics.js](../shared/physics/bumpersPhysics.js) | Kod (Fizik) | Emre Eken | Çağan Kırmızı (LagComp) | `Sumo Bumpers` kinematik, elastik çarpışma, daralma ve dash geri sarma/anti-cheat |
| [shared/physics/symmetryPhysics.js](../shared/physics/symmetryPhysics.js) | Kod (Fizik) | Selin Koç | Çağan Kırmızı (`compensateSymmetryShot`) | `Symmetry Clash` altıgen yörünge, uçan mermi, 6-tick ölüm animasyonu ve geri sarma |
| [shared/physics/showdownPhysics.js](../shared/physics/showdownPhysics.js) | Kod (Fizik) | Emre Eken | — | `Arena Showdown` 2P hava hokeyi, Power Strike, kale/pinball/DVD disk fiziği |
| [server/index.js](../server/index.js) | Kod (Sunucu) | Emre Eken | Berke Arslan (`TRANSPORT_MODE`) | Express HTTP sunucusu, `/shared` sunumu, `/api/info` ve taşıma başlatıcısı |
| [server/gameLoop.js](../server/gameLoop.js) | Kod (Sunucu) | Emre Eken | — | `250 ms` sarmal korumalı ve `nowMs()` hizalı `60 Hz` sabit tick zamanlayıcısı |
| [server/roomManager.js](../server/roomManager.js) | Kod (Sunucu) | Emre Eken | — | 4 haneli lobi, `8` üye tavanı, renk/izleyici rolü, host kilidi ve `matchId` yayını |
| [server/lagCompensator.js](../server/lagCompensator.js) | Kod (Sunucu) | Çağan Kırmızı | — | `20` tick'lik (`250 ms`) varlık geçmişi halkası ve `viewTime` alt-tick geri sarma motoru |
| [server/sessions/bumpersSession.js](../server/sessions/bumpersSession.js) | Kod (Sunucu) | Emre Eken | Çağan Kırmızı (Dash kuyruğu) | `Sumo Bumpers` girdi sıralama/sönümleme ve `pendingDashEvents` lag-comp eşleştirmesi |
| [server/sessions/symmetrySession.js](../server/sessions/symmetrySession.js) | Kod (Sunucu) | Selin Koç | Çağan Kırmızı (`pendingShots`) | `Symmetry Clash` sunucu oturumu, yeniden başlatma ve mermi geri sarma entegrasyonu |
| [server/sessions/arcadeSession.js](../server/sessions/arcadeSession.js) | Kod (Sunucu) | Emre Eken | — | `Arena Showdown` oturum sarmalayıcısı ve `GAME_DRIVERS` `Object.hasOwn` koruması |
| [server/transports/transportInterface.js](../server/transports/transportInterface.js) | Kod (Ağ) | Berke Arslan | — | `ServerClientConnection` soyutlaması, `16 KB` tavanı ve `240/600 pps` hız sınırı |
| [server/transports/wsTransport.js](../server/transports/wsTransport.js) | Kod (Ağ) | Berke Arslan | — | `/ws` WebSocket (TCP) sunucu taşıma boru hattı |
| [server/transports/webrtcTransport.js](../server/transports/webrtcTransport.js) | Kod (Ağ) | Berke Arslan | — | `node-datachannel` UDP `40000–40100`, `unordered: true`, `maxPacketLifeTime: 40`, SDP/ICE sunucusu |
| [public/js/net/predictor.js](../public/js/net/predictor.js) | Kod (İstemci) | Çağan Kırmızı | — | `ClientPredictor`: yerel tahmin, `6` yedekli girdi, monotonik `seq`, rollback-replay & snap |
| [public/js/net/interpolator.js](../public/js/net/interpolator.js) | Kod (İstemci) | Mert Cimbar | — | `EntityInterpolator`: `50–100 ms` pencere, kübik Hermite ve sırasız UDP sıralama |
| [public/js/net/transportClient.js](../public/js/net/transportClient.js) | Kod (İstemci) | Berke Arslan | — | `/api/info` keşfi, WS + `RTCPeerConnection` geçişi, `500 ms` `PING` ve `matchId` filtresi |
| [public/js/net/diagnostics.js](../public/js/net/diagnostics.js) | Kod (İstemci) | Furkan Çelik | Selin Koç (`KB/s`, `pps`), Çağan Kırmızı (`lagCompHits`) | `F3` HUD metrik hesaplayıcısı (EMA RTT, RFC 3550 Jitter, `I2R`, `snaps/min`) ve CSV ihracı |
| [public/js/games/sumoBumpersClient.js](../public/js/games/sumoBumpersClient.js) | Kod (İstemci) | Mert Cimbar | Çağan Kırmızı (Prediction/HUD) | `Sumo Bumpers` Canvas motoru, `lastAuthTick` kapısı, `dash` `ACTION_EVENT` ve parçacık/ses |
| [public/js/games/symmetryClashClient.js](../public/js/games/symmetryClashClient.js) | Kod (İstemci) | Selin Koç | Çağan Kırmızı (Prediction/`shoot`) | `Symmetry Clash` fare nişan/ateşleme, altıgen ve kalp çizimi, `lastAuthTick` kapısı |
| [public/js/games/showdownClient.js](../public/js/games/showdownClient.js) | Kod (İstemci) | Mert Cimbar | Çağan Kırmızı (`lastAuthTick`) | `Arena Showdown` hava hokeyi Canvas çizimi, pinball ve DVD disk görselleştirmesi |
| [public/js/particles.js](../public/js/particles.js) & [public/js/audio.js](../public/js/audio.js) | Kod (İstemci) | Mert Cimbar | — | `InputController` + parçacık/sarsıntı yardımcıları ve Web Audio retro sentezleyici |
| [public/index.html](../public/index.html), [public/index.css](../public/index.css), [public/js/main.js](../public/js/main.js) | Arayüz / Stil | Selin Koç | Mert Cimbar (`startLoop`), Furkan Çelik (`F3`), Çağan Kırmızı (`seqCounter`) | Lobi akışı, renk/spectator seçimi, host kilitleri, modallar, tasarım sistemi ve ana döngü |
| [public/dvd_logo.png](../public/dvd_logo.png) | Görsel Varlık | Mert Cimbar | — | `Arena Showdown` `DVD Disc` modunda kullanılan sekme logosu |
| [package.json](../package.json) & `package-lock.json` | Yapılandırma | Emre Eken | Berke Arslan | `express`, `ws`, `node-datachannel` bağımlılıkları ve çalıştırma/test betikleri |
| [scripts/netem-local.sh](../scripts/netem-local.sh) & [scripts/netem-vps.sh](../scripts/netem-vps.sh) | Betik (Ağ) | Furkan Çelik | — | Yerel (`lo`) ve SSH korumalı VPS (`eth0`, `prio`+`u32`, `300s` watchdog) `tc netem` betikleri |
| [scripts/capture-traffic.sh](../scripts/capture-traffic.sh) | Betik (Ağ) | Selin Koç | — | `ws` / `webrtc` arayüzleri için `tcpdump` yakalama ve `capinfos` özet betiği |
| [deploy/nginx-dual-sites.conf](../deploy/nginx-dual-sites.conf), [ufw-firewall.sh](../deploy/ufw-firewall.sh), [deploy/systemd/*.service](../deploy/systemd/smallbox-ws.service) | Dağıtım | Berke Arslan | — | Çift site Nginx TLS/`Upgrade`, UFW kuralları (`UDP 40000:40100`) ve `smallbox` systemd servisleri |
| [tests/verify_architecture.js](../tests/verify_architecture.js) | Otomatik Test | Tüm Ekip | Tüm Ekip (`[1/8]`–`[8/8]`) | Fizik, netcode, canlı `ws`/`webrtc`, lobi, güvenlik ve lag-comp doğrulama paketi (`8/8` geçti) |
| `test&wireshark/Socket/*.csv` (`19`) & `RTC/*.csv` (`18`) | Deney Verisi | Furkan Çelik | Selin Koç (Showdown/Symmetry ölçümleri) | 6 senaryo + 3 oyun `F3` 1 Hz CSV telemetri kayıtları (toplam `37` CSV dosyası) |
| `test&wireshark/Socket/wireshark/*.pcapng` (`14`) & `RTC/wireshark/*.pcapng` (`14`) | Paket Yakalama | Selin Koç | Berke Arslan | Canlı VPS deneylerinin Wireshark/`tshark` ham paket izleri (toplam `28` `.pcapng`) |
| `test&wireshark/charts/*` (`summary_metrics.md` + `5` PNG) | Grafik / Özet | Furkan Çelik & Selin Koç | — | `01` RTT/Jitter, `02` Loss5 I/O-RTT, `03` Bant Genişliği/Snaps, `ws/wrtc_loss5_1` görselleri |
| [README.md](../README.md) | Belge | Berke Arslan | Emre Eken | Hızlı kurulum, test çalıştırma, VPS portları ve ortam değişkeni rehberi |
| [docs/Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf) | Belge | Tüm Ekip | Tüm Ekip | Resmi BİL499 revize proje önerisi ve modül iş bölümü |
| [docs/PROJE_ANLATIMI.md](PROJE_ANLATIMI.md) | Belge | Tüm Ekip | Tüm Ekip | Teknik sistem mimarisi, protokol, güvenlik, oyun kuralları ve netem anlatımı |
| [docs/SOHBET_OZETI.md](SOHBET_OZETI.md) | Belge | Emre Eken & Selin Koç | Tüm Ekip | Geliştirme süreci kararları, UI sadeleştirme ve yayın öncesi sertleştirme özeti |
| [docs/Small-Box-Arena_Final_Report.docx](Small-Box-Arena_Final_Report.docx) | Rapor (IEEE) | Tüm Ekip | Tüm Ekip | IEEE çift sütun şablonuna uygun 6 sayfalık akademik İngilizce final proje raporu |
| [docs/TEST_VE_SONUCLAR_RAPORU.md](TEST_VE_SONUCLAR_RAPORU.md) & [TEST_VE_SONUCLAR_RAPORU.pdf](TEST_VE_SONUCLAR_RAPORU.pdf) | Test Raporu | Furkan Çelik & Selin Koç | Çağan Kırmızı, Emre Eken, Berke Arslan, Mert Cimbar | 8 otomatik test, 37 CSV ve 28 `.pcapng` sonucunun sıralı tam test raporu (MD + 9 sayfa PDF) |
| [docs/EKIP_GOREV_VE_DOSYA_REHBERI.md](EKIP_GOREV_VE_DOSYA_REHBERI.md) | Ekip Rehberi | Tüm Ekip | Tüm Ekip | Kişi bazlı görev, iş açıklamaları, diyagramlar ve tam dosya/belge sorumluluk rehberi (bu belge) |

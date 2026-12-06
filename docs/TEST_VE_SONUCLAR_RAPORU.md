# Small-Box Arena — Yapılan Tüm Testler, Ölçüm Sonuçları ve Mühendislik Yorumları

Bu belge, **Small-Box Arena** projesinde gerçekleştirilen tüm yazılım doğrulama ve canlı ağ performans testlerini uygulama sırasına göre belgelemektedir. Kapsam; kod düzeyindeki **8 aşamalı otomatik mimari ve regresyon test paketini**, canlı bulut sunucusu (**VPS `185.124.84.69`**) üzerinde uygulanan **6 farklı `tc netem` ağ bozulma senaryosunu** (`37` adet `F3` CSV telemetri oturumu), istemci tarafı **28 adet Wireshark (`.pcapng` / `tshark`)** paket yakalama analizini ve **3 oyunun** (`Sumo Bumpers`, `Arena Showdown`, `Symmetry Clash`) aktif `60 Hz` baseline karşılaştırmalarını içerir.

---

## Genel Bakış ve Doğrulama Mimarisi

Projede test süreci dört ana katman halinde yürütülmüştür:

| Sıra | Test Katmanı | Kullanılan Araç / Kaynak | Kapsam ve Miktar | Genel Durum |
| :---: | :--- | :--- | :--- | :---: |
| **1** | **Otomatik Mimari, Fizik, Güvenlik ve Regresyon Testleri** | `node tests/verify_architecture.js` (`npm test`) | 8 ardışık otomatik test grubu (birim + entegrasyon + canlı WS/WebRTC sunucu) | **8 / 8 Başarılı** |
| **2** | **Canlı VPS `tc netem` Ağ Testleri (`Sumo Bumpers`)** | `F3` `NetworkDiagnostics` HUD (1 Hz CSV) + `tc netem` (`prio`/`u32`) | 6 ağ senaryosu × 2 taşıma (`ws` ve `webrtc`), toplam **31** `bumpers` CSV dosyası | **Tamamlandı** |
| **3** | **Wireshark ve `tshark` Paket Düzeyi Doğrulama** | Wireshark GUI + `tshark -z io,stat,0` & `ack_rtt` | `14` WebSocket + `14` WebRTC = **28** `.pcapng` yakalaması | **Tamamlandı** |
| **4** | **Çoklu Oyun Aktif `60 Hz` Baseline Testleri** | Canlı VPS (`ws` & `webrtc`) + `rxPps >= 30, txPps >= 30` filtresi | `Sumo Bumpers`, `Arena Showdown`, `Symmetry Clash` (`6` ek CSV dahil toplam **37** CSV) | **Tamamlandı** |

İlgili görseller:
- Uygulama arayüzü ekran görüntüleri: [main_menu.png](main_menu.png), [in_game.png](in_game.png)
- Üretilen performans grafikleri ve Wireshark ekran görüntüleri: [summary_metrics.md](../test&wireshark/charts/summary_metrics.md), [01_rtt_jitter_comparison.png](../test&wireshark/charts/01_rtt_jitter_comparison.png), [02_loss5_io_and_rtt.png](../test&wireshark/charts/02_loss5_io_and_rtt.png), [03_bandwidth_and_playability.png](../test&wireshark/charts/03_bandwidth_and_playability.png), [ws_loss5_1.png](../test&wireshark/charts/ws_loss5_1.png), [wrtc_loss5_1.png](../test&wireshark/charts/wrtc_loss5_1.png)

---

## Bölüm 1: Otomatik Mimari, Fizik, Güvenlik ve Regresyon Testleri

Tüm otomatik testler [tests/verify_architecture.js](../tests/verify_architecture.js) dosyasında tanımlıdır ve proje kök dizininde `npm test` (veya `node tests/verify_architecture.js`) komutu ile çalıştırılır. Test paketi dış tarayıcıya ihtiyaç duymadan paylaşılan deterministik fiziği (`shared/physics/`), istemci netcode bileşenlerini (`predictor.js`, `interpolator.js`, `diagnostics.js`, `transportClient.js`) ve canlı açılan yerel `ws` ile `node-datachannel` WebRTC sunucularını sırayla doğrular.

Son çalıştırma çıktısı (`exit code 0`): **8/8 test grubunun tamamı hatasız geçmiştir (`ALL 8 ARCHITECTURAL & REGRESSION TESTS PASSED SUCCESSFULLY!`).**

### Test [1/8]: Deterministik Tahmin (`ClientPredictor`), Monotonik `seq`, Uzlaştırma ve Eski WebRTC Snapshot Koruması

- **Testin Amacı:** İstemcinin yerel tuş basışlarını RTT beklemeden `60 Hz` hızla öngörmesini, sunucudan gelen `ack` numarasına göre kalan girdileri yeniden oynatmasını (`reconcile`), `predictor.reset()` sonrasında `seq` sayacının geri dönmemesini ve WebRTC UDP akışında sırasız/gecikmiş eski paketlerin yerel oyuncuyu geri ışınlamamasını doğrulamak.
- **Uygulanan Senaryo ve Ölçülen Sonuçlar:**
  1. `ClientPredictor` üzerinden `RIGHT | UP` girdi maskesiyle **10 tick** yerel ileri tahmin yapılır (`predictor.seq === 10`).
  2. Sunucu (`stepBumpersWorld`) ilk **6 tick**'i işler; `ack = 6` ile `reconcile()` çağrıldığında kalan `4` girdi deterministik olarak yeniden oynatılır. Sonuç: konum farkı `|Δx| < 0.05 px` ve sert düzeltme sayacı `diagnostics.totalSnaps === 0`.
  3. `predictor.reset()` çağrıldığında geçmiş tamponunun temizlendiği (`history.length === 0`), ancak bir sonraki girdinin `seq === 11` ile monotonik kaldığı (yeni oluşturulan ikinci `ClientPredictor` örneğinin ise paylaşılan `seqCounter` üzerinden `seq === 12` aldığı) doğrulanır.
  4. Sunucunun dış çarpışma uyguladığı senaryoda (`authSnapAt6.x -= 25`) uzlaştırma motorunun sapmayı yakalayıp `diagnostics.totalSnaps === 1` olarak saydığı test edilir.
  5. `SumoBumpersClient` üzerine önce `tick = 50` (`x = 350`) snapshot'ı, hemen ardından gecikmeli sırasız bir UDP paketi olarak `tick = 47` (`x = 260`) snapshot'ı gönderilir. İstemcinin `lastAuthTick` değerini `50`'de tuttuğu, `localEntity.x` konumunu geri almadığı, `totalSnaps` sayacını artırmadığı, buna rağmen hafif gecikmiş bu paketi uzak oyuncu enterpolasyon tamponuna (`interpolator.buffer.length === 2`) eklediği doğrulanır. Aynı şekilde `diagnostics.observeSnapshotTime(950, 47)` çağrısının `diagnostics.serverTick === 50` değerini geri sarmadığı onaylanır.
- **Teknik Yorum:** Sırasız UDP teslimatında geç kalmış bir paketin yerel oyuncuyu geçmişe çekmesi hem görsel titreme yaratır hem de `snaps/min` metriğini yapay olarak şişirir. Monotonik `seqCounter` ve `lastAuthTick` kapısı sayesinde hem raund/yeniden başlatma geçişleri kilitlenmeden sürer hem de WebRTC üzerindeki sırasız paketler yalnızca uzaktaki varlıkların geçmiş enterpolasyonunu besler.

### Test [2/8]: Uzak Varlıklar İçin Hermite Enterpolasyonu (`50–100 ms`)

- **Testin Amacı:** İstemcinin doğrudan kontrol etmediği rakiplerin değişken paket geliş sürelerine rağmen görsel olarak akıcı çizildiğini doğrulamak.
- **Uygulanan Senaryo ve Ölçülen Sonuçlar:**
  - `EntityInterpolator(75)` örneğine `tick = 10` (`serverTime = 1000 ms`, `x = 100, vx = 5`) ve `tick = 16` (`serverTime = 1100 ms`, `x = 130, vx = 5`) snapshot'ları yüklenir.
  - Tahmini sunucu saati `1125 ms` için örnekleme yapıldığında `sample.viewTime === 1050 ms` (`1125 - 75`) hesaplanır ve `p2.x` konumu iki zaman damgasının arasında (`110 < x < 120`) pürüzsüz ara değer olarak döndürülür.
- **Teknik Yorum:** `INTERP_DELAY_MS = 75 ms` (arayüzden `50–100 ms` aralığında ayarlanabilir) tamponu, `60 Hz` (`16.67 ms`) kareler arasında yaklaşık 4–5 tick'lik güvenli bir pencere oluşturarak küçük ağ seğirmelerinin uzak oyuncu hareketinde zıplama oluşturmasını engeller.

### Test [3/8]: `BumpersSession` Dash Yarış Durumu, Basılı Tutma Anti-Cheat ve `Symmetry Clash` Hitbox / Beraberlik Testi

- **Testin Amacı:** Yüksek gecikme altında `ACTION_EVENT` ile `CLIENT_INPUT` paketlerinin sunucuya farklı sırada varması durumunda enerji/hız tutarlılığını, basılı tuşla ücretsiz lag-comp vuruşu hilesinin engellenmesini ve `Symmetry Clash` mermi fiziğinin doğruluğunu kanıtlamak.
- **Uygulanan Senaryo ve Ölçülen Sonuçlar:**
  1. **Dash Paket Sıralama Yarışı:** `p2` oyuncusu `t = 1..6` aralığında (`viewTime ~ 100 ms`) `p1`'in önündeyken geçmiş kayıtlar alınır, sonra `p2` hızla uzaklaştırılır (`y = 390`). Önce `ACTION_EVENT` (`seq = 20`), ardından bir tick sonra eşleşen `CLIENT_INPUT` (`seq = 20`) verilir. Tick `15` sonunda `acceptedHits === 0` ve `boostGauge === 100` (erken enerji kesilmez). Tick `16`'da `CLIENT_INPUT` geldiğinde tek seferlik boost harcanır (`60 < boostGauge < 70`), saldırgan hızlanır (`vx > 4.0`), hedef geçmiş konumuna sarılarak tek darbe alır (`acceptedHits === 1`, `p2.vx > 5.0`) ve `lagCompDashHit` olayı üretilir.
  2. **Hold-Key Anti-Cheat Koruması:** İstemci `ACTION = 1` bitini `22` tick kesintisiz basılı tutup yeni enerji harcamadan ikinci bir sahte `ACTION_EVENT` gönderir. Sunucu boost enerjisi ödenmediğini tespit edip vuruşu reddeder (`rejectedHits >= 1`, `acceptedHits === 1` sabit, `|p2.vx| < 0.01`).
  3. **`Symmetry Clash` Mermi Fiziği, Kaçınma ve Beraberlik:** Ateşleme anında merminin anlık ışın vuruşu yapmadığı (`projectileHit === false`), arenayı uçarak kat ettikten sonra (`hitTick > 10`) vurduğu, isabetle birlikte `6 tick` (`~100 ms`, `dyingTimer = 6`, `offset >= 40`) dışa savrulma animasyonu oynatıp ardından can düşürdüğü (`lives: 3 -> 2`) doğrulanır. Hedef mermi uçuşu sırasında sağa kaçarsa mermi eski koordinattan geçer (`boltPassedOldPos = true`) ancak vuramaz (`phantomHit = false`, `lives = 3`). Beraberlik durumunda (`winner: 'draw'`) istemcinin hatalı olarak `'p1'` değil `'draw'` raporladığı onaylanır.
- **Teknik Yorum:** Lag compensation yalnızca gerçek bir boost/ateşleme girişi ile eşleştiğinde ve maksimum `250 ms` penceresinde çalışır; paket sırası bozulsa bile ücretsiz vuruş veya hayalet isabet oluşturmaz.

### Test [4/8]: Canlı `60 Hz` WebSocket (TCP) Sunucu Testi

- **Testin Amacı:** `WsTransportServer` kullanan gerçek bir sunucu örneğinin oda oluşturma, maç başlatma ve `60 Hz` veri döngüsünü uçtan uca doğrulamak.
- **Uygulanan Senaryo ve Ölçülen Sonuçlar:**
  - `createSmallBoxServer({ transportMode: 'ws', port: 0 })` başlatılır; `ws1` (host `p1`) ve `ws2` (misafir `p2`) gerçek `ws` istemcileriyle bağlanır.
  - `ROOM_STATE` paketinde WebRTC `offer` bulunmadığı (`undefined`) kontrol edilir.
  - `START_MATCH` (`bumpers`), `PING` ve `CLIENT_INPUT (seq=1)` gönderildikten sonra `350 ms` pencerede **20 adet `SERVER_SNAPSHOT`** (`60 Hz`), `PONG` yanıtı ve `ack.p1 === 1` doğrulandı (`✔ WebSocket site verified (20 snapshots in 350ms, ack=1).`).
- **Teknik Yorum:** `350 ms` içinde ~`21` tick (`350 / 16.67`) teorik üst sınırına karşılık **20 snapshot** ölçülmesi `AuthoritativeGameLoop` döngüsünün gerçek `60 Hz` hızda kararlı çalıştığını gösterir.

### Test [5/8]: Canlı `60 Hz` WebRTC DataChannel (UDP Sırasız/Güvenilmez) Sunucu Testi

- **Testin Amacı:** WebSocket üzerinden SDP/ICE sinyalleşmesi tamamlandıktan sonra oyun trafiğinin tamamen UDP `node-datachannel` (`ordered: false`, `maxRetransmits: 0`) kanalına aktarıldığını doğrulamak.
- **Uygulanan Senaryo ve Ölçülen Sonuçlar:**
  - `createSmallBoxServer({ transportMode: 'webrtc', port: 0 })` sunucusuna iki `node-datachannel` `PeerConnection` istemcisi bağlanır; `ROOM_STATE` içinde sunucunun SDP `offer` bilgisini gönderdiği ve `RTC_SIGNAL` üzerinden `answer` + ICE değişimiyle DataChannel açıldığı doğrulanır.
  - `PING` ve `CLIENT_INPUT (seq=7)` paketleri yalnızca `c1.dc.sendMessage(...)` (UDP DataChannel) üzerinden gönderilir.
  - `350 ms` sonunda **20 adet UDP datagram snapshot**, `PONG` yanıtı ve `ack.p1 === 7` alınır (`✔ WebRTC UDP DataChannel site verified (20 UDP datagrams in 350ms, ack=7).`).
- **Teknik Yorum:** Oyun akışı TCP sinyalleşme kanalından tamamen ayrışmış ve `60 Hz` pacing hızını UDP DataChannel üzerinde birebir yakalamıştır.

### Test [6/8]: Lobi Renk Seçimi, Yalnızca-Host Kilidi ve 2 Kişilik Oyunda Spectator Kilidi

- **Testin Amacı:** Çok oyunculu lobi kurallarının sunucu tarafından zorunlu kılındığını doğrulamak (`MAX_LOBBY_MEMBERS = 8`, ilk 4 renk slotu, `HOST_ONLY`, `TOO_MANY_PLAYERS`, canlı izleyici akışı).
- **Uygulanan Senaryo ve Ölçülen Sonuçlar:**
  - 3 istemci bağlanır (`p1` host, `p2` ve `p3` misafir). Host olmayan `p2` maç başlatmaya çalıştığında `ERROR (code: 'HOST_ONLY')` alır.
  - `p3` sırasıyla `p4` (Green) → `spectator` → `p3` (Yellow) rol geçişlerini yapar.
  - Lobide 3 aktif oyuncu varken 2 kişilik `Arena Showdown` başlatma girişimi `TOO_MANY_PLAYERS` hatasıyla reddedilir.
  - `p3` izleyici (`spectator`) rolüne geçtiğinde `Showdown` (`turbo`, `dvd`, `pinball` modlarıyla) başlar ve `p3` canlı `60 Hz` snapshot akışını izleyici olarak alır (`entities.length === 2`).
  - Maçtan çıkılıp (`EXIT_MATCH`) `p3` tekrar `p3` slotunu alınca 3 oyunculu `Symmetry Clash` (`turbo`, `chaos` modları, `entities.length === 3`) hatasız başlatılır.
- **Teknik Yorum:** Oyuncu sınırları yalnızca arayüzde gizlenmekle kalmaz, doğrudan sunucu protokol katmanında doğrulanarak hatalı durum makineleri engellenir.

### Test [7/8]: Yeniden Başlatma, `roundReset` Kontrolü, Maç Ortası `matchId` Kararlılığı, Saldırı Dayanıklılığı ve Saat Senkronizasyonu

- **Testin Amacı:** Maç içi geçişlerde kontrol kaybı olmaması, sunucu döngü donmalarında saat kayması oluşmaması ve bozuk/kötü niyetli ağ paketlerinin sunucuyu çökertmemesi.
- **Uygulanan Senaryo ve Ölçülen Sonuçlar:**
  1. `SymmetrySession` ve `ArcadeSession` içinde `restartMatch()` sonrası `tick` değerinin monotonik arttığı ve `2000` tick daralmış `Symmetry` arenasından (`platformR < 150`) sonra `restartMatch()` ile haritanın tam boyuta (`platformR > 194`) döndüğü doğrulanır.
  2. `BumpersSession` içinde ring-out elemesi sonrası `roundReset` olayı yayımlandığında, hemen ardından gelen monotonik `seq = 26` girdisinin anında kabul edilip oyuncuyu hareket ettirdiği (`vx < 0`) görülür.
  3. `AuthoritativeGameLoop` içinde `400 ms` olay döngüsü donması (`startOrigin -= 400`) simüle edildiğinde zaman damgasının gerçek `nowMs()` değerine `< 40 ms` farkla oturduğu doğrulanır.
  4. Canlı WS sunucusunda `gameKey: 'constructor'` (prototype pollution denemesi), `inputs: [null, 42, 'bad', {}, { seq: NaN }]` bozuk paketi, maç ortasında 3. istemcinin izleyici olarak girip çıkmasının `matchId`'yi bozmaması, `RESTART_MATCH` sonrası `matchId === firstMatchId + 1` artışı ve `MAX_WS_PAYLOAD_BYTES + 2048` boyutlu dev saldırı paketinin yalnızca saldırgan bağlantıyı kapatıp odadaki `p1`/`p2` oyuncularının `PING`/`PONG` akışını etkilemediği doğrulanır.
- **Teknik Yorum:** Bu regresyon paketi yayın öncesi bulunan tüm durum makinesi, zaman senkronizasyonu ve DoS dayanıklılığı açıklarının kalıcı olarak kapatıldığını garanti altına alır.

### Test [8/8]: Raund Sonu Sahte Snap Önleme, Eski Maç (`matchId`) Filtresi ve `Symmetry Clash` Lag Compensation

- **Testin Amacı:** Raund bitiş/yeniden başlama anlarında sahte uzlaştırma sayılmaması, maç yeniden başlatıldığında önceki maçtan geciken paketlerin atılması ve `Symmetry Clash` mermi gecikme telafisinin dengeli çalışması.
- **Uygulanan Senaryo ve Ölçülen Sonuçlar:**
  1. `4` tick ağ gecikmesi altında hayatta kalan `p1` yön tuşunu (`RIGHT`) basılı tutarken `p2` ring dışına atılır (`now = 25`), `roundEnded` ve `roundReset` geçişleri yaşanır. Yeni raundda `p1` hemen hareket eder (`vx > 0`) ve bu geçişte `diagnostics.totalSnaps === 0` kalır.
  2. `TransportClient` üzerinde `ROOM_STATE (matchId: 2)` geldikten sonra eski maçtan (`matchId: 1`) düşen geç `SERVER_SNAPSHOT` paketinin elendiği ve yalnızca `matchId: 2` paketinin oyuna iletildiği (`assert.deepEqual(received, [2])`) doğrulanır.
  3. `SymmetrySession` üzerinde hedef `p2` `14 tick` boyunca kaçarken lag compensation kapalıysa mermi ıskalar (`[]`), açıkken nişancının gördüğü ana sararak vuruş kaydeder (`['lagCompProjectileHit']`), ancak uzaktaki (`arenaAgeTicks = 0`) hedef yine fiziksel olarak mermiden kaçabilir (`[]`).
- **Teknik Yorum:** Lag compensation saldırgana gecikme adaleti sağlarken fiziksel kaçma payını tamamen yok etmez; raund sonu dondurma/doğuş anları ise telemetride sahte "ağ kopması/düzeltme" gürültüsü oluşturmaz.

---

## Bölüm 2: Canlı Bulut Test Ortamı (`tc netem`) ve Ölçüm Metodolojisi

Otomatik testlerin ardından gerçek ağ koşullarındaki davranışı ölçmek için Ubuntu VPS (`185.124.84.69`) üzerinde iki yalıtılmış servis çalıştırılmıştır:
- **WebSocket Sitesi (`smallbox-ws`):** TCP port `3101` üzerinde `ws` (sıralı ve güvenilir TCP akışı).
- **WebRTC Sitesi (`smallbox-webrtc`):** TCP port `3102` üzerinden WebSocket SDP/ICE sinyalleşmesi + **UDP port aralığı `40000–40030`** üzerinden `node-datachannel` (`ordered: false`, `maxRetransmits: 0`, ICE-lite tek sunucu adayı).

Ağ bozulmaları [scripts/netem-vps.sh](../scripts/netem-vps.sh) yaklaşımıyla sunucu çıkış arayüzünde (`tc qdisc ... netem`) `prio` + `u32` filtreleri kullanılarak **yalnızca oyun portlarına** uygulanmış, SSH (port `22`) trafiği `1:1` bandında bozulmasız tutulmuştur. Canlı Brave tarayıcılarından 2 oyunculu maçlar oynanırken:
1. İstemci **`F3` `NetworkDiagnostics` HUD** ([public/js/net/diagnostics.js](../public/js/net/diagnostics.js)) her `1.0` saniyede bir CSV satırı üretmiştir:
   - `rttMs`: `500 ms` aralıklı `PING`/`PONG` örnekleri üzerinden EMA (`0.7 * eski + 0.3 * yeni`) yuvarlanmış gidiş-dönüş süresi.
   - `jitterMs`: RFC 3550 düzeltilmiş jitter kestirimi (`jitter += (|ΔRTT| - jitter) / 16`).
   - `rxKBps` / `txKBps` ve `rxPps` / `txPps`: 1 saniyelik kayan pencere bant genişliği ve paket hızı (`60 Hz` snapshot + `2 Hz` heartbeat = nominal `~62 pps`).
   - `snapsPerMin`: Son 60 saniyede `> 2.5 px` konum farkı nedeniyle tetiklenen sert uzlaştırma sayısı (`reconcileSnapsPerMin`).
   - `inputToRenderMs`: Tuşa basılma zamanı (`performance.now()`) ile yerel tahminin kareye yansıması arasındaki süre.
   - `lagCompHits`: CSV ilk satırındaki (`# summary:`) oturum içi doğrulanmış sunucu geri sarma isabet sayısı.
2. İstemci tarafı **Wireshark** yakalamaları (`host 185.124.84.69 and (tcp port 3101 or tcp port 3102 or udp portrange 40000-40030)`) tüm bozulmalı denemelerle eş zamanlı olarak `.pcapng` biçiminde kaydedilmiştir.

> **Ölçüm Notu (Aktif Satır Filtrelemesi):** Lobi bekleme veya maç sonu boşta kalan saniyeleri temizlemek için tüm `Baseline` ve çoklu-oyun analizleri aktif `60 Hz` oyun satırlarına (`rxPps >= 30` ve `txPps >= 30`) filtrelenmiştir. Ayrıca `3` adet CSV'nin `# summary:` üst satırında (`ws_loss5-150ms_1`, `ws_symmetryclash`, `webrtc_bumpers_1796376110691`) kayıt başlatma öncesi/maç sıfırlaması kaynaklı küçük negatif `totalSnaps` (`-1`..`-3`) delta kalıntısı görülürken, satır içi kayan pencereli `snapsPerMin` verileri eksiksiz ve doğrudur.

---

## Bölüm 3: `Sumo Bumpers` 6 Ağ Senaryosu × 2 Taşıma Katmanı Testleri (Sırayla)

Toplam **31** `Sumo Bumpers` CSV dosyası üzerinden 6 ağ profilinin özet tablosu ([summary_metrics.md](../test&wireshark/charts/summary_metrics.md)) aşağıdaki gibidir:

| Sıra | Senaryo | Taşıma | Deneme (`n`) | Aktif Satır | Medyan RTT (ms) | Ortalama RTT (ms) | Medyan Jitter (ms) | Ort. RX / TX (KB/s) | Medyan RX / TX (pps) | Ort. Snaps/dk | Ort. I2R (ms) |
| :---: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **1** | **Baseline** | WebSocket (TCP) | 2 | 119 | **21.66** | 23.57 | 8.60 | 26.75 / 13.47 | 62.0 / 62.2 | 6.77 | 9.91 |
| **1** | **Baseline** | WebRTC (UDP) | 1 | 72 | **21.72** | 22.44 | 6.12 | 26.60 / 13.04 | 62.0 / 62.4 | 8.28 | 9.14 |
| **2** | **50 ms** | WebSocket (TCP) | 2 | 50 | **69.19** | 69.65 | 5.23 | 26.94 / 17.80 | 62.0 / 62.1 | 4.84 | 10.19 |
| **2** | **50 ms** | WebRTC (UDP) | 3 | 81 | **69.01** | 69.03 | 6.03 | 26.79 / 17.85 | 62.0 / 62.4 | 8.89 | 7.94 |
| **3** | **150 ms** | WebSocket (TCP) | 3 | 106 | **173.35** | 174.73 | 11.84 | 26.92 / 18.22 | 62.0 / 62.0 | 11.78 | 10.16 |
| **3** | **150 ms** | WebRTC (UDP) | 3 | 57 | **175.59** | 358.79 | 14.00 | 26.60 / 17.34 | 62.0 / 62.0 | 1.26 | 9.27 |
| **4** | **%5 Kayıp** | WebSocket (TCP) | 3 | 93 | **24.01** | 33.24 | **16.00** | 26.99 / 14.66 | 62.0 / 62.9 | 10.57 | 8.49 |
| **4** | **%5 Kayıp** | WebRTC (UDP) | 3 | 97 | **18.86** | 19.70 | **1.23** | 25.44 / 13.25 | 58.9 / 62.3 | 6.80 | 8.17 |
| **5** | **300 ms** | WebSocket (TCP) | 3 | 73 | **323.82** | 329.02 | 16.39 | 26.72 / 17.61 | 62.0 / 62.5 | 4.26 | 12.58 |
| **5** | **300 ms** | WebRTC (UDP) | 3 | 205 | **70325.73** | 62927.70 | 279.94 | 17.34 / 19.04 | 40.0 / 62.0 | 22.86 | 8.82 |
| **6** | **150 ms + %5** | WebSocket (TCP) | 3 | 65 | **546.54** | 756.77 | 143.85 | 27.52 / 16.94 | 62.0 / 62.0 | 8.72 | 8.28 |
| **6** | **150 ms + %5** | WebRTC (UDP) | 3 | 173 | **41509.09** | 40509.88 | 158.09 | 20.26 / 18.88 | 46.0 / 62.0 | 28.20 | 9.06 |

Şimdi her bir senaryoyu kendi ham CSV dosyaları bazında tek tek inceleyelim:

### Senaryo 1: Baseline (Ek Bozulma Yok — Doğal VPS İnternet Hattı)

- **Tekil Oturum Ölçümleri (Ham CSV):**
  - `Socket/smallbox_ws_bumpers_1796376330590.csv`: `14` satır (`13.4 s`), medyan RTT `22.61 ms` (ort. `49.19 ms`), medyan jitter `6.66 ms`, RX `26.21 KB/s`, TX `12.72 KB/s`, `62.0 pps`, ort. `7.36 snaps/dk`, I2R `10.74 ms`.
  - `Socket/smallbox_ws_bumpers_1796376454020.csv`: `112` satır (`113.1 s`), medyan RTT `21.45 ms` (ort. `23.14 ms`), medyan jitter `8.80 ms`, RX `26.84 KB/s`, TX `12.84 KB/s`, `62.0 pps`, ort. `7.33 snaps/dk`, I2R `9.79 ms`.
  - `RTC/smallbox_webrtc_bumpers_1796376110691.csv`: `86` ham satır / `72` aktif satır (`87.4 s`), ham medyan RTT `21.86 ms` (aktif `21.72 ms`), medyan jitter `6.26 ms` (aktif `6.12 ms`), aktif RX `26.60 KB/s`, TX `13.04 KB/s`, `62.0 pps`, aktif `8.28 snaps/dk`, I2R `9.14 ms`.
- **Sonuç Yorumu:** Paket kaybı ve yapay gecikme olmadan WebSocket ve WebRTC gerçek internet bağlantısı üzerinde neredeyse aynı taban gecikmeyi (`21.66 ms` vs. `21.72 ms`) ve tam `62.0 pps` (`60 Hz` oyun + `2 Hz` ping) akışını sağlar. İstemci tarafı tahmin sayesinde tuş-ekran tepkisi ağ RTT'sinin yarısından bile kısa (~`9–10 ms`) sürede tamamlanır.

### Senaryo 2: `50 ms` Gecikme (`±5 ms` Normal Dağılımlı Sapma)

- **Tekil Oturum Ölçümleri:**
  - **WebSocket (`n=2`):**
    - `_1` (`28.5 s`, `29` satır): medyan RTT `68.97 ms`, ort. `68.90 ms`, jitter `4.89 ms`, `4.79 snaps/dk`, **`lagCompHits = 2`**.
    - `_2` (`21.0 s`, `21` satır): medyan RTT `69.62 ms`, ort. `70.69 ms`, jitter `6.34 ms`, `4.90 snaps/dk`, **`lagCompHits = 2`**.
  - **WebRTC (`n=3`):**
    - `_1` (`32.0 s`, `32` satır): medyan RTT `69.01 ms`, ort. `69.14 ms`, jitter `6.11 ms`, `6.31 snaps/dk`, **`lagCompHits = 6`**.
    - `_2` (`32.7 s`, `32` satır): medyan RTT `69.28 ms`, ort. `68.90 ms`, jitter `6.17 ms`, `14.47 snaps/dk`, **`lagCompHits = 5`**.
    - `_3` (`17.2 s`, `17` satır): medyan RTT `69.00 ms`, ort. `69.05 ms`, jitter `5.92 ms`, `3.24 snaps/dk`, **`lagCompHits = 1`**.
- **Sonuç Yorumu:** ~`21 ms` doğal yol + `50 ms` emülasyon ile toplam RTT her iki taşımada da beklenildiği gibi `~69.0–69.2 ms` bandına oturur. İki taşıma katmanı da `62.0 RX pps` hızını korur. Çekişmeli dash çarpışmalarında sunucudaki `LagCompensator` modülünün aktif şekilde çalıştığı (`lagCompHits`: WS'de `2, 2`, WebRTC'de `6, 5, 1`) canlı olarak doğrulanmıştır.

### Senaryo 3: `150 ms` Gecikme (`±15 ms` Normal Dağılımlı Sapma)

- **Tekil Oturum Ölçümleri:**
  - **WebSocket (`n=3`):**
    - `_1` (`34.8 s`, `34` satır): medyan RTT `174.78 ms`, ort. `175.93 ms`, jitter `11.83 ms`, `10.82 snaps/dk`, `lagCompHits = 2`.
    - `_2` (`29.0 s`, `29` satır): medyan RTT `171.96 ms`, ort. `173.63 ms`, jitter `12.04 ms`, `5.17 snaps/dk`, `lagCompHits = 3`.
    - `_3` (`43.4 s`, `43` satır): medyan RTT `173.11 ms`, ort. `174.53 ms`, jitter `12.11 ms`, `17.00 snaps/dk`, `lagCompHits = 4`.
  - **WebRTC (`n=3`):**
    - `_1` (`18.3 s`, `18` satır): medyan RTT `169.39 ms`, ort. `169.63 ms`, jitter `8.39 ms`, `1.33 snaps/dk`, `lagCompHits = 1`.
    - `_2` (`19.9 s`, `20` satır): medyan RTT `720.74 ms`, ort. `700.74 ms`, jitter `109.97 ms`, `1.75 snaps/dk`, `lagCompHits = 0`.
    - `_3` (`19.0 s`, `19` satır): medyan RTT `171.12 ms`, ort. `178.04 ms`, jitter `12.34 ms`, `0.68 snaps/dk`, `lagCompHits = 0`.
- **Sonuç Yorumu:** `150 ms` sınırında iki protokolün grup medyanı (`173.35 ms` vs. `175.59 ms`) hâlâ birbirine çok yakındır. Ancak `±15 ms` normal dağılımlı sapma, `60 Hz` (`16.67 ms`) paket çıkış aralığına neredeyse eşit olduğu için paketlerin bir kısmını sırasız hale getirir. İkinci WebRTC oturumunda SCTP kuyruk geçici birikmesi ortalama RTT'yi yükseltse de (`358.79 ms` grup ortalaması), üçüncü oturumda tekrar `171.12 ms` normale dönmüş ve sert uzlaştırma sıçramaları WebRTC'de çok düşük (`1.26 snaps/dk` vs. WS `11.78 snaps/dk`) kalmıştır.

### Senaryo 4: `%5` Paket Kaybı (Ek Gecikmesiz Doğrudan Kayıp Testi)

- **Tekil Oturum Ölçümleri:**
  - **WebSocket (`n=3`):**
    - `_1` (`35.8 s`, `36` satır): medyan RTT `25.18 ms`, ort. `26.74 ms`, **max `50.96 ms`**, medyan jitter `16.15 ms` (max `32.94 ms`), `9.72 snaps/dk`, `lagCompHits = 3`.
    - `_2` (`34.5 s`, `34` satır): medyan RTT `22.94 ms`, ort. `31.15 ms`, **max `98.63 ms`**, medyan jitter `18.48 ms` (max `39.83 ms`), `9.26 snaps/dk`, `lagCompHits = 3`.
    - `_3` (`23.7 s`, `23` satır): medyan RTT `21.70 ms`, ort. `46.52 ms`, **max `233.59 ms`**, medyan jitter `15.19 ms` (max `84.91 ms`), `13.83 snaps/dk`, `lagCompHits = 4`.
  - **WebRTC (`n=3`):**
    - `_1` (`37.8 s`, `38` satır): medyan RTT `18.95 ms`, ort. `19.05 ms`, max `20.69 ms`, medyan jitter **`1.10 ms`** (max `1.75 ms`), `59.0 RX pps`, `8.24 snaps/dk`, `lagCompHits = 3`.
    - `_2` (`25.2 s`, `26` satır): medyan RTT `19.28 ms`, ort. `21.88 ms`, max `43.35 ms`, medyan jitter **`1.63 ms`** (max `6.49 ms`), `59.0 RX pps`, `5.69 snaps/dk`, `lagCompHits = 3`.
    - `_3` (`33.3 s`, `33` satır): medyan RTT `18.54 ms`, ort. `18.74 ms`, max `22.23 ms`, medyan jitter **`1.27 ms`** (max `2.77 ms`), `58.0 RX pps`, `6.03 snaps/dk`, `lagCompHits = 4`.
- **Sonuç Yorumu:** Projenin temel hipotezini en net kanıtlayan senaryodur. `%5` paket kaybında TCP tek bir kayıp segmenti kurtarana kadar sonraki tüm oyun karelerini bekletir (**Head-of-Line Blocking**); bu nedenle WebSocket jitter'ı `16.00 ms` medyan değerine ve anlık uygulama RTT'si `233.59 ms`'ye sıçrar. WebRTC (`ordered: false`, `maxRetransmits: 0`) ise kayıp `~%5` oranında sadece `rxPps`'i `62.0 -> 58.9 pps` bandına indirir, gecikmeyi beklemez, jitter'ı **`1.23 ms`** seviyesinde (**WebSocket'in yaklaşık 13 kat altında**) tutar ve 6-tick yedekli girdi paketiyle oyun akıcılığını korur.

### Senaryo 5: `300 ms` Yüksek Gecikme (`±25 ms` Normal Dağılımlı Sapma)

- **Tekil Oturum Ölçümleri:**
  - **WebSocket (`n=3`):**
    - `_1` (`26.9 s`, `27` satır): medyan RTT `321.52 ms`, jitter `15.12 ms`, `62.0 pps`, `3.22 snaps/dk`, `lagCompHits = 1`.
    - `_2` (`25.4 s`, `25` satır): medyan RTT `327.51 ms`, jitter `16.42 ms`, `62.0 pps`, `7.72 snaps/dk`, `lagCompHits = 0`.
    - `_3` (`20.5 s`, `21` satır): medyan RTT `326.15 ms`, jitter `25.24 ms`, `62.0 pps`, `1.48 snaps/dk`, `lagCompHits = 0`.
  - **WebRTC (`n=3`):**
    - `_1` (`26.6 s`, `26` satır): medyan RTT `4,271.63 ms`, jitter `215.03 ms`, `35.9 RX pps`, `75.92 snaps/dk`.
    - `_2` (`52.5 s`, `52` satır): medyan RTT `43,194.42 ms`, jitter `343.09 ms`, `39.4 RX pps`, `13.35 snaps/dk`.
    - `_3` (`128.6 s`, `127` satır): medyan RTT `82,847.58 ms`, jitter `272.98 ms`, `41.9 RX pps`, `15.89 snaps/dk`.
- **Sonuç Yorumu:** Çekirdek Linux TCP yığını `300 ms` yüksek RTT altında `cwnd` penceresini genişleterek beklenen `~324 ms` gecikmeyi kararlı biçimde izler. Buna karşılık kullanıcı alanı `node-datachannel` SCTP-over-DTLS katmanı, `±25 ms` normal sapma nedeniyle oluşan yoğun paket yeniden sıralanması altında `60 Hz` boyutlu JSON akışını eritememiş; gönderim/SCTP tamponu ardışık oturumlarda büyüyerek **4.2 s → 43.2 s → 82.8 s** kuyruk doygunluğuna girmiş ve istemci kare alış hızını `40.0 pps`'e düşürmüştür.

### Senaryo 6: Birleşik Ağ Bozulması (`150 ms ±15 ms` Gecikme + `%5` Paket Kaybı)

- **Tekil Oturum Ölçümleri:**
  - **WebSocket (`n=3`):**
    - `_1` (`20.4 s`, `20` satır): medyan RTT `1,127.95 ms`, ort. `1,036.64 ms`, jitter `203.45 ms`, `58.8 RX pps`, `2.30 snaps/dk`, `lagCompHits = 0`.
    - `_2` (`22.0 s`, `22` satır): medyan RTT `1,215.06 ms`, ort. `1,013.59 ms`, jitter `146.08 ms`, `64.6 RX pps`, `21.00 snaps/dk`, `lagCompHits = 2`.
    - `_3` (`22.9 s`, `23` satır): medyan RTT `268.87 ms`, ort. `267.75 ms`, jitter `99.80 ms`, `60.0 RX pps`, `2.57 snaps/dk`, `lagCompHits = 0`.
  - **WebRTC (`n=3`):**
    - `_1` (`37.4 s`, `37` satır): medyan RTT `16,493.11 ms`, jitter `143.91 ms`, `49.0 RX pps`, `49.68 snaps/dk`, `lagCompHits = 0`.
    - `_2` (`56.2 s`, `56` satır): medyan RTT `36,562.82 ms`, jitter `186.95 ms`, `43.3 RX pps`, `28.05 snaps/dk`, `lagCompHits = 1`.
    - `_3` (`81.1 s`, `80` satır): medyan RTT `54,261.38 ms`, jitter `149.45 ms`, `47.2 RX pps`, `18.36 snaps/dk`, `lagCompHits = 0`.
- **Sonuç Yorumu:** `150 ms` gecikme, sapma ve `%5` kayıp birleştiğinde TCP tıkanıklık kontrolü iki denemede ~`1.1–1.2 s` gecikmeye yükselse de ortalama `62.0 RX pps` hızını korumuş ve üçüncü denemede `268.87 ms`'ye inebilmiştir. WebRTC DataChannel ise bu ekstrem profilde yine SCTP kuyruk birikmesi yaşamış (`16.5 s → 36.6 s → 54.3 s`), `46.0 RX pps` hızına düşmüş ve `28.20 snaps/dk` ile sık düzeltme üretmiştir. Bu sonuç, `60 Hz` JSON gönderim hızının yüksek RTT + yeniden sıralanma altında adaptif olarak kısılması (`pacing`/throttling) gerektiğini gösteren önemli bir mühendislik bulgusudur.

---

## Bölüm 4: Wireshark (`.pcapng`) ve `tshark` Paket Düzeyi Doğrulama Analizi

Test oturumlarında kaydedilen **28 adet `.pcapng`** dosyasının tamamı (`14` WebSocket + `14` WebRTC; yalnızca `wrtc_50ms_2` denemesinin `.pcapng` dosyası kaydedilmemiş olup CSV dosyası mevcuttur) `tshark` ile analiz edilmiş ve tam paket sayımları çıkarılmıştır:

### WebSocket (TCP Port `3101`) Paket Yakalamaları — `14` Dosya

| Dosya Adı | Süre (s) | Toplam Frame | Toplam Bayt | TCP Retransmission | TCP Duplicate ACK | TCP Lost Segment | Ek Not |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `ws_50ms_1.pcapng` | 28.2 | 4,216 | 1,516,922 | 32 | 54 | 59 | `±5 ms` jitter yeniden sıralama |
| `ws_50ms_2.pcapng` | 21.2 | 3,097 | 1,124,784 | 14 | 38 | 34 | `±5 ms` jitter yeniden sıralama |
| `ws_150ms_1.pcapng` | 34.0 | 5,568 | 1,868,213 | 259 | 340 | 347 | Normal sapma kaynaklı HoL tetiklemesi |
| `ws_150ms_2.pcapng` | 28.8 | 4,568 | 1,549,896 | 189 | 332 | 265 | Normal sapma kaynaklı HoL tetiklemesi |
| `ws_150ms_3.pcapng` | 43.0 | 6,884 | 2,380,907 | 264 | 443 | 387 | Normal sapma kaynaklı HoL tetiklemesi |
| `ws_loss5_1.pcapng` | 35.7 | 5,205 | 1,817,219 | **93** | **173** | **93** | Toplam 359 TCP olayı; max `ack_rtt = 241.7 ms` |
| `ws_loss5_2.pcapng` | 34.4 | 4,950 | 1,751,919 | **107** | **180** | **101** | Toplam 388 TCP olayı; max `ack_rtt = 272.3 ms` |
| `ws_loss5_3.pcapng` | 23.7 | 3,404 | 1,202,520 | **86** | **148** | **65** | Toplam 299 TCP olayı; max `ack_rtt = 728.5 ms` |
| `ws_300ms_1.pcapng` | 26.5 | 4,740 | 1,467,034 | 403 | 471 | 417 | Yüksek RTT + `±25 ms` yeniden sıralama |
| `ws_300ms_2.pcapng` | 25.3 | 4,488 | 1,404,602 | 409 | 503 | 414 | Yüksek RTT + `±25 ms` yeniden sıralama |
| `ws_300ms_3.pcapng` | 20.2 | 3,385 | 1,092,547 | 275 | 370 | 294 | Yüksek RTT + `±25 ms` yeniden sıralama |
| `ws_loss5-150ms_1.pcapng` | 18.5 | 2,233 | 990,365 | 101 | 192 | 84 | Birleşik kayıp + gecikme |
| `ws_loss5-150ms_2.pcapng` | 20.9 | 2,610 | 1,108,084 | 119 | 231 | 103 | Birleşik kayıp + gecikme |
| `ws_loss5-150ms_3.pcapng` | 23.1 | 2,942 | 1,200,030 | 117 | 268 | 114 | Birleşik kayıp + gecikme |

### WebRTC (UDP Port `40000–40030` DTLSv1 + Sinyalleşme) Paket Yakalamaları — `14` Dosya

| Dosya Adı | Süre (s) | Toplam Frame | Toplam Bayt | DTLSv1 (UDP) Frame | TCP Retx / Dup ACK / Lost Seg. | Not |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `wrtc_50ms_1.pcapng` | 32.1 | 6,650 | 2,173,858 | 6,614 | **0 / 0 / 0** | Sıfır TCP blokajı |
| `wrtc_50ms_3.pcapng` | 17.3 | 3,366 | 1,110,808 | 3,348 | **0 / 0 / 0** | Sıfır TCP blokajı |
| `wrtc_150ms_1.pcapng` | 17.9 | 3,022 | 1,096,256 | 3,000 | **0 / 0 / 0** | Doğrudan DTLS/UDP |
| `wrtc_150ms_2.pcapng` | 19.5 | 3,641 | 1,275,175 | 3,617 | **0 / 0 / 0** | Doğrudan DTLS/UDP |
| `wrtc_150ms_3.pcapng` | 19.1 | 3,661 | 1,222,765 | 3,639 | **0 / 0 / 0** | Doğrudan DTLS/UDP |
| `wrtc_loss5_1.pcapng` | 36.9 | 7,030 | 2,249,366 | **6,986** | **0 / 0 / 0** | %5 kayıpta kesintisiz DTLS akışı |
| `wrtc_loss5_2.pcapng` | 25.3 | 4,822 | 1,494,559 | **4,791** | **0 / 0 / 0** | %5 kayıpta kesintisiz DTLS akışı |
| `wrtc_loss5_3.pcapng` | 33.4 | 6,394 | 2,031,353 | **6,357** | **0 / 0 / 0** | %5 kayıpta kesintisiz DTLS akışı |
| `wrtc_300ms_1.pcapng` | 26.3 | 3,922 | 1,313,580 | 3,892 | **0 / 0 / 0** | SCTP kuyruk yavaşlaması CSV ile uyumlu |
| `wrtc_300ms_2.pcapng` | 52.2 | 8,075 | 2,769,996 | 8,003 | **0 / 0 / 0** | SCTP kuyruk yavaşlaması CSV ile uyumlu |
| `wrtc_300ms_3.pcapng` | 128.4 | 20,393 | 7,150,628 | 20,240 | **0 / 0 / 0** | SCTP kuyruk yavaşlaması CSV ile uyumlu |
| `wrtc_loss5-150ms_1.pcapng` | 37.6 | 6,474 | 2,229,968 | 6,430 | **0 / 0 / 0** | Sadece STUN/WS handshake dışı tümü DTLS |
| `wrtc_loss5-150ms_2.pcapng` | 50.5 | 8,552 | 2,904,093 | 8,492 | **0 / 0 / 0** | Sadece STUN/WS handshake dışı tümü DTLS |
| `wrtc_loss5-150ms_3.pcapng` | 81.1 | 13,885 | 4,741,417 | 13,794 | **0 / 0 / 0** | Sadece STUN/WS handshake dışı tümü DTLS |

### Wireshark Verilerinden Çıkan İki Kritik Teknik Bulgu

1. **`%5` Kayıp Altında Doğrudan TCP HoL Kanıtı:** `ws_loss5_1..3` izlerinde `3,404` ila `5,205` frame içinde oturum başına `299–388` TCP kurtarma olayı (`86–107` yeniden iletim, `148–180` Duplicate ACK, `65–101` kayıp segment) tespit edilmiş, ham TCP `ack_rtt` tepe noktaları `241.7 ms`, `272.3 ms` ve `728.5 ms`'ye ulaşmıştır. Aynı kayıp oranı altında WebRTC yakalamaları (`wrtc_loss5_1..3`) yalnızca DTLSv1/UDP datagramlarını ileterek `0` yeniden iletim ve sıfır tıkanma ile çalışmıştır.
2. **Kayıpsız Gecikme Senaryolarında Neden TCP Yeniden İletimi Görüldü (`tc netem` Normal Sapma Etkisi)?** `60 Hz` oyun trafiği her `16.67 ms`'de bir paket üretir. `tc netem` `150 ms` veya `300 ms` testlerinde her pakete bağımsız normal dağılımlı sapma (`±15 ms` veya `±25 ms`) uyguladığında, sonraki paket önceki paketten daha az gecikerek öne geçer (paket yeniden sıralanması / *reordering*). TCP bu sırasız gelişleri kayıp sanıp 3× Duplicate ACK ve Fast Retransmit (`ws_150ms`: `332–443` Dup ACK, `ws_300ms`: `370–503` Dup ACK) tetikler. Aynı fiziksel yeniden sıralanma, WebRTC tarafında kullanıcı alanı SCTP katmanındaki (`node-datachannel`) kuyruk şişmesini tetikleyen temel etken olarak karşımıza çıkar.

---

## Bölüm 5: Çoklu Oyun Aktif `60 Hz` Baseline Tutarlılık Testleri

Altyapının tek bir oyuna bağımlı kalmadığını doğrulamak için **3 oyunun tamamında** (`Sumo Bumpers`, `Arena Showdown`, `Symmetry Clash`) ek `Baseline` oturumları kaydedilmiştir. Maç başı/sonu boşta kalan saniyeleri dışlamak için tüm oyunlar aynı aktif eşiğe (`rxPps >= 30` ve `txPps >= 30`) filtrelenmiştir:

| Oyun ve Taşıma | Deneme (`n`) | Aktif Satır | Medyan RTT (ms) | Ort. RTT (ms) | Medyan Jitter (ms) | Ort. RX / TX (KB/s) | Ort. I2R (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `Sumo Bumpers` (WS) | 2 | 119 | 21.66 | 23.57 | 8.60 | 26.75 / 13.47 | 9.91 |
| `Sumo Bumpers` (WebRTC) | 1 | 72 | 21.72 | 22.44 | 6.12 | 26.60 / 13.04 | 9.14 |
| `Arena Showdown` (WS) | 2 | 127 | 26.61 | 27.52 | 10.99 | 25.40 / 14.88 | 8.96 |
| `Arena Showdown` (WebRTC) | 1 | 73 | 25.26 | 205.97 | 56.66 | 27.44 / 13.32 | 10.12 |
| `Symmetry Clash` (WS) | 1 | 49 | 24.02 | 24.15 | 6.79 | **35.56** / 13.29 | 9.68 |
| `Symmetry Clash` (WebRTC) | 1 | 29 | 24.44 | 25.96 | 9.42 | **33.69** / 13.85 | 10.16 |

- **Çoklu Oyun Yorumları:**
  - Medyan gecikme her üç oyunda ve her iki taşımada `21.66–26.61 ms` aralığında tutarlıdır; yerel kontrol gecikmesi (`inputToRenderMs`) istisnasız olarak **`8.96–10.16 ms`** (tek `16.67 ms` karenin altında) kalmıştır.
  - `Showdown` WebRTC oturumunda (`smallbox_webrtc_showdown_1796376247092.csv`) medyan RTT `25.26 ms` olmasına karşın ortalama RTT (`205.97 ms`) ve snap sayısı (`totalSnaps = 121`) oturum içindeki kısa süreli bir SCTP/WebRTC geçici gecikme patlamasından etkilenmiştir.
  - `Symmetry Clash`, aynı anda yörüngede dönen oyuncuların ve aktif mermi dizisinin (`projectiles`) her `60 Hz` JSON snapshot içine eklenmesi nedeniyle downstream bant genişliğini diğer iki oyuna (`~25.4–27.4 KB/s`) kıyasla **`33.69–35.56 KB/s`** seviyesine çıkarır.

---

## Bölüm 6: Genel Sentez ve Mühendislik Sonuçları

| İncelenen Konu | Kanıt Kaynağı | Elde Edilen Nihai Sonuç |
| :--- | :--- | :--- |
| **Mimari ve Güvenlik Doğrulaması** | `verify_architecture.js` `[1/8]–[8/8]` | Tahmin, monotonik `seq`, `75 ms` Hermite enterpolasyon, `≤ 250 ms` lag compensation, `HOST_ONLY`/`TOO_MANY_PLAYERS` kilidi, anti-cheat ve DoS koruması `8/8` tam başarıyla geçti. |
| **Normal ve Orta Gecikme (`≤ 150 ms`)** | `Baseline`, `50 ms`, `150 ms` CSV | İki protokol medyan RTT'de eşdeğerdir (`~21.7 ms`, `~69 ms`, `~174 ms`). WebRTC `150 ms` altında çok daha az sert snap (`1.26` vs. `11.78 /dk`) üretmiştir. |
| **Paket Kaybı (`%5` Loss)** | `loss5` CSV + `tshark` (6 `.pcapng`) | WebRTC **açık ara üstündür**: TCP HoL blokajı olmadığından medyan RTT `18.86 ms` (WS `24.01 ms`), jitter `1.23 ms` (WS `16.00 ms` — **~13× daha düşük**) ve TCP kurtarma sayısı **0**'dır (WS'de oturum başına `299–388`). |
| **Aşırı Gecikme + Reordering (`300 ms`, `150 ms + %5`)** | `300 ms` & `loss5-150ms` CSV + `tshark` | TCP akışı `323.82 ms` ve `546.54 ms` medyanla sürdürürken, sırasız `60 Hz` JSON trafiği altında `node-datachannel` SCTP kuyruğu doygunluğa girip `41.5–70.3 s` tampon birikimi ve `40–46 pps` düşüşü yaşamıştır. |
| **Pratik Çıkarım** | Tüm Test Katmanları | Hızlı aksiyon oyunlarında düşük/orta RTT ve paket kayıplı ağlar için sırasız **WebRTC DataChannel** açık avantaj sağlar; ancak `≥ 300 ms` ve yüksek jitter içeren hatlarda çift taşıma katmanı (`WS` yedeği) veya `RTT`'ye bağlı adaptif snapshot frekans düşümü gereklidir. |

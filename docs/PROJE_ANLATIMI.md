# Small-Box Arena — Detaylı Teknik Proje Anlatımı

Bu belge, Başkent Üniversitesi Bilgisayar Mühendisliği Bölümü **BİL499 Bilgisayar Ağları** dersi dönem projesi olan **Small-Box Arena** platformunun mimarisini, ağ protokollerini, fizik kurallarını, güvenlik önlemlerini ve ölçüm metodolojisini eksiksiz biçimde belgeler. Resmi proje önerisi [Group11_Small-Box-Arena.pdf](Group11_Small-Box-Arena.pdf) dosyasında yer alır.

## 1. Proje kapsamı ve ekip iş bölümü

Small-Box Arena, yüksek hızlı 2B tarayıcı oyunlarında ağ gecikmesi (latency), titreşim (jitter) ve paket kaybının (packet loss) oynanış üzerindeki etkilerini incelemek ve bunları azaltan istemci-sunucu senkronizasyon tekniklerini deneysel olarak doğrulamak için tasarlandı. Sistem yalnızca sürekli gerçek zamanlı aksiyon oyunlarına odaklanır; sıra tabanlı veya durağan oyunlar kapsam dışındadır.

Aynı oyun mantığı ve ortak fizik motoru, tek bir Linux VPS üzerinde iki ayrı dağıtım olarak çalışır. İlk dağıtım tüm trafiği TCP tabanlı **WebSocket** üzerinden, ikinci dağıtım ise gerçek zamanlı oyun paketlerini UDP tabanlı **WebRTC DataChannel** (`unordered: true`, `maxPacketLifeTime: 40`) üzerinden taşır. Bu kurgu sayesinde iki taşıma katmanı arasındaki fark dış etkenlerden arındırılmış biçimde ölçülür. Birincil kıyaslama (benchmark) oyunu **Sumo Bumpers** olarak belirlenmiştir; tüm nicel `netem` ve Wireshark karşılaştırmaları bu oyun üzerinde yürütülür.

| Ekip Üyesi | Öğrenci No | Sorumlu Olduğu Modül | Temel Görevler |
| :--- | :--- | :--- | :--- |
| Çağan Kırmızı | 22296636 | Prediction, Reconciliation ve Lag Compensation | Yerel girdi tamponu, geçmiş tick'e geri dönüş, yeniden simülasyon ve sunucu tarafı `viewTime` geri sarma doğrulaması |
| Emre Eken | 22295682 | Otoriter Sunucu, Tick Döngüsü ve Ortak Fizik | 60 Hz sabit tick zamanlayıcısı, oda yaşam döngüsü, girdi kuyruğu işleme, paylaşımlı fizik ve Sumo Bumpers kuralları |
| Berke Arslan | 22394445 | Çift Taşıma Katmanı ve VPS Dağıtımı | Ortak arayüz arkasında WebSocket ve `node-datachannel` WebRTC boru hattı, SDP/ICE/STUN, Nginx TLS ve güvenlik duvarı |
| Mert Cimbar | 22295115 | Entity Interpolation ve İstemci Çizimi | 50–100 ms uzaktaki oyuncu ara değerleme tamponu, kübik Hermite yumuşatma, HTML5 Canvas çizimi ve girdi toplama |
| Furkan Çelik | 22393837 | Ağ Emülasyonu (`netem`) ve Oynanış Profilleme | Yerel (`lo`) ve VPS (`eth0`, SSH hariç) `tc netem` senaryoları, 3 tekrarlı oturum ölçümleri, snap ve gecikme verisi toplama |
| Selin Koç | 22396809 | Symmetry Clash, Lobi Arayüzü ve Wireshark Analizi | Symmetry Clash oyunu, oda kodlu lobi akışı, `tcpdump`/Wireshark paket yakalamaları ve oyuncu başı KB/s–pps analizi |

## 2. Sistem mimarisi ve ortak fizik tasarımı

Kod tabanı sunucu ile istemci arasında sıfır kopya mantık tutacak şekilde üç ana katmana ayrılır:

- `shared/`: Hem Node.js (ES Modules) hem tarayıcı tarafından doğrudan içe aktarılan deterministik fizik motorları (`bumpersPhysics.js`, `symmetryPhysics.js`, `showdownPhysics.js`), sabitler (`constants.js`), 2B matematik yardımcıları (`math2d.js`) ve paket oluşturucular (`protocol.js`). Express sunucusu `/shared` dizinini statik olarak sunduğu için istemci ve sunucu birebir aynı fizik denklemini çalıştırır.
- `server/`: Otoriter 60 Hz döngü (`gameLoop.js`), oda ve rol yöneticisi (`roomManager.js`), 250 ms geçmiş tamponu (`lagCompensator.js`), oyun oturumları (`sessions/`) ve taşıma katmanları (`transports/`).
- `public/`: Lobi arayüzü (`index.html`, `index.css`, `js/main.js`), istemci ağ bileşenleri (`js/net/`), ses/parçacık yardımcıları ve oyun istemcileri (`js/games/`).

Sunucu her zaman tek karar vericidir. İstemciler hiçbir zaman "rakibi ittim", "gol attım" veya "rakibi öldürdüm" bildirimi göndermez. İstemci yalnızca bastığı tuş bitmaskesini, nişan açısını ve niyet olaylarını (`ACTION_EVENT`) iletir; çarpışma, puan ve eleme kararları yalnızca sunucunun 60 Hz simülasyonunda kesinleşir.

### 2.1. 60 Hz otoriter döngü ve saat hizalaması

`server/gameLoop.js` içindeki `AuthoritativeGameLoop`, `1000 / 60` ms (`16.6667 ms`) adımla sabit frekansta çalışır. İşletim sistemi veya çöp toplayıcı (GC) nedeniyle tek bir adım `250 ms` süresini aşarsa biriktirici (`accumulator`) `250 ms` ile sınırlandırılarak ölüm sarmalı engellenir.

Her tick üretildiğinde yayınlanan `tickServerTime` değeri sabit bir sayaçtan değil, doğrudan gerçek monotonik `nowMs()` saatinden (`current - remainingAfterTick`) türetilir. Bu sayede uzun bir takılma yaşansa dahi `SERVER_SNAPSHOT` zaman damgaları ile `PONG` mesajlarındaki `serverTime` arasında kalıcı saat kayması oluşmaz.

### 2.2. Çift taşıma katmanı: WebSocket (TCP) vs. WebRTC DataChannel (UDP)

`server/index.js` başlatılırken `TRANSPORT_MODE` (`ws` veya `webrtc`) değişkenine göre ilgili taşıma sınıfını seçer. Üst katmandaki `RoomManager` ve oyun oturumları hangi taşımanın aktif olduğunu bilmez; her iki sınıf da `ServerClientConnection` (`server/transports/transportInterface.js`) arayüzünü uygular.

| Özellik | WebSocket Sitesi (`PORT=3001`) | WebRTC Sitesi (`PORT=3002`) |
| :--- | :--- | :--- |
| Aktarım protokolü | TCP (güvenilir, sıralı) | UDP (`node-datachannel`, `unordered: true`, `maxPacketLifeTime: 40`) |
| Kontrol ve sinyalleşme | WebSocket (`/ws`) | WebSocket (`/ws`, yalnızca lobi ve SDP/ICE) |
| Oyun trafiği | WebSocket (`/ws`) | WebRTC DataChannel (UDP `40000–40100`) |
| Paket kaybı davranışı | TCP yeniden iletimi ve satır başı tıkanıklığı (HoL) | Kayıp datagram atılır, yeni snapshot beklemeden işlenir |
| NAT geçişi | Gerekmez (yalnızca TCP) | Genel STUN (`stun:stun.l.google.com:19302`) + açık VPS UDP portları |

**`maxPacketLifeTime` seçimi:** DataChannel, kayıp paketin yeniden gönderilmemesi için `maxRetransmits: 0` yerine `maxPacketLifeTime: 40` (ms) ile açılır. `maxRetransmits: 0` yalnızca gönderilmiş paketin tekrarını engeller; gönderilememiş paketler SCTP kuyruğunda beklemeye devam eder. 300 ms ± 15 ms gecikmede SCTP akış kontrolü saniyede 60 snapshot'tan yavaş gönderdiği için kuyruk ve RTT sınırsız büyür (ölçümde 350 ms'den 5000 ms'nin üzerine çıktı). 40 ms'den uzun bekleyen paket atıldığı için en yeni snapshot her zaman sıradaki olur; %5 kayıpta paketler yine yeniden gönderilmez (RTO 40 ms'den çok uzundur).

**TURN sunucusunun bilinçli olarak eklenmeme nedeni:** Proje öneri formunun 3.3 bölümünde WebRTC sitesinin genel STUN sunucusu ve VPS üzerinde açık sabit UDP port aralığıyla (`40000–40100`) çalışacağı belirtilmiştir. TURN sunucusu trafiği çoğu kısıtlı ağda TCP/TLS üzerinden aktararak UDP ölçümlerini geçersiz kılar. İki taşıma katmanının saf TCP vs. UDP kıyasını bozmamak için TURN eklenmemiştir.

## 3. Uygulama katmanı iletişim protokolü

Tüm mesajlar `shared/protocol.js` içinde tanımlanan kompakt JSON nesneleridir ve her pakette zorunlu `type` alanı bulunur.

| Paket Tipi | Gönderen | Taşıma (WebRTC Sitesi) | Temel Alanlar ve Görevi |
| :--- | :--- | :--- | :--- |
| `JOIN_ROOM` | İstemci | WebSocket | `roomCode`, `create`, `clientVer` — Yeni 4 haneli lobi açar veya mevcut lobiye katılır |
| `ROOM_STATE` | Sunucu | WebSocket | `roomCode`, `memberId`, `slot`, `players`, `members`, `matchPlayers`, `matchId`, `isHost`, `transport`, `activeGame`, `mods`, (WebRTC'de `offer`) |
| `RTC_SIGNAL` | Çift yönlü | WebSocket | `answer` (istemci SDP cevabı) ve `ice` (ICE adayları); yalnızca WebRTC sitesinde kullanılır |
| `ROOM_ACTION` | İstemci | WebSocket | `CLAIM_ROLE` (herkes, lobideyken), `START_MATCH`, `RESTART_MATCH`, `EXIT_MATCH` (yalnızca host) |
| `CLIENT_INPUT` | İstemci | WS / DataChannel | `seq`, `tick`, `t`, `inputs[]` — Son 6 onaylanmamış girdiyi tekrarlar; tekil UDP kaybında girdi düşmesini önler |
| `SERVER_SNAPSHOT` | Sunucu | WS / DataChannel | `matchId`, `tick`, `serverTime`, `ack` (oyuncu başına son işlenen `seq`), `entities[]`, `arena`, isteğe bağlı `events[]` |
| `ACTION_EVENT` | İstemci | WS / DataChannel | `action`, `seq`, `viewTime`, `targetId`, `dirX`, `dirY` — İstemci niyet bildirimi (Sumo Bumpers dash geri sarması) |
| `PING` / `PONG` | Çift yönlü | WS / DataChannel | `sendTime`, `serverTime` — 500 ms aralıkla RTT, RFC 3550 jitter ve saat farkı ölçümü |
| `ERROR` | Sunucu | WebSocket | `code` (`ROOM_NOT_FOUND`, `ROOM_FULL`, `ROLE_TAKEN`, `HOST_ONLY`, `NOT_ENOUGH_PLAYERS`, `TOO_MANY_PLAYERS`) ve `message` |

Girdi bitmaskesi tek bir tam sayıda beş komutu taşır: `UP = 1`, `DOWN = 2`, `LEFT = 4`, `RIGHT = 8`, `ACTION = 16`.

## 4. Gecikme azaltma yığını (Latency Mitigation Stack)

Platform, oyun ağı mühendisliğinde kullanılan dört temel tekniği bir arada uygular.

### Client-Side Prediction (`public/js/net/predictor.js`)

İstemci, yerel oyuncunun tuş girdisini sunucudan onay beklemeden aynı `shared/physics/*` fonksiyonuyla anında kendi karakterine uygular. Girdi sıra numarası (`seqCounter`) sayfa ömrü boyunca artar; raund sıfırlamalarında veya maç yeniden başlatıldığında sıfırlanmaz. Böylece sunucunun yeni girdileri eski sanıp atması ve oyuncunun geçici olarak kontrolü kaybetmesi önlenir.

### Server Reconciliation (`predictor.js`)

Sunucudan `SERVER_SNAPSHOT` geldiğinde istemci `ack[localSlot]` numarasına kadar olan kayıtları geçmişinden siler, karakteri sunucunun bildirdiği konuma çeker ve henüz onaylanmamış girdileri sırayla yeniden simüle eder. Tahmin edilen konumla sunucu konumu arasındaki fark `2.5 px` (`RECONCILE_SNAP_THRESHOLD`) üzerindeyse anlık düzeltme uygulanır ve `diagnostics.totalSnaps` sayacı artırılır; daha küçük farklar `0.35` faktörüyle yumuşatılır.

### Entity Interpolation (`public/js/net/interpolator.js`)

Uzaktaki oyuncular gerçek zamanlı sunucu saatinin `50–100 ms` (varsayılan `75 ms`, `F3` panelinden kaydırıcıyla ayarlanabilir) gerisinden çizilir. Tampondaki iki ardışık kare arasında konum ve hız vektörleri kullanılarak kübik Hermite ara değerlemesi uygulanır. WebRTC UDP kanalında sırasız gelen geç paketler (`packet.tick <= lastAuthTick`) yerel oyuncuya, arena durumuna ve snap sayacına kesinlikle uygulanmaz; yalnızca son 20 tick içindeyse uzaktaki oyuncuların interpolasyon tamponuna sıralı biçimde eklenir.

### Server-Side Lag Compensation (`server/lagCompensator.js`)

Sunucu her tick sonunda tüm varlıkların konumlarını `200–250 ms` uzunluğundaki halka tamponda (`LAG_COMP_MAX_REWIND_MS = 250`) saklar. Sumo Bumpers'ta oyuncu dash attığında istemci `ACTION_EVENT` içinde `seq` ve baktığı anın `viewTime` zaman damgasını bildirir. `BumpersSession`, bu olayı anında çalıştırmak yerine kuyruğa alır; önce eşleşen `seq` numaralı `CLIENT_INPUT` fizik adımında işlenip oyuncunun boost enerjisi kesilir ve ileri itişi uygulanır. Ardından sunucu geçmiş kareleri `viewTime` anına alt-tick hassasiyetle geri sarıp rakiple süpürülen mesafeyi (`DASH_SWEEP_RANGE = 72 px`) doğrular. Onaylanan darbe rakibe anlık itki verir ve her gerçek boost başına en fazla bir kez (`lastLagCompBoostTick !== lastBoostTick`) tetiklenebilir.

## 5. Oyunlar, mekanikler ve modlar

Platformda aktif üç gerçek zamanlı oyun bulunur. Tüm oyunlar `800 x 500` sanal arena üzerinde 60 Hz hızla simüle edilir.

### 5.1. Sumo Bumpers (2–4 oyuncu — Birincil kıyaslama oyunu)

Oyuncular dairesel araçlarla daralan bir ring içinde rakiplerini kenardan dışarı itmeye çalışır. Ring ilk 3 saniye (`180` tick) sabit kalır (`230 px`), ardından minimum `75 px` yarıçapa kadar daralır. İlk **5 raundu** kazanan oyuncu maçı alır.

- **Kontroller:** Hareket `WASD` veya ok tuşları; Dash itişi `Space` veya `Enter` (35 enerji harcar, tick başına `0.35` yenilenir).
- **İsteğe bağlı modlar:** `Turbo` (1.4x ivme, `12.0` dash gücü, hızlı ring daralması), `Oil Ring` (`lunar` — düşük sürtünme `0.985`), `Chaos Size` (yarıçap `44 px`, kütle `4.0`), `Black Hole` (merkezde çekim kuyusu).
- **Ağ rolü:** Client-Side Prediction, Server Reconciliation, Hermite Interpolation ve dash çarpışmalarında 250 ms Server Lag Compensation yığınının tamamını çalıştırır; tüm `netem` ve Wireshark ölçümleri bu oyunda yapılır.

### 5.2. Symmetry Clash (2–4 oyuncu)

Oyuncular daralan altıgen bir platformun çevresinde yörünge hareketi yapar, fare ile nişan alıp enerji mermileri ateşler. Her oyuncunun **3 canı** vardır; son hayatta kalan kazanır, son oyuncular aynı tick'te düşerse maç **berabere** (`Match Draw!`) biter.

- **Kontroller:** Yörüngede hareket `A`/`D` veya `Sol`/`Sağ` ok; Nişan alma fare imleci; Ateş etme **fare sol tık** (`mousedown`).
- **Vuruş mekaniği:** Mermiler fiziksel hızla (`10.5 px/tick`) uçar ve yalnızca hedef oyuncunun güncel hitbox'ına (`PLAYER_HIT_RADIUS = 15 px`) değdiğinde isabet kaydeder; oyuncu mermi yoldayken kaçarsa eski konumdan hayalet vuruş almaz. İsabet alan oyuncu `6` tick (~`100 ms`) süren hızlı dışa sarsılma animasyonunun ardından elenir.
- **Lag compensation:** Mermi ateşlendiğinde sunucu, atıcının `viewTime` anı ile şimdiki zaman arasındaki gecikme kadar (en fazla 250 ms) mermiyi ileri taşır ve her adımı rakiplerin o andaki konumuna göre doğrular. Bu yetişme adımından sonra mermi normal uçar ve yalnızca güncel hitbox'a isabet eder.
- **İsteğe bağlı modlar:** `Turbo` (hızlı yörünge ve mermi), `Lunar` (düşük açısal sürtünme), `Chaos Size` (büyütülmüş `11 px` mermi yarıçapı).

### 5.3. Arena Showdown (2 oyuncu)

İki kişilik hava hokeyi mücadelesidir. Sol ve sağ yarı sahalarda raketlerini kontrol eden oyuncular enerji diskini rakibin kalesine sokmaya çalışır; **5 gole** ulaşan kazanır.

- **Kontroller:** Hareket `WASD` veya ok tuşları; Güçlü vuruş (`Power Strike`) `Space` veya `Enter`.
- **İsteğe bağlı modlar:** `Air Table` (`turbo` — düşük sürtünmeli hızlı masa), `Chaos Size` (büyük raket ve disk), `DVD Disc` (`dvd_logo.png` görselli renk değiştiren disk), `Pinball Bumpers` (ortada 4 adet elastik tampon engel).

## 6. Lobi, roller ve kullanıcı arayüzü akışı

Uygulama yalnızca çevrimiçi lobi düzeninde çalışır:

1. **Giriş ekranı:** Kullanıcı doğrudan **Host Lobby** ile 4 haneli yeni bir oda açar ya da mevcut bir oda kodunu girip **Join Lobby** ile katılır.
2. **Oyuncu ve izleyici rolleri:** Bir odaya en fazla `8` kişi katılabilir (`MAX_LOBBY_MEMBERS = 8`). Dört oynanabilir renk slotu vardır: **Blue (`p1`)**, **Red (`p2`)**, **Yellow (`p3`)**, **Green (`p4`)**. Lobideyken herkes boş bir rengi seçebilir veya **Spectator** rolüne geçebilir. Maç devam ederken odaya yeni girenler otomatik izleyici olur ve maçı 60 Hz canlı izler.
3. **Host kilidi ve kişi sayısı denetimi:** Oyun seçme, başlatma, yeniden başlatma ve lobiye dönme yetkisi yalnızca host'tadır (sunucu tarafında `HOST_ONLY` ile zorunlu kılınır). Misafirlerde oyun kartları her zaman gri ve tıklanamaz durumdadır. Host için de aktif oyuncu sayısı bir oyunun alt veya üst sınırının dışındaysa (örneğin 3 aktif oyuncu varken 2 kişilik Arena Showdown) kart gri görünür ve tıklandığında uyarı verir; fazlalık oyuncu Spectator'a geçtiğinde kart kendiliğinden açılır.
4. **Maç kimliği (`matchId`):** `ROOM_STATE` paketleri yalnızca `START_MATCH` ve `RESTART_MATCH` anında artan `matchId` alanı taşır. Böylece maç sürerken odaya izleyici girip çıktığında istemciler aktif oyunu sıfırlamadan kesintisiz devam eder.

## 7. Güvenlik ve kararlılık önlemleri

Yayına alma öncesinde sunucu ve taşıma katmanları birkaç somut risk sınıfına karşı sertleştirildi.

`START_MATCH` içindeki `gameKey` değeri `Object.hasOwn(GAMES_CATALOG, ...)` ile, `ArcadeSession` sürücü seçimi ise `Object.hasOwn(GAME_DRIVERS, ...)` ile denetlenir; dolayısıyla `"constructor"` veya `"__proto__"` gönderilerek sunucu düşürülemez. `mods` nesnesi yalnızca izinli 6 mantıksal bayraktan süzülür. Tüm oturumlarda `packet.inputs` dizisi `16` öğe ile sınırlandırılır; `null`, sayı veya `NaN` içeren bozuk girdiler işlenmeden elenir. Ek koruma olarak `RoomManager.handlePacket` hem `try/catch` hem `server/index.js` içinde `.catch()` sarmalına alınmıştır.

Taşıma katmanında (`server/transports/transportInterface.js`) WebSocket sunucuları için `maxPayload: 16384` (16 KB) tavanı tanımlıdır. Hem WebSocket hem WebRTC DataChannel bağlantılarında saniyede `240` paket üzeri akış sessizce düşürülür, `600` paket/s veya `16 KB` aşımında bağlantı kapatılır.

Oyun içi istismar tarafında, Sumo Bumpers'ta dash tuşunu basılı tutup enerji harcamadan art arda `ACTION_EVENT` göndermeye çalışan istemciler `lastBoostTick` penceresi (`<= 15 tick`) ve `lastLagCompBoostTick` tek-kullanım kilidiyle engellenir. Dağıtım katmanında ise `deploy/systemd/smallbox-ws.service` ve `smallbox-webrtc.service` birimleri root yetkisi yerine `User=smallbox` / `Group=smallbox` altında çalışır.

## 8. Ağ emülasyonu (`netem`), Wireshark ve ölçüm akışı

Proje öneri formunun 5. bölümündeki deney matrisi için depo içinde üç hazır kabuk betiği bulunur:

- `scripts/netem-local.sh`: Yerel Linux loopback (`lo`) arayüzünde `50ms`, `150ms`, `300ms`, `loss5`, `150ms-loss5` ve `reset` profillerini tek komutla uygular (değerler öneri formundaki gibi her yöne ayrı uygulanır; RTT, yazan gecikmenin iki katıdır).
- `scripts/netem-vps.sh`: VPS üzerindeki `eth0` arayüzünde aynı senaryoları uygular. `prio` + `u32` filtreleriyle TCP port `22` (SSH) trafiğini kesin olarak hariç tutar ve erişim kaybına karşı 300 saniyelik otomatik geri alma zamanlayıcısı kurar.
- `scripts/capture-traffic.sh`: Belirtilen site (`ws` veya `webrtc`), arayüz ve süre için `tcpdump` ile `.pcap` dosyası üretir; sistemde varsa `capinfos` özetini basar.

Ölçüm sırasında her senaryo önce WebSocket sitesinde, ardından WebRTC sitesinde (aynı anda tek site aktifken) 3 kez tekrarlanır. Tarayıcıdaki `F3` panelinden **START CSV LOG / STOP & EXPORT CSV** ile RTT, Jitter, `rxKBps`, `txKBps`, `rxPps`, `txPps`, `snapsPerMin` ve `inputToRenderMs` zaman serisi dışa aktarılır. Wireshark üzerinde TCP yeniden iletimleri `tcp.port == 3001 && (tcp.analysis.retransmission || tcp.analysis.duplicate_ack)`, UDP akışı ise `udp.port >= 40000 && udp.port <= 40100` filtresiyle karşılaştırılır.

## 9. Otomatik doğrulama paketi (`npm test`)

`tests/verify_architecture.js` harici tarayıcı bağımlılığı olmadan (yalnızca `node:assert/strict`, `ws` ve `node-datachannel` ile) 8 uçtan uca test çalıştırır:

1. **Tahmin, mutabakat ve sırasız WebRTC koruması:** Paylaşımlı monotonik `seqCounter` değerinin `reset()` sonrası korunduğunu, harici çarpışmada rollback-replay ve snap sayacının çalıştığını, eski tick'li UDP snapshot'ların yerel oyuncuyu geri atmadığını ve `snaps/min` sayacını şişirmediğini doğrular.
2. **Hermite ara değerleme:** 75 ms gecikme penceresinde iki snapshot arasındaki uzaktaki oyuncu konumunu doğrular.
3. **Gerçek `BumpersSession` dash sırası, anti-cheat ve Symmetry Clash:** `ACTION_EVENT` paketinin `CLIENT_INPUT` paketinden önce ulaştığı en kötü yarış durumunda bile önce boost enerjisi/hızının uygulandığını, enerjinin tek kez harcandığını, tuşu basılı tutarak gönderilen ikinci sahte olayın reddedildiğini, Symmetry Clash'te canlı hitbox ölümünün 6 tick sonra gerçekleştiğini, kaçan oyuncunun vurulmadığını ve beraberliğin `'draw'` döndürdüğünü doğrular.
4. **Canlı WebSocket (TCP) sitesi:** 60 Hz snapshot akışı, `PING`/`PONG` ve `ack` alanını gerçek soket üzerinden sınar.
5. **Canlı WebRTC DataChannel (UDP) sitesi:** Gerçek SDP offer/answer + ICE el sıkışması kurup UDP datagram üzerinden 60 Hz snapshot ve `PONG` iletimini doğrular.
6. **Lobi rol seçimi, host kilidi ve 3 oyun akışı:** Renk değiştirme, misafire `HOST_ONLY`, 3 kişilik lobide 2 kişilik Showdown'a `TOO_MANY_PLAYERS` hatası, 3. kişinin Spectator'a geçmesiyle maçın başlaması ve izleyicinin canlı snapshot alması doğrulanır.
7. **Oturum yaşam döngüsü, çökme koruması ve saat senkronizasyonu:** `roundReset` ve `RESTART_MATCH` sonrası monotonik `seq` kontrolünün sürdüğünü, maç ortası izleyici giriş/çıkışında `matchId` değerinin değişmediğini, `gameKey: "constructor"`, `inputs: [null, ...]` ve `>16 KB` paketlerin sunucuyu çökertmediğini ve 400 ms takılma sonrasında `AuthoritativeGameLoop` saat kaymasının oluşmadığını kanıtlar.
8. **Raund sonu snap sayımı ve eski maç paketleri:** Sumo Bumpers raund bitişinin ve yeniden doğmanın `snaps/min` sayacını artırmadığını, önceki maçtan geç gelen snapshot'ların `matchId` ile elendiğini ve Symmetry Clash mermilerinde lag compensation'ın çalıştığını doğrular.

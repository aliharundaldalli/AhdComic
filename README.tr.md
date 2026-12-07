# AhdComic

**OCR, yapay zekâ destekli çeviri, görüntü tamamlama ve otomatik yazı yerleştirme içeren, hafif ve önce-yerel bir çizgi roman çeviri çalışma alanı.**

*Çizgi romanların. Senin cihazın. Yapay zekâ seçimi senin.*

[English](README.md)

AhdComic çizgi roman sayfalarındaki yazıyı okur, eski yazıyı siler ve çeviriyi balonlara yerleştirir. Manga (tekli
sayfa) ve manhwa / webtoon (uzun şerit) ile çalışır. Kendi bilgisayarınızda çalışır: küçük bir yerel sunucu ve
tarayıcınızda açılan bir sayfa.

> **Kullanım amacı.** AhdComic kendi çizdiğiniz ya da çevirme ve düzenleme hakkına sahip olduğunuz sayfalar içindir
> (örneğin kendi çizgi romanınızı başka bir dile çevirmek). Hiçbir siteden içerik indirmez; yalnızca sizin
> yüklediğiniz dosyalarla çalışır. Kullandığınız içeriğin haklarından siz sorumlusunuz.

## Bilgisayarınızda ne kalır, ne kalmaz

Yerleşik OCR ile okuma, silme, görüntü tamamlama ve yazı yerleştirme tarayıcınızda, kendi bilgisayarınızda yapılır.
Bu kipte hiçbir sayfa ve hiçbir metin bilgisayarınızdan çıkmaz.

Veri bilgisayarınızdan **yalnızca** siz uzak bir hizmet seçtiğinizde ve yalnızca seçtiğiniz hizmete gider:

| Seçtiğiniz… | Ne gönderilir, nereye |
|---|---|
| Bir çeviri sağlayıcısı (DeepL ya da OpenAI uyumlu bir API) ve *Çevir* | Okunan **metin** (notlarınız ve sözlüğünüzle birlikte) o sağlayıcıya gider. Sayfa görüntüsü gitmez. |
| Okuyucu olarak *Görüntü okuyan model (API)* ya da bir kutudaki **AI** düğmesi | O sayfanın ya da kutunun **görüntüsü** ayarladığınız sağlayıcıya gider. |
| *Elle / dışarıda* (JSON dışa ve içe aktarma) | AhdComic hiçbir şey göndermez. Metni siz kopyalar, nereye yapıştıracağınıza siz karar verirsiniz. |

Telemetri, analitik, güncelleme denetimi ve CDN yoktur: uygulama yukarıdakiler ve siz çalıştırdığınızda modelleri
Hugging Face'ten indiren `npm run models` dışında ağ isteği yapmaz. Bir sağlayıcının aldığı veriyle ne yaptığını bu
proje değil, o sağlayıcının koşulları belirler.

## Özellikler

- **Okuma (OCR):** Latin harfli diller, Korece, Çince ve Japonca (dikey yazı dahil); eğik yazı için ayrı okuma;
  isteğe bağlı macOS yerleşik OCR.
- **Silme:** düz zeminli balonlarda zemin rengiyle, çizim üstündeki yazıda görüntü tamamlama (LaMa) ile.
- **Yerleştirme:** çeviriyi balonun şekline sığdırır, dar kutularda heceler, basamaklı kutularda yazıyı böler.
- **Çeviri:** kendi anahtarınızla DeepL ya da OpenAI uyumlu herhangi bir API; ya da satırları JSON olarak dışa aktarıp
  istediğiniz yerde çevirtir, sonucu içe aktarırsınız (API anahtarı gerekmez).
- **Düzenleme:** yazıyı taşıma ve boyutlandırma, yazı tipi, renk, kontur, açı; silme fırçası, kement, düz renk,
  geri getirme; balon ekleme; ses efekti ve başlık işaretleme; kutu bölme ve birleştirme; geri alma.
- **Yalnızca temizle:** sayfaları okuyup eski yazıyı siler; yeni yazıyı siz yazarsınız.
- **Çıktı:** CBZ, ZIP (JPEG / PNG), PDF; ayrıca yazısız temiz sayfalar.
- **Projeler:** yarım kalan işi kaydedip sonra sürdürebilirsiniz.
- **Arayüz:** İngilizce (varsayılan) ve Türkçe. Arayüz dili çevirinin hedef dilinden bağımsızdır; sol paneldeki
  *Interface language* kutusundan *Türkçe* seçilir.

## Gerekenler

- [Node.js](https://nodejs.org) 22.5 ya da üstü
- **macOS** ve güncel bir **Google Chrome** (resmî olarak test edilen ortam; Windows, Linux, Safari, Firefox ve Edge test edilmemiştir; uyumluluk veya destek garantisi verilmez)
- Varsayılan modeller için yaklaşık 250 MB disk alanı (isteğe bağlı iki modelle birlikte yaklaşık 800 MB)

## Kurulum

```bash
git clone https://github.com/aliharundaldalli/AhdComic.git ahdcomic
```

```bash
cd ahdcomic
```

```bash
npm install
```

```bash
npm run models
```

Son komut varsayılan modelleri (PaddleOCR PP-OCRv5 ve LaMa) kendi yayıncılarının depolarından `models/` klasörüne
indirir. Her dosya belirli bir sürüme sabitlenmiştir ve SHA-256 özetiyle doğrulanır; uyuşmayan dosya tutulmaz.
Uygulama bir modeli her yükleyişinde aynı özetleri yeniden denetler. Bu depoda model dosyası yoktur.

İki model daha **isteğe bağlıdır** ve boyutları (`manga-ocr` ~440 MB) ile lisans/veri kümesi köken notları nedeniyle
varsayılan olarak indirilmez (`detector` ağırlıklarının lisans zinciri kesin olarak doğrulanamamaktadır — bkz.
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)):

```bash
node tools/download-models.mjs manga-ocr detector
```

Onlar olmadan da her şey çalışır; onlarla Japonca sayfalar için ayrı bir okuyucu (`mayocream/manga-ocr-onnx`,
Apache-2.0, `kha-white/manga-ocr-base` türevi, Manga109-s + sentetik veri eğitimi) devreye girer ve çizim üstündeki
yazı kutu olarak değil harf biçimine göre silinir.

## Çalıştırma

```bash
npm start
```

Terminalde `http://localhost:4747/#token=…` biçiminde bir adres yazar. İlk seferde **o** adresi açın; sonrasında aynı
tarayıcıda `http://localhost:4747` yeterlidir. macOS'ta `AhdComic.command` dosyasına çift tıklamak kapının gerçekten
AhdComic'e ait olduğunu (`tools/verify-instance.mjs` ve oturum belirteci ile) doğrular, gerekirse sunucuyu başlatır ve
doğru adresi sizin için açar. Kapıyı başka bir program kullanıyorsa belirtecinizi ona vermeden güvenle durur.

`#token=` sonrasındaki bölüm, tarayıcınızı çalışan kopyanıza bağlayan bir gizli anahtardır. Sunucu yalnızca
`127.0.0.1` adresini dinler; başka bilgisayarlar erişemez. Belirteç ise aynı bilgisayardaki, onu bilmeyen başka
kullanıcı hesaplarını ve programları dışarıda tutar. `.session-token` dosyasında durur (yalnızca siz okuyabilirsiniz);
yenisini almak için dosyayı silin. Bu sürümde giriş, hesap ya da internete açık çalışma kipi yoktur.

## Kullanım

1. **Sayfaları yükleyin:** *Dosya seç*, *Klasör seç* ya da pencereye sürükleyip bırakma.
2. **Çevireni seçin:** bir çeviri hizmeti (API anahtarınızı sol panelden girersiniz) ya da *Elle / dışarıda*.
3. **Tümünü çevir**'e basın.
4. *Elle / dışarıda* seçtiyseniz: **Metinleri dışa aktar** → metni bir yapay zekâya ya da çevirmene verin →
   doldurulmuş JSON'u **Çevirileri içe aktar** ile geri yükleyin.
5. Bir sayfaya tıklayıp yazıları düzeltin, sonra **İndir** ile kaydedin.

## Verileriniz nerede durur

| Ne | Nerede |
|---|---|
| API anahtarları, çeviri önbelleği | uygulama klasöründeki `ahdcomic.db` (SQLite; yalnızca kendi kullanıcı hesabınız okuyabilir; anahtarlar tarayıcıya geri gönderilmez) |
| Oturum belirteci | uygulama klasöründeki `.session-token` (yalnızca kendi kullanıcı hesabınız okuyabilir) |
| Kaydedilen projeler | `projects/` |
| *Klasöre kaydet* çıktıları | `output/` |

API anahtarları bu dosyada şifrelenmeden durur; yalnızca dosya izinleriyle korunur. Kullanıcı hesabınızın
dosyalarını okuyabilen biri onları da okuyabilir. Bir anahtarı sol panelden (kutuyu boşaltıp kaydederek) ya da
dosyayı silerek kaldırabilirsiniz.

Bu dosya ve klasörler `.gitignore` içindedir. Veriyi başka bir yerde tutmak için `AHD_DATA=/bir/yol npm start`,
kapıyı değiştirmek için `PORT=5000 npm start`.

Sağlayıcı adresleri `https` olmalıdır. Düz `http` yalnızca bu bilgisayardaki bir model sunucusu için kabul edilir
(`localhost`, `127.0.0.1`); aksi hâlde anahtar ve metin şifresiz giderdi. Güvendiğiniz bir ağda başka bir makinede
model sunucusu çalıştırıyorsanız `AHD_ALLOW_HTTP=1 npm start` ile başlatın.

## macOS yerleşik OCR (isteğe bağlı)

```bash
swiftc -O tools/ocr.swift -o tools/ocr
```

Derledikten sonra *Yerel OCR — macOS* okuyucusu çalışır.

## Testler

```bash
npm test
```

Güvenlik ve arayüz dili testlerini çalıştırır (ek bağımlılık gerekmez). İndirilen model ve türetilmiş PaddleOCR
sözlüklerinin SHA-256 doğrulaması için `node tools/download-models.mjs --verify` komutunu kullanabilirsiniz. Neyin
kapsandığı, neyin kapsanmadığı için [SECURITY.md](SECURITY.md) ve [docs/audit/](docs/audit/) klasörüne bakın.

## Bilinen sınırlar

- Çok süslü ses efektleri çoğu zaman yanlış okunur ya da balon sayılır; elle işaretleyin (*Yazı işaretle* /
  *Başlık işaretle*) ve kutuyu *çizim üstü* yapın.
- Birbirine değen ya da çok yakın balonlar tek kutu olarak okunabilir; *Böl* ile ayırın.
- Görüntü tamamlama büyük alanlarda bulanık görünebilir; *Sil fırçası* ve *Geri getir* ile düzeltin.
- Küçük çizimler ara sıra harf sanılır; kutuyu silin ya da *atla* kutusunu işaretleyin.
- İlk çalıştırmada modellerin tarayıcıya yüklenmesi biraz sürer; sonrakiler önbellekten gelir.
- Türkçe ve İngilizce dışındaki hedef diller sunulur ama az denenmiştir. Gömülü yazı tipleri yalnızca Latin
  harflerini kapsar.
- **Test edilen ortam kapsamı:** v1.0.0 için resmî olarak test edilen ortam yalnızca **macOS ve Google Chrome**'dur.
  Windows, Linux, Safari, Firefox ve Edge test edilmemiştir; bu platform ve tarayıcılar için uyumluluk veya destek garantisi
  verilmez.
- **API sağlayıcıları:** Uzak çeviri sağlayıcıları (`DeepL`, OpenAI uyumlu hizmetler) ve görüntü okuyan model yolu gerçek
  ücretli sağlayıcı API'leriyle değil, yalnızca yerel sahte sağlayıcı (`tests/mock-llm.mjs`) ile test edilmiştir.

## Lisans

AhdComic'in kendi kodu [GNU GPL sürüm 3 ya da sonrası](LICENSE) ile lisanslıdır. Modellerin, yazı tiplerinin ve
kitaplıkların kendi lisansları vardır; [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) dosyasında listelenir. GPL bu
projenin kodunu kapsar; üçüncü taraf modellerin lisans durumunu çözmez, o durum aynı dosyada anlatılır.

AhdComic [Koharu](https://github.com/koharu-rs/koharu) projesinden esinlenmiştir ve aynı açık modellerin bir
kısmını kullanır. Koharu'nun kaynak kodunu içermez.

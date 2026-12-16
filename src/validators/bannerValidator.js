const { body } = require("express-validator");

const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"];
const WEIGHTS = ["normal", "medium", "semibold", "bold"];
const SIZES = ["small", "medium", "large"];

// Multipart mengirim boolean sebagai string; hanya true/false yang diterima.
const isCtaOff = (req) => req.body.ctaEnabled === false || req.body.ctaEnabled === "false";
const whenCtaOn = (_value, { req }) => !isCtaOff(req);

/**
 * Field opsional yang sama untuk create & update (hanya divalidasi jika dikirim).
 */
const optionalFields = [
  body("brandName").optional({ checkFalsy: true }).isString().trim(),
  body("brandLogoSize").optional({ checkFalsy: true }).isIn(SIZES).withMessage("Ukuran logo tidak valid"),

  body("titleColor").optional({ checkFalsy: true }).isString(),
  body("titleHeading").optional({ checkFalsy: true }).isIn(HEADINGS).withMessage("Heading judul tidak valid"),
  body("titleWeight").optional({ checkFalsy: true }).isIn(WEIGHTS).withMessage("Ketebalan font judul tidak valid"),
  body("titleMaxWidth").optional({ checkFalsy: true }).isInt({ min: 300, max: 1200 }).withMessage("Lebar teks judul harus antara 300-1200 px"),

  body("subtitleText").optional({ checkFalsy: true }).isString(),
  body("subtitleColor").optional({ checkFalsy: true }).isString(),
  body("subtitleHeading").optional({ checkFalsy: true }).isIn(HEADINGS),
  body("subtitleWeight").optional({ checkFalsy: true }).isIn(WEIGHTS),

  body("priceNormalColor").optional({ checkFalsy: true }).isString(),
  body("priceNormalHeading").optional({ checkFalsy: true }).isIn(HEADINGS),

  body("priceBeforeDiscount").optional({ checkFalsy: true }).isInt({ min: 0 }),
  body("priceBeforeDiscountColor").optional({ checkFalsy: true }).isString(),
  body("priceBeforeDiscountHeading").optional({ checkFalsy: true }).isIn(HEADINGS),

  body("pricePromoColor").optional({ checkFalsy: true }).isString(),
  body("pricePromoHeading").optional({ checkFalsy: true }).isIn(HEADINGS),

  body("offerStartDate").optional({ checkFalsy: true }).isISO8601().withMessage("Tanggal mulai tidak valid"),
  body("offerEndDate").optional({ checkFalsy: true }).isISO8601().withMessage("Tanggal berakhir tidak valid"),
  body("offerColor").optional({ checkFalsy: true }).isString(),
  body("offerHeading").optional({ checkFalsy: true }).isIn(HEADINGS),

  body("ctaEnabled")
    .optional()
    .custom((v) => [true, false, "true", "false"].includes(v))
    .withMessage("Status tombol CTA tidak valid"),
  body("ctaText").optional({ nullable: true }).isString().withMessage("Teks tombol CTA tidak valid"),
  body("ctaLink").optional({ nullable: true }).isString().withMessage("Link tombol CTA tidak valid"),
  body("ctaBgColor").optional({ checkFalsy: true }).isString(),
  body("ctaTextColor").optional({ checkFalsy: true }).isString(),
  body("ctaRadius").optional({ checkFalsy: true }).isInt({ min: 0 }),
  body("ctaSize").optional({ checkFalsy: true }).isIn(SIZES),

  // Pengaturan tampilan gambar latar (hanya posisi/zoom, file asli tidak diubah).
  body("imagePositionX").optional({ checkFalsy: true }).isFloat({ min: 0, max: 100 }).withMessage("Posisi X gambar harus 0-100"),
  body("imagePositionY").optional({ checkFalsy: true }).isFloat({ min: 0, max: 100 }).withMessage("Posisi Y gambar harus 0-100"),
  body("imageScale").optional({ checkFalsy: true }).isFloat({ min: 1, max: 3 }).withMessage("Zoom gambar harus 1-3"),

  // Dark overlay (peredup background): integer 0-100 (%). "0" (string) valid = tanpa overlay.
  body("overlayOpacity").optional({ checkFalsy: true }).isInt({ min: 0, max: 100 }).withMessage("Kegelapan overlay harus 0-100"),

  body("isActive").optional({ checkFalsy: true }).isBoolean(),
  body("sortOrder").optional({ checkFalsy: true }).isInt(),
  body("removeBrandLogo").optional({ checkFalsy: true }).isBoolean(),
  // checkFalsy: string kosong ("") berarti admin mengosongkan produk tujuan, bukan error.
  body("productId").optional({ checkFalsy: true }).isUUID().withMessage("Produk tujuan tidak valid"),
];

const bannerCreateValidator = [
  body("titleText").trim().isLength({ min: 1 }).withMessage("Judul banner wajib diisi"),
  body("priceNormal").isInt({ min: 0 }).withMessage("Harga normal wajib diisi"),
  body("pricePromo").isInt({ min: 0 }).withMessage("Harga promo wajib diisi"),
  body("ctaText").if(whenCtaOn).trim().isLength({ min: 1 }).withMessage("Teks tombol CTA wajib diisi"),
  body("ctaLink").if(whenCtaOn).trim().isLength({ min: 1 }).withMessage("Link tombol CTA wajib diisi"),
  ...optionalFields,
];

const bannerUpdateValidator = [
  body("titleText").optional({ checkFalsy: true }).trim().isLength({ min: 1 }),
  body("priceNormal").optional({ checkFalsy: true }).isInt({ min: 0 }),
  body("pricePromo").optional({ checkFalsy: true }).isInt({ min: 0 }),
  body("ctaText").if(whenCtaOn).optional({ checkFalsy: true }).trim().isLength({ min: 1 }),
  body("ctaLink").if(whenCtaOn).optional({ checkFalsy: true }).trim().isLength({ min: 1 }),
  ...optionalFields,
];


/**
 * Body: { orderedIds: string[] } — SEMUA id dalam urutan akhir (hasil drag & drop).
 * Di sini hanya cek bentuk + keunikan; cek id milik tabel & kelengkapan dilakukan
 * atomik di database (fungsi reorder_*), supaya tidak ada race antara cek dan update.
 */
const bannerReorderValidator = [
  body("orderedIds").isArray({ min: 1, max: 500 }).withMessage("Daftar urutan wajib berupa array (maks. 500 item)"),
  body("orderedIds.*").isUUID().withMessage("Id pada daftar urutan tidak valid"),
  body("orderedIds").custom((ids) => !Array.isArray(ids) || new Set(ids).size === ids.length).withMessage("Daftar urutan berisi id ganda"),
];

module.exports = { bannerCreateValidator, bannerUpdateValidator, bannerReorderValidator, HEADINGS, WEIGHTS, SIZES };

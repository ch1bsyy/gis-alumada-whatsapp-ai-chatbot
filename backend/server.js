require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { createClient } = require("@supabase/supabase-js");
const swaggerUi = require("swagger-ui-express");
const swaggerJsdoc = require("swagger-jsdoc");

const app = express();
app.use(cors());
app.use(express.json());

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
);

const swaggerSpec = swaggerJsdoc({
  definition: {
    openapi: "3.0.0",
    info: {
      title: "API Chatbot - Alumada Artha Prima",
      version: "1.0.0",
      description:
        "REST API Panduan SOP & FAQ Guard Information System (GIS), Basic App (HR), TUK Website, serta Company Profile (Alumada, BSW, ISS, SKS) untuk n8n AI Agent",
    },
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: "apiKey",
          in: "header",
          name: "X-Api-Key",
        },
      },
    },
    security: [{ ApiKeyAuth: [] }],
  },
  apis: ["./server.js", "./routes/*.js"],
});

app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

const verifyApiKey = (req, res, next) => {
  const apiKey = req.header("X-Api-Key");
  if (!apiKey || apiKey !== process.env.API_SECRET_KEY) {
    return res
      .status(401)
      .json({ success: false, message: "Unauthorized: X-Api-Key tidak valid" });
  }
  next();
};

// Chats API
const chatRoutes = require("./routes/chats")(supabase);
app.use("/api/chats", chatRoutes);

app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

/* GIS KNOWLEDGE BASE */
/**
 * @swagger
 * /api/gis/search:
 *   get:
 *     summary: Cari Panduan SOP & FAQ GIS (Digunakan oleh n8n AI Agent Tool)
 *     tags: [GIS Knowledge]
 *     parameters:
 *       - in: query
 *         name: q
 *         required: true
 *         schema:
 *           type: string
 *         description: Kata kunci pertanyaan/panduan
 *       - in: query
 *         name: role
 *         required: false
 *         schema:
 *           type: string
 *         description: Filter role opsional (Personil, Danru, Koordinator, Klien, Admin)
 *     responses:
 *       200:
 *         description: Daftar panduan lengkap yang relevan (maksimal 2 blok)
 */
app.get("/api/gis/search", verifyApiKey, async (req, res) => {
  const q = (req.query.q || "").trim();
  const role = (req.query.role || "").trim() || null;

  if (!q) return res.json({ found: false, data: [] });

  const { data, error } = await supabase.rpc("search_gis_knowledge", {
    kata_kunci: q,
    filter_role: role,
  });

  if (error)
    return res.status(500).json({ found: false, error: error.message });

  res.json({
    found: data && data.length > 0,
    data: data || [],
  });
});

/**
 * @swagger
 * /api/gis:
 *   get:
 *     summary: Ambil seluruh daftar Panduan & FAQ GIS
 *     tags: [GIS Knowledge]
 *     responses:
 *       200:
 *         description: Daftar semua dokumen panduan dan FAQ GIS
 */
app.get("/api/gis", verifyApiKey, async (req, res) => {
  const { data, error } = await supabase
    .from("gis_knowledge")
    .select("*")
    .order("id", { ascending: true });

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, data });
});

/**
 * @swagger
 * /api/gis:
 *   post:
 *     summary: Tambah Panduan SOP atau FAQ GIS baru
 *     tags: [GIS Knowledge]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, content, keywords]
 *             properties:
 *               role:
 *                 type: string
 *               doc_type:
 *                 type: string
 *               title:
 *                 type: string
 *               content:
 *                 type: string
 *               keywords:
 *                 type: string
 *     responses:
 *       201:
 *         description: Data GIS berhasil ditambahkan
 */
app.post("/api/gis", verifyApiKey, async (req, res) => {
  const { role, doc_type, title, content, keywords } = req.body;
  if (!title || !content) {
    return res
      .status(400)
      .json({ success: false, message: "title dan content wajib diisi" });
  }

  const { data, error } = await supabase
    .from("gis_knowledge")
    .insert([
      {
        role: role || "Semua",
        doc_type: doc_type || "SOP",
        title,
        content,
        keywords: keywords || "",
      },
    ])
    .select();

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.status(201).json({ success: true, data: data[0] });
});

/**
 * @swagger
 * /api/gis/{id}:
 *   put:
 *     summary: Ubah data Panduan/FAQ GIS berdasarkan ID
 *     tags: [GIS Knowledge]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               role:
 *                 type: string
 *               doc_type:
 *                 type: string
 *               title:
 *                 type: string
 *               content:
 *                 type: string
 *               keywords:
 *                 type: string
 *               is_active:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Data GIS berhasil diperbarui
 */
app.put("/api/gis/:id", verifyApiKey, async (req, res) => {
  const { id } = req.params;
  const { role, doc_type, title, content, keywords, is_active } = req.body;

  const { data, error } = await supabase
    .from("gis_knowledge")
    .update({
      role,
      doc_type,
      title,
      content,
      keywords,
      is_active,
      updated_at: new Date(),
    })
    .eq("id", id)
    .select();

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, data: data[0] });
});

/**
 * @swagger
 * /api/gis/{id}:
 *   delete:
 *     summary: Hapus data Panduan/FAQ GIS berdasarkan ID
 *     tags: [GIS Knowledge]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Data GIS berhasil dihapus
 */
app.delete("/api/gis/:id", verifyApiKey, async (req, res) => {
  const { id } = req.params;
  const { error } = await supabase.from("gis_knowledge").delete().eq("id", id);

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, message: "Data GIS berhasil dihapus" });
});

/* BASIC KNOWLEDGE BASE */
/**
 * @swagger
 * /api/basic-app/search:
 *   get:
 *     summary: Cari Panduan SOP & FAQ Basic App (Digunakan oleh n8n AI Agent Tool)
 *     tags: [Basic App Knowledge]
 *     parameters:
 *       - in: query
 *         name: q
 *         required: true
 *         schema:
 *           type: string
 *         description: Kata kunci pertanyaan/panduan Basic App (misal lamar lowongan, k1 k6, import karyawan, nik gagal login)
 *       - in: query
 *         name: role
 *         required: false
 *         schema:
 *           type: string
 *         description: Opsional filter role (Pelamar, Personil, HRD)
 *     responses:
 *       200:
 *         description: Daftar panduan Basic App yang relevan (maksimal 2 blok)
 */
app.get("/api/basic-app/search", verifyApiKey, async (req, res) => {
  const q = (req.query.q || "").trim();
  const role = (req.query.role || "").trim() || null;

  if (!q) return res.json({ found: false, data: [] });

  const { data, error } = await supabase.rpc("search_basic_knowledge", {
    kata_kunci: q,
    filter_role: role,
  });

  if (error)
    return res.status(500).json({ found: false, error: error.message });

  res.json({
    found: data && data.length > 0,
    data: data || [],
  });
});

/**
 * @swagger
 * /api/basic-app:
 *   get:
 *     summary: Ambil seluruh daftar Panduan & FAQ Basic App (Untuk Dashboard Admin)
 *     tags: [Basic App Knowledge]
 *     responses:
 *       200:
 *         description: Daftar semua dokumen panduan dan FAQ Basic App
 */
app.get("/api/basic-app", verifyApiKey, async (req, res) => {
  const { data, error } = await supabase
    .from("basic_knowledge")
    .select("*")
    .order("id", { ascending: true });

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, data });
});

/**
 * @swagger
 * /api/basic-app:
 *   post:
 *     summary: Tambah Panduan SOP atau FAQ Basic App baru
 *     tags: [Basic App Knowledge]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, content, keywords]
 *             properties:
 *               role:
 *                 type: string
 *                 example: Pelamar
 *               doc_type:
 *                 type: string
 *                 example: SOP
 *               title:
 *                 type: string
 *               content:
 *                 type: string
 *               keywords:
 *                 type: string
 *     responses:
 *       201:
 *         description: Data Basic App berhasil ditambahkan
 */
app.post("/api/basic-app", verifyApiKey, async (req, res) => {
  const { role, doc_type, title, content, keywords } = req.body;
  if (!title || !content) {
    return res
      .status(400)
      .json({ success: false, message: "title dan content wajib diisi" });
  }

  const { data, error } = await supabase
    .from("basic_knowledge")
    .insert([
      {
        role: role || "Semua",
        doc_type: doc_type || "SOP",
        title,
        content,
        keywords: keywords || "",
      },
    ])
    .select();

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.status(201).json({ success: true, data: data[0] });
});

/**
 * @swagger
 * /api/basic-app/{id}:
 *   put:
 *     summary: Ubah data Panduan/FAQ Basic App berdasarkan ID
 *     tags: [Basic App Knowledge]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               role:
 *                 type: string
 *               doc_type:
 *                 type: string
 *               title:
 *                 type: string
 *               content:
 *                 type: string
 *               keywords:
 *                 type: string
 *               is_active:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Data Basic App berhasil diperbarui
 */
app.put("/api/basic-app/:id", verifyApiKey, async (req, res) => {
  const { id } = req.params;
  const { role, doc_type, title, content, keywords, is_active } = req.body;

  const { data, error } = await supabase
    .from("basic_knowledge")
    .update({
      role,
      doc_type,
      title,
      content,
      keywords,
      is_active,
      updated_at: new Date(),
    })
    .eq("id", id)
    .select();

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, data: data[0] });
});
/**
 * @swagger
 * /api/basic-app/{id}:
 *   delete:
 *     summary: Hapus data Panduan/FAQ Basic App berdasarkan ID
 *     tags: [Basic App Knowledge]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Data Basic App berhasil dihapus
 */
app.delete("/api/basic-app/:id", verifyApiKey, async (req, res) => {
  const { id } = req.params;
  const { error } = await supabase
    .from("basic_knowledge")
    .delete()
    .eq("id", id);

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, message: "Data Basic App berhasil dihapus" });
});

/* COMPANY PROFILE KNOWLEDGE BASE */
/**
 * @swagger
 * /api/company/search:
 *   get:
 *     summary: Cari FAQ Company Profile (Digunakan oleh n8n AI Agent Tool)
 *     tags: [Company Knowledge]
 *     parameters:
 *       - in: query
 *         name: q
 *         required: true
 *         schema:
 *           type: string
 *         description: Kata kunci pertanyaan pengunjung (misal layanan, legalitas iso, cara kerja sama, rekrutmen)
 *       - in: query
 *         name: company
 *         required: false
 *         schema:
 *           type: string
 *         description: Filter kode perusahaan (alumada, bsw, iss, sks)
 *     responses:
 *       200:
 *         description: Daftar FAQ Company Profile yang relevan (maksimal 2 blok)
 */
app.get("/api/company/search", verifyApiKey, async (req, res) => {
  const q = (req.query.q || "").trim();
  const company = (req.query.company || "").trim().toLowerCase() || null;

  if (!q) return res.json({ found: false, data: [] });

  const { data, error } = await supabase.rpc("search_company_knowledge", {
    kata_kunci: q,
    filter_company: company,
  });

  if (error)
    return res.status(500).json({ found: false, error: error.message });

  res.json({
    found: data && data.length > 0,
    data: data || [],
  });
});

/**
 * @swagger
 * /api/company:
 *   get:
 *     summary: Ambil seluruh daftar FAQ Company Profile (Untuk Dashboard Admin)
 *     tags: [Company Knowledge]
 *     responses:
 *       200:
 *         description: Daftar semua dokumen FAQ Company Profile (Alumada, BSW, ISS, SKS, dan All)
 */
app.get("/api/company", verifyApiKey, async (req, res) => {
  const { data, error } = await supabase
    .from("company_knowledge")
    .select("*")
    .order("id", { ascending: true });

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, data });
});

/**
 * @swagger
 * /api/company:
 *   post:
 *     summary: Tambah data FAQ Company Profile baru
 *     tags: [Company Knowledge]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, content, keywords]
 *             properties:
 *               company:
 *                 type: string
 *                 example: bsw
 *                 description: Kode perusahaan (all, alumada, bsw, iss, sks)
 *               doc_type:
 *                 type: string
 *                 example: FAQ
 *               title:
 *                 type: string
 *                 example: Apa saja layanan sertifikasi di BSW?
 *               content:
 *                 type: string
 *                 example: PT Bhara Satya Waspada menyediakan layanan Uji Kompetensi Sertifikasi BNSP untuk tenaga pengamanan.
 *               keywords:
 *                 type: string
 *                 example: sertifikasi bnsp uji kompetensi bsw
 *     responses:
 *       201:
 *         description: Data Company Profile berhasil ditambahkan
 */
app.post("/api/company", verifyApiKey, async (req, res) => {
  const { company, doc_type, title, content, keywords } = req.body;
  if (!title || !content) {
    return res
      .status(400)
      .json({ success: false, message: "title dan content wajib diisi" });
  }

  const { data, error } = await supabase
    .from("company_knowledge")
    .insert([
      {
        company: (company || "all").toLowerCase(),
        doc_type: doc_type || "FAQ",
        title,
        content,
        keywords: keywords || "",
      },
    ])
    .select();

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.status(201).json({ success: true, data: data[0] });
});

/**
 * @swagger
 * /api/company/{id}:
 *   put:
 *     summary: Ubah data FAQ Company Profile berdasarkan ID
 *     tags: [Company Knowledge]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               company:
 *                 type: string
 *                 example: iss
 *               doc_type:
 *                 type: string
 *                 example: FAQ
 *               title:
 *                 type: string
 *               content:
 *                 type: string
 *               keywords:
 *                 type: string
 *               is_active:
 *                 type: boolean
 *                 example: true
 *     responses:
 *       200:
 *         description: Data Company Profile berhasil diperbarui
 */
app.put("/api/company/:id", verifyApiKey, async (req, res) => {
  const { id } = req.params;
  const { company, doc_type, title, content, keywords, is_active } = req.body;

  const { data, error } = await supabase
    .from("company_knowledge")
    .update({
      company: company ? company.toLowerCase() : undefined,
      doc_type,
      title,
      content,
      keywords,
      is_active,
      updated_at: new Date(),
    })
    .eq("id", id)
    .select();

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, data: data[0] });
});

/**
 * @swagger
 * /api/company/{id}:
 *   delete:
 *     summary: Hapus data FAQ Company Profile berdasarkan ID
 *     tags: [Company Knowledge]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Data Company Profile berhasil dihapus
 */
app.delete("/api/company/:id", verifyApiKey, async (req, res) => {
  const { id } = req.params;
  const { error } = await supabase
    .from("company_knowledge")
    .delete()
    .eq("id", id);

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, message: "Data Company Profile berhasil dihapus" });
});

/* LSP KNOWLEDGE BASE */
/**
 * @swagger
 * /api/lsp/search:
 *   get:
 *     summary: Cari Konsep, SOP & FAQ Sistem LSP / TUK (Digunakan oleh n8n AI Agent Tool)
 *     tags: [LSP Knowledge]
 *     parameters:
 *       - in: query
 *         name: q
 *         required: true
 *         schema:
 *           type: string
 *         description: Kata kunci pertanyaan/panduan LSP (misal login, tuk, profil asesor, apl01)
 *       - in: query
 *         name: role
 *         required: false
 *         schema:
 *           type: string
 *         description: Filter role opsional (Admin, Asesi, Asesor, Validator, Manager Sertifikasi, Semua)
 *     responses:
 *       200:
 *         description: Daftar panduan LSP yang relevan (maksimal 2 blok)
 */
app.get("/api/lsp/search", verifyApiKey, async (req, res) => {
  const q = (req.query.q || "").trim();
  const role = (req.query.role || "").trim() || null;

  if (!q) return res.json({ found: false, data: [] });

  const { data, error } = await supabase.rpc("search_lsp_knowledge", {
    kata_kunci: q,
    filter_role: role,
  });

  if (error)
    return res.status(500).json({ found: false, error: error.message });

  res.json({
    found: data && data.length > 0,
    data: data || [],
  });
});

/**
 * @swagger
 * /api/lsp:
 *   get:
 *     summary: Ambil seluruh daftar Konsep, SOP & FAQ LSP (Untuk Dashboard Admin)
 *     tags: [LSP Knowledge]
 *     responses:
 *       200:
 *         description: Daftar semua dokumen panduan dan FAQ LSP
 */
app.get("/api/lsp", verifyApiKey, async (req, res) => {
  const { data, error } = await supabase
    .from("lsp_knowledge")
    .select("*")
    .order("id", { ascending: true });

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, data });
});

/**
 * @swagger
 * /api/lsp:
 *   post:
 *     summary: Tambah Konsep, SOP, atau FAQ LSP baru
 *     tags: [LSP Knowledge]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, content, keywords]
 *             properties:
 *               role:
 *                 type: string
 *                 example: Admin
 *               doc_type:
 *                 type: string
 *                 example: SOP
 *               title:
 *                 type: string
 *               content:
 *                 type: string
 *               keywords:
 *                 type: string
 *     responses:
 *       201:
 *         description: Data LSP berhasil ditambahkan
 */
app.post("/api/lsp", verifyApiKey, async (req, res) => {
  const { role, doc_type, title, content, keywords } = req.body;
  if (!title || !content) {
    return res
      .status(400)
      .json({ success: false, message: "title dan content wajib diisi" });
  }

  const { data, error } = await supabase
    .from("lsp_knowledge")
    .insert([
      {
        role: role || "Semua",
        doc_type: doc_type || "SOP",
        title,
        content,
        keywords: keywords || "",
      },
    ])
    .select();

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.status(201).json({ success: true, data: data[0] });
});

/**
 * @swagger
 * /api/lsp/{id}:
 *   put:
 *     summary: Ubah data Panduan/FAQ LSP berdasarkan ID
 *     tags: [LSP Knowledge]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               role:
 *                 type: string
 *               doc_type:
 *                 type: string
 *               title:
 *                 type: string
 *               content:
 *                 type: string
 *               keywords:
 *                 type: string
 *               is_active:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Data LSP berhasil diperbarui
 */
app.put("/api/lsp/:id", verifyApiKey, async (req, res) => {
  const { id } = req.params;
  const { role, doc_type, title, content, keywords, is_active } = req.body;

  const { data, error } = await supabase
    .from("lsp_knowledge")
    .update({
      role,
      doc_type,
      title,
      content,
      keywords,
      is_active,
      updated_at: new Date(),
    })
    .eq("id", id)
    .select();

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, data: data[0] });
});

/**
 * @swagger
 * /api/lsp/{id}:
 *   delete:
 *     summary: Hapus data Panduan/FAQ LSP berdasarkan ID
 *     tags: [LSP Knowledge]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Data LSP berhasil dihapus
 */
app.delete("/api/lsp/:id", verifyApiKey, async (req, res) => {
  const { id } = req.params;
  const { error } = await supabase.from("lsp_knowledge").delete().eq("id", id);

  if (error)
    return res.status(500).json({ success: false, error: error.message });
  res.json({ success: true, message: "Data LSP berhasil dihapus" });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`Backend GIS berjalan di port ${PORT}`);
});

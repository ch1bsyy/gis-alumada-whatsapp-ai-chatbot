const express = require("express");
const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: Chats & Escalation
 *   description: Manajemen sesi percakapan, penukaran LID ke nomor WA, anti-loop WAHA, limitasi web widget, dan eskalasi Admin
 */

module.exports = (supabase) => {
  const WAHA_BASE_URL = (
    process.env.WAHA_BASE_URL || "http://waha:3000"
  ).replace(/\/$/, "");
  const WAHA_API_KEY = process.env.WAHA_API_KEY || "";
  const DEFAULT_WAHA_SESSION = process.env.WAHA_SESSION || "default";

  // Change LID to phone number
  async function resolvePhoneNumberFromWaha(
    chatId,
    sessionName = DEFAULT_WAHA_SESSION,
    senderPn = "",
  ) {
    if (!chatId) return "";

    if (chatId.endsWith("@c.us") || chatId.endsWith("@s.whatsapp.net")) {
      return chatId.replace(/@.*/, "").replace(/\D/g, "");
    }

    if (
      senderPn &&
      (senderPn.includes("@c.us") || senderPn.includes("@s.whatsapp.net"))
    ) {
      return senderPn.replace(/@.*/, "").replace(/\D/g, "");
    }

    // 3. If @lid format
    if (chatId.endsWith("@lid")) {
      const headers = { Accept: "application/json" };
      if (WAHA_API_KEY) {
        headers["X-Api-Key"] = WAHA_API_KEY;
      }

      const candidates = [
        encodeURIComponent(chatId),
        encodeURIComponent(chatId.replace("@lid", "")),
      ];

      for (const lidParam of candidates) {
        try {
          const url = `${WAHA_BASE_URL}/api/${encodeURIComponent(sessionName)}/lids/${lidParam}`;
          const resp = await fetch(url, {
            method: "GET",
            headers,
            signal: AbortSignal.timeout(4000),
          });

          if (resp.ok) {
            const data = await resp.json();
            const rawPn = data?.pn || data?.phoneNumber || "";
            if (rawPn) {
              return String(rawPn).replace(/@.*/, "").replace(/\D/g, "");
            }
          }
        } catch (err) {
          console.warn(`Gagal lookup LID (${lidParam}) ke WAHA:`, err.message);
        }
      }
    }

    return "";
  }

  function getMaxWebReplies(channel, source, role) {
    if (channel !== "web") return 0;
    if (source === "company_profile") return 3;
    if (source === "web_tuk" && (!role || role.trim() === "")) return 3;
    return 0; // basic_app_hr, web_patrol_gis, and web_tuk after login = unlimited
  }

  /**
   * @swagger
   * /api/chats/incoming:
   *   post:
   *     summary: Gatekeeper pesan masuk (lookup LID ke nomor WA, cek status bot/admin, anti-loop WAHA, #selesai, dan limit web 3x)
   *     tags: [Chats & Escalation]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - chatId
   *               - message
   *             properties:
   *               chatId:
   *                 type: string
   *                 example: 149283746501928@lid
   *               wahaSession:
   *                 type: string
   *                 example: default
   *               senderPn:
   *                 type: string
   *                 nullable: true
   *                 example: 6281234567890@c.us
   *               channel:
   *                 type: string
   *                 enum: [whatsapp, web]
   *                 example: whatsapp
   *               source:
   *                 type: string
   *                 example: WhatsApp
   *               company:
   *                 type: string
   *                 example: alumada
   *               role:
   *                 type: string
   *                 example: ""
   *               message:
   *                 type: string
   *                 example: Halo, mau tanya layanan pengamanan BSW
   *               fromMe:
   *                 type: boolean
   *                 example: false
   *               waMessageId:
   *                 type: string
   *                 nullable: true
   *                 example: false_149283746501928@lid_3EB0123456789
   *     responses:
   *       200:
   *         description: Keputusan routing untuk n8n (proceed_bot, ignore, limit_reached, atau resolve_by_admin)
   */
  router.post("/incoming", async (req, res) => {
    try {
      const {
        chatId,
        wahaSession = DEFAULT_WAHA_SESSION,
        senderPn = "",
        channel = "whatsapp",
        source = "WhatsApp",
        company = "alumada",
        role = "",
        message = "",
        fromMe = false,
        waMessageId = null,
      } = req.body;

      if (!chatId || !message || typeof message !== "string") {
        return res.json({ action: "ignore", reason: "invalid_payload" });
      }

      if (
        chatId.endsWith("@g.us") ||
        chatId.endsWith("@broadcast") ||
        chatId.endsWith("@newsletter")
      ) {
        return res.json({ action: "ignore", reason: "non_private_chat" });
      }

      const cleanMsg = message.trim();
      if (!cleanMsg) {
        return res.json({ action: "ignore", reason: "empty_message" });
      }

      // Get Chat Session
      let { data: session } = await supabase
        .from("chat_sessions")
        .select("*")
        .eq("chat_id", chatId)
        .maybeSingle();

      let resolvedPhone = session?.phone_number || "";
      if (channel === "whatsapp" && !resolvedPhone) {
        resolvedPhone = await resolvePhoneNumberFromWaha(
          chatId,
          wahaSession,
          senderPn,
        );
      }

      if (!session) {
        const { data: newSession, error: insertErr } = await supabase
          .from("chat_sessions")
          .insert({
            chat_id: chatId,
            channel,
            source,
            company,
            role: role || "",
            phone_number: resolvedPhone,
            status: "bot",
            ai_reply_count: 0,
            last_message: cleanMsg,
          })
          .select()
          .single();

        if (insertErr) throw insertErr;
        session = newSession;
      }

      // BRANCH A: MESSAGE FROM ADMIN (fromMe === true)
      if (fromMe === true || fromMe === "true") {
        if (waMessageId) {
          const { data: byId } = await supabase
            .from("chat_messages")
            .select("id")
            .eq("wa_message_id", waMessageId)
            .maybeSingle();

          if (byId) {
            return res.json({ action: "ignore", reason: "bot_echo_by_id" });
          }
        }

        const twentySecsAgo = new Date(Date.now() - 20000).toISOString();
        const { data: recentBotMsgs } = await supabase
          .from("chat_messages")
          .select("id, content, wa_message_id")
          .eq("chat_id", chatId)
          .eq("sender_type", "bot")
          .gte("created_at", twentySecsAgo)
          .order("created_at", { ascending: false })
          .limit(3);

        const matchedEcho = (recentBotMsgs || []).find(
          (m) => m.content.trim() === cleanMsg,
        );

        if (matchedEcho) {
          if (waMessageId && !matchedEcho.wa_message_id) {
            await supabase
              .from("chat_messages")
              .update({ wa_message_id: waMessageId })
              .eq("id", matchedEcho.id);
          }
          return res.json({ action: "ignore", reason: "bot_echo_by_content" });
        }

        // Instruction #selesai
        if (cleanMsg.toLowerCase() === "#selesai") {
          await supabase
            .from("chat_sessions")
            .update({
              status: "bot",
              phone_number: resolvedPhone || session.phone_number,
              escalation_reason: null,
              updated_at: new Date().toISOString(),
            })
            .eq("chat_id", chatId);

          await supabase.from("chat_messages").insert({
            chat_id: chatId,
            sender_type: "admin",
            content: "[Admin menutup sesi manual via #selesai]",
            wa_message_id: waMessageId,
          });

          return res.json({
            action: "resolve_by_admin",
            closingText:
              "Sesi bantuan dengan Admin telah selesai. Silakan ketik pertanyaan kembali jika membutuhkan bantuan asisten virtual kami.",
          });
        }

        // Admin answer manually to user -> change status to 'admin'
        await supabase
          .from("chat_sessions")
          .update({
            status: "admin",
            phone_number: resolvedPhone || session.phone_number,
            escalation_reason:
              session.escalation_reason ||
              "Admin membalas langsung via WhatsApp Web",
            escalated_at: session.escalated_at || new Date().toISOString(),
            last_message: cleanMsg,
            updated_at: new Date().toISOString(),
          })
          .eq("chat_id", chatId);

        await supabase.from("chat_messages").insert({
          chat_id: chatId,
          sender_type: "admin",
          content: cleanMsg,
          wa_message_id: waMessageId,
        });

        return res.json({ action: "ignore", reason: "admin_manual_takeover" });
      }

      // BRANCH B: MESSAGE FROM USER
      const updatedRole =
        role && role.trim() !== "" ? role.trim() : session.role;
      const finalPhone = resolvedPhone || session.phone_number;

      await supabase
        .from("chat_sessions")
        .update({
          source: source || session.source,
          company: company || session.company,
          role: updatedRole,
          phone_number: finalPhone,
          last_message: cleanMsg,
          updated_at: new Date().toISOString(),
        })
        .eq("chat_id", chatId);

      await supabase.from("chat_messages").insert({
        chat_id: chatId,
        sender_type: "user",
        content: cleanMsg,
        wa_message_id: waMessageId,
      });

      if (session.status === "admin") {
        return res.json({ action: "ignore", reason: "session_in_admin_mode" });
      }

      const maxReplies = getMaxWebReplies(
        channel,
        source || session.source,
        updatedRole,
      );
      if (maxReplies > 0 && session.ai_reply_count >= maxReplies) {
        return res.json({
          action: "limit_reached",
          aiReplyCount: session.ai_reply_count,
          maxReplies,
          replyText:
            "Batas konsultasi otomatis di website telah tercapai. Silakan klik tombol di bawah untuk terhubung langsung dengan tim Admin kami melalui WhatsApp.",
        });
      }

      return res.json({
        action: "proceed_bot",
        session: {
          chat_id: chatId,
          phone_number: finalPhone,
          channel,
          source: source || session.source,
          company: company || session.company,
          role: updatedRole,
          ai_reply_count: session.ai_reply_count,
        },
      });
    } catch (err) {
      console.error("Error /api/chats/incoming:", err);
      return res.status(500).json({ error: err.message });
    }
  });

  /**
   * @swagger
   * /api/chats/outgoing:
   *   post:
   *     summary: Memproses output AI Agent (hapus tag [ESKALASI_ADMIN], ubah status ke admin jika eskalasi, simpan riwayat)
   *     tags: [Chats & Escalation]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - chatId
   *               - aiOutput
   *             properties:
   *               chatId:
   *                 type: string
   *                 example: 149283746501928@lid
   *               aiOutput:
   *                 type: string
   *                 example: Baik kak, pesan sudah diteruskan ke tim terkait. [ESKALASI_ADMIN]
   *               userQuestion:
   *                 type: string
   *                 example: Cek status sertifikat BNSP atas nama Budi
   *     responses:
   *       200:
   *         description: Teks bersih siap kirim beserta status eskalasi
   */
  router.post("/outgoing", async (req, res) => {
    try {
      const { chatId, aiOutput = "", userQuestion = "" } = req.body;
      if (!chatId) return res.status(400).json({ error: "chatId wajib diisi" });

      const escalationTag = "[ESKALASI_ADMIN]";
      const isEscalated = aiOutput.includes(escalationTag);
      const cleanText = aiOutput.replace(/\[ESKALASI_ADMIN\]/g, "").trim();

      const { data: session } = await supabase
        .from("chat_sessions")
        .select("ai_reply_count")
        .eq("chat_id", chatId)
        .maybeSingle();

      const nextCount = (session?.ai_reply_count || 0) + 1;

      const updatePayload = {
        ai_reply_count: nextCount,
        last_message: cleanText,
        updated_at: new Date().toISOString(),
      };

      if (isEscalated) {
        updatePayload.status = "admin";
        updatePayload.escalation_reason = userQuestion
          ? `Eskalasi AI: "${userQuestion.slice(0, 120)}"`
          : "Membutuhkan bantuan Admin";
        updatePayload.escalated_at = new Date().toISOString();
      }

      await supabase
        .from("chat_sessions")
        .update(updatePayload)
        .eq("chat_id", chatId);

      const { data: savedMsg } = await supabase
        .from("chat_messages")
        .insert({
          chat_id: chatId,
          sender_type: "bot",
          content: cleanText,
        })
        .select("id")
        .single();

      return res.json({
        cleanText,
        isEscalated,
        aiReplyCount: nextCount,
        messageDbId: savedMsg?.id || null,
      });
    } catch (err) {
      console.error("Error /api/chats/outgoing:", err);
      return res.status(500).json({ error: err.message });
    }
  });

  /**
   * @swagger
   * /api/chats/register-wa-id:
   *   post:
   *     summary: Menyimpan wa_message_id balasan bot dari WAHA untuk mencegah infinite loop
   *     tags: [Chats & Escalation]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - messageDbId
   *               - waMessageId
   *             properties:
   *               messageDbId:
   *                 type: integer
   *                 example: 15
   *               waMessageId:
   *                 type: string
   *                 example: true_149283746501928@lid_3EB0987654321
   *     responses:
   *       200:
   *         description: ID pesan WA berhasil ditautkan
   */
  router.post("/register-wa-id", async (req, res) => {
    try {
      const { messageDbId, waMessageId } = req.body;
      if (messageDbId && waMessageId) {
        await supabase
          .from("chat_messages")
          .update({ wa_message_id: waMessageId })
          .eq("id", messageDbId);
      }
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  /**
   * @swagger
   * /api/chats/sessions:
   *   get:
   *     summary: Ambil daftar sesi percakapan (filter status=admin untuk antrean bantuan dashboard)
   *     tags: [Chats & Escalation]
   *     parameters:
   *       - in: query
   *         name: status
   *         schema:
   *           type: string
   *           enum: [bot, admin]
   *         required: false
   *         description: Filter status sesi (isi 'admin' untuk daftar antrean eskalasi)
   *     responses:
   *       200:
   *         description: Daftar sesi chat terurut dari pembaruan terbaru
   */
  router.get("/sessions", async (req, res) => {
    try {
      const { status } = req.query;
      let query = supabase
        .from("chat_sessions")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(100);

      if (status) {
        query = query.eq("status", status);
      }

      const { data, error } = await query;
      if (error) throw error;
      return res.json(data);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  /**
   * @swagger
   * /api/chats/sessions/{chatId}/messages:
   *   get:
   *     summary: Ambil riwayat lengkap pesan dalam satu sesi percakapan
   *     tags: [Chats & Escalation]
   *     parameters:
   *       - in: path
   *         name: chatId
   *         required: true
   *         schema:
   *           type: string
   *         example: 149283746501928@lid
   *     responses:
   *       200:
   *         description: Daftar pesan (user, bot, admin) berurutan dari awal
   */
  router.get("/sessions/:chatId/messages", async (req, res) => {
    try {
      const chatId = decodeURIComponent(req.params.chatId);
      const { data, error } = await supabase
        .from("chat_messages")
        .select("*")
        .eq("chat_id", chatId)
        .order("created_at", { ascending: true });

      if (error) throw error;
      return res.json(data);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  /**
   * @swagger
   * /api/chats/sessions/{chatId}/resolve:
   *   post:
   *     summary: Tandai sesi selesai dari Dashboard Admin dan kembalikan kendali ke bot
   *     tags: [Chats & Escalation]
   *     parameters:
   *       - in: path
   *         name: chatId
   *         required: true
   *         schema:
   *           type: string
   *         example: 149283746501928@lid
   *     responses:
   *       200:
   *         description: Status sesi berhasil dikembalikan ke bot
   */
  router.post("/sessions/:chatId/resolve", async (req, res) => {
    try {
      const chatId = decodeURIComponent(req.params.chatId);
      const { error } = await supabase
        .from("chat_sessions")
        .update({
          status: "bot",
          escalation_reason: null,
          updated_at: new Date().toISOString(),
        })
        .eq("chat_id", chatId);

      if (error) throw error;
      return res.json({ success: true, chat_id: chatId, status: "bot" });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  return router;
};

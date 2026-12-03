// 누적 기록 첨부 파일 — Netlify Blobs("ich-files")에 저장
//   POST /.netlify/functions/files            업로드 (x-admin-token 필요)
//        body: { name, type, data(base64), private(bool) }  → { ok, file: { id, name, type, size } }
//   GET  /.netlify/functions/files?id=...     내려받기 (비공개 파일은 x-admin-token 필요)
//   DELETE /.netlify/functions/files?id=...   삭제 (x-admin-token 필요)
// 함수 요청·응답 크기 제한(6MB) 때문에 파일 하나는 4MB까지 받습니다.

const TOKEN = String(process.env.NOTE_ADMIN_TOKEN || "").trim();
const MAX = 4 * 1024 * 1024;

const json = (b, s = 200) => ({
  statusCode: s,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  body: JSON.stringify(b),
});
const header = (event, k) => {
  const h = event.headers || {};
  return String(h[k] || h[k.toLowerCase()] || "").trim();
};
const safeName = (s) => String(s || "file").replace(/[\u0000-\u001F\\/:*?"<>|]/g, "_").trim().slice(0, 150) || "file";
const safeType = (s) => (/^[\w.+-]+\/[\w.+-]+$/.test(String(s || "")) ? String(s) : "application/octet-stream");

exports.handler = async function (event) {
  let store;
  try {
    const blobs = require("@netlify/blobs");
    if (blobs.connectLambda) blobs.connectLambda(event);
    store = blobs.getStore("ich-files");
  } catch (e) {
    return json({ ok: false, error: "Netlify Blobs를 쓸 수 없습니다." }, 500);
  }
  const admin = !!TOKEN && header(event, "x-admin-token") === TOKEN;
  const id = String((event.queryStringParameters || {}).id || "");

  if (event.httpMethod === "GET") {
    if (!/^[a-z0-9]{6,40}$/.test(id)) return json({ ok: false, error: "파일 id가 없습니다." }, 400);
    const r = await store.getWithMetadata(id, { type: "arrayBuffer" });
    if (!r || !r.data) return json({ ok: false, error: "파일이 없습니다." }, 404);
    const m = r.metadata || {};
    if (m.private && !admin) return json({ ok: false, error: "비공개 파일입니다. 관리 토큰이 필요합니다." }, 401);
    const name = safeName(m.name);
    const inline = /^(image\/|application\/pdf|text\/plain)/.test(m.type || "");
    return {
      statusCode: 200,
      headers: {
        "Content-Type": safeType(m.type),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": m.private ? "no-store" : "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
      body: Buffer.from(r.data).toString("base64"),
      isBase64Encoded: true,
    };
  }

  if (!TOKEN) return json({ ok: false, error: "NOTE_ADMIN_TOKEN 환경변수가 없어 쓰기가 꺼져 있습니다." }, 403);
  if (!admin) return json({ ok: false, error: `관리 토큰이 맞지 않습니다. (입력 ${header(event, "x-admin-token").length}자 / 서버 ${TOKEN.length}자)` }, 401);

  if (event.httpMethod === "POST") {
    let b;
    try { b = JSON.parse(event.body || "{}"); } catch (e) { return json({ ok: false, error: "JSON 형식 오류" }, 400); }
    const buf = Buffer.from(String(b.data || ""), "base64");
    if (!buf.length) return json({ ok: false, error: "빈 파일입니다." }, 400);
    if (buf.length > MAX) return json({ ok: false, error: "파일이 4MB보다 큽니다." }, 413);
    const file = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      name: safeName(b.name),
      type: safeType(b.type),
      size: buf.length,
    };
    await store.set(file.id, buf, { metadata: { name: file.name, type: file.type, size: file.size, private: !!b.private } });
    return json({ ok: true, file });
  }

  if (event.httpMethod === "DELETE") {
    if (!/^[a-z0-9]{6,40}$/.test(id)) return json({ ok: false, error: "파일 id가 없습니다." }, 400);
    await store.delete(id);
    return json({ ok: true });
  }
  return json({ ok: false, error: "허용되지 않는 메서드" }, 405);
};

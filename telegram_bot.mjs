import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.join(__dirname, ".env");
const INBOX_PATH = path.join(__dirname, "telegram_inbox.md");
const CAB_MJS = "C:\\Users\\Admin\\.connect-ai\\connect-ai-browser\\0.7.0\\bin\\cab.mjs";

function loadEnv() {
  if (!fs.existsSync(ENV_PATH)) {
    throw new Error(".env 파일이 없습니다.");
  }
  const env = {};
  for (const line of fs.readFileSync(ENV_PATH, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx > 0) env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return env;
}

const env = loadEnv();
const TOKEN = env.TELEGRAM_BOT_TOKEN;
const ALLOWED_CHAT_ID = env.TELEGRAM_CHAT_ID;

if (!TOKEN || !ALLOWED_CHAT_ID) {
  console.error("[오류] .env에 TELEGRAM_BOT_TOKEN 및 TELEGRAM_CHAT_ID가 필요합니다.");
  process.exit(1);
}

async function tg(method, body = null) {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`Telegram ${method} 오류: ${data.description}`);
  return data.result;
}

async function sendText(chatId, text) {
  const chunks = [];
  for (let i = 0; i < text.length; i += 3800) {
    chunks.push(text.slice(i, i + 3800));
  }
  for (const chunk of chunks) {
    await tg("sendMessage", { chat_id: chatId, text: chunk });
  }
}

async function runCabStatus() {
  try {
    const { stdout } = await execFileAsync("node", [CAB_MJS, "status"], { timeout: 10000 });
    return stdout.trim();
  } catch (e) {
    return `ELDO 상태 확인 실패: ${e.message}`;
  }
}

function runCabNodeScript(scriptSource) {
  return new Promise((resolve, reject) => {
    const child = spawn("node", [CAB_MJS, "nodejs"], {
      env: { ...process.env, CAB_AGENT: "oliveyoung-tg", CAB_SHOW: "0" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.stderr.on("data", (d) => (err += d.toString("utf8")));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("ELDO 실행 시간 초과(45초)"));
    }, 45000);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out.trim());
      else reject(new Error(err.trim() || `종료 코드 ${code}`));
    });
    child.stdin.write(scriptSource, "utf8");
    child.stdin.end();
  });
}

async function searchQoo10(keyword) {
  const kwJson = JSON.stringify(keyword);
  const script = `
const task = await taskSpace("tg-qoo10-search");
const page = task.page("p1");
const kw = ${kwJson};
await page.goto("https://www.qoo10.jp/s/?keyword=" + encodeURIComponent(kw));
await page.waitForLoadState();
await page.waitForTimeout(2000);
const items = await page.evaluate(() => {
  const list = [];
  const cards = document.querySelectorAll("div.item, li[id^='item_'], tr[goodscode]");
  for (const el of cards) {
    const a = el.querySelector("a.tt, a[href*='/item/']");
    const title = a?.textContent?.trim();
    const href = a?.href;
    const priceEl = el.querySelector(".prc strong, .prc, strong");
    const price = priceEl?.textContent?.trim() || "";
    if (title && href) {
      list.push({ title: title.slice(0, 55), price, href });
    }
    if (list.length >= 5) break;
  }
  return list;
});
console.log(JSON.stringify(items));
await task.finish({ keep: [] });
`;
  const raw = await runCabNodeScript(script);
  const items = JSON.parse(raw || "[]");
  if (items.length === 0) {
    return `큐텐재팬에서 "${keyword}" 검색 결과를 찾지 못했습니다.`;
  }
  const lines = [`🔍 큐텐재팬 "${keyword}" 상위 ${items.length}개 실측:`];
  items.forEach((it, idx) => {
    lines.push(`${idx + 1}. ${it.title}\n   가격: ${it.price || "확인 불가"}\n   ${it.href}`);
  });
  return lines.join("\n\n");
}

function appendInbox(text) {
  const now = new Date().toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
  const header = fs.existsSync(INBOX_PATH) ? "" : "# 텔레그램 수신 메모함\n\n";
  fs.appendFileSync(INBOX_PATH, `${header}- [${now}] ${text}\n`, "utf8");
}

async function handleCommand(chatId, text) {
  const trimmed = text.trim();
  if (trimmed === "/start" || trimmed === "/help" || trimmed === "도움말") {
    await sendText(
      chatId,
      [
        "🤖 올리브영→일본 큐텐재팬 쌍방 봇 명령어",
        "",
        "1) /status (또는 상태) — 사무실 PC & ELDO 실행 상태 확인",
        "2) /price 키워드 — ELDO 브라우저로 큐텐재팬 실시간 상위 5개 가격 조회 (예: /price ニキビパッチ)",
        "3) /report (또는 요약) — 핵심 전략 & 다음 할 일 요약",
        "4) 일반 텍스트 /memo 내용 — 사무실 PC(telegram_inbox.md)에 메모 저장",
      ].join("\n")
    );
    return;
  }

  if (trimmed === "/status" || trimmed === "상태" || trimmed === "/eldo") {
    const status = await runCabStatus();
    const now = new Date().toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
    await sendText(chatId, `🖥️ 사무실 PC 정상 가동 중 (${now})\n\n${status}`);
    return;
  }

  if (trimmed === "/report" || trimmed === "요약") {
    await sendText(
      chatId,
      [
        "📌 현재 핵심 전략 요약",
        "- 진입: 큐텐재팬(고정비 0원) + QXPRESS/KSE 한국 직배송",
        "- 타겟 품목: 공식몰 회피 → 니치 소품(패치·브러시·퍼프) / 인디 신상품 / 묶음 세트(3,000~4,500엔)",
        "- 세무: 일반과세자 + 적격증빙 + 간이수출신고로 부가세 영세율 조기환급",
        "- Notion 페이지에 STEP 1~4 체크리스트 저장 완료",
      ].join("\n")
    );
    return;
  }

  if (trimmed.startsWith("/price ")) {
    const kw = trimmed.slice(7).trim();
    if (!kw) {
      await sendText(chatId, "검색어를 입력해 주세요. 예: /price オリーブヤング");
      return;
    }
    await sendText(chatId, `⏳ ELDO 브라우저로 큐텐재팬 "${kw}" 조회 중...`);
    try {
      const result = await searchQoo10(kw);
      await sendText(chatId, result);
    } catch (e) {
      await sendText(chatId, `❌ 조회 오류: ${e.message}`);
    }
    return;
  }

  const memoText = trimmed.startsWith("/memo ") ? trimmed.slice(6).trim() : trimmed;
  appendInbox(memoText);
  await sendText(chatId, `📝 사무실 PC에 저장 완료했습니다:\n"${memoText}"\n\n(명령어 목록은 /help 입력)`);
}

async function pollLoop() {
  let offset = 0;
  try {
    const recent = await tg("getUpdates", { limit: 1, timeout: 0 });
    if (recent.length > 0) offset = recent[recent.length - 1].update_id + 1;
  } catch {}

  await sendText(ALLOWED_CHAT_ID, "🟢 사무실 PC 텔레그램 쌍방통신이 켜졌습니다! /help 를 입력해 보세요.");
  console.log(`[시작] 허용된 CHAT_ID(${ALLOWED_CHAT_ID})만 응답합니다.`);

  while (true) {
    try {
      const updates = await tg("getUpdates", { offset, timeout: 25 });
      for (const up of updates) {
        offset = up.update_id + 1;
        const msg = up.message;
        if (!msg || !msg.text) continue;
        const chatId = String(msg.chat.id);
        if (chatId !== ALLOWED_CHAT_ID) {
          console.log(`[차단] 미등록 chat_id(${chatId}) 무시`);
          continue;
        }
        console.log(`[수신] ${msg.text}`);
        await handleCommand(chatId, msg.text);
      }
    } catch (err) {
      console.error(`[폴링 오류] ${err.message}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

pollLoop();

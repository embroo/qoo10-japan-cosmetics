import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.join(__dirname, ".env");

function loadEnv() {
  if (!fs.existsSync(ENV_PATH)) {
    throw new Error(`.env 파일이 없습니다. .env.example을 복사해 .env를 만들고 TELEGRAM_BOT_TOKEN을 입력해 주세요.`);
  }
  const lines = fs.readFileSync(ENV_PATH, "utf8").split(/\r?\n/);
  const env = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx > 0) {
      env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
    }
  }
  return env;
}

async function getChatId(token) {
  const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
  const data = await res.json();
  if (!data.ok) throw new Error(`Telegram API 오류: ${data.description || "unknown"}`);
  const updates = data.result || [];
  if (updates.length === 0) {
    throw new Error("봇에게 먼저 텔레그램에서 /start 또는 아무 메시지나 1번 보내신 뒤 다시 실행해 주세요.");
  }
  const last = updates[updates.length - 1];
  const chatId = last.message?.chat?.id || last.channel_post?.chat?.id;
  if (!chatId) throw new Error("최근 메시지에서 chat_id를 찾지 못했습니다.");
  return String(chatId);
}

async function sendMessage(token, chatId, text) {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text })
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`전송 실패: ${data.description || "unknown"}`);
  return data.result.message_id;
}

async function main() {
  const args = process.argv.slice(2);
  const env = loadEnv();
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error(".env 파일에 TELEGRAM_BOT_TOKEN 값이 비어 있습니다.");
  }

  let chatId = env.TELEGRAM_CHAT_ID;
  if (args.includes("--find-chat-id") || !chatId) {
    chatId = await getChatId(token);
    console.log(`확인된 TELEGRAM_CHAT_ID: ${chatId}`);
    if (!env.TELEGRAM_CHAT_ID) {
      const updated = fs.readFileSync(ENV_PATH, "utf8").replace(/^TELEGRAM_CHAT_ID=.*$/m, `TELEGRAM_CHAT_ID=${chatId}`);
      fs.writeFileSync(ENV_PATH, updated, "utf8");
      console.log(".env 파일에 TELEGRAM_CHAT_ID를 자동 저장했습니다.");
    }
    if (args.includes("--find-chat-id")) return;
  }

  const msg = args.filter(a => !a.startsWith("--")).join(" ") || "[올리브영→큐텐재팬] 텔레그램 알림 연동 테스트가 정상 작동합니다!";
  const msgId = await sendMessage(token, chatId, msg);
  console.log(`텔레그램 전송 완료 (message_id: ${msgId})`);
}

main().catch(err => {
  console.error(`[오류] ${err.message}`);
  process.exit(1);
});

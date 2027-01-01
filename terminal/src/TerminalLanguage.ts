export type TerminalLanguage = "en" | "zh";
export const systemLanguage = (): TerminalLanguage =>
  Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith("zh")
    ? "zh"
    : "en";

const chinese: Record<string, string> = {
  "Choose English or 中文 (en / zh).": "请输入 English、中文、en 或 zh。",
  "Type your reply…": "输入内容…",
  "Session ID (Tab to choose):": "会话 ID（按 Tab 选择）：",
  "Enter a session ID from /session list.":
    "请输入 /session list 中的会话 ID。",
  "Backend address:": "后端地址：",
  "Choose en or zh.": "请输入 en 或 zh。",
  "Backend address": "后端地址",
  Language: "语言",
  "VETO / New session": "VETO / 新建会话",
  Workspace: "工作目录",
  "Agent configuration": "Agent 配置",
  Plugins: "插件",
  "No Agent configuration exists. Create one in Web settings first.":
    "暂无 Agent 配置，请先在 Web 设置中创建。",
  "No active plugins available.": "暂无可用插件。",
  "Creating...": "正在创建…",
  "Loading configurations...": "正在加载配置…",
  "Copy failed. Selection kept.": "复制失败，已保留选区。",
  "Connecting...": "正在连接…",
  Disconnected: "未连接",
  Connected: "已连接",
  Ready: "就绪",
  "Ready · /help for commands": "就绪",
  "Working…": "处理中…",
  "Cancellation requested…": "正在取消…",
  guest: "未登录",
  "Ask Veto, or type /help": "输入消息，或输入 /help",
  "Enter send · Tab complete · ↑↓ history · Ctrl+D exit":
    "Enter 发送 · Tab 补全 · ↑↓ 历史 · Ctrl+D 退出",
  "Enter send · Tab complete · ↑↓ history · Ctrl+C cancel · F1 help":
    "Enter 发送 · Tab 补全 · ↑↓ 历史 · Ctrl+C 取消 · F1 帮助",
  "Enter confirm · Ctrl+C cancel · Ctrl+D exit":
    "Enter 确认 · Ctrl+C 取消 · Ctrl+D 退出",
  "R reconnect · S server · L language · Ctrl+D exit":
    "R 连接 · S 地址 · L 语言 · Ctrl+D 退出",
  "Ctrl+D exit": "Ctrl+D 退出",
  "Tab switch · Space toggle · Ctrl+S create · Esc back":
    "Tab 切换 · 空格勾选 · Ctrl+S 创建 · Esc 返回",
  "Use a backend HTTP(S) origin without credentials, query or path.":
    "请输入 HTTP(S) 服务地址，不要包含账号、查询参数或路径。",
  "Remote backends require HTTPS.": "远程后端必须使用 HTTPS。",
  "Invalid URL": "地址格式不正确。",
  "Sign in with R before creating a session.": "请先按 R 登录，再创建会话。",
  "Password:": "密码：",
  "Choose a password (at least 8 characters):": "设置密码（至少 8 个字符）：",
  "Username:": "用户名：",
  "Sign in to": "登录",
  "Create the first account on": "创建首个账号",
  "Finish or cancel the current operation before creating a session.":
    "请先完成或取消当前操作，再创建会话。",
};

/** Translate interface text only; backend responses and model content remain untouched. */
export const translator =
  (language: TerminalLanguage = "en") =>
  (text: string): string =>
    language === "zh" ? (chinese[text] ?? text) : text;

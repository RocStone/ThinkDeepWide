import type { SubscriptionLocale } from "./email-origin";

export interface UserEmailMessage {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const map: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[character];
  });
}

function safeLink(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TypeError("Email links must use HTTP or HTTPS");
  }
  return escapeHtml(value);
}

function paragraph(text: string): string {
  return `<p style="margin:0 0 20px;line-height:1.7;">${escapeHtml(text)}</p>`;
}

function actionButton(url: string, label: string): string {
  return `<p style="margin:28px 0;"><a href="${safeLink(url)}" style="display:inline-block;background:#172b26;color:#ffffff;text-decoration:none;padding:14px 22px;border-radius:8px;font-weight:600;line-height:1.4;">${escapeHtml(label)}</a></p>`;
}

function linkFallback(language: SubscriptionLocale, url: string): string {
  const label =
    language === "zh"
      ? "如果按钮无法打开，请复制以下链接到浏览器："
      : "If the button does not open, copy this link into your browser:";
  return `<p style="margin:0 0 20px;font-size:13px;color:#52625c;line-height:1.7;">${escapeHtml(label)}<br /><a href="${safeLink(url)}" style="color:#285c4b;word-break:break-all;">${escapeHtml(url)}</a></p>`;
}

function shell(
  language: SubscriptionLocale,
  title: string,
  preview: string,
  body: string,
  footer: string,
): string {
  return `<!DOCTYPE html>
<html lang="${language === "zh" ? "zh-CN" : "en"}" dir="ltr">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f4f6f3;color:#22352d;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
<div style="display:none;font-size:1px;line-height:1px;color:#f4f6f3;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f3;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dfe6df;border-radius:12px;"><tr><td style="padding:32px 28px;">
<p style="margin:0 0 28px;font-size:16px;font-weight:700;letter-spacing:0.2px;">ThinkDeepWide</p>
<h1 style="margin:0 0 24px;font-size:24px;line-height:1.4;font-weight:650;">${escapeHtml(title)}</h1>
${body}
<div style="margin-top:28px;padding-top:20px;border-top:1px solid #e5eae5;color:#52625c;font-size:13px;line-height:1.7;">${footer}</div>
</td></tr></table>
</td></tr></table>
</body></html>`;
}

export function renderSubscriptionConfirmation(
  language: SubscriptionLocale,
  input: { confirmUrl: string; unsubscribeUrl: string },
): UserEmailMessage {
  const zh = language === "zh";
  const subject = zh
    ? "确认订阅 ThinkDeepWide 版本与安全更新"
    : "Confirm ThinkDeepWide release & security updates";
  const title = zh
    ? "确认订阅版本与安全更新"
    : "Confirm release & security updates";
  const introduction = zh
    ? "你请求订阅可选的 ThinkDeepWide 新版本发布与安全更新邮件。请打开下面的链接并点击确认按钮："
    : "You requested optional ThinkDeepWide release and security update emails. Open the link below and click Confirm:";
  const details = zh
    ? "此链接 24 小时内有效。确认后仅用于接收发版与安全提醒，不会创建账号，也不影响直接下载开源软件。"
    : "This link expires in 24 hours. Confirming only joins the optional release and security alert list—it never creates an account.";
  const ignore = zh
    ? "如果不是你本人发起的请求，请直接忽略这封邮件；未经确认不会向你发信。"
    : "If you did not request this, ignore this email. Unconfirmed addresses will not receive updates.";
  const button = zh ? "打开确认页面" : "Open confirmation page";
  const optOut = zh ? "一键退订" : "Unsubscribe";
  return {
    subject,
    text: `${introduction}\n\n${input.confirmUrl}\n\n${details}\n\n${ignore}\n\n${optOut}:\n${input.unsubscribeUrl}`,
    html: shell(
      language,
      title,
      zh
        ? "请在 24 小时内确认你的版本与安全更新订阅。"
        : "Confirm your release and security email updates within 24 hours.",
      `${paragraph(introduction)}${actionButton(input.confirmUrl, button)}${paragraph(details)}${linkFallback(language, input.confirmUrl)}`,
      `${escapeHtml(ignore)}<br /><a href="${safeLink(input.unsubscribeUrl)}" style="color:#285c4b;">${escapeHtml(optOut)}</a>`,
    ),
  };
}

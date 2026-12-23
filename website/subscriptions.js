const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const copy = {
  en: {
    sending: "Sending request…",
    checkEmail:
      "If that address can receive updates, check your inbox for a confirmation link. It expires in 24 hours.",
    invalidEmail: "Enter a valid email address.",
    invalidRequest: "Please check your submission and try again.",
    consentRequired: "Check the box to confirm you want release and security update emails.",
    rateLimited: "Too many requests. Please try again later.",
    failed: "Unable to complete the request right now. Please try again later.",
    unavailable:
      "Email subscriptions are not configured on this deployment. You can always download directly from GitHub Releases.",
    confirmTitle: "Confirm release & security updates",
    confirmPrompt:
      "Click the button below to confirm subscribing this address to optional ThinkDeepWide release and security notices.",
    confirmButton: "Confirm subscription",
    confirming: "Confirming…",
    confirmed: "Subscription confirmed. You can unsubscribe anytime from any email.",
    unsubscribeTitle: "Unsubscribe from release & security updates",
    unsubscribePrompt:
      "Click the button below to stop receiving ThinkDeepWide release and security update emails.",
    unsubscribeButton: "Confirm unsubscribe",
    unsubscribing: "Unsubscribing…",
    unsubscribed: "You have been unsubscribed from release and security update emails.",
    invalidTitle: "This link is unavailable",
    invalid:
      "Use the complete link from your original email, or contact support@thinkdeepwide.com.",
  },
  zh: {
    sending: "正在提交…",
    checkEmail:
      "如果该邮箱可以接收邮件，请查收确认链接（24 小时内有效）。",
    invalidEmail: "请输入有效的邮箱地址。",
    invalidRequest: "请检查填写内容后重试。",
    consentRequired: "请先勾选同意接收版本发布与安全更新邮件。",
    rateLimited: "请求过于频繁，请稍后重试。",
    failed: "暂时无法完成请求，请稍后重试。",
    unavailable:
      "当前部署未启用邮件订阅服务。你无需订阅，也可以直接从 GitHub Releases 下载。",
    confirmTitle: "确认订阅版本与安全更新",
    confirmPrompt:
      "点击下方按钮，确认订阅可选的 ThinkDeepWide 新版本发布与安全更新邮件。",
    confirmButton: "确认订阅",
    confirming: "正在确认…",
    confirmed: "订阅已确认。之后每封邮件均支持一键退订。",
    unsubscribeTitle: "退订版本与安全更新邮件",
    unsubscribePrompt:
      "点击下方按钮后，该邮箱将不再接收 ThinkDeepWide 新版本发布与安全更新邮件。",
    unsubscribeButton: "确认退订",
    unsubscribing: "正在退订…",
    unsubscribed: "你已退订版本发布与安全更新邮件。",
    invalidTitle: "这条邮件链接不可用",
    invalid: "请使用原邮件中的完整链接，或联系 support@thinkdeepwide.com。",
  },
};

export function normalizeSubscriptionOrigin(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  const isLocalHttp =
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (url.protocol !== "https:" && !isLocalHttp) return null;
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password)
    return null;
  return url.origin;
}

export function readSubscriptionOrigin(documentObject = document) {
  const win = documentObject?.defaultView ?? globalThis;
  const fromWindow = normalizeSubscriptionOrigin(win?.TDW_SUBSCRIPTION_API_ORIGIN);
  if (fromWindow) return fromWindow;
  const meta = documentObject?.querySelector?.('meta[name="tdw-subscription-api-origin"]');
  return normalizeSubscriptionOrigin(meta?.getAttribute?.("content") ?? meta?.content ?? "");
}

export function readSubscriptionHash(hash) {
  if (typeof hash !== "string" || !hash.startsWith("#")) return null;
  const params = new URLSearchParams(hash.slice(1));
  const confirms = params.getAll("subscribe-confirm");
  const unsubscribes = params.getAll("subscribe-unsubscribe");
  if (confirms.length > 1 || unsubscribes.length > 1 || confirms.length + unsubscribes.length !== 1)
    return null;
  if (confirms.length === 1 && tokenPattern.test(confirms[0]))
    return { kind: "confirm", token: confirms[0] };
  if (unsubscribes.length === 1 && tokenPattern.test(unsubscribes[0]))
    return { kind: "unsubscribe", token: unsubscribes[0] };
  return null;
}

export function hasSubscriptionHash(hash) {
  if (typeof hash !== "string" || !hash.startsWith("#")) return false;
  const params = new URLSearchParams(hash.slice(1));
  return params.has("subscribe-confirm") || params.has("subscribe-unsubscribe");
}

export function clearSubscriptionHash(locationObject, historyObject) {
  const url = new URL(locationObject.href);
  url.hash = "";
  historyObject.replaceState(null, "", url);
}

export function buildSubscriptionPayload({ email, locale, consent, website = "" }) {
  return {
    email: String(email ?? "").trim().toLowerCase(),
    locale: locale === "zh" ? "zh" : "en",
    consent: consent === true,
    website: String(website ?? ""),
  };
}

export async function postSubscriptionJson(fetcher, origin, path, body) {
  const endpoint = new URL(path, `${origin}/`).href;
  const response = await fetcher(endpoint, {
    method: "POST",
    mode: "cors",
    credentials: "omit",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  let result = null;
  try {
    result = await response.json();
  } catch {
    result = null;
  }
  return { response, result };
}

export function submitSubscriptionRequest(fetcher, origin, input) {
  return postSubscriptionJson(
    fetcher,
    origin,
    "/api/subscriptions",
    buildSubscriptionPayload(input),
  );
}

export function submitSubscriptionToken(fetcher, origin, kind, token) {
  if (kind !== "confirm" && kind !== "unsubscribe")
    throw new Error("Unsupported subscription action");
  const path =
    kind === "confirm"
      ? "/api/subscriptions/confirm"
      : "/api/subscriptions/unsubscribe";
  return postSubscriptionJson(fetcher, origin, path, { token });
}

export function mountSubscriptions({
  documentObject = document,
  locationObject = location,
  historyObject = history,
  fetcher = fetch,
  apiOrigin = readSubscriptionOrigin(documentObject),
} = {}) {
  const section = documentObject.querySelector("#subscription-section");
  const form = documentObject.querySelector("#subscription-form");
  const action = documentObject.querySelector("#subscription-action");
  const language = documentObject.documentElement.lang.startsWith("zh") ? "zh" : "en";
  const words = copy[language];
  const origin = normalizeSubscriptionOrigin(apiOrigin);

  // Gracefully hide the entire signup module on pure static deployments.
  if (section) section.hidden = !origin;

  let tokenAction = readSubscriptionHash(locationObject.hash);
  const showAction = hasSubscriptionHash(locationObject.hash);
  let kind = tokenAction?.kind ?? "invalid";
  let pendingAction = false;
  let completeAction = false;
  let actionFeedback = null;

  const renderAction = () => {
    if (!action) return;
    const title = action.querySelector("[data-subscription-action-title]");
    const message = action.querySelector("[data-subscription-action-message]");
    const button = action.querySelector("button");
    const status = action.querySelector("[data-subscription-action-status]");
    action.hidden = !showAction;
    if (!showAction) return;
    if (!origin) {
      title.textContent = words.invalidTitle;
      message.textContent = words.unavailable;
      button.hidden = true;
      status.hidden = true;
      return;
    }
    title.textContent =
      kind === "confirm"
        ? words.confirmTitle
        : kind === "unsubscribe"
          ? words.unsubscribeTitle
          : words.invalidTitle;
    message.textContent =
      kind === "confirm"
        ? words.confirmPrompt
        : kind === "unsubscribe"
          ? words.unsubscribePrompt
          : words.invalid;
    button.hidden = kind === "invalid" || completeAction;
    button.disabled = pendingAction;
    button.textContent =
      kind === "confirm"
        ? pendingAction
          ? words.confirming
          : words.confirmButton
        : pendingAction
          ? words.unsubscribing
          : words.unsubscribeButton;
    status.hidden = !actionFeedback;
    status.textContent = actionFeedback ? words[actionFeedback] : "";
    status.dataset.state = completeAction ? "success" : "error";
  };

  if (showAction && action) {
    clearSubscriptionHash(locationObject, historyObject);
    if (kind === "invalid" || !origin) tokenAction = null;
    renderAction();
    const reduceMotion = documentObject.defaultView?.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    action.scrollIntoView?.({
      block: "center",
      behavior: reduceMotion ? "auto" : "smooth",
    });
    const focusTarget =
      kind !== "invalid" && origin
        ? action.querySelector("button")
        : action.querySelector("[data-subscription-action-title]");
    focusTarget?.focus?.({ preventScroll: true });

    action.querySelector("button")?.addEventListener("click", async () => {
      if (!origin || !tokenAction || pendingAction || completeAction) return;
      pendingAction = true;
      actionFeedback = null;
      renderAction();
      try {
        const { response, result } = await submitSubscriptionToken(
          fetcher,
          origin,
          tokenAction.kind,
          tokenAction.token,
        );
        const expected =
          tokenAction.kind === "confirm" ? "subscribed" : "unsubscribed";
        if (response.ok && result?.status === expected) {
          completeAction = true;
          tokenAction = null;
          actionFeedback =
            expected === "subscribed" ? "confirmed" : "unsubscribed";
        } else if (response.status === 400 || response.status === 410) {
          tokenAction = null;
          kind = "invalid";
        } else if (response.status === 429) {
          actionFeedback = "rateLimited";
        } else {
          actionFeedback = "failed";
        }
      } catch {
        actionFeedback = "failed";
      } finally {
        pendingAction = false;
        renderAction();
      }
    });
  }

  if (origin && form) {
    const emailInput = form.querySelector('input[name="email"]');
    const consentInput = form.querySelector('input[name="consent"]');
    const honeypotInput = form.querySelector('input[name="website"]');
    const submitButton = form.querySelector('button[type="submit"]');
    const status = form.querySelector("[data-subscription-status]");
    const defaultButtonLabel = submitButton?.textContent ?? "";
    let submitting = false;

    const showStatus = (message, state) => {
      if (!status) return;
      status.hidden = !message;
      status.textContent = message;
      status.dataset.state = state;
    };

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitting) return;
      const email = String(emailInput?.value ?? "").trim().toLowerCase();
      if (!emailPattern.test(email) || email.length > 320) {
        showStatus(words.invalidEmail, "error");
        emailInput?.focus?.();
        return;
      }
      if (!consentInput?.checked) {
        showStatus(words.consentRequired, "error");
        consentInput?.focus?.();
        return;
      }
      submitting = true;
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = words.sending;
      }
      showStatus("", "");
      try {
        const { response, result } = await submitSubscriptionRequest(
          fetcher,
          origin,
          {
            email,
            locale: language,
            consent: true,
            website: honeypotInput?.value ?? "",
          },
        );
        if (response.ok && result?.status === "check_email") {
          showStatus(words.checkEmail, "success");
          form.reset();
        } else if (response.status === 429) {
          showStatus(words.rateLimited, "error");
        } else if (response.status === 400) {
          showStatus(words.invalidRequest, "error");
        } else {
          showStatus(words.failed, "error");
        }
      } catch {
        showStatus(words.failed, "error");
      } finally {
        submitting = false;
        if (submitButton) {
          submitButton.disabled = false;
          submitButton.textContent = defaultButtonLabel;
        }
      }
    });
  }

  return {
    getActionFragment: () =>
      tokenAction && !pendingAction && !completeAction
        ? `#subscribe-${tokenAction.kind}=${tokenAction.token}`
        : "",
  };
}

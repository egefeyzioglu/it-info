type InfoItem = {
  label: string;
  value: string;
  sensitive?: boolean;
  tone?: "ok" | "warn" | "muted";
};

type InfoSection = {
  title: string;
  description: string;
  items: InfoItem[];
};

type IpDetails = {
  ip?: string;
  version?: string;
  isp?: string;
  org?: string;
  asn?: string;
  city?: string;
  region?: string;
  country?: string;
  timezone?: string;
  source?: string;
};

const initialized = new WeakSet<Element>();

document.title = "IT Info";

function valueOrUnknown(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "Unknown";
  }

  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }

  return String(value);
}

function yesNo(value: boolean): string {
  return value ? "Yes" : "No";
}

function isUnavailableText(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "" || normalized === "unknown" || normalized === "unavailable" || normalized === "unsupported";
}

function isUnavailableItem(item: InfoItem): boolean {
  return isUnavailableText(item.value);
}

function joinKnown(values: unknown[], separator = ", "): string {
  const known = values.map(valueOrUnknown).filter((value) => !isUnavailableText(value));
  return known.length > 0 ? known.join(separator) : "Unknown";
}

function compactList(entries: Array<[string, unknown]>): string {
  const known = entries
    .map(([label, value]) => [label, valueOrUnknown(value)] as const)
    .filter(([, value]) => !isUnavailableText(value));

  if (known.length === 0) {
    return "Unknown";
  }

  return known.map(([label, value]) => `${label}: ${value}`).join("; ");
}

function escapeHtml(value: unknown): string {
  return valueOrUnknown(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function bytesToSize(bytes: number | undefined): string {
  if (!bytes || !Number.isFinite(bytes)) {
    return "Unknown";
  }

  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = bytes;
  let unit = 0;

  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }

  return `${size.toFixed(size >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function parseBrowser(userAgent: string): string {
  const rules: Array<[RegExp, string]> = [
    [/Edg\/([\d.]+)/, "Microsoft Edge"],
    [/OPR\/([\d.]+)/, "Opera"],
    [/Firefox\/([\d.]+)/, "Firefox"],
    [/CriOS\/([\d.]+)/, "Chrome on iOS"],
    [/Chrome\/([\d.]+)/, "Chrome"],
    [/Version\/([\d.]+).*Safari/, "Safari"],
    [/MSIE ([\d.]+)/, "Internet Explorer"],
    [/Trident\/.*rv:([\d.]+)/, "Internet Explorer"]
  ];

  for (const [pattern, name] of rules) {
    const match = userAgent.match(pattern);
    if (match?.[1]) {
      return `${name} ${match[1]}`;
    }
  }

  return "Unknown";
}

function parseOs(userAgent: string, platform: string): string {
  const ua = userAgent.toLowerCase();
  const platformText = platform.toLowerCase();
  const androidVersion = userAgent.match(/Android\s+([\d.]+)/)?.[1];
  const iosVersion = userAgent.match(/(?:iPhone OS|CPU OS)\s+([\d_]+)/)?.[1];
  const macVersion = userAgent.match(/Mac OS X\s+([\d_]+)/)?.[1];

  if (ua.includes("windows nt 10.0")) return "Windows 10 or 11";
  if (ua.includes("windows nt 6.3")) return "Windows 8.1";
  if (ua.includes("windows nt 6.2")) return "Windows 8";
  if (ua.includes("windows nt 6.1")) return "Windows 7";
  if (ua.includes("android")) return `Android${androidVersion ? " " + androidVersion : ""}`;
  if (ua.includes("iphone os") || ua.includes("cpu os")) return `iOS${iosVersion ? " " + iosVersion.replace(/_/g, ".") : ""}`;
  if (ua.includes("ipad")) return "iPadOS";
  if (ua.includes("mac os x")) return `macOS${macVersion ? " " + macVersion.replace(/_/g, ".") : ""}`;
  if (ua.includes("cros")) return "ChromeOS";
  if (ua.includes("linux") || platformText.includes("linux")) return "Linux";

  return valueOrUnknown(platform);
}

function deviceType(): string {
  const points = navigator.maxTouchPoints || 0;
  const width = Math.min(window.screen.width, window.screen.height);

  if (points > 1 && width < 768) return "Phone or small tablet";
  if (points > 1) return "Touch-capable computer or tablet";
  return "Desktop or laptop";
}

function testStorage(kind: "localStorage" | "sessionStorage"): string {
  try {
    const storage = window[kind];
    const key = "__it_info_test__";
    storage.setItem(key, "1");
    storage.removeItem(key);
    return "Available";
  } catch {
    return "Blocked or unavailable";
  }
}

function getWebGlInfo(): InfoItem[] {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");

    if (!gl) {
      return [{ label: "WebGL", value: "Unavailable", tone: "warn" }];
    }

    const context = gl as WebGLRenderingContext;
    const debug = context.getExtension("WEBGL_debug_renderer_info");

    const vendor = debug ? valueOrUnknown(context.getParameter(debug.UNMASKED_VENDOR_WEBGL)) : valueOrUnknown(context.getParameter(context.VENDOR));
    const renderer = debug ? valueOrUnknown(context.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : valueOrUnknown(context.getParameter(context.RENDERER));

    return [
      { label: "WebGL", value: "Available", tone: "ok" },
      { label: "GPU", value: joinKnown([vendor, renderer], " / ") },
      { label: "Graphics versions", value: compactList([["WebGL", context.getParameter(context.VERSION)], ["GLSL", context.getParameter(context.SHADING_LANGUAGE_VERSION)]]) }
    ];
  } catch (error) {
    return [{ label: "WebGL", value: error instanceof Error ? error.message : "Unavailable", tone: "warn" }];
  }
}

async function getPermissionState(name: string): Promise<string> {
  try {
    const permissions = (navigator as Navigator & {
      permissions?: { query: (descriptor: { name: string }) => Promise<{ state: string }> };
    }).permissions;

    if (!permissions) {
      return "Unsupported";
    }

    const result = await permissions.query({ name });
    return result.state;
  } catch {
    return "Unavailable";
  }
}

async function getIpDetails(): Promise<IpDetails> {
  const endpoints = [
    {
      url: "https://ipapi.co/json/",
      read: (data: any): IpDetails => ({
        ip: data.ip,
        version: data.version,
        isp: data.org,
        org: data.org,
        asn: data.asn,
        city: data.city,
        region: data.region,
        country: data.country_name,
        timezone: data.timezone,
        source: "ipapi.co"
      })
    },
    {
      url: "https://ipwho.is/",
      read: (data: any): IpDetails => ({
        ip: data.ip,
        version: data.type,
        isp: data.connection?.isp,
        org: data.connection?.org,
        asn: data.connection?.asn ? `AS${data.connection.asn}` : undefined,
        city: data.city,
        region: data.region,
        country: data.country,
        timezone: data.timezone?.id,
        source: "ipwho.is"
      })
    },
    {
      url: "https://ipinfo.io/json",
      read: (data: any): IpDetails => ({
        ip: data.ip,
        isp: data.org,
        org: data.org,
        city: data.city,
        region: data.region,
        country: data.country,
        timezone: data.timezone,
        source: "ipinfo.io"
      })
    }
  ];

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint.url, { cache: "no-store" });
      if (!response.ok) {
        continue;
      }

      const data = await response.json();
      const details = endpoint.read(data);
      if (details.ip) {
        return details;
      }
    } catch {
      // Try the next public lookup service.
    }
  }

  return { source: "Unavailable" };
}

async function collectInfo(): Promise<InfoSection[]> {
  const nav = navigator as Navigator & {
    connection?: { effectiveType?: string; downlink?: number; rtt?: number; saveData?: boolean; type?: string };
    deviceMemory?: number;
    storage?: { estimate?: () => Promise<{ quota?: number; usage?: number }> };
    userAgentData?: {
      brands?: Array<{ brand: string; version: string }>;
      mobile?: boolean;
      platform?: string;
      getHighEntropyValues?: (keys: string[]) => Promise<Record<string, unknown>>;
    };
  };
  const userAgent = navigator.userAgent;
  const platform = nav.userAgentData?.platform || navigator.platform;
  const highEntropy = await nav.userAgentData?.getHighEntropyValues?.([
    "architecture",
    "bitness",
    "model",
    "platformVersion",
    "uaFullVersion",
    "fullVersionList"
  ]).catch(() => ({}));
  const storageEstimate = await nav.storage?.estimate?.().catch(() => undefined);
  const ip = await getIpDetails();
  const permissionNames = ["geolocation", "camera", "microphone", "notifications", "clipboard-read"];
  const permissions = await Promise.all(permissionNames.map(async (name) => ({ name, state: await getPermissionState(name) })));
  const connection = nav.connection;
  const brands = nav.userAgentData?.brands?.map((brand) => `${brand.brand} ${brand.version}`).join(", ");
  const fullBrands = Array.isArray(highEntropy?.fullVersionList)
    ? highEntropy.fullVersionList.map((brand: any) => `${brand.brand} ${brand.version}`).join(", ")
    : "";
  const now = new Date();
  const approximateLocation = joinKnown([ip.city, ip.region, ip.country]);
  const hardware = compactList([
    ["cores", navigator.hardwareConcurrency],
    ["memory", nav.deviceMemory ? `${nav.deviceMemory} GB` : undefined]
  ]);
  const architecture = compactList([
    ["architecture", highEntropy?.architecture],
    ["bitness", highEntropy?.bitness]
  ]);
  const input = compactList([
    ["touch points", navigator.maxTouchPoints],
    ["pointer", matchMedia("(pointer: fine)").matches ? "fine" : matchMedia("(pointer: coarse)").matches ? "coarse" : undefined],
    ["hover", yesNo(matchMedia("(hover: hover)").matches)]
  ]);
  const networkQuality = compactList([
    ["effective", connection?.effectiveType],
    ["downlink", connection?.downlink ? `${connection.downlink} Mbps` : undefined],
    ["RTT", connection?.rtt ? `${connection.rtt} ms` : undefined],
    ["data saver", connection?.saveData]
  ]);
  const screenDetails = compactList([
    ["screen", `${screen.width} x ${screen.height} CSS px`],
    ["physical", `${Math.round(screen.width * window.devicePixelRatio)} x ${Math.round(screen.height * window.devicePixelRatio)}`],
    ["DPR", window.devicePixelRatio]
  ]);
  const colorDetails = compactList([
    ["color depth", `${screen.colorDepth} bits`],
    ["pixel depth", `${screen.pixelDepth} bits`]
  ]);
  const visualPreferences = compactList([
    ["dark mode", yesNo(matchMedia("(prefers-color-scheme: dark)").matches)],
    ["reduced motion", yesNo(matchMedia("(prefers-reduced-motion: reduce)").matches)],
    ["reduced transparency", yesNo(matchMedia("(prefers-reduced-transparency: reduce)").matches)],
    ["high contrast", yesNo(matchMedia("(prefers-contrast: more)").matches)]
  ]);
  const localeFormat = compactList([
    ["calendar", Intl.DateTimeFormat().resolvedOptions().calendar],
    ["numbering", Intl.DateTimeFormat().resolvedOptions().numberingSystem]
  ]);
  const storageSupport = compactList([
    ["local", testStorage("localStorage")],
    ["session", testStorage("sessionStorage")],
    ["IndexedDB", "indexedDB" in window ? "Supported" : "Unsupported"]
  ]);
  const storageUse = compactList([
    ["used", bytesToSize(storageEstimate?.usage)],
    ["quota", bytesToSize(storageEstimate?.quota)]
  ]);
  const permissionSummary = compactList(permissions.map((permission) => [permission.name, permission.state]));

  return [
    {
      title: "Network",
      description: "Public internet details visible to websites and remote support tools.",
      items: [
        { label: "IP address", value: valueOrUnknown(ip.ip), sensitive: true, tone: ip.ip ? "ok" : "warn" },
        { label: "Approximate location", value: approximateLocation, sensitive: true },
        { label: "ISP", value: valueOrUnknown(ip.isp), tone: ip.isp ? undefined : "warn" },
        { label: "IP details", value: compactList([["version", ip.version], ["ASN", ip.asn], ["lookup timezone", ip.timezone]]) },
        { label: "Lookup source", value: valueOrUnknown(ip.source), tone: ip.source === "Unavailable" ? "warn" : "muted" },
        { label: "Browser online status", value: navigator.onLine ? "Online" : "Offline", tone: navigator.onLine ? "ok" : "warn" },
        { label: "Connection type", value: valueOrUnknown(connection?.type) },
        { label: "Network quality", value: networkQuality }
      ]
    },
    {
      title: "Browser",
      description: "Browser identification, privacy settings, and feature support.",
      items: [
        { label: "Best guess", value: parseBrowser(userAgent), tone: "ok" },
        { label: "Browser brands", value: valueOrUnknown(fullBrands || brands) },
        { label: "User agent", value: userAgent },
        { label: "Vendor", value: valueOrUnknown(navigator.vendor) },
        { label: "Cookies enabled", value: yesNo(navigator.cookieEnabled), tone: navigator.cookieEnabled ? "ok" : "warn" },
        { label: "Privacy signals", value: compactList([["Do Not Track", navigator.doNotTrack], ["Global Privacy Control", (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl]]) },
        {
          label: "Web features",
          value: compactList([
            ["JavaScript", "Enabled"],
            ["PDF viewer", (navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled],
            ["service workers", "serviceWorker" in navigator ? "Supported" : "Unsupported"],
            ["WebAssembly", "WebAssembly" in window ? "Supported" : "Unsupported"]
          ]),
          tone: "ok"
        }
      ]
    },
    {
      title: "Device & OS",
      description: "Operating system, hardware hints, and input capabilities.",
      items: [
        { label: "Best OS guess", value: parseOs(userAgent, platform), tone: "ok" },
        { label: "Platform", value: compactList([["platform", platform], ["version", highEntropy?.platformVersion]]) },
        { label: "Architecture", value: architecture },
        { label: "Device", value: compactList([["type", deviceType()], ["mobile hint", nav.userAgentData?.mobile], ["model", highEntropy?.model]]) },
        { label: "Hardware", value: hardware },
        { label: "Input", value: input }
      ]
    },
    {
      title: "Display",
      description: "Screen, viewport, scaling, and visual preference details.",
      items: [
        { label: "Viewport", value: `${window.innerWidth} x ${window.innerHeight} CSS px` },
        { label: "Screen", value: screenDetails },
        { label: "Available screen", value: `${screen.availWidth} x ${screen.availHeight} CSS px` },
        { label: "Color", value: colorDetails },
        { label: "Orientation", value: valueOrUnknown((screen as Screen & { orientation?: { type?: string } }).orientation?.type) },
        { label: "Visual preferences", value: visualPreferences }
      ]
    },
    {
      title: "Locale & Time",
      description: "Regional settings that often affect login, calendar, and formatting issues.",
      items: [
        { label: "Local time", value: `${now.toString()} (${now.toISOString()})` },
        { label: "Time zone", value: `${Intl.DateTimeFormat().resolvedOptions().timeZone}, UTC${-now.getTimezoneOffset() / 60 >= 0 ? "+" : ""}${-now.getTimezoneOffset() / 60}` },
        { label: "Languages", value: navigator.languages.join(", ") },
        { label: "Locale format", value: localeFormat }
      ]
    },
    {
      title: "Storage & Permissions",
      description: "Local browser storage and permission states useful for web app support.",
      items: [
        { label: "Storage support", value: storageSupport },
        { label: "Storage use", value: storageUse },
        {
          label: "Permission states",
          value: permissionSummary,
          tone: permissions.some((permission) => permission.state === "denied") ? "warn" : undefined
        }
      ]
    },
    {
      title: "Graphics",
      description: "GPU and rendering details for display, video, and performance problems.",
      items: [
        ...getWebGlInfo(),
        { label: "Canvas 2D", value: document.createElement("canvas").getContext("2d") ? "Available" : "Unavailable" },
        { label: "Media elements", value: compactList([["video", "HTMLVideoElement" in window ? "Supported" : "Unsupported"], ["audio", "HTMLAudioElement" in window ? "Supported" : "Unsupported"]]) }
      ]
    },
    {
      title: "Page",
      description: "Current page context for reproducing the session.",
      items: [
        { label: "URL", value: location.href },
        { label: "Origin", value: `${location.protocol}//${location.host}` },
        { label: "Referrer", value: valueOrUnknown(document.referrer) },
        { label: "Loaded at", value: now.toLocaleString() }
      ]
    }
  ];
}

function itemToneClass(tone: InfoItem["tone"]): string {
  if (tone === "ok") return "border-emerald-200 bg-emerald-50 text-emerald-900";
  if (tone === "warn") return "border-amber-300 bg-amber-50 text-amber-950";
  return "border-zinc-200 bg-zinc-50 text-zinc-950";
}

function renderValue(value: string | undefined, isSensitive: boolean, revealSensitive: boolean): string {
  const hidden = isSensitive && !revealSensitive;
  const classes = hidden ? "inline-block select-none blur-sm" : "";
  const title = hidden ? "Hidden by default" : "";
  const hint = hidden ? `<span class="ml-2 font-sans text-xs font-semibold text-zinc-500">hidden</span>` : "";

  return `<span class="${classes}" title="${title}">${escapeHtml(value)}</span>${hint}`;
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.setAttribute("readonly", "true");
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  document.body.appendChild(textArea);
  textArea.select();
  document.execCommand("copy");
  textArea.remove();
}

function renderSections(root: Element, sections: InfoSection[]) {
  const content = root.querySelector("[data-content]");
  const summary = root.querySelector("[data-summary]");
  const generated = root.querySelector("[data-generated]");
  const copyButton = root.querySelector("[data-copy]") as HTMLButtonElement | null;
  const unavailableButton = root.querySelector("[data-toggle-unavailable]") as HTMLButtonElement | null;
  const sensitiveButton = root.querySelector("[data-toggle-sensitive]") as HTMLButtonElement | null;

  if (!content || !summary || !generated) {
    return;
  }

  const flat = sections.flatMap((section) => section.items.map((item) => ({ section: section.title, ...item })));
  const showUnavailable = root.getAttribute("data-show-unavailable") === "true";
  const revealSensitive = root.getAttribute("data-reveal-sensitive") === "true";
  const hiddenUnavailable = flat.filter(isUnavailableItem).length;
  const visibleSections = sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => showUnavailable || !isUnavailableItem(item))
    }))
    .filter((section) => section.items.length > 0);
  const visibleItems = visibleSections.flatMap((section) => section.items);
  const sensitiveItems = flat.filter((item) => item.sensitive).length;

  generated.textContent = new Date().toLocaleString();
  const summaryItems: InfoItem[] = [
    { label: "IP", value: valueOrUnknown(sections[0]?.items.find((item) => item.label === "IP address")?.value), sensitive: true },
    { label: "ISP", value: valueOrUnknown(sections[0]?.items.find((item) => item.label === "ISP")?.value) },
    { label: "Browser", value: valueOrUnknown(sections[1]?.items.find((item) => item.label === "Best guess")?.value) },
    { label: "OS", value: valueOrUnknown(sections[2]?.items.find((item) => item.label === "Best OS guess")?.value) },
    { label: "Screen", value: valueOrUnknown(sections[3]?.items.find((item) => item.label === "Screen")?.value) },
    { label: "Visible fields", value: `${visibleItems.length} of ${flat.length}` }
  ]
    .filter((item) => showUnavailable || !isUnavailableItem(item));

  summary.innerHTML = summaryItems
    .map((item) => `
      <div class="min-w-0 border border-zinc-200 bg-white p-3">
        <dt class="text-[11px] font-semibold uppercase text-zinc-500">${escapeHtml(item.label)}</dt>
        <dd class="mt-1 break-words font-mono text-sm text-zinc-950">${renderValue(item.value, Boolean(item.sensitive), revealSensitive)}</dd>
      </div>
    `)
    .join("");

  content.innerHTML = visibleSections
    .map((section) => `
      <section class="border border-zinc-200 bg-white">
        <div class="border-b border-zinc-200 p-4 sm:p-5">
          <h2 class="text-xl font-semibold text-zinc-950">${escapeHtml(section.title)}</h2>
          <p class="mt-1 text-sm text-zinc-600">${escapeHtml(section.description)}</p>
        </div>
        <dl class="grid grid-cols-1 md:grid-cols-2">
          ${section.items
            .map((item) => `
              <div class="min-w-0 border-b border-zinc-200 p-4 md:border-r">
                <dt class="text-xs font-semibold uppercase text-zinc-500">${escapeHtml(item.label)}</dt>
                <dd class="mt-2 inline-block max-w-full break-words rounded border px-2 py-1 font-mono text-sm leading-6 ${itemToneClass(item.tone)}">${renderValue(item.value, Boolean(item.sensitive), revealSensitive)}</dd>
              </div>
            `)
            .join("")}
        </dl>
      </section>
    `)
    .join("");

  if (unavailableButton) {
    unavailableButton.disabled = hiddenUnavailable === 0;
    unavailableButton.textContent = showUnavailable ? "Hide unavailable" : `Show unavailable (${hiddenUnavailable})`;
    unavailableButton.onclick = () => {
      root.setAttribute("data-show-unavailable", showUnavailable ? "false" : "true");
      renderSections(root, sections);
    };
  }

  if (sensitiveButton) {
    sensitiveButton.disabled = sensitiveItems === 0;
    sensitiveButton.textContent = revealSensitive ? "Hide private values" : "Reveal private values";
    sensitiveButton.onclick = () => {
      root.setAttribute("data-reveal-sensitive", revealSensitive ? "false" : "true");
      renderSections(root, sections);
    };
  }

  if (copyButton) {
    copyButton.disabled = false;
    copyButton.onclick = async () => {
      const text = sections
        .map((section) => [section.title, ...section.items.map((item) => `${item.label}: ${item.value}`)].join("\n"))
        .join("\n\n");

      try {
        await copyText(text);
        copyButton.textContent = "Copied";
      } catch {
        copyButton.textContent = "Copy failed";
      } finally {
        window.setTimeout(() => {
          copyButton.textContent = "Copy report";
        }, 1600);
      }
    };
  }
}

function renderError(root: Element, error: unknown) {
  const content = root.querySelector("[data-content]");
  if (!content) {
    return;
  }

  content.innerHTML = `
    <section class="border border-amber-300 bg-amber-50 p-5 text-amber-950">
      <h2 class="text-lg font-semibold">Some information could not be collected</h2>
      <p class="mt-2 break-words font-mono text-sm">${escapeHtml(error instanceof Error ? error.message : "Unknown error")}</p>
    </section>
  `;
}

function mountInfoDashboard(root: Element | null) {
  if (!root || initialized.has(root)) {
    return;
  }

  initialized.add(root);
  void collectInfo()
    .then((sections) => renderSections(root, sections))
    .catch((error) => renderError(root, error));
}

export function App() {
  return (
    <main
      className="min-h-screen bg-zinc-50 px-4 py-5 text-zinc-950 sm:px-6 lg:px-8"
      data-reveal-sensitive="false"
      data-show-unavailable="false"
      ref={(root) => mountInfoDashboard(root)}
    >
      <section className="mx-auto max-w-7xl">
        <header className="border-b border-zinc-200 pb-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-teal-700">Troubleshooting report</p>
              <h1 className="mt-2 text-4xl font-semibold tracking-normal text-zinc-950 sm:text-5xl">IT Info</h1>
              <p className="mt-3 max-w-3xl text-base leading-7 text-zinc-600">
                A local snapshot of network, browser, operating system, display, storage, and permission details that are useful when diagnosing tech issues.
              </p>
            </div>
            <div className="flex flex-col items-start gap-2 lg:items-end">
              <div className="flex flex-wrap items-center justify-start gap-3 lg:justify-end">
                <button
                  className="cursor-pointer border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-700 disabled:cursor-not-allowed disabled:text-zinc-400"
                  data-toggle-unavailable
                  disabled
                  type="button"
                >
                  Show unavailable
                </button>
                <button
                  className="cursor-pointer border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-700 disabled:cursor-not-allowed disabled:text-zinc-400"
                  data-toggle-sensitive
                  disabled
                  type="button"
                >
                  Reveal private values
                </button>
                <button
                  className="cursor-pointer border border-teal-700 bg-white px-3 py-2 text-sm font-semibold text-teal-800 disabled:cursor-wait disabled:border-zinc-200 disabled:text-zinc-400"
                  data-copy
                  disabled
                  type="button"
                >
                  Copy report
                </button>
              </div>
            </div>
          </div>
        </header>
        <p className="mt-2 text-right font-mono text-xs text-zinc-500">Generated: <span data-generated>Collecting...</span></p>

        <dl className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" data-summary>
          <div className="border border-zinc-200 bg-white p-3">
            <dt className="text-[11px] font-semibold uppercase text-zinc-500">Status</dt>
            <dd className="mt-1 font-mono text-sm text-zinc-950">Collecting browser and network information...</dd>
          </div>
        </dl>

        <div className="mt-5 grid grid-cols-1 gap-4" data-content>
          <section className="border border-zinc-200 bg-white p-5">
            <h2 className="text-xl font-semibold text-zinc-950">Collecting</h2>
            <p className="mt-2 text-sm text-zinc-600">The report will fill in automatically.</p>
          </section>
        </div>
      </section>
    </main>
  );
}

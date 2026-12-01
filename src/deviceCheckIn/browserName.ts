/** The browser and the system it runs on, `Chrome on macOS`, out of its user agent; what it doesn't say is left out. */
export function browserName(userAgent: string): string {
  const browser = /Edg(?:A|iOS)?\//.test(userAgent) ? "Edge"
    : /OPR\//.test(userAgent) ? "Opera"
      : /(?:Firefox|FxiOS)\//.test(userAgent) ? "Firefox"
        : /(?:Chrome|CriOS)\//.test(userAgent) ? "Chrome"
          : /Version\/[\d.]+.*Safari\//.test(userAgent) ? "Safari"
            : "A browser";
  const system = /Android/.test(userAgent) ? "Android"
    : /iPhone|iPod/.test(userAgent) ? "iPhone"
      : /iPad/.test(userAgent) ? "iPad"
        : /Mac OS X|Macintosh/.test(userAgent) ? "macOS"
          : /Windows/.test(userAgent) ? "Windows"
            : /CrOS/.test(userAgent) ? "ChromeOS"
              : /Linux/.test(userAgent) ? "Linux"
                : undefined;
  return system === undefined ? browser : `${browser} on ${system}`;
}

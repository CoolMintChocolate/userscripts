import { GM, GM_registerMenuCommand } from "$";

GM_registerMenuCommand("Send to MeTube", sendToMeTube);
GM_registerMenuCommand("Configure MeTube", () => GM_config.open());

GM_config.init({
  id: "MeTubeQuickSend",
  fields: {
    Host: {
      label: "Host",
      type: "text",
      default: "",
    },
  },
});

let METUBE_URL = "";

const ONLYHAVEN_POST_PATH =
  /^\/creators\/([^/]+)\/([^/]+)\/(post)\/([^/]+)\/?$/;

interface OnlyHavenAttachment {
  kind: string;
  bytes: number;
  storageKey: string;
  originalFilename: string;
}

interface OnlyHavenPost {
  title?: string | null;
  caption?: string | null;
  attachments?: OnlyHavenAttachment[];
  creator?: { name?: string; displayName?: string };
}

interface MeTubeTarget {
  url: string;
  customNamePrefix?: string;
}

// MeTube puts the prefix in the yt-dlp output template unescaped, so drop
// path separators, template markers and control characters. The byte cap
// keeps "<prefix>.original_<id>_NA.mp4" within a file name for CJK text.
const MAX_PREFIX_CHARS = 80;
const MAX_PREFIX_BYTES = 150;

function toNamePrefix(text: string): string {
  const cleaned = text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
    .replace(/[/\\%\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+/, "")
    .trimEnd();
  const encoder = new TextEncoder();
  const chars = Array.from(cleaned);
  if (
    chars.length <= MAX_PREFIX_CHARS &&
    encoder.encode(cleaned).length <= MAX_PREFIX_BYTES
  ) {
    return cleaned;
  }
  const ellipsis = "…";
  let bytes = encoder.encode(ellipsis).length;
  let cut = "";
  for (const char of chars.slice(0, MAX_PREFIX_CHARS - 1)) {
    bytes += encoder.encode(char).length;
    if (bytes > MAX_PREFIX_BYTES) {
      break;
    }
    cut += char;
  }
  return `${cut.trimEnd()}${ellipsis}`;
}

function onlyHavenNamePrefix(
  post: OnlyHavenPost,
  video: OnlyHavenAttachment,
): string {
  const creator = post.creator?.displayName || post.creator?.name || "";
  const captionLine = (post.caption ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  const description =
    post.title?.trim() ||
    captionLine ||
    video.originalFilename.replace(/\.[^.]+$/, "");
  return toNamePrefix([creator, description].filter(Boolean).join(" - "));
}

// OnlyHaven serves the file name only through Content-Disposition, which
// yt-dlp ignores. The post URL goes in the fragment (never sent to the CDN)
// so the post-download hook can rename the file and tag the Stash scene.
// yt-dlp titles every download "original" after the CDN path, so a prefix
// gives MeTube's queue something readable.
async function resolveOnlyHavenTarget(): Promise<MeTubeTarget | null> {
  const match = ONLYHAVEN_POST_PATH.exec(document.location.pathname);
  if (!match) {
    throw new Error("Not an OnlyHaven post page");
  }
  const [, service, creatorId, kind, postId] = match;
  const response = await fetch(
    `/api/v1/${service}/user/${creatorId}/${kind}/${postId}`,
  );
  if (!response.ok) {
    throw new Error(`OnlyHaven API returned ${response.status}`);
  }
  const post = (await response.json()) as OnlyHavenPost;
  const video = (post.attachments ?? [])
    .filter((attachment) => attachment.kind === "video")
    .reduce<OnlyHavenAttachment | null>(
      (biggest, attachment) =>
        !biggest || attachment.bytes > biggest.bytes ? attachment : biggest,
      null,
    );
  if (!video) {
    return null;
  }
  const disposition = `attachment; filename="${video.originalFilename}"`;
  const postUrl = `${document.location.origin}/creators/${service}/${creatorId}/${kind}/${postId}`;
  return {
    url: `https://cdn.cum.st/media/${video.storageKey}/original.mp4?response-content-disposition=${encodeURIComponent(disposition)}#${postUrl}`,
    customNamePrefix: onlyHavenNamePrefix(post, video) || undefined,
  };
}

async function resolveTarget(): Promise<MeTubeTarget | null> {
  if (document.location.hostname === "cum.st") {
    return resolveOnlyHavenTarget();
  }
  return { url: document.location.href };
}

function sendToMeTube() {
  makeAsyncRequest().catch((error) => {
    console.error(error);
    const reason =
      error instanceof Error ? error.message : JSON.stringify(error);
    GM.notification(`Failed to send to MeTube: ${reason}`);
  });
}

async function makeAsyncRequest() {
  METUBE_URL = GM_config.get("Host") as string;
  if (!METUBE_URL) {
    GM_config.open();
    throw new Error("Config not filled out");
  }
  const target = await resolveTarget();
  if (!target) {
    GM.notification("No video attachment in this post");
    return;
  }
  return new Promise((resolve, reject) => {
    console.log(`Sending POST request to ${METUBE_URL}`);
    GM.xmlHttpRequest({
      method: "POST",
      url: `${METUBE_URL}/add`,
      data: JSON.stringify({
        url: target.url,
        quality: "best",
        custom_name_prefix: target.customNamePrefix,
      }),
      onload: (response) => {
        try {
          const result = JSON.parse(response.responseText);
          if (result.status === "ok") {
            GM.notification(`Entry sent to MeTube`);
            resolve(result);
          } else {
            reject(result);
          }
        } catch (err) {
          reject(err);
        }
      },
      onerror: (error) => {
        reject(error);
      },
    });
  });
}

// Create a floating upload button on the top right of the screen
function createFloatingUploadButton() {
  // Create the button element
  const button = document.createElement("button");
  button.id = "floating-upload-btn";
  button.setAttribute("aria-label", "Upload logo");

  // Add SVG upload icon
  const uploadIcon = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "svg",
  );
  uploadIcon.setAttribute("width", "24");
  uploadIcon.setAttribute("height", "24");
  uploadIcon.setAttribute("viewBox", "0 0 24 24");
  uploadIcon.setAttribute("fill", "none");
  uploadIcon.setAttribute("stroke", "currentColor");
  uploadIcon.setAttribute("stroke-width", "2");

  uploadIcon.innerHTML = `
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
    <polyline points="17 8 12 3 7 8"></polyline>
    <line x1="12" y1="3" x2="12" y2="15"></line>
  `;

  button.appendChild(uploadIcon);

  // Style the button
  button.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background-color: #0066cc;
    color: white;
    border: none;
    cursor: pointer;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 9999;
    opacity: 0.5;
    transition: background-color 0.3s ease, box-shadow 0.3s ease;
  `;

  // Add hover effects
  button.addEventListener("mouseenter", () => {
    button.style.backgroundColor = "#0052a3";
    button.style.boxShadow = "0 6px 16px rgba(0, 0, 0, 0.2)";
  });

  button.addEventListener("mouseleave", () => {
    button.style.backgroundColor = "#0066cc";
    button.style.boxShadow = "0 4px 12px rgba(0, 0, 0, 0.15)";
  });

  // Add click handler
  button.addEventListener("click", sendToMeTube);

  // Append to body
  document.body.appendChild(button);
}

// Initialize button when DOM is ready
if (
  document.readyState === "complete" ||
  document.readyState === "interactive"
) {
  createFloatingUploadButton();
} else {
  document.addEventListener("DOMContentLoaded", createFloatingUploadButton);
}

export type ParseYoutubeUrlResult =
  { ok: true; value: string } | { ok: false; error: string };

// YouTube video ids are always exactly 11 URL-safe base64-ish characters.
const BARE_ID = /^[A-Za-z0-9_-]{11}$/;

// Parses a pasted YouTube URL (youtube.com/watch?v=, youtu.be/,
// youtube.com/embed/ and /shorts/, youtube-nocookie.com/embed/) or a bare 11-character video id into a normalized
// id. Same discriminated-result shape as rollCommand.ts's
// ParseRollCommandResult — a friendly error string for untrusted input,
// not an exception.
export function parseYoutubeVideoId(input: string): ParseYoutubeUrlResult {
  const trimmed = input.trim();

  if (!trimmed) {
    return { ok: false, error: "Paste a YouTube video URL or id." };
  }

  if (BARE_ID.test(trimmed)) {
    return { ok: true, value: trimmed };
  }

  let url: URL;
  try {
    // Pasted without its scheme, the way browsers show an address.
    url = new URL(
      /^[a-z][a-z\d+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
  } catch {
    return { ok: false, error: "That doesn't look like a YouTube URL." };
  }

  const host = url.hostname.replace(/^www\./, "");
  let candidate: string | null = null;

  if (host === "youtu.be") {
    candidate = url.pathname.slice(1);
  } else if (
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com"
  ) {
    if (url.pathname === "/watch") {
      candidate = url.searchParams.get("v");
    } else if (url.pathname.startsWith("/embed/")) {
      candidate = url.pathname.slice("/embed/".length);
    } else if (url.pathname.startsWith("/shorts/")) {
      candidate = url.pathname.slice("/shorts/".length);
    } else if (url.pathname.startsWith("/live/")) {
      candidate = url.pathname.slice("/live/".length);
    }
  } else if (host === "youtube-nocookie.com") {
    // Privacy-enhanced embed host: only its /embed/ form carries a video.
    if (url.pathname.startsWith("/embed/")) {
      candidate = url.pathname.slice("/embed/".length);
    }
  }

  if (candidate && BARE_ID.test(candidate)) {
    return { ok: true, value: candidate };
  }

  return { ok: false, error: "That doesn't look like a YouTube video URL." };
}
